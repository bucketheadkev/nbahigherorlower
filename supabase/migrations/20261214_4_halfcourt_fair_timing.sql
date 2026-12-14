-- Daily Half-Court Shot — fair timing (staging).
-- 1) Lock target phase at begin (visible before shoot; stable across reopen).
-- 2) Judge outcome on client-measured hold; validate against arm elapsed (skew).
-- Does NOT change prize ladder, charge_ms / period_ms / target_half_width, or daily limits.
-- Safe to re-run.

-- Network slack: cover ~500ms asymmetric uplink without changing meter difficulty.
UPDATE public.halfcourt_settings
SET arm_early_slack_ms = greatest(arm_early_slack_ms, 200),
    arm_late_slack_ms = greatest(arm_late_slack_ms, 600)
WHERE id;

ALTER TABLE public.halfcourt_settings
  ALTER COLUMN arm_early_slack_ms SET DEFAULT 200,
  ALTER COLUMN arm_late_slack_ms SET DEFAULT 600;

-- ── Begin: persist final phase once (never re-rolled at arm) ────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_begin_attempt(p_kind text DEFAULT 'free')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  kind text := lower(trim(coalesce(p_kind, 'free')));
  p public.halfcourt_progress%ROWTYPE;
  s public.halfcourt_settings%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
  streak integer;
  next_streak integer;
  prize bigint;
  sess public.halfcourt_sessions%ROWTYPE;
  coin_ref text;
  coin_ok boolean;
  phase numeric;
  seed int;
