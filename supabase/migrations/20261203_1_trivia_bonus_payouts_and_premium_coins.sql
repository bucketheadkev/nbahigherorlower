-- Trivia Bank Cash payouts after a $1B Classic run + Starter Bundle coin grant.
-- Safe to re-run. Does not touch Classic Run / 1v1 gameplay.

BEGIN;

-- Post-$1B trivia (signed-in): Easy $1M · Medium $5M · Hard $25M
CREATE OR REPLACE FUNCTION public.trivia_answer(p_challenge_id uuid, p_choice_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  c public.trivia_challenges%ROWTYPE;
  v_amount bigint;
  v_correct boolean;
  v_ref text;
  v_today integer;
  v_balance bigint;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO c FROM public.trivia_challenges
  WHERE id = p_challenge_id AND user_id = v_uid FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'challenge_not_found' USING ERRCODE = 'P0001'; END IF;

  IF c.status IS DISTINCT FROM 'open' OR c.answered_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_answered', 'correct', c.correct, 'paid', 0);
  END IF;

  IF c.expires_at < now() THEN
    UPDATE public.trivia_challenges
    SET answered_at = now(), choice_index = p_choice_index, correct = false, status = 'expired'
    WHERE id = c.id;
    RETURN jsonb_build_object('ok', false, 'reason', 'expired', 'correct', false, 'paid', 0);
  END IF;

  IF p_choice_index IS NULL OR p_choice_index < 0 OR p_choice_index > 3 THEN
    RAISE EXCEPTION 'invalid_choice' USING ERRCODE = '22023';
  END IF;

  v_correct := (p_choice_index = c.correct_index);
  UPDATE public.trivia_challenges
  SET answered_at = now(),
      choice_index = p_choice_index,
      correct = v_correct,
      status = CASE WHEN v_correct THEN 'correct' ELSE 'incorrect' END
  WHERE id = c.id;

  IF NOT v_correct THEN
    RETURN jsonb_build_object('ok', true, 'correct', false, 'paid', 0);
  END IF;

  v_amount := CASE c.difficulty
    WHEN 'easy' THEN 1000000
    WHEN 'medium' THEN 5000000
    WHEN 'hard' THEN 25000000
    ELSE NULL END;

  SELECT count(*)::integer INTO v_today FROM public.bank_ledger
  WHERE user_id = v_uid AND kind = 'trivia_bonus'
    AND created_at >= date_trunc('day', now() AT TIME ZONE 'utc');
  IF v_today >= 12 THEN
    RAISE EXCEPTION 'trivia_daily_cap' USING ERRCODE = 'P0001';
  END IF;

  v_ref := 'trivia:' || c.session_id::text || ':' || c.difficulty;
  PERFORM public.bank_post(
    v_uid, v_amount, 'trivia_bonus', v_ref,
    jsonb_build_object('difficulty', c.difficulty, 'challenge_id', c.id, 'question_id', c.question_id, 'session_id', c.session_id)
  );

  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.bank_accounts a WHERE a.user_id = v_uid;
  RETURN jsonb_build_object('ok', true, 'correct', true, 'paid', v_amount, 'bank_balance', coalesce(v_balance, 0));
END;
$function$;

REVOKE ALL ON FUNCTION public.trivia_answer(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_answer(uuid, integer) TO authenticated;

-- Starter Bundle / Premium IAP: grant 1,000 coins on verified purchase (was 500).
UPDATE public.iap_product_catalog
SET coins = 1000
WHERE product_id = 'com.1brun.premium';

COMMIT;
