-- Daily Half-Court Shot — cap network recovery retries (staging).
-- Soft-disarm at most twice per session; then a timing failure consumes as miss.
-- Positive-skew grace remains one-shot. Duplicate bank_post still keyed per day.
-- Does NOT change difficulty, prizes, or phase-at-begin rules.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.halfcourt_resolve_attempt(
  p_session_id uuid,
  p_hold_ms integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  s public.halfcourt_settings%ROWTYPE;
  sess public.halfcourt_sessions%ROWTYPE;
  p public.halfcourt_progress%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
  elapsed_ms integer;
  hold integer;
  hold_for_skew integer;
  is_make boolean;
  new_streak integer;
  bank_ref text;
  posted boolean := false;
  skew integer;
  disarm_count integer;
  force_miss boolean := false;
BEGIN
  IF p_session_id IS NULL OR p_hold_ms IS NULL OR p_hold_ms < 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

  SELECT * INTO sess FROM public.halfcourt_sessions
  WHERE id = p_session_id AND user_id = uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;

  IF sess.status = 'resolved' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'result', sess.result,
      'make', sess.result = 'make',
      'prize_awarded', CASE WHEN sess.bank_posted THEN sess.prize_amount ELSE 0 END,
      'hold_ms', sess.hold_ms,
      'state', public.halfcourt_state()
    );
  END IF;

  IF sess.status IS DISTINCT FROM 'issued' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_closed', 'status', sess.status,
      'state', public.halfcourt_state());
  END IF;

  IF sess.expires_at <= now() THEN
    PERFORM public._halfcourt_maintain_sessions(uid);
    RETURN jsonb_build_object('ok', false, 'error', 'session_expired', 'state', public.halfcourt_state());
  END IF;

  IF sess.armed_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_armed', 'state', public.halfcourt_state());
  END IF;

  elapsed_ms := greatest(0, floor(extract(epoch from (clock_timestamp() - sess.armed_at)) * 1000)::integer);

  hold_for_skew := least(p_hold_ms, sess.charge_ms + s.arm_late_slack_ms);
  hold_for_skew := greatest(0, hold_for_skew);
  skew := hold_for_skew - elapsed_ms;
  disarm_count := coalesce((sess.metadata->>'disarm_count')::integer, 0);

  IF skew > s.arm_late_slack_ms OR skew < -s.arm_early_slack_ms THEN
    IF skew > 0
       AND p_hold_ms <= sess.charge_ms
       AND coalesce((sess.metadata->>'pending_hold_ms')::integer, -1) = p_hold_ms
       AND coalesce((sess.metadata->>'pending_hold_grace')::boolean, false)
    THEN
      UPDATE public.halfcourt_sessions
      SET metadata = metadata || jsonb_build_object(
        'pending_hold_grace', false,
        'grace_accepted', true,
        'grace_elapsed_ms', elapsed_ms,
        'grace_skew_ms', skew
      )
      WHERE id = sess.id;
      -- Fall through with client hold.
    ELSIF skew > 0 AND p_hold_ms <= sess.charge_ms THEN
      UPDATE public.halfcourt_sessions
      SET metadata = metadata || jsonb_build_object(
        'pending_hold_ms', p_hold_ms,
        'pending_hold_grace', true,
        'pending_hold_at', clock_timestamp(),
        'pending_skew_ms', skew,
        'pending_elapsed_ms', elapsed_ms
      )
      WHERE id = sess.id;
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'timing_mismatch',
        'elapsed_ms', elapsed_ms,
        'hold_ms', p_hold_ms,
        'skew_ms', skew,
        'retryable', true,
        'state', public.halfcourt_state()
      );
    ELSIF skew < 0 AND p_hold_ms <= sess.charge_ms AND disarm_count < 2 THEN
      -- Soft-disarm at most twice; same locked phase; never awards.
      UPDATE public.halfcourt_sessions
      SET armed_at = NULL,
          metadata = metadata || jsonb_build_object(
            'disarmed_for_recovery', true,
            'disarm_count', disarm_count + 1,
            'disarm_hold_ms', p_hold_ms,
            'disarm_skew_ms', skew,
            'disarm_elapsed_ms', elapsed_ms,
            'pending_hold_grace', false
          )
      WHERE id = sess.id;
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'timing_mismatch',
        'elapsed_ms', elapsed_ms,
        'hold_ms', p_hold_ms,
        'skew_ms', skew,
        'retryable', true,
        'disarmed', true,
        'disarm_count', disarm_count + 1,
        'state', public.halfcourt_state()
      );
    ELSIF skew < 0 AND p_hold_ms <= sess.charge_ms THEN
      -- Recovery budget exhausted → consume as miss (no bank credit).
      force_miss := true;
      hold := least(greatest(0, p_hold_ms), sess.charge_ms);
    ELSE
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'timing_mismatch',
        'elapsed_ms', elapsed_ms,
        'hold_ms', p_hold_ms,
        'skew_ms', skew,
        'retryable', false,
        'state', public.halfcourt_state()
      );
    END IF;
  END IF;

  IF NOT force_miss THEN
    hold := least(greatest(0, p_hold_ms), sess.charge_ms);
    is_make := public._halfcourt_is_make(
      hold, sess.charge_ms, sess.period_ms, sess.phase_rad, sess.target_half_width
    );
    IF hold < s.min_hold_ms THEN
      is_make := false;
    END IF;
  ELSE
    is_make := false;
  END IF;

  p := public._halfcourt_lock_progress(uid);

  IF p.last_participation_day IS NULL OR p.last_participation_day < today - 1 THEN
    new_streak := 1;
  ELSIF p.last_participation_day = today THEN
    new_streak := greatest(p.participation_streak, 1);
  ELSIF p.last_participation_day = today - 1 THEN
    new_streak := p.participation_streak + 1;
  ELSE
    new_streak := 1;
  END IF;

  -- Idempotent per user+day: duplicate resolves cannot double-pay.
  bank_ref := format('halfcourt:make:%s:%s', uid::text, today::text);

  IF is_make AND p.made_day IS DISTINCT FROM today THEN
    posted := public.bank_post(
      uid,
      sess.prize_amount,
      'halfcourt_shot',
      bank_ref,
      jsonb_build_object(
        'session_id', sess.id,
        'streak', new_streak,
        'attempt_kind', sess.attempt_kind
      )
    );
  END IF;

  UPDATE public.halfcourt_sessions
  SET status = 'resolved',
      resolved_at = now(),
      hold_ms = hold,
      result = CASE WHEN is_make THEN 'make' ELSE 'miss' END,
      bank_posted = CASE WHEN is_make AND (posted OR p.made_day = today) THEN true ELSE false END,
      bank_source_ref = CASE WHEN is_make THEN bank_ref ELSE NULL END,
      metadata = metadata || jsonb_build_object(
        'elapsed_ms', elapsed_ms,
        'client_hold_ms', p_hold_ms,
        'skew_ms', skew,
        'force_miss_recovery_cap', force_miss,
        'power', least(1::numeric, hold::numeric / nullif(sess.charge_ms, 0)::numeric),
        'target_center', public._halfcourt_target_center(hold, sess.period_ms, sess.phase_rad)
      )
  WHERE id = sess.id;

  UPDATE public.halfcourt_progress
  SET participation_streak = new_streak,
      last_participation_day = today,
      last_result = CASE WHEN is_make THEN 'make' ELSE 'miss' END,
      last_prize_awarded = CASE WHEN is_make AND posted THEN sess.prize_amount
                               WHEN is_make AND p.made_day = today THEN p.last_prize_awarded
                               ELSE 0 END,
      last_session_id = sess.id,
      made_day = CASE WHEN is_make THEN today ELSE made_day END,
      updated_at = now()
  WHERE user_id = uid;

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'result', CASE WHEN is_make THEN 'make' ELSE 'miss' END,
    'make', is_make,
    'hold_ms', hold,
    'elapsed_ms', elapsed_ms,
    'skew_ms', skew,
    'prize_amount', sess.prize_amount,
    'prize_awarded', CASE WHEN is_make AND posted THEN sess.prize_amount ELSE 0 END,
    'participation_streak', new_streak,
    'state', public.halfcourt_state()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) TO authenticated;

COMMENT ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) IS
  'Resolve on client hold; skew-validated; ≤2 soft-disarms then miss; bank_post idempotent per day.';
