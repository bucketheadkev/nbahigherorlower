-- Daily Half-Court Shot — Phase 1 hardening (staging).
-- Arm-gated timing, unarmed void/refund, armed-expire→miss.
-- Does NOT change prize ladder, charge/period/half_width defaults, or daily limits.
-- Safe to re-run.

-- ── coin refund kind (merge) ────────────────────────────────────────────────
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c WHERE c.conname = 'coin_ledger_kind_check';

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.coin_ledger
    UNION
    SELECT m[1] FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m
    UNION
    SELECT unnest(ARRAY['halfcourt_second_chance', 'halfcourt_second_chance_refund', 'spend'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ── Settings: network-tolerant arm/resolve slack (difficulty untouched) ─────
ALTER TABLE public.halfcourt_settings
  ADD COLUMN IF NOT EXISTS arm_early_slack_ms integer NOT NULL DEFAULT 150
    CHECK (arm_early_slack_ms BETWEEN 50 AND 1000),
  ADD COLUMN IF NOT EXISTS arm_late_slack_ms integer NOT NULL DEFAULT 450
    CHECK (arm_late_slack_ms BETWEEN 100 AND 2000),
  ADD COLUMN IF NOT EXISTS min_hold_ms integer NOT NULL DEFAULT 40
    CHECK (min_hold_ms BETWEEN 0 AND 500);

-- Keep existing resolve_slack_ms; bump default only for rows still at old 250 if desired — leave as-is.

-- ── Sessions: arm gate ──────────────────────────────────────────────────────
ALTER TABLE public.halfcourt_sessions
  ADD COLUMN IF NOT EXISTS armed_at timestamptz,
  ADD COLUMN IF NOT EXISTS ttl_extended boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS refunded boolean NOT NULL DEFAULT false;

-- Allow 'miss_expired' result semantics via metadata; status stays expired/resolved.

CREATE OR REPLACE FUNCTION public._halfcourt_session_json(s public.halfcourt_sessions)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', s.id,
    'attempt_kind', s.attempt_kind,
    'issued_at', s.issued_at,
    'expires_at', s.expires_at,
    'armed_at', s.armed_at,
    'armed', s.armed_at IS NOT NULL,
    'charge_ms', s.charge_ms,
    'period_ms', s.period_ms,
    'target_half_width', s.target_half_width,
    'phase_rad', s.phase_rad,
    'prize_amount', s.prize_amount,
    'seed', s.seed
  );
$$;

REVOKE ALL ON FUNCTION public._halfcourt_session_json(public.halfcourt_sessions) FROM PUBLIC, anon, authenticated;

-- Restore eligibility after voiding an unarmed session (no streak change).
CREATE OR REPLACE FUNCTION public._halfcourt_void_unarmed_session(
  p_sess public.halfcourt_sessions,
  p_today date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF p_sess.status IS DISTINCT FROM 'issued' OR p_sess.armed_at IS NOT NULL THEN
    RETURN;
  END IF;

  UPDATE public.halfcourt_sessions
  SET status = 'void',
      resolved_at = now(),
      metadata = metadata || jsonb_build_object('void_reason', 'unarmed_expire_or_recover')
  WHERE id = p_sess.id AND status = 'issued' AND armed_at IS NULL;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Restore daily attempt slot (opening alone / never shooting must not burn it).
  IF p_sess.attempt_kind = 'free' AND p_sess.pacific_day = p_today THEN
    UPDATE public.halfcourt_progress
    SET free_used_day = CASE WHEN free_used_day = p_today THEN NULL ELSE free_used_day END,
        updated_at = now()
    WHERE user_id = p_sess.user_id
      AND last_participation_day IS DISTINCT FROM p_today; -- never rewind after a real resolve today
  ELSIF p_sess.attempt_kind = 'coin' AND p_sess.pacific_day = p_today THEN
    -- Keep paid_used_day. Coins stay spent; begin_attempt will re-issue a usable
    -- session without a second charge until the paid attempt is resolved/armed-expired.
    UPDATE public.halfcourt_sessions
    SET metadata = metadata || jsonb_build_object('awaiting_reissue', true)
    WHERE id = p_sess.id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._halfcourt_void_unarmed_session(public.halfcourt_sessions, date)
  FROM PUBLIC, anon, authenticated;

-- Armed session past TTL → consume as miss (legitimate shot started; no restart).
CREATE OR REPLACE FUNCTION public._halfcourt_expire_armed_as_miss(
  p_sess public.halfcourt_sessions,
  p_today date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  p public.halfcourt_progress%ROWTYPE;
  new_streak integer;
BEGIN
  IF p_sess.status IS DISTINCT FROM 'issued' OR p_sess.armed_at IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.halfcourt_sessions
  SET status = 'resolved',
      resolved_at = now(),
      hold_ms = NULL,
      result = 'miss',
      bank_posted = false,
      metadata = metadata || jsonb_build_object('expire_reason', 'armed_ttl', 'forced_miss', true)
  WHERE id = p_sess.id AND status = 'issued' AND armed_at IS NOT NULL;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  p := public._halfcourt_lock_progress(p_sess.user_id);

  IF p.last_participation_day IS NULL OR p.last_participation_day < p_today - 1 THEN
    new_streak := 1;
  ELSIF p.last_participation_day = p_today THEN
    new_streak := greatest(p.participation_streak, 1);
  ELSIF p.last_participation_day = p_today - 1 THEN
    new_streak := p.participation_streak + 1;
  ELSE
    new_streak := 1;
  END IF;

  -- Only advance streak if not already participated today.
  IF p.last_participation_day IS DISTINCT FROM p_today THEN
    UPDATE public.halfcourt_progress
    SET participation_streak = new_streak,
        last_participation_day = p_today,
        last_result = 'miss',
        last_prize_awarded = 0,
        last_session_id = p_sess.id,
        updated_at = now()
    WHERE user_id = p_sess.user_id;
  ELSE
    UPDATE public.halfcourt_progress
    SET last_result = COALESCE(last_result, 'miss'),
        last_session_id = p_sess.id,
        updated_at = now()
    WHERE user_id = p_sess.user_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._halfcourt_expire_armed_as_miss(public.halfcourt_sessions, date)
  FROM PUBLIC, anon, authenticated;

-- Maintain sessions: soft TTL extend once (unarmed), void unarmed expiry, miss armed expiry.
CREATE OR REPLACE FUNCTION public._halfcourt_maintain_sessions(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.halfcourt_settings%ROWTYPE;
  sess public.halfcourt_sessions%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
BEGIN
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

  FOR sess IN
    SELECT * FROM public.halfcourt_sessions
    WHERE user_id = p_uid AND status = 'issued'
    ORDER BY created_at
    FOR UPDATE
  LOOP
    -- Soft recovery: unarmed session near expiry gets one TTL extension (backgrounding grace).
    IF sess.armed_at IS NULL
       AND sess.expires_at > now()
       AND sess.expires_at <= now() + interval '20 seconds'
       AND NOT sess.ttl_extended
    THEN
      UPDATE public.halfcourt_sessions
      SET expires_at = now() + make_interval(secs => s.session_ttl_sec),
          ttl_extended = true,
          metadata = metadata || jsonb_build_object('ttl_extended_at', now())
      WHERE id = sess.id;
      CONTINUE;
    END IF;

    IF sess.expires_at > now() THEN
      CONTINUE;
    END IF;

    IF sess.armed_at IS NULL THEN
      PERFORM public._halfcourt_void_unarmed_session(sess, today);
    ELSE
      PERFORM public._halfcourt_expire_armed_as_miss(sess, today);
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._halfcourt_maintain_sessions(uuid) FROM PUBLIC, anon, authenticated;

-- ── Public state (with maintain) ────────────────────────────────────────────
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
  paid_left boolean;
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
  paid_left := p.paid_used_day IS DISTINCT FROM today;
  can_second := (NOT free_left)
    AND coalesce(p.last_result = 'miss', false)
    AND p.made_day IS DISTINCT FROM today
    AND (
      paid_left
      OR EXISTS (
        SELECT 1 FROM public.halfcourt_sessions hs
        WHERE hs.user_id = uid AND hs.pacific_day = today AND hs.attempt_kind = 'coin'
          AND hs.status = 'void' AND hs.armed_at IS NULL
          AND coalesce((hs.metadata->>'awaiting_reissue')::boolean, false)
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.halfcourt_sessions hs
      WHERE hs.user_id = uid AND hs.pacific_day = today AND hs.attempt_kind = 'coin'
        AND hs.status = 'resolved'
    );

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
    'second_chance_remaining', can_second,
    'second_chance_coins', s.second_chance_coins,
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

-- ── Begin attempt ───────────────────────────────────────────────────────────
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

    -- Re-issue after unarmed void: coins already taken, grant a fresh usable session once.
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
        coin_ok := true; -- no second debit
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

  -- Provisional phase (finalized at arm to reduce pre-press offline search).
  seed := abs(hashtext(today::text || ':' || uid::text || ':halfcourt'));
  phase := ((seed % 10000)::numeric / 10000.0) * 2 * pi();

  INSERT INTO public.halfcourt_sessions (
    user_id, pacific_day, attempt_kind, status,
    seed, charge_ms, period_ms, target_half_width, phase_rad,
    prize_amount, participation_streak_at_issue,
    issued_at, expires_at, coin_source_ref
  ) VALUES (
    uid, today, kind, 'issued',
    seed, s.charge_ms, s.period_ms, s.target_half_width, phase,
    prize, next_streak,
    now(), now() + make_interval(secs => s.session_ttl_sec),
    CASE WHEN kind = 'coin' THEN coin_ref ELSE NULL END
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

-- ── Arm attempt (starts the skill clock; once only) ─────────────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_arm_attempt(p_session_id uuid)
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
  phase numeric;
BEGIN
  IF p_session_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  PERFORM public._halfcourt_maintain_sessions(uid);
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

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

  -- Already armed: return same arm clock (no re-roll — prevents shopping for phase).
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

  -- Finalize moving-target phase at arm time (entropy from session + clock).
  phase := (
    (abs(hashtext(sess.id::text || ':' || clock_timestamp()::text)) % 10000)::numeric / 10000.0
  ) * 2 * pi();

  UPDATE public.halfcourt_sessions
  SET armed_at = clock_timestamp(),
      phase_rad = phase,
      -- Once armed, do not soft-extend TTL further.
      metadata = metadata || jsonb_build_object('armed_phase', phase)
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

-- ── Resolve (hold must match wall-clock since arm) ──────────────────────────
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
  hold := least(p_hold_ms, sess.charge_ms + s.arm_late_slack_ms);
  hold := greatest(0, hold);

  -- Bidirectional match: claimed hold must track real time since arm (network slack).
  skew := hold - elapsed_ms;
  IF skew > s.arm_late_slack_ms OR skew < -s.arm_early_slack_ms THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'timing_mismatch',
      'elapsed_ms', elapsed_ms,
      'hold_ms', p_hold_ms,
      'skew_ms', skew,
      'state', public.halfcourt_state()
    );
  END IF;

  -- Use server-observed elapsed clamped into the charge window for outcome
  -- (prevents claiming a shorter optimal hold after waiting longer).
  hold := least(elapsed_ms, sess.charge_ms);
  hold := greatest(hold, 0);
  IF hold < s.min_hold_ms THEN
    -- Tap without a real charge → miss (still a legitimate resolve).
    hold := greatest(0, hold);
  END IF;

  is_make := public._halfcourt_is_make(
    hold, sess.charge_ms, sess.period_ms, sess.phase_rad, sess.target_half_width
  );
  -- Sub-min holds never make (blocks instant scripted resolves at hold≈0 lucky phase).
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
    'prize_amount', sess.prize_amount,
    'prize_awarded', CASE WHEN is_make AND posted THEN sess.prize_amount ELSE 0 END,
    'participation_streak', new_streak,
    'state', public.halfcourt_state()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) TO authenticated;

COMMENT ON FUNCTION public.halfcourt_arm_attempt(uuid) IS
  'Arm a Half-Court session once; starts server skill clock and finalizes target phase.';
COMMENT ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) IS
  'Resolve using server elapsed since arm (client hold must match within network slack).';
