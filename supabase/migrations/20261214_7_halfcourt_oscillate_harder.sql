-- Daily Half-Court Shot — oscillating marker + harder green zone (staging).
-- Power sweeps 0→1→0 for the whole hold (charge_ms = one-way travel time).
-- target_half_width = 0.02 → 4% total green width. Long holds remain playable.
-- Safe to re-run.

-- One-way travel time stays 1100ms; full round-trip = 2200ms.
-- Zone half-width 0.02 (total 4%). Session TTL 180s for 60s+ holds.
UPDATE public.halfcourt_settings
SET
  target_half_width = 0.02,
  session_ttl_sec = 180,
  updated_at = now()
WHERE id;

CREATE OR REPLACE FUNCTION public._halfcourt_power(
  p_hold_ms integer,
  p_charge_ms integer
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  c integer;
  cycle integer;
  t integer;
BEGIN
  IF p_hold_ms IS NULL OR p_hold_ms < 0 OR p_charge_ms IS NULL OR p_charge_ms <= 0 THEN
    RETURN 0;
  END IF;
  c := p_charge_ms;
  cycle := c * 2;
  t := p_hold_ms % cycle;
  IF t <= c THEN
    RETURN least(1::numeric, greatest(0::numeric, t::numeric / c::numeric));
  END IF;
  RETURN least(1::numeric, greatest(0::numeric, 1::numeric - ((t - c)::numeric / c::numeric)));
END;
$$;

COMMENT ON FUNCTION public._halfcourt_power(integer, integer) IS
  'Oscillating meter marker [0,1]; charge_ms is one-way travel time.';

CREATE OR REPLACE FUNCTION public._halfcourt_is_make(
  p_hold_ms integer,
  p_charge_ms integer,
  p_period_ms integer,
  p_phase_rad numeric,
  p_half_width numeric
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  power numeric;
  center numeric;
BEGIN
  IF p_hold_ms IS NULL OR p_hold_ms < 0 THEN
    RETURN false;
  END IF;
  power := public._halfcourt_power(p_hold_ms, p_charge_ms);
  center := public._halfcourt_target_center(0, p_period_ms, p_phase_rad);
  RETURN abs(power - center) <= p_half_width;
END;
$$;

COMMENT ON FUNCTION public._halfcourt_is_make(integer, integer, integer, numeric, numeric) IS
  'Make when oscillating power(hold) is within half_width of the stationary phase center.';

-- Resolve: accept long holds; skew vs full claimed hold; score with oscillating power.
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
  skew integer;
  is_make boolean;
  new_streak integer;
  bank_ref text;
  posted boolean := false;
  disarm_count integer;
  force_miss boolean := false;
  max_hold_ms integer := 120000;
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

  IF p_hold_ms > max_hold_ms THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'timing_mismatch',
      'hold_ms', p_hold_ms,
      'retryable', false,
      'state', public.halfcourt_state()
    );
  END IF;

  elapsed_ms := greatest(0, floor(extract(epoch from (clock_timestamp() - sess.armed_at)) * 1000)::integer);

  -- Skew against the full claimed hold (oscillating meter; no charge clamp).
  skew := p_hold_ms - elapsed_ms;
  disarm_count := coalesce((sess.metadata->>'disarm_count')::integer, 0);

  -- Positive-skew grace only for modest network lag (not inflated claims).
  -- Long holds are fine when skew is within slack; huge claim>>elapsed hard-rejects.
  IF skew > s.arm_late_slack_ms OR skew < -s.arm_early_slack_ms THEN
    IF skew > 0
       AND skew <= greatest(s.arm_late_slack_ms * 3, 2000)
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
    ELSIF skew > 0 AND skew <= greatest(s.arm_late_slack_ms * 3, 2000) THEN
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
    ELSIF skew < 0 AND disarm_count < 2 THEN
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
    ELSIF skew < 0 THEN
      force_miss := true;
      hold := greatest(0, p_hold_ms);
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
    hold := greatest(0, p_hold_ms);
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
        'power', public._halfcourt_power(hold, sess.charge_ms),
        'target_center', public._halfcourt_target_center(0, sess.period_ms, sess.phase_rad)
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
  'Resolve on client hold (oscillating meter); skew-validated; ≤2 soft-disarms then miss; bank_post idempotent per day.';
