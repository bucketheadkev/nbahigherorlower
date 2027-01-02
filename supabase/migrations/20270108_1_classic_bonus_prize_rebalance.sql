-- Classic $1B+ Half-Court Bonus Shot prize rebalance.
-- Easy $1M / Medium $5M / Hard $10M Bank Money.
-- Daily Shot ladder, charge times, and retry cost are unchanged.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public._classic_bonus_prize(p_difficulty text)
RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE lower(coalesce(p_difficulty, 'easy'))
    WHEN 'medium' THEN 5000000
    WHEN 'hard' THEN 10000000
    ELSE 1000000
  END;
$$;

REVOKE ALL ON FUNCTION public._classic_bonus_prize(text) FROM PUBLIC, anon, authenticated;

-- Unresolved issued shots must pay the new amounts so display and payout stay aligned.
UPDATE public.classic_bonus_shots
SET prize_amount = public._classic_bonus_prize(difficulty)
WHERE status = 'issued'
  AND coalesce(bank_posted, false) = false
  AND prize_amount IS DISTINCT FROM public._classic_bonus_prize(difficulty);

-- Skip-without-begin still records Easy's prize even though skip pays 0.
CREATE OR REPLACE FUNCTION public.classic_bonus_shot_skip(p_session_id uuid)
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
BEGIN
  PERFORM public._user_xact_lock(uid);
  run := public._classic_bonus_require_run(uid, p_session_id);
  SELECT * INTO shot FROM public.classic_bonus_shots
  WHERE user_id = uid AND session_id = run.id FOR UPDATE;
  IF shot.id IS NULL THEN
    INSERT INTO public.classic_bonus_shots (
      user_id, session_id, leaderboard_run_id, difficulty, charge_ms, prize_amount,
      rollover_amount, verified_value, status, expires_at, phase_rad
    ) VALUES (
      uid, run.id, run.leaderboard_run_id, 'easy', 1100, public._classic_bonus_prize('easy'),
      greatest(0, coalesce(run.verified_value, 0) - 1000000000),
      coalesce(run.verified_value, 0), 'skipped', now() + interval '180 seconds', 0
    ) RETURNING * INTO shot;
    RETURN public._classic_bonus_state_payload(shot);
  END IF;
  IF shot.status = 'resolved' THEN
    RETURN public._classic_bonus_state_payload(shot);
  END IF;
  IF shot.armed_at IS NOT NULL AND shot.status = 'issued' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_armed');
  END IF;
  UPDATE public.classic_bonus_shots SET status = 'skipped' WHERE id = shot.id RETURNING * INTO shot;
  RETURN public._classic_bonus_state_payload(shot);
END;
$$;

REVOKE ALL ON FUNCTION public.classic_bonus_shot_skip(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classic_bonus_shot_skip(uuid) TO authenticated;
