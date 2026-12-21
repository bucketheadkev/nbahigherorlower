-- Daily Shot: cap paid retries at 2/day (100 coins each).
-- Login streak coins: day 2–7 → 50 / 75 / 100 / 150 / 300 / 500 (day 1 stays 25).
-- Safe to re-run. Client mirrors: DAILY_LOGIN_COINS, HALFCOURT_PAID_RETRIES_MAX.

-- ── Login streak coin ladder ────────────────────────────────────────────────
UPDATE public.game_feature_config
SET daily = daily || jsonb_build_object(
  'login_coins', jsonb_build_array(25, 50, 75, 100, 150, 300, 500)
),
updated_at = now()
WHERE id = 'default';

-- ── Settings: max paid Daily Shot retries per Pacific day ───────────────────
ALTER TABLE public.halfcourt_settings
  ADD COLUMN IF NOT EXISTS paid_retries_max integer NOT NULL DEFAULT 2
    CHECK (paid_retries_max BETWEEN 0 AND 10);

UPDATE public.halfcourt_settings
SET paid_retries_max = 2, second_chance_coins = 100, updated_at = now()
WHERE id;

-- ── State: expose remaining paid retries (integer) ──────────────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_state()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  p public.halfcourt_progress%ROWTYPE;
  s public.halfcourt_settings%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
  streak integer;
  next_streak integer;
  free_left boolean;
  paid_used integer;
  paid_left integer;
  can_second boolean;
  open_session public.halfcourt_sessions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  PERFORM public._halfcourt_maintain_sessions(uid);
  p := public._halfcourt_lock_progress(uid);
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

  streak := public._halfcourt_effective_streak(p, today);
  IF p.last_participation_day = today THEN
    next_streak := greatest(streak, 1);
  ELSIF streak > 0 THEN
    next_streak := streak + 1;
  ELSE
    next_streak := 1;
  END IF;

  free_left := p.free_used_day IS DISTINCT FROM today;

  SELECT count(*)::integer INTO paid_used
  FROM public.halfcourt_sessions hs
  WHERE hs.user_id = uid
    AND hs.pacific_day = today
    AND hs.attempt_kind = 'coin'
    AND hs.status IN ('resolved', 'issued')
    AND hs.coin_source_ref IS NOT NULL
    AND coalesce((hs.metadata->>'awaiting_reissue')::boolean, false) IS NOT TRUE;

  paid_left := greatest(0, coalesce(s.paid_retries_max, 2) - coalesce(paid_used, 0));

  can_second := (NOT free_left)
    AND coalesce(p.last_result = 'miss', false)
    AND p.made_day IS DISTINCT FROM today
    AND paid_left > 0
    AND NOT EXISTS (
      SELECT 1 FROM public.halfcourt_sessions hs
      WHERE hs.user_id = uid AND hs.status = 'issued' AND hs.expires_at > now()
    );

  -- Crash recovery: void coin session awaiting reissue still counts as available.
  IF NOT can_second AND (NOT free_left)
    AND coalesce(p.last_result = 'miss', false)
    AND p.made_day IS DISTINCT FROM today
    AND EXISTS (
      SELECT 1 FROM public.halfcourt_sessions hs
      WHERE hs.user_id = uid AND hs.pacific_day = today AND hs.attempt_kind = 'coin'
        AND hs.status = 'void' AND hs.armed_at IS NULL
        AND coalesce((hs.metadata->>'awaiting_reissue')::boolean, false)
    ) THEN
    can_second := true;
    paid_left := greatest(paid_left, 1);
  END IF;

  SELECT * INTO open_session
  FROM public.halfcourt_sessions hs
  WHERE hs.user_id = uid AND hs.status = 'issued' AND hs.expires_at > now()
  ORDER BY hs.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'pacific_day', today,
    'server_now', now(),
    'resets_at', public._halfcourt_day_end(today),
    'participation_streak', streak,
    'display_streak', CASE
      WHEN p.last_participation_day = today THEN greatest(p.participation_streak, 1)
      ELSE streak
    END,
    'next_prize', public._halfcourt_prize_for_streak(next_streak),
    'prize_ladder', jsonb_build_array(25000000, 35000000, 45000000, 55000000, 65000000),
    'free_attempt_remaining', free_left,
    'second_chance_remaining', CASE WHEN can_second THEN paid_left ELSE 0 END,
    'second_chance_coins', s.second_chance_coins,
    'paid_retries_max', coalesce(s.paid_retries_max, 2),
    'ad_second_chance_available', false,
    'made_today', coalesce(p.made_day = today, false),
    'last_result', p.last_result,
    'last_prize_awarded', p.last_prize_awarded,
    'difficulty', jsonb_build_object(
      'charge_ms', s.charge_ms,
      'period_ms', s.period_ms,
      'target_half_width', s.target_half_width,
      'session_ttl_sec', s.session_ttl_sec,
      'arm_early_slack_ms', s.arm_early_slack_ms,
      'arm_late_slack_ms', s.arm_late_slack_ms,
      'min_hold_ms', s.min_hold_ms
    ),
    'open_session', CASE WHEN open_session.id IS NULL THEN NULL
      ELSE public._halfcourt_session_json(open_session) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_state() TO authenticated;

-- ── Begin: enforce 2 paid retries / day ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_begin_attempt(p_kind text DEFAULT 'free')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  p public.halfcourt_progress%ROWTYPE;
  s public.halfcourt_settings%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
  kind text := lower(trim(coalesce(p_kind, 'free')));
  sess public.halfcourt_sessions%ROWTYPE;
  streak integer;
  next_streak integer;
  prize bigint;
  seed integer;
  phase numeric;
  coin_ref text;
  coin_ok boolean := false;
  paid_used integer;
  paid_max integer;
BEGIN
  IF kind NOT IN ('free', 'coin', 'ad') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args', 'state', public.halfcourt_state());
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  PERFORM public._halfcourt_maintain_sessions(uid);
  p := public._halfcourt_lock_progress(uid);
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;
  paid_max := coalesce(s.paid_retries_max, 2);

  -- Reuse an open issued session (refresh / double-tap safe).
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

    -- Crash recovery: void coin session awaiting reissue — do not charge again.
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
      SELECT count(*)::integer INTO paid_used
      FROM public.halfcourt_sessions hs
      WHERE hs.user_id = uid
        AND hs.pacific_day = today
        AND hs.attempt_kind = 'coin'
        AND hs.status IN ('resolved', 'issued')
        AND hs.coin_source_ref IS NOT NULL
        AND coalesce((hs.metadata->>'awaiting_reissue')::boolean, false) IS NOT TRUE;

      IF coalesce(paid_used, 0) >= paid_max THEN
        RETURN jsonb_build_object('ok', false, 'error', 'paid_used', 'state', public.halfcourt_state());
      END IF;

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
