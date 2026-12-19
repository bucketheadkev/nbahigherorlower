-- 1) Bank milestones: $250M/$500M/$750M → 250/500/750 coins ($1B stays 5000).
-- 2) Daily Half-Court: unlimited 100-coin retries after a miss (while not made today).
-- 3) Classic bonus shot: 100-coin miss retries that reset the same attempt (no duplicate Bank payout).
-- Keep BANK_STEP_COINS / CLASSIC_BONUS_RETRY_COINS_DEFAULT in sync on the client.
-- Safe to re-run. Does not retroactively credit claimed milestones.

-- ── Bank milestone coins ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.progression_bank_step_coins(p_index integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE ((greatest(1, p_index) - 1) % 4) + 1
    WHEN 1 THEN 250 WHEN 2 THEN 500 WHEN 3 THEN 750 ELSE 5000 END::bigint;
$$;

-- ── coin_ledger kinds (classic bonus retry) ─────────────────────────────────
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
    SELECT unnest(regexp_split_to_array(
      trim(both '{}' from (regexp_match(coalesce(def, ''), '\{([a-z0-9_,]+)\}'))[1]),
      ','
    ))
    WHERE def IS NOT NULL AND def ~ '\{[a-z0-9_,]+\}'
    UNION
    SELECT unnest(ARRAY['halfcourt_second_chance', 'classic_bonus_retry', 'spend'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ── Classic bonus retry columns ─────────────────────────────────────────────
ALTER TABLE public.classic_bonus_shots
  ADD COLUMN IF NOT EXISTS paid_retries integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS retry_coins integer NOT NULL DEFAULT 100;

COMMENT ON COLUMN public.classic_bonus_shots.paid_retries IS
  'Number of 100-coin miss retries purchased for this Classic run shot.';

-- ── Daily: multi-retry state ────────────────────────────────────────────────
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
  -- Unlimited coin retries after a miss until a make (or the player walks away).
  can_second := (NOT free_left)
    AND coalesce(p.last_result = 'miss', false)
    AND p.made_day IS DISTINCT FROM today
    AND NOT EXISTS (
      SELECT 1 FROM public.halfcourt_sessions hs
      WHERE hs.user_id = uid AND hs.status = 'issued' AND hs.expires_at > now()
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
BEGIN
  IF kind NOT IN ('free', 'coin', 'ad') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args', 'state', public.halfcourt_state());
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  PERFORM public._halfcourt_maintain_sessions(uid);
  p := public._halfcourt_lock_progress(uid);
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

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
      -- Unique source_ref per paid attempt → atomic, no double charge, unlimited retries.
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

-- ── Classic bonus: state payload + retry RPC ────────────────────────────────
CREATE OR REPLACE FUNCTION public._classic_bonus_state_payload(s public.classic_bonus_shots)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'ok', true,
    'eligible', true,
    'skipped', s.status = 'skipped',
    'resolved', s.status = 'resolved',
    'difficulty', s.difficulty,
    'rollover_amount', s.rollover_amount,
    'verified_value', s.verified_value,
    'prize_amount', s.prize_amount,
    'prize_awarded', CASE WHEN s.result = 'make' THEN s.prize_amount ELSE 0 END,
    'result', s.result,
    'session_id', s.session_id,
    'session', public._classic_bonus_session_payload(s),
    'retry_available', (s.status = 'resolved' AND s.result = 'miss'),
    'retry_coins', coalesce(s.retry_coins, 100),
    'paid_retries', coalesce(s.paid_retries, 0)
  );
$$;

CREATE OR REPLACE FUNCTION public.classic_bonus_shot_retry(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._require_permanent_uid();
  run public.classic_run_sessions%ROWTYPE;
  shot public.classic_bonus_shots%ROWTYPE;
  cost integer;
  coin_ref text;
  coin_ok boolean := false;
  phase numeric;
  next_n integer;
BEGIN
  IF p_session_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args');
  END IF;
  PERFORM public._user_xact_lock(uid);
  run := public._classic_bonus_require_run(uid, p_session_id);

  SELECT * INTO shot FROM public.classic_bonus_shots
  WHERE user_id = uid AND session_id = run.id FOR UPDATE;

  IF shot.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;
  IF shot.status = 'skipped' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_closed');
  END IF;
  IF shot.status = 'resolved' AND shot.result = 'make' THEN
    RETURN public._classic_bonus_state_payload(shot) || jsonb_build_object('error', 'already_made');
  END IF;
  IF shot.status IS DISTINCT FROM 'resolved' OR shot.result IS DISTINCT FROM 'miss' THEN
    -- Issued / armed: return current session (idempotent reopen).
    IF shot.status = 'issued' THEN
      RETURN public._classic_bonus_state_payload(shot) || jsonb_build_object('reused', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'retry_locked');
  END IF;

  cost := greatest(1, coalesce(shot.retry_coins, 100));
  next_n := coalesce(shot.paid_retries, 0) + 1;
  coin_ref := format('classic_bonus_retry:%s:%s', shot.session_id::text, next_n::text);

  BEGIN
    coin_ok := public.coin_post(
      uid, -cost, 'classic_bonus_retry', coin_ref,
      jsonb_build_object(
        'feature', 'classic_bonus_retry',
        'session_id', shot.session_id,
        'shot_id', shot.id,
        'attempt', next_n
      )
    );
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM = 'insufficient_coins' THEN
        RETURN jsonb_build_object(
          'ok', false,
          'error', 'insufficient_coins',
          'retry_coins', cost,
          'state', public._classic_bonus_state_payload(shot)
        );
      END IF;
      RAISE;
  END;

  IF NOT coalesce(coin_ok, false) THEN
    -- Idempotent prior debit for this attempt number → treat as already paid, reset shot.
    IF EXISTS (
      SELECT 1 FROM public.coin_ledger
      WHERE user_id = uid AND kind = 'classic_bonus_retry' AND source_ref = coin_ref
    ) THEN
      coin_ok := true;
    ELSE
      RETURN jsonb_build_object('ok', false, 'error', 'coin_post_failed');
    END IF;
  END IF;

  phase := random() * 2 * pi();
  UPDATE public.classic_bonus_shots
  SET status = 'issued',
      armed_at = NULL,
      hold_ms = NULL,
      result = NULL,
      bank_posted = false,
      bank_source_ref = NULL,
      phase_rad = phase,
      track_width_px = NULL,
      paid_retries = next_n,
      expires_at = now() + interval '180 seconds',
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'last_retry_at', clock_timestamp(),
        'last_retry_ref', coin_ref,
        'disarm_count', 0,
        'pending_hold_grace', false,
        'pending_hold_ms', null
      )
  WHERE id = shot.id
  RETURNING * INTO shot;

  RETURN public._classic_bonus_state_payload(shot) || jsonb_build_object(
    'reused', false,
    'charged', true,
    'retry_coins', cost
  );
END;
$$;

REVOKE ALL ON FUNCTION public.classic_bonus_shot_retry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classic_bonus_shot_retry(uuid) TO authenticated;
