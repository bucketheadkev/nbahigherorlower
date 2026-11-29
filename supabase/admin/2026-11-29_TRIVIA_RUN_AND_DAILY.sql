-- =============================================================================
-- $1B Trivia Run + Daily Engagement (coins / XP only — NEVER bank money)
-- Requires: coin_post, coin_accounts, coin_ledger, trivia_questions,
--           _require_permanent_uid, _user_xact_lock, _trivia_shuffle_choices
-- =============================================================================

-- Extend coin ledger kinds (SST). No bank_ledger kinds added.
DO $$
BEGIN
  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
EXCEPTION WHEN undefined_object THEN
  NULL;
END $$;
ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
ALTER TABLE public.coin_ledger
  ADD CONSTRAINT coin_ledger_kind_check CHECK (kind IN (
    'admin_adjustment', 'iap_grant', 'iap_refund', 'welcome', 'run_award', 'spend',
    'trivia_run', 'daily_login', 'daily_challenge', 'daily_trivia'
  ));

-- Configurable economy knobs (service_role writes; RPCs read).
CREATE TABLE IF NOT EXISTS public.game_feature_config (
  id text PRIMARY KEY DEFAULT 'default',
  trivia_run jsonb NOT NULL DEFAULT '{
    "continues_max": 2,
    "continue_coin_cost": 100,
    "timer_seconds": 20,
    "daily_complete_cap": 8,
    "rewards": {"rookie": 300, "all_star": 750, "hall_of_fame": 1500},
    "xp": {"rookie": 40, "all_star": 80, "hall_of_fame": 140}
  }'::jsonb,
  daily jsonb NOT NULL DEFAULT '{
    "login_coins": [25, 35, 50, 65, 80, 100, 200],
    "login_xp": [10, 12, 15, 18, 22, 28, 50],
    "challenge_classic_goal": 1,
    "challenge_trivia_goal": 1,
    "challenge_classic_coins": 75,
    "challenge_trivia_coins": 75,
    "challenge_xp": 25,
    "daily_trivia_coins": 100,
    "daily_trivia_xp": 30
  }'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.game_feature_config (id) VALUES ('default')
ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.game_feature_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.game_feature_config FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.game_feature_config TO authenticated;

CREATE OR REPLACE FUNCTION public._game_feature_config()
RETURNS public.game_feature_config
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE c public.game_feature_config%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.game_feature_config WHERE id = 'default';
  IF c.id IS NULL THEN
    INSERT INTO public.game_feature_config (id) VALUES ('default')
    RETURNING * INTO c;
  END IF;
  RETURN c;
END;
$$;
REVOKE ALL ON FUNCTION public._game_feature_config() FROM PUBLIC, anon, authenticated;

-- ── Trivia Run sessions ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.trivia_run_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  difficulty text NOT NULL CHECK (difficulty IN ('rookie', 'all_star', 'hall_of_fame')),
  step smallint NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 10),
  ladder_cents bigint NOT NULL DEFAULT 0,
  continues_used smallint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'awaiting_continue', 'completed', 'failed', 'abandoned')),
  current_question_id text REFERENCES public.trivia_questions (id),
  current_prompt text,
  current_choices jsonb,
  current_correct_index smallint,
  current_expires_at timestamptz,
  used_question_ids text[] NOT NULL DEFAULT '{}',
  coins_awarded boolean NOT NULL DEFAULT false,
  xp_awarded integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS trivia_run_sessions_user_created_idx
  ON public.trivia_run_sessions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS trivia_run_sessions_user_status_idx
  ON public.trivia_run_sessions (user_id, status);
ALTER TABLE public.trivia_run_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trivia_run_sessions FROM PUBLIC, anon, authenticated;
CREATE POLICY trivia_run_sessions_select_own ON public.trivia_run_sessions
  FOR SELECT TO authenticated USING (user_id = auth.uid());
GRANT SELECT ON TABLE public.trivia_run_sessions TO authenticated;

-- Map run difficulty + step → question pool difficulty
CREATE OR REPLACE FUNCTION public._trivia_run_pool(p_diff text, p_step smallint)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_diff = 'rookie' THEN
      CASE WHEN p_step <= 6 THEN 'easy' WHEN p_step <= 9 THEN 'medium' ELSE 'hard' END
    WHEN p_diff = 'all_star' THEN
      CASE WHEN p_step <= 3 THEN 'easy' WHEN p_step <= 7 THEN 'medium' ELSE 'hard' END
    ELSE
      CASE WHEN p_step <= 2 THEN 'medium' ELSE 'hard' END
  END;
