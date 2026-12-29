-- 1B Trivia full clears pay Bank money instead of coins.
-- Rookie $1,000,000 · All-Star $5,000,000 · Hall of Fame $10,000,000.
-- One full Bank prize per difficulty per UTC day. Replays pay XP only.
-- Continues still cost coins. Safe to re-run.

DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'bank_ledger_kind_check';

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.bank_ledger
    UNION
    SELECT m[1] FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m
    UNION
    SELECT unnest(regexp_split_to_array(
      trim(both '{}' from (regexp_match(coalesce(def, ''), '\{([a-z0-9_,]+)\}'))[1]),
      ','
    ))
    WHERE def IS NOT NULL AND def ~ '\{[a-z0-9_,]+\}'
    UNION
    SELECT unnest(ARRAY['trivia_run'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.bank_ledger DROP CONSTRAINT IF EXISTS bank_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

CREATE OR REPLACE FUNCTION public.trivia_run_answer(p_run_id uuid, p_choice_index integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_run public.trivia_run_sessions%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_grace interval;
  v_timeout boolean;
  v_correct boolean;
  v_correct_index smallint;
  v_max_cont integer;
  v_full boolean;
  v_bank bigint := 0;
  v_xp integer := 0;
  v_xp_granted integer := 0;
  v_balance bigint;
  v_ref text;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO v_run FROM public.trivia_run_sessions
  WHERE id = p_run_id AND user_id = v_uid FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'run_not_found' USING ERRCODE = 'P0001'; END IF;
  IF v_run.status IS DISTINCT FROM 'open' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_open') || public._trivia_run_public(v_run);
  END IF;
  IF p_choice_index IS NULL OR p_choice_index < -1 OR p_choice_index > 3 THEN
    RAISE EXCEPTION 'invalid_choice' USING ERRCODE = '22023';
  END IF;

  v_cfg := public._game_feature_config();
  v_grace := make_interval(secs => public._cfg_int(v_cfg.trivia_run, ARRAY['answer_grace_ms'], 1500) / 1000.0);
  v_max_cont := public._cfg_int(v_cfg.trivia_run, ARRAY['continues_max'], 2);
  v_correct_index := v_run.current_correct_index;
  v_timeout := p_choice_index = -1
    OR (v_run.current_expires_at IS NOT NULL AND now() > v_run.current_expires_at + v_grace);
  v_correct := NOT v_timeout AND p_choice_index = v_correct_index;

  IF NOT v_correct THEN
    UPDATE public.trivia_run_sessions
    SET status = CASE WHEN v_run.continues_used >= v_max_cont THEN 'failed' ELSE 'awaiting_continue' END,
        completed_at = CASE WHEN v_run.continues_used >= v_max_cont THEN now() ELSE NULL END,
        last_correct_index = v_correct_index,
        current_question_id = NULL, current_prompt = NULL, current_choices = NULL,
        current_correct_index = NULL, current_expires_at = NULL,
        updated_at = now()
    WHERE id = v_run.id RETURNING * INTO v_run;
    RETURN jsonb_build_object(
      'ok', true, 'correct', false,
      'reason', CASE WHEN v_timeout THEN 'timeout' ELSE 'wrong' END,
      'correct_index', v_correct_index,
      'failed', v_run.status = 'failed',
      'awaiting_continue', v_run.status = 'awaiting_continue'
    ) || public._trivia_run_public(v_run);
  END IF;

  UPDATE public.trivia_run_sessions
  SET step = v_run.step + 1,
      correct_count = v_run.correct_count + 1,
      ladder_cents = (v_run.step + 1)::bigint * 100000000,
      updated_at = now()
  WHERE id = v_run.id
  RETURNING * INTO v_run;
  PERFORM public._daily_note_trivia(v_uid, 0, 1);

  IF v_run.step >= 10 THEN
    v_full := public._trivia_run_full_left(v_uid, v_run.difficulty) > 0;
    v_bank := CASE v_run.difficulty
      WHEN 'rookie' THEN 1000000
      WHEN 'all_star' THEN 5000000
      WHEN 'hall_of_fame' THEN 10000000
      ELSE 0
    END;
    v_xp := public._cfg_int(v_cfg.trivia_run, ARRAY['xp', v_run.difficulty], 0);
    IF NOT v_full THEN
      v_bank := 0;
      v_xp := (v_xp * public._cfg_int(v_cfg.trivia_run, ARRAY['replay_xp_percent'], 25)) / 100;
    END IF;
    v_ref := 'trivia_run:' || v_run.id::text;
    IF v_bank > 0 THEN
      IF NOT public.bank_post(
        v_uid, v_bank, 'trivia_run', v_ref,
        jsonb_build_object('difficulty', v_run.difficulty, 'reward_kind', 'full')
      ) THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.bank_ledger
          WHERE user_id = v_uid AND source_ref = v_ref AND kind = 'trivia_run'
        ) THEN
          v_bank := 0;
        END IF;
      END IF;
    END IF;
    v_xp_granted := public._xp_grant(v_uid, v_xp, 'trivia_run', v_ref);

    UPDATE public.trivia_run_sessions
    SET status = 'completed',
        reward_kind = CASE WHEN v_full THEN 'full' ELSE 'replay' END,
        coins_paid = 0,
        xp_awarded = v_xp_granted,
        completed_at = now(),
        updated_at = now(),
        current_question_id = NULL, current_prompt = NULL, current_choices = NULL,
        current_correct_index = NULL, current_expires_at = NULL
    WHERE id = v_run.id
    RETURNING * INTO v_run;

    PERFORM public._daily_note_trivia(v_uid, 1, 0);

    SELECT coalesce(a.balance, 0) INTO v_balance FROM public.bank_accounts a WHERE a.user_id = v_uid;
    RETURN jsonb_build_object(
      'ok', true, 'correct', true, 'completed', true,
      'correct_index', v_correct_index,
      'coins_awarded', 0,
      'bank_awarded', v_bank,
      'xp_granted', v_xp_granted,
      'xp_ref', v_ref,
      'bank_balance', coalesce(v_balance, 0)
    ) || public._trivia_run_public(v_run);
  END IF;

  v_run := public._trivia_run_issue_question(v_run);
  RETURN jsonb_build_object('ok', true, 'correct', true, 'correct_index', v_correct_index)
    || public._trivia_run_public(v_run);
END;
$$;
REVOKE ALL ON FUNCTION public.trivia_run_answer(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_run_answer(uuid, integer) TO authenticated;