BEGIN
  IF kind NOT IN ('free', 'coin', 'ad') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_kind');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  PERFORM public._halfcourt_maintain_sessions(uid);
  p := public._halfcourt_lock_progress(uid);
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

  -- One open session at a time — recover it (do not re-roll params / restart).
  SELECT * INTO sess FROM public.halfcourt_sessions
  WHERE user_id = uid AND status = 'issued' AND expires_at > now()
  ORDER BY created_at DESC LIMIT 1;
  IF sess.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'reused', true,
      'session', public._halfcourt_session_json(sess),
      'state', public.halfcourt_state()
    );
  END IF;

  streak := public._halfcourt_effective_streak(p, today);
  IF p.last_participation_day = today THEN
    next_streak := greatest(streak, 1);
  ELSIF streak > 0 THEN
    next_streak := streak + 1;
  ELSE
    next_streak := 1;
  END IF;
  prize := public._halfcourt_prize_for_streak(next_streak);

  IF kind = 'free' THEN
    IF p.free_used_day = today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'free_used', 'state', public.halfcourt_state());
    END IF;
  ELSIF kind = 'coin' THEN
    IF p.free_used_day IS DISTINCT FROM today OR p.last_result IS DISTINCT FROM 'miss' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'second_chance_locked', 'state', public.halfcourt_state());
    END IF;
    IF p.made_day = today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_made', 'state', public.halfcourt_state());
    END IF;

    IF p.paid_used_day = today THEN
      IF EXISTS (
        SELECT 1 FROM public.halfcourt_sessions hs
        WHERE hs.user_id = uid AND hs.pacific_day = today AND hs.attempt_kind = 'coin'
          AND hs.status = 'resolved'
      ) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'paid_used', 'state', public.halfcourt_state());
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.halfcourt_sessions hs
        WHERE hs.user_id = uid AND hs.pacific_day = today AND hs.attempt_kind = 'coin'
          AND hs.status = 'void' AND hs.armed_at IS NULL
          AND coalesce((hs.metadata->>'awaiting_reissue')::boolean, false)
      ) THEN
        coin_ref := format('halfcourt:coin:%s:%s:reissue:%s', uid::text, today::text, gen_random_uuid()::text);
        coin_ok := true;
        UPDATE public.halfcourt_sessions
        SET metadata = metadata || jsonb_build_object('awaiting_reissue', false)
        WHERE user_id = uid AND pacific_day = today AND attempt_kind = 'coin' AND status = 'void'
          AND coalesce((metadata->>'awaiting_reissue')::boolean, false);
      ELSE
        RETURN jsonb_build_object('ok', false, 'error', 'paid_used', 'state', public.halfcourt_state());
      END IF;
    ELSE
      coin_ref := format('halfcourt:coin:%s:%s:%s', uid::text, today::text, gen_random_uuid()::text);
      BEGIN
        coin_ok := public.coin_post(
          uid, -s.second_chance_coins, 'halfcourt_second_chance', coin_ref,
          jsonb_build_object('feature', 'halfcourt_second_chance')
        );
      EXCEPTION
        WHEN raise_exception THEN
          IF SQLERRM = 'insufficient_coins' THEN
            RETURN jsonb_build_object('ok', false, 'error', 'insufficient_coins', 'state', public.halfcourt_state());
          END IF;
          RAISE;
      END;
      IF NOT coalesce(coin_ok, false) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'coin_post_failed', 'state', public.halfcourt_state());
      END IF;
    END IF;
  ELSIF kind = 'ad' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'ad_unavailable',
      'state', public.halfcourt_state()
    );
  END IF;

  -- Final target phase locked at prepare (visible before shoot; stable on reopen).
  seed := abs(hashtext(gen_random_uuid()::text || ':' || uid::text || ':' || clock_timestamp()::text));
  phase := ((seed % 10000)::numeric / 10000.0) * 2 * pi();

  INSERT INTO public.halfcourt_sessions (
    user_id, pacific_day, attempt_kind, status,
    seed, charge_ms, period_ms, target_half_width, phase_rad,
    prize_amount, participation_streak_at_issue,
    issued_at, expires_at, coin_source_ref,
    metadata
  ) VALUES (
    uid, today, kind, 'issued',
    seed, s.charge_ms, s.period_ms, s.target_half_width, phase,
    prize, next_streak,
    now(), now() + make_interval(secs => s.session_ttl_sec),
    CASE WHEN kind = 'coin' THEN coin_ref ELSE NULL END,
    jsonb_build_object('phase_locked_at', 'begin', 'phase_rad', phase)
  )
  RETURNING * INTO sess;

  IF kind = 'free' THEN
    UPDATE public.halfcourt_progress
    SET free_used_day = today, updated_at = now()
    WHERE user_id = uid;
  ELSIF kind = 'coin' THEN
    UPDATE public.halfcourt_progress
    SET paid_used_day = today, updated_at = now()
    WHERE user_id = uid;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'reused', false,
    'session', public._halfcourt_session_json(sess),
    'state', public.halfcourt_state()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_begin_attempt(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_begin_attempt(text) TO authenticated;

-- ── Arm: start skill clock only (never re-roll phase) ───────────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_arm_attempt(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  sess public.halfcourt_sessions%ROWTYPE;
BEGIN
  IF p_session_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  PERFORM public._halfcourt_maintain_sessions(uid);

  SELECT * INTO sess FROM public.halfcourt_sessions
  WHERE id = p_session_id AND user_id = uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;

  IF sess.status = 'resolved' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_resolved', 'state', public.halfcourt_state());
  END IF;
  IF sess.status IS DISTINCT FROM 'issued' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_closed', 'status', sess.status);
  END IF;
  IF sess.expires_at <= now() THEN
    PERFORM public._halfcourt_maintain_sessions(uid);
    RETURN jsonb_build_object('ok', false, 'error', 'session_expired', 'state', public.halfcourt_state());
  END IF;

  -- Already armed: same clock + same phase (no shopping).
  IF sess.armed_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'rearmed', false,
      'armed_at', sess.armed_at,
      'server_now', now(),
      'session', public._halfcourt_session_json(sess),
      'state', public.halfcourt_state()
    );
  END IF;

  UPDATE public.halfcourt_sessions
  SET armed_at = clock_timestamp(),
      metadata = metadata || jsonb_build_object('armed_at_clock', clock_timestamp())
  WHERE id = sess.id
  RETURNING * INTO sess;

  RETURN jsonb_build_object(
    'ok', true,
    'rearmed', false,
    'armed_at', sess.armed_at,
    'server_now', now(),
    'session', public._halfcourt_session_json(sess),
    'state', public.halfcourt_state()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_arm_attempt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_arm_attempt(uuid) TO authenticated;

-- ── Resolve: outcome from client hold; skew vs arm elapsed ──────────────────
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

  -- Plausibility vs wall-clock since arm (does not decide the make/miss).
  hold_for_skew := least(p_hold_ms, sess.charge_ms + s.arm_late_slack_ms);
  hold_for_skew := greatest(0, hold_for_skew);
  skew := hold_for_skew - elapsed_ms;
  IF skew > s.arm_late_slack_ms OR skew < -s.arm_early_slack_ms THEN
    -- Grace only for plausible meter holds (≤ charge_ms) with positive skew
    -- (elapsed too small — arm uplink / resolve race). Inflated claims and
    -- negative-skew cherry-picks are never graced.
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
      -- Fall through: outcome still uses client hold.
    ELSIF skew > 0 AND p_hold_ms <= sess.charge_ms THEN
      -- Arm/resolve race: keep armed; client retries the same hold once.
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
    ELSIF skew < 0 AND p_hold_ms <= sess.charge_ms THEN
      -- Resolve arrived too late vs claim (or client paused). Soft-disarm so the
      -- player can re-press the same locked phase — never force a miss.
      UPDATE public.halfcourt_sessions
      SET armed_at = NULL,
          metadata = metadata || jsonb_build_object(
            'disarmed_for_recovery', true,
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
        'state', public.halfcourt_state()
      );
    ELSE
      -- Inflated / impossible claim: reject, keep armed, no grace.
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

  -- Fair outcome: same hold the meter used (clamped into the charge window).
  hold := least(greatest(0, p_hold_ms), sess.charge_ms);

  is_make := public._halfcourt_is_make(
    hold, sess.charge_ms, sess.period_ms, sess.phase_rad, sess.target_half_width
  );
  IF hold < s.min_hold_ms THEN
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

COMMENT ON FUNCTION public.halfcourt_begin_attempt(text) IS
  'Issue a Half-Court attempt; locks moving-target phase for the session.';
COMMENT ON FUNCTION public.halfcourt_arm_attempt(uuid) IS
  'Arm once to start the server plausibility clock; does not change phase.';
COMMENT ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) IS
  'Resolve using client hold (meter clock); reject when hold vs arm-elapsed skew is implausible.';