$$;
REVOKE ALL ON FUNCTION public._trivia_run_pool(text, smallint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._trivia_run_issue_question(p_run public.trivia_run_sessions)
RETURNS public.trivia_run_sessions
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_pool text;
  q public.trivia_questions%ROWTYPE;
  v_shuffled jsonb;
  v_cfg public.game_feature_config%ROWTYPE;
  v_timer integer;
  v_next_step smallint;
BEGIN
  v_cfg := public._game_feature_config();
  v_timer := greatest(8, least(60, coalesce((v_cfg.trivia_run->>'timer_seconds')::integer, 20)));
  v_next_step := least(10, p_run.step + 1)::smallint;
  v_pool := public._trivia_run_pool(p_run.difficulty, v_next_step);

  SELECT * INTO q FROM public.trivia_questions
  WHERE difficulty = v_pool
    AND NOT (id = ANY (p_run.used_question_ids))
  ORDER BY random()
  LIMIT 1;

  IF q.id IS NULL THEN
    SELECT * INTO q FROM public.trivia_questions
    WHERE difficulty = v_pool
    ORDER BY random()
    LIMIT 1;
  END IF;
  IF q.id IS NULL THEN RAISE EXCEPTION 'no_questions' USING ERRCODE = 'P0001'; END IF;

  v_shuffled := public._trivia_shuffle_choices(q.choices, q.correct_index);

  UPDATE public.trivia_run_sessions
  SET current_question_id = q.id,
      current_prompt = q.prompt,
      current_choices = v_shuffled -> 'choices',
      current_correct_index = (v_shuffled ->> 'correct_index')::smallint,
      current_expires_at = now() + make_interval(secs => v_timer),
      used_question_ids = array_append(p_run.used_question_ids, q.id),
      status = 'open',
      updated_at = now()
  WHERE id = p_run.id
  RETURNING * INTO p_run;

  RETURN p_run;
END;
$$;
REVOKE ALL ON FUNCTION public._trivia_run_issue_question(public.trivia_run_sessions) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._trivia_run_public(p_run public.trivia_run_sessions)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_cfg public.game_feature_config%ROWTYPE;
  v_reward integer;
  v_xp integer;
BEGIN
  v_cfg := public._game_feature_config();
  v_reward := coalesce((v_cfg.trivia_run->'rewards'->>p_run.difficulty)::integer, 0);
  v_xp := coalesce((v_cfg.trivia_run->'xp'->>p_run.difficulty)::integer, 0);
  RETURN jsonb_build_object(
    'run_id', p_run.id,
    'difficulty', p_run.difficulty,
    'step', p_run.step,
    'ladder', p_run.ladder_cents,
    'ladder_goal', 1000000000,
    'continues_used', p_run.continues_used,
    'continues_max', coalesce((v_cfg.trivia_run->>'continues_max')::integer, 2),
    'continue_coin_cost', coalesce((v_cfg.trivia_run->>'continue_coin_cost')::integer, 100),
    'status', p_run.status,
    'question', CASE
      WHEN p_run.status IN ('open') AND p_run.current_question_id IS NOT NULL THEN
        jsonb_build_object(
          'question_id', p_run.current_question_id,
          'prompt', p_run.current_prompt,
          'choices', p_run.current_choices,
          'expires_at', p_run.current_expires_at,
          'step', p_run.step + 1
        )
      ELSE NULL
    END,
    'reward_coins', v_reward,
    'reward_xp', v_xp,
    'coins_awarded', p_run.coins_awarded,
    'xp_awarded', p_run.xp_awarded
  );
END;
$$;
REVOKE ALL ON FUNCTION public._trivia_run_public(public.trivia_run_sessions) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trivia_run_begin(p_difficulty text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_diff text := lower(trim(coalesce(p_difficulty, '')));
  v_cfg public.game_feature_config%ROWTYPE;
  v_cap integer;
  v_today integer;
  v_run public.trivia_run_sessions%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  IF v_diff NOT IN ('rookie', 'all_star', 'hall_of_fame') THEN
    RAISE EXCEPTION 'invalid_difficulty' USING ERRCODE = '22023';
  END IF;

  -- Abandon any prior open run for this user.
  UPDATE public.trivia_run_sessions
  SET status = 'abandoned', updated_at = now()
  WHERE user_id = v_uid AND status IN ('open', 'awaiting_continue');

  v_cfg := public._game_feature_config();
  v_cap := coalesce((v_cfg.trivia_run->>'daily_complete_cap')::integer, 8);
  SELECT count(*)::integer INTO v_today
  FROM public.trivia_run_sessions
  WHERE user_id = v_uid
    AND status = 'completed'
    AND completed_at >= date_trunc('day', now() AT TIME ZONE 'utc');
  IF v_today >= v_cap THEN
    RAISE EXCEPTION 'trivia_run_daily_cap' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.trivia_run_sessions (user_id, difficulty)
  VALUES (v_uid, v_diff)
  RETURNING * INTO v_run;

  v_run := public._trivia_run_issue_question(v_run);
  RETURN public._trivia_run_public(v_run);
END;
$$;
REVOKE ALL ON FUNCTION public.trivia_run_begin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_run_begin(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.trivia_run_answer(p_run_id uuid, p_choice_index integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_run public.trivia_run_sessions%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_correct boolean;
  v_reward integer;
  v_xp integer;
  v_balance bigint;
  v_max_cont integer;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO v_run FROM public.trivia_run_sessions
  WHERE id = p_run_id AND user_id = v_uid FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'run_not_found' USING ERRCODE = 'P0001'; END IF;
  IF v_run.status IS DISTINCT FROM 'open' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_open') || public._trivia_run_public(v_run);
  END IF;
  IF p_choice_index IS NULL OR p_choice_index < 0 OR p_choice_index > 3 THEN
    RAISE EXCEPTION 'invalid_choice' USING ERRCODE = '22023';
  END IF;

  IF v_run.current_expires_at IS NOT NULL AND v_run.current_expires_at < now() THEN
    v_cfg := public._game_feature_config();
    v_max_cont := coalesce((v_cfg.trivia_run->>'continues_max')::integer, 2);
    IF v_run.continues_used >= v_max_cont THEN
      UPDATE public.trivia_run_sessions
      SET status = 'failed', updated_at = now()
      WHERE id = v_run.id RETURNING * INTO v_run;
      RETURN jsonb_build_object('ok', true, 'correct', false, 'reason', 'expired', 'failed', true)
        || public._trivia_run_public(v_run);
    END IF;
    UPDATE public.trivia_run_sessions
    SET status = 'awaiting_continue', updated_at = now()
    WHERE id = v_run.id RETURNING * INTO v_run;
    RETURN jsonb_build_object('ok', true, 'correct', false, 'reason', 'expired', 'awaiting_continue', true)
      || public._trivia_run_public(v_run);
  END IF;

  v_correct := (p_choice_index = v_run.current_correct_index);
  v_cfg := public._game_feature_config();
  v_max_cont := coalesce((v_cfg.trivia_run->>'continues_max')::integer, 2);

  IF NOT v_correct THEN
    IF v_run.continues_used >= v_max_cont THEN
      UPDATE public.trivia_run_sessions
      SET status = 'failed', updated_at = now(),
          current_question_id = NULL, current_prompt = NULL, current_choices = NULL,
          current_correct_index = NULL, current_expires_at = NULL
      WHERE id = v_run.id RETURNING * INTO v_run;
      RETURN jsonb_build_object('ok', true, 'correct', false, 'failed', true)
        || public._trivia_run_public(v_run);
    END IF;
    UPDATE public.trivia_run_sessions
    SET status = 'awaiting_continue', updated_at = now()
    WHERE id = v_run.id RETURNING * INTO v_run;
    RETURN jsonb_build_object('ok', true, 'correct', false, 'awaiting_continue', true,
      'correct_index', v_run.current_correct_index)
      || public._trivia_run_public(v_run);
  END IF;

  -- Correct
  UPDATE public.trivia_run_sessions
  SET step = v_run.step + 1,
      ladder_cents = (v_run.step + 1) * 100000000,
      updated_at = now()
  WHERE id = v_run.id
  RETURNING * INTO v_run;

  IF v_run.step >= 10 THEN
    v_reward := coalesce((v_cfg.trivia_run->'rewards'->>v_run.difficulty)::integer, 0);
    v_xp := coalesce((v_cfg.trivia_run->'xp'->>v_run.difficulty)::integer, 0);
    IF NOT v_run.coins_awarded AND v_reward > 0 THEN
      PERFORM public.coin_post(
        v_uid, v_reward, 'trivia_run', 'trivia_run:' || v_run.id::text,
        jsonb_build_object('difficulty', v_run.difficulty, 'ladder', v_run.ladder_cents)
      );
    END IF;
    UPDATE public.trivia_run_sessions
    SET status = 'completed',
        coins_awarded = true,
        xp_awarded = v_xp,
        completed_at = now(),
        updated_at = now(),
        current_question_id = NULL, current_prompt = NULL, current_choices = NULL,
        current_correct_index = NULL, current_expires_at = NULL
    WHERE id = v_run.id
    RETURNING * INTO v_run;

    -- Daily challenge progress: trivia complete
    PERFORM public._daily_note_trivia_complete(v_uid);

    SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = v_uid;
    RETURN jsonb_build_object(
      'ok', true, 'correct', true, 'completed', true,
      'coins_awarded', v_reward, 'xp_awarded', v_xp, 'coin_balance', coalesce(v_balance, 0),
      'correct_index', p_choice_index
    ) || public._trivia_run_public(v_run);
  END IF;

  v_run := public._trivia_run_issue_question(v_run);
  RETURN jsonb_build_object('ok', true, 'correct', true, 'correct_index', p_choice_index)
    || public._trivia_run_public(v_run);
END;
$$;
REVOKE ALL ON FUNCTION public.trivia_run_answer(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_run_answer(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.trivia_run_continue(p_run_id uuid, p_method text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_run public.trivia_run_sessions%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_method text := lower(trim(coalesce(p_method, '')));
  v_cost integer;
  v_max integer;
  v_balance bigint;
  v_ok boolean;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO v_run FROM public.trivia_run_sessions
  WHERE id = p_run_id AND user_id = v_uid FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'run_not_found' USING ERRCODE = 'P0001'; END IF;
  IF v_run.status IS DISTINCT FROM 'awaiting_continue' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_awaiting_continue') || public._trivia_run_public(v_run);
  END IF;

  v_cfg := public._game_feature_config();
  v_max := coalesce((v_cfg.trivia_run->>'continues_max')::integer, 2);
  v_cost := coalesce((v_cfg.trivia_run->>'continue_coin_cost')::integer, 100);
  IF v_run.continues_used >= v_max THEN
    UPDATE public.trivia_run_sessions SET status = 'failed', updated_at = now()
    WHERE id = v_run.id RETURNING * INTO v_run;
    RETURN jsonb_build_object('ok', false, 'reason', 'no_continues') || public._trivia_run_public(v_run);
  END IF;

  IF v_method = 'ad' THEN
    -- Future rewarded-ad path. Never grants a continue without verified ad receipt.
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'ad_unavailable',
      'ad_ready', false,
      'message', 'Rewarded ads are not available yet'
    ) || public._trivia_run_public(v_run);
  END IF;

  IF v_method IS DISTINCT FROM 'coins' THEN
    RAISE EXCEPTION 'invalid_continue_method' USING ERRCODE = '22023';
  END IF;

  v_ok := public.coin_post(
    v_uid, -v_cost, 'spend',
    'trivia_run_continue:' || v_run.id::text || ':' || (v_run.continues_used + 1)::text,
    jsonb_build_object('run_id', v_run.id, 'continue', v_run.continues_used + 1)
  );
  IF NOT v_ok THEN
    RAISE EXCEPTION 'continue_already_spent' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.trivia_run_sessions
  SET continues_used = continues_used + 1, updated_at = now()
  WHERE id = v_run.id
  RETURNING * INTO v_run;

  v_run := public._trivia_run_issue_question(v_run);
  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = v_uid;
  RETURN jsonb_build_object('ok', true, 'continued', true, 'coin_balance', coalesce(v_balance, 0))
    || public._trivia_run_public(v_run);
END;
$$;
REVOKE ALL ON FUNCTION public.trivia_run_continue(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_run_continue(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.trivia_run_abandon(p_run_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_run public.trivia_run_sessions%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO v_run FROM public.trivia_run_sessions
  WHERE id = p_run_id AND user_id = v_uid FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'run_not_found' USING ERRCODE = 'P0001'; END IF;
  IF v_run.status IN ('completed', 'failed', 'abandoned') THEN
    RETURN public._trivia_run_public(v_run);
  END IF;
  UPDATE public.trivia_run_sessions
  SET status = 'abandoned', updated_at = now()
  WHERE id = v_run.id RETURNING * INTO v_run;
  RETURN public._trivia_run_public(v_run);
END;
$$;
REVOKE ALL ON FUNCTION public.trivia_run_abandon(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_run_abandon(uuid) TO authenticated;

-- ── Daily engagement ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.daily_engagement (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  streak_day smallint NOT NULL DEFAULT 0 CHECK (streak_day BETWEEN 0 AND 7),
  last_login_claim_date date,
  classic_progress integer NOT NULL DEFAULT 0,
  trivia_progress integer NOT NULL DEFAULT 0,
  classic_claimed_date date,
  trivia_claimed_date date,
  daily_trivia_date date,
  daily_trivia_challenge_id uuid,
  daily_trivia_claimed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.daily_engagement ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.daily_engagement FROM PUBLIC, anon, authenticated;
CREATE POLICY daily_engagement_select_own ON public.daily_engagement
  FOR SELECT TO authenticated USING (user_id = auth.uid());
GRANT SELECT ON TABLE public.daily_engagement TO authenticated;

CREATE OR REPLACE FUNCTION public._daily_utc_today()
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'utc')::date;
$$;

CREATE OR REPLACE FUNCTION public._daily_ensure(p_uid uuid)
RETURNS public.daily_engagement
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE d public.daily_engagement%ROWTYPE;
  v_today date := public._daily_utc_today();
BEGIN
  INSERT INTO public.daily_engagement (user_id) VALUES (p_uid)
  ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO d FROM public.daily_engagement WHERE user_id = p_uid FOR UPDATE;

  -- Break streak if a UTC day was missed.
  IF d.last_login_claim_date IS NOT NULL
     AND d.last_login_claim_date < (v_today - 1)
     AND d.streak_day > 0 THEN
    d.streak_day := 0;
  END IF;

  -- Challenge progress is same-day only (UTC).
  IF d.classic_claimed_date IS DISTINCT FROM v_today
     AND d.updated_at::date < v_today THEN
    d.classic_progress := 0;
  END IF;
  IF d.trivia_claimed_date IS DISTINCT FROM v_today
     AND d.updated_at::date < v_today THEN
    d.trivia_progress := 0;
  END IF;

  IF d.daily_trivia_date IS DISTINCT FROM v_today THEN
    d.daily_trivia_date := NULL;
    d.daily_trivia_challenge_id := NULL;
    d.daily_trivia_claimed := false;
  END IF;

  UPDATE public.daily_engagement SET
    streak_day = d.streak_day,
    classic_progress = d.classic_progress,
    trivia_progress = d.trivia_progress,
    daily_trivia_date = d.daily_trivia_date,
    daily_trivia_challenge_id = d.daily_trivia_challenge_id,
    daily_trivia_claimed = d.daily_trivia_claimed,
    updated_at = now()
  WHERE user_id = p_uid
  RETURNING * INTO d;
  RETURN d;
END;
$$;
REVOKE ALL ON FUNCTION public._daily_ensure(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._daily_note_trivia_complete(p_uid uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE d public.daily_engagement%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_goal integer;
BEGIN
  d := public._daily_ensure(p_uid);
  v_cfg := public._game_feature_config();
  v_goal := coalesce((v_cfg.daily->>'challenge_trivia_goal')::integer, 1);
  IF d.trivia_claimed_date = public._daily_utc_today() THEN RETURN; END IF;
  UPDATE public.daily_engagement
  SET trivia_progress = least(v_goal, trivia_progress + 1), updated_at = now()
  WHERE user_id = p_uid;
END;
$$;
REVOKE ALL ON FUNCTION public._daily_note_trivia_complete(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.daily_note_classic_complete()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  d public.daily_engagement%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_goal integer;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  d := public._daily_ensure(v_uid);
  v_cfg := public._game_feature_config();
  v_goal := coalesce((v_cfg.daily->>'challenge_classic_goal')::integer, 1);
  IF d.classic_claimed_date = public._daily_utc_today() THEN
    RETURN public.daily_engagement_state();
  END IF;
  UPDATE public.daily_engagement
  SET classic_progress = least(v_goal, classic_progress + 1), updated_at = now()
  WHERE user_id = v_uid;
  RETURN public.daily_engagement_state();
END;
$$;
REVOKE ALL ON FUNCTION public.daily_note_classic_complete() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_note_classic_complete() TO authenticated;

CREATE OR REPLACE FUNCTION public.daily_engagement_state()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  d public.daily_engagement%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_today date := public._daily_utc_today();
  v_login_ready boolean;
  v_next_day integer;
  v_login_coins integer;
  v_login_xp integer;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  d := public._daily_ensure(v_uid);
  v_cfg := public._game_feature_config();
  v_login_ready := (d.last_login_claim_date IS DISTINCT FROM v_today);
  v_next_day := CASE
    WHEN NOT v_login_ready THEN greatest(1, d.streak_day)
    WHEN d.last_login_claim_date = (v_today - 1) THEN least(7, d.streak_day + 1)
    ELSE 1
  END;
  v_login_coins := coalesce((v_cfg.daily->'login_coins'->>(v_next_day - 1))::integer, 25);
  v_login_xp := coalesce((v_cfg.daily->'login_xp'->>(v_next_day - 1))::integer, 10);

  RETURN jsonb_build_object(
    'utc_today', v_today,
    'streak_day', d.streak_day,
    'login', jsonb_build_object(
      'claimable', v_login_ready,
      'next_day', v_next_day,
      'coins', v_login_coins,
      'xp', v_login_xp,
      'rewards', v_cfg.daily->'login_coins'
    ),
    'challenges', jsonb_build_object(
      'classic', jsonb_build_object(
        'progress', d.classic_progress,
        'goal', coalesce((v_cfg.daily->>'challenge_classic_goal')::integer, 1),
        'claimed', d.classic_claimed_date = v_today,
        'coins', coalesce((v_cfg.daily->>'challenge_classic_coins')::integer, 75),
        'xp', coalesce((v_cfg.daily->>'challenge_xp')::integer, 25)
      ),
      'trivia', jsonb_build_object(
        'progress', d.trivia_progress,
        'goal', coalesce((v_cfg.daily->>'challenge_trivia_goal')::integer, 1),
        'claimed', d.trivia_claimed_date = v_today,
        'coins', coalesce((v_cfg.daily->>'challenge_trivia_coins')::integer, 75),
        'xp', coalesce((v_cfg.daily->>'challenge_xp')::integer, 25)
      )
    ),
    'daily_trivia', jsonb_build_object(
      'claimable', (d.daily_trivia_date = v_today AND d.daily_trivia_claimed = false AND d.daily_trivia_challenge_id IS NOT NULL),
      'completed', d.daily_trivia_claimed,
      'issued', d.daily_trivia_date = v_today,
      'coins', coalesce((v_cfg.daily->>'daily_trivia_coins')::integer, 100),
      'xp', coalesce((v_cfg.daily->>'daily_trivia_xp')::integer, 30)
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.daily_engagement_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_engagement_state() TO authenticated;

CREATE OR REPLACE FUNCTION public.daily_claim_login()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  d public.daily_engagement%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_today date := public._daily_utc_today();
  v_day integer;
  v_coins integer;
  v_xp integer;
  v_balance bigint;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  d := public._daily_ensure(v_uid);
  IF d.last_login_claim_date = v_today THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_claimed') || public.daily_engagement_state();
  END IF;

  v_cfg := public._game_feature_config();
  IF d.last_login_claim_date = (v_today - 1) THEN
    v_day := least(7, d.streak_day + 1);
  ELSE
    v_day := 1;
  END IF;
  v_coins := coalesce((v_cfg.daily->'login_coins'->>(v_day - 1))::integer, 25);
  v_xp := coalesce((v_cfg.daily->'login_xp'->>(v_day - 1))::integer, 10);

  PERFORM public.coin_post(
    v_uid, v_coins, 'daily_login',
    'daily_login:' || v_today::text,
    jsonb_build_object('day', v_day, 'xp', v_xp)
  );

  UPDATE public.daily_engagement
  SET streak_day = v_day, last_login_claim_date = v_today, updated_at = now()
  WHERE user_id = v_uid;

  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = v_uid;
  RETURN jsonb_build_object(
    'ok', true, 'day', v_day, 'coins', v_coins, 'xp', v_xp, 'coin_balance', coalesce(v_balance, 0)
  ) || public.daily_engagement_state();
END;
$$;
REVOKE ALL ON FUNCTION public.daily_claim_login() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_claim_login() TO authenticated;

CREATE OR REPLACE FUNCTION public.daily_claim_challenge(p_kind text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  d public.daily_engagement%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_today date := public._daily_utc_today();
  v_kind text := lower(trim(coalesce(p_kind, '')));
  v_coins integer;
  v_xp integer;
  v_goal integer;
  v_progress integer;
  v_claimed date;
  v_balance bigint;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  d := public._daily_ensure(v_uid);
  v_cfg := public._game_feature_config();
  IF v_kind = 'classic' THEN
    v_goal := coalesce((v_cfg.daily->>'challenge_classic_goal')::integer, 1);
    v_progress := d.classic_progress;
    v_claimed := d.classic_claimed_date;
    v_coins := coalesce((v_cfg.daily->>'challenge_classic_coins')::integer, 75);
  ELSIF v_kind = 'trivia' THEN
    v_goal := coalesce((v_cfg.daily->>'challenge_trivia_goal')::integer, 1);
    v_progress := d.trivia_progress;
    v_claimed := d.trivia_claimed_date;
    v_coins := coalesce((v_cfg.daily->>'challenge_trivia_coins')::integer, 75);
  ELSE
    RAISE EXCEPTION 'invalid_challenge' USING ERRCODE = '22023';
  END IF;
  v_xp := coalesce((v_cfg.daily->>'challenge_xp')::integer, 25);

  IF v_claimed = v_today THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_claimed') || public.daily_engagement_state();
  END IF;
  IF v_progress < v_goal THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'incomplete') || public.daily_engagement_state();
  END IF;

  PERFORM public.coin_post(
    v_uid, v_coins, 'daily_challenge',
    'daily_challenge:' || v_kind || ':' || v_today::text,
    jsonb_build_object('kind', v_kind, 'xp', v_xp)
  );

  IF v_kind = 'classic' THEN
    UPDATE public.daily_engagement SET classic_claimed_date = v_today, updated_at = now() WHERE user_id = v_uid;
  ELSE
    UPDATE public.daily_engagement SET trivia_claimed_date = v_today, updated_at = now() WHERE user_id = v_uid;
  END IF;

  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = v_uid;
  RETURN jsonb_build_object('ok', true, 'coins', v_coins, 'xp', v_xp, 'coin_balance', coalesce(v_balance, 0))
    || public.daily_engagement_state();
END;
$$;
REVOKE ALL ON FUNCTION public.daily_claim_challenge(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_claim_challenge(text) TO authenticated;

-- Daily NBA trivia: one shared-style issue/answer per UTC day (coins only).
CREATE TABLE IF NOT EXISTS public.daily_trivia_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  question_date date NOT NULL,
  question_id text NOT NULL REFERENCES public.trivia_questions (id),
  prompt text NOT NULL,
  choices jsonb NOT NULL,
  correct_index smallint NOT NULL,
  expires_at timestamptz NOT NULL,
  answered_at timestamptz,
  choice_index smallint,
  correct boolean,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'correct', 'incorrect', 'expired')),
  UNIQUE (user_id, question_date)
);
ALTER TABLE public.daily_trivia_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.daily_trivia_challenges FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.daily_trivia_issue()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  d public.daily_engagement%ROWTYPE;
  v_today date := public._daily_utc_today();
  q public.trivia_questions%ROWTYPE;
  v_shuffled jsonb;
  v_id uuid;
  c public.daily_trivia_challenges%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  d := public._daily_ensure(v_uid);

  SELECT * INTO c FROM public.daily_trivia_challenges
  WHERE user_id = v_uid AND question_date = v_today;
  IF c.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'challenge_id', c.id,
      'prompt', c.prompt,
      'choices', c.choices,
      'expires_at', c.expires_at,
      'status', c.status,
      'claimed', d.daily_trivia_claimed
    );
  END IF;

  SELECT * INTO q FROM public.trivia_questions
  WHERE difficulty IN ('medium', 'hard')
  ORDER BY random() LIMIT 1;
  IF q.id IS NULL THEN
    SELECT * INTO q FROM public.trivia_questions ORDER BY random() LIMIT 1;
  END IF;
  IF q.id IS NULL THEN RAISE EXCEPTION 'no_questions' USING ERRCODE = 'P0001'; END IF;

  v_shuffled := public._trivia_shuffle_choices(q.choices, q.correct_index);
  INSERT INTO public.daily_trivia_challenges (
    user_id, question_date, question_id, prompt, choices, correct_index, expires_at
  ) VALUES (
    v_uid, v_today, q.id, q.prompt, v_shuffled -> 'choices',
    (v_shuffled ->> 'correct_index')::smallint,
    date_trunc('day', now() AT TIME ZONE 'utc') + interval '1 day'
  ) RETURNING id INTO v_id;

  UPDATE public.daily_engagement
  SET daily_trivia_date = v_today, daily_trivia_challenge_id = v_id, daily_trivia_claimed = false, updated_at = now()
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'challenge_id', v_id,
    'prompt', q.prompt,
    'choices', v_shuffled -> 'choices',
    'expires_at', date_trunc('day', now() AT TIME ZONE 'utc') + interval '1 day',
    'status', 'open',
    'claimed', false
  );
END;
$$;
REVOKE ALL ON FUNCTION public.daily_trivia_issue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_trivia_issue() TO authenticated;

CREATE OR REPLACE FUNCTION public.daily_trivia_answer(p_challenge_id uuid, p_choice_index integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  c public.daily_trivia_challenges%ROWTYPE;
  d public.daily_engagement%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_correct boolean;
  v_coins integer;
  v_xp integer;
  v_balance bigint;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO c FROM public.daily_trivia_challenges
  WHERE id = p_challenge_id AND user_id = v_uid FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'challenge_not_found' USING ERRCODE = 'P0001'; END IF;

  d := public._daily_ensure(v_uid);
  IF c.status IS DISTINCT FROM 'open' OR c.answered_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_answered', 'correct', c.correct, 'claimed', d.daily_trivia_claimed);
  END IF;
  IF p_choice_index IS NULL OR p_choice_index < 0 OR p_choice_index > 3 THEN
    RAISE EXCEPTION 'invalid_choice' USING ERRCODE = '22023';
  END IF;

  v_correct := (p_choice_index = c.correct_index);
  UPDATE public.daily_trivia_challenges
  SET answered_at = now(), choice_index = p_choice_index, correct = v_correct,
      status = CASE WHEN v_correct THEN 'correct' ELSE 'incorrect' END
  WHERE id = c.id;

  IF NOT v_correct THEN
    RETURN jsonb_build_object('ok', true, 'correct', false, 'claimed', false, 'correct_index', c.correct_index);
  END IF;

  IF d.daily_trivia_claimed THEN
    RETURN jsonb_build_object('ok', true, 'correct', true, 'claimed', true, 'coins', 0, 'xp', 0);
  END IF;

  v_cfg := public._game_feature_config();
  v_coins := coalesce((v_cfg.daily->>'daily_trivia_coins')::integer, 100);
  v_xp := coalesce((v_cfg.daily->>'daily_trivia_xp')::integer, 30);

  PERFORM public.coin_post(
    v_uid, v_coins, 'daily_trivia',
    'daily_trivia:' || c.question_date::text,
    jsonb_build_object('challenge_id', c.id, 'xp', v_xp)
  );

  UPDATE public.daily_engagement
  SET daily_trivia_claimed = true, updated_at = now()
  WHERE user_id = v_uid;

  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = v_uid;
  RETURN jsonb_build_object(
    'ok', true, 'correct', true, 'claimed', true,
    'coins', v_coins, 'xp', v_xp, 'coin_balance', coalesce(v_balance, 0)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.daily_trivia_answer(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_trivia_answer(uuid, integer) TO authenticated;
