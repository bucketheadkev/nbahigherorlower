-- STAGING FIRST / PRODUCTION only with approval\n-- Same as migrations/20261130_3_classic_submit_trivia_bank_link.sql\n\n-- Link legacy Classic lineup submit → session + Trivia Bank eligibility.
--
-- Root causes:
-- 1) Fifth pick commit raced ahead of classic_run_submit (incomplete session), so
--    sessions never completed; Bank rollover and trivia_issue require a verified run.
-- 2) trivia_issue only allowed sessions with leaderboard_run_id set — legacy submit
--    never linked the session, so Trivia fell back to local-only Bank credits.
--
-- This migration: after submit_classic_leaderboard_lineup inserts a run whose
-- client_run_id is a session UUID, mark that session completed + linked; and
-- widen trivia_issue eligibility to any $1B+ run on that session id.
-- Idempotent. Does not invent balances.

CREATE OR REPLACE FUNCTION public.submit_classic_leaderboard_lineup(
  p_lineup jsonb,
  p_client_run_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item jsonb;
  v_slot text;
  v_player_id text;
  v_value bigint;
  v_total bigint := 0;
  v_seen_slots text[] := ARRAY[]::text[];
  v_seen_players text[] := ARRAY[]::text[];
  v_run_id uuid;
  v_prev_best bigint;
  v_is_new_best boolean := false;
  v_achieved_at timestamptz := now();
  v_client text := nullif(trim(coalesce(p_client_run_id, '')), '');
  v_session uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'permanent_account_required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = v_uid) THEN
    RAISE EXCEPTION 'profile_required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_lineup) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lineup) <> 5 THEN
    RAISE EXCEPTION 'invalid_lineup' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_lineup)
  LOOP
    v_player_id := v_item ->> 'player_id';
    v_slot := upper(coalesce(v_item ->> 'slot', ''));
    IF v_player_id IS NULL OR length(v_player_id) < 8 THEN
      RAISE EXCEPTION 'invalid_player' USING ERRCODE = '22023';
    END IF;
    IF v_slot NOT IN ('PG', 'SG', 'SF', 'PF', 'C') THEN
      RAISE EXCEPTION 'invalid_slot' USING ERRCODE = '22023';
    END IF;
    IF v_slot = ANY (v_seen_slots) THEN
      RAISE EXCEPTION 'duplicate_slot' USING ERRCODE = '22023';
    END IF;
    IF v_player_id = ANY (v_seen_players) THEN
      RAISE EXCEPTION 'duplicate_player' USING ERRCODE = '22023';
    END IF;

    SELECT CASE v_slot
      WHEN 'PG' THEN v.value_pg
      WHEN 'SG' THEN v.value_sg
      WHEN 'SF' THEN v.value_sf
      WHEN 'PF' THEN v.value_pf
      WHEN 'C' THEN v.value_c
      ELSE NULL
    END
    INTO v_value
    FROM public.classic_player_seat_values v
    WHERE v.player_id = v_player_id;

    IF v_value IS NULL THEN
      RAISE EXCEPTION 'unknown_player:%:%', v_player_id, v_slot USING ERRCODE = '22023';
    END IF;

    v_seen_slots := array_append(v_seen_slots, v_slot);
    v_seen_players := array_append(v_seen_players, v_player_id);
    v_total := v_total + v_value;
  END LOOP;

  IF array_length(v_seen_slots, 1) <> 5 THEN
    RAISE EXCEPTION 'invalid_lineup' USING ERRCODE = '22023';
  END IF;

  IF v_client IS NOT NULL THEN
    SELECT id, verified_value INTO v_run_id, v_value
    FROM public.user_leaderboard_runs
    WHERE user_id = v_uid AND client_run_id = v_client;
    IF FOUND THEN
      SELECT verified_best INTO v_prev_best
      FROM public.user_leaderboard_pb WHERE user_id = v_uid;
      RETURN jsonb_build_object(
        'ok', true,
        'verified_value', v_value,
        'is_new_best', false,
        'run_id', v_run_id,
        'verified_best', coalesce(v_prev_best, 0)
      );
    END IF;
  END IF;

  INSERT INTO public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id, achieved_at)
  VALUES (v_uid, v_total, p_lineup, v_client, v_achieved_at)
  RETURNING id INTO v_run_id;

  SELECT verified_best INTO v_prev_best
  FROM public.user_leaderboard_pb
  WHERE user_id = v_uid;

  IF v_prev_best IS NULL OR v_total > v_prev_best THEN
    v_is_new_best := true;
    INSERT INTO public.user_leaderboard_pb (user_id, verified_best, best_run_id, achieved_at, updated_at)
    VALUES (v_uid, v_total, v_run_id, v_achieved_at, v_achieved_at)
    ON CONFLICT (user_id) DO UPDATE
      SET verified_best = EXCLUDED.verified_best,
          best_run_id = EXCLUDED.best_run_id,
          achieved_at = EXCLUDED.achieved_at,
          updated_at = EXCLUDED.updated_at;
  END IF;

  -- Link open/abandoned session so trivia_issue + Bank path see a completed run.
  IF v_client ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_session := v_client::uuid;
    UPDATE public.classic_run_sessions s
    SET status = 'completed',
        completed_at = coalesce(s.completed_at, v_achieved_at),
        verified_value = v_total,
        leaderboard_run_id = coalesce(s.leaderboard_run_id, v_run_id),
        spin_team = NULL,
        spin_era = NULL
    WHERE s.id = v_session
      AND s.user_id = v_uid
      AND s.leaderboard_run_id IS NULL
      AND s.status IS DISTINCT FROM 'completed';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'verified_value', v_total,
    'is_new_best', v_is_new_best,
    'run_id', v_run_id,
    'verified_best', CASE
      WHEN v_is_new_best THEN v_total
      ELSE coalesce(v_prev_best, 0)
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_classic_leaderboard_lineup(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_classic_leaderboard_lineup(jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.trivia_issue(p_session_id uuid, p_difficulty text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_diff text := lower(trim(coalesce(p_difficulty, '')));
  s public.classic_run_sessions%ROWTYPE;
  q public.trivia_questions%ROWTYPE;
  v_id uuid;
  v_shuffled jsonb;
  v_run_value bigint;
  v_run_id uuid;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  IF v_diff NOT IN ('easy','medium','hard') THEN RAISE EXCEPTION 'invalid_difficulty' USING ERRCODE = '22023'; END IF;

  SELECT * INTO s FROM public.classic_run_sessions
  WHERE id = p_session_id AND user_id = v_uid FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'run_session_required' USING ERRCODE = 'P0001'; END IF;

  v_run_id := s.leaderboard_run_id;
  v_run_value := coalesce(s.verified_value, 0);

  -- Legacy submit may have recorded the $1B run before the session was linked.
  IF v_run_id IS NULL OR v_run_value < 1000000000 THEN
    SELECT r.id, r.verified_value INTO v_run_id, v_run_value
    FROM public.user_leaderboard_runs r
    WHERE r.user_id = v_uid
      AND r.client_run_id = s.id::text
      AND r.verified_value >= 1000000000
    ORDER BY r.achieved_at DESC
    LIMIT 1;
    IF v_run_id IS NOT NULL THEN
      UPDATE public.classic_run_sessions
      SET status = 'completed',
          completed_at = coalesce(completed_at, now()),
          verified_value = greatest(coalesce(verified_value, 0), v_run_value),
          leaderboard_run_id = coalesce(leaderboard_run_id, v_run_id),
          spin_team = NULL,
          spin_era = NULL
      WHERE id = s.id;
      SELECT * INTO s FROM public.classic_run_sessions WHERE id = p_session_id;
      v_run_value := coalesce(s.verified_value, v_run_value);
    END IF;
  END IF;

  IF coalesce(s.leaderboard_run_id, v_run_id) IS NULL OR coalesce(v_run_value, 0) < 1000000000 THEN
    RAISE EXCEPTION 'run_not_eligible' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.trivia_challenges
    WHERE user_id = v_uid AND session_id = s.id AND difficulty = v_diff
  ) THEN
    RAISE EXCEPTION 'trivia_attempt_used' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bank_ledger
    WHERE user_id = v_uid AND kind = 'trivia_bonus'
      AND source_ref = 'trivia:' || s.id::text || ':' || v_diff
  ) THEN
    RAISE EXCEPTION 'already_paid' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO q FROM public.trivia_questions
  WHERE difficulty = v_diff
  ORDER BY random() LIMIT 1;
  IF q.id IS NULL THEN RAISE EXCEPTION 'no_questions' USING ERRCODE = 'P0001'; END IF;

  v_shuffled := public._trivia_shuffle_choices(q.choices, q.correct_index);

  INSERT INTO public.trivia_challenges (
    user_id, question_id, difficulty, session_id, client_run_id, correct_index, expires_at, status
  ) VALUES (
    v_uid, q.id, v_diff, s.id, s.id::text,
    (v_shuffled ->> 'correct_index')::smallint,
    now() + interval '90 seconds',
    'open'
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'challenge_id', v_id,
    'question_id', q.id,
    'difficulty', v_diff,
    'prompt', q.prompt,
    'choices', v_shuffled -> 'choices',
    'expires_at', now() + interval '90 seconds',
    'session_id', s.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.trivia_issue(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_issue(uuid, text) TO authenticated;
