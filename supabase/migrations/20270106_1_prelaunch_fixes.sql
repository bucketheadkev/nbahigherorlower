-- Pre-launch: $49.99 pack grants 30,000 coins, account deletion removes remaining
-- owned rows, and Trivia overview reports Bank prizes. Safe to re-run.
-- Product id com.1brun.coins.17000 is unchanged.

BEGIN;

UPDATE public.iap_product_catalog
SET coins = 30000
WHERE product_id = 'com.1brun.coins.17000'
  AND coins IS DISTINCT FROM 30000;

CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
BEGIN
  IF uid IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.rooms r
  SET status = 'abandoned'
  WHERE r.status IN ('waiting', 'playing')
    AND (
      r.host_user_id = uid
      OR EXISTS (
        SELECT 1
        FROM public.room_players rp
        WHERE rp.room_id = r.id
          AND rp.user_id = uid
      )
    );

  DELETE FROM public.h2h_picks pk WHERE pk.user_id = uid;
  DELETE FROM public.match_results mr WHERE mr.user_id = uid;
  DELETE FROM public.room_players rp WHERE rp.user_id = uid;
  DELETE FROM public.rooms r WHERE r.host_user_id = uid;
  DELETE FROM public.h2h_matches m
  WHERE m.p1_user_id = uid OR m.p2_user_id = uid;
  DELETE FROM public.h2h_trivia_matches t
  WHERE t.p1_user_id = uid OR t.p2_user_id = uid;
  DELETE FROM public.franchise_cycles c WHERE c.user_id = uid;
  DELETE FROM public.tycoon_purchases p WHERE p.user_id = uid;
  DELETE FROM public.pro_welcome_claims w WHERE w.user_id = uid;

  DELETE FROM auth.users u WHERE u.id = uid;

  RETURN pg_catalog.jsonb_build_object('ok', true, 'deleted', true);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_my_data() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_my_data() FROM anon;
REVOKE ALL ON FUNCTION public.delete_my_data() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_data() TO authenticated;

CREATE OR REPLACE FUNCTION public.trivia_run_overview()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET row_security TO 'off'
AS $function$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_cfg public.game_feature_config%ROWTYPE;
  v_today_start timestamptz := public._utc_day_start(public._daily_utc_today());
  v_diffs jsonb := '{}'::jsonb;
  v_diff text;
  v_active public.trivia_run_sessions%ROWTYPE;
  v_runs_today integer;
  v_balance bigint;
  v_clears integer;
  v_best integer;
  v_bank bigint;
BEGIN
  v_cfg := public._game_feature_config();
  FOREACH v_diff IN ARRAY ARRAY['rookie', 'all_star', 'hall_of_fame'] LOOP
    SELECT count(*) FILTER (WHERE status = 'completed' AND completed_at >= v_today_start)::integer,
           coalesce(max(step), 0)::integer
    INTO v_clears, v_best
    FROM public.trivia_run_sessions
    WHERE user_id = v_uid AND difficulty = v_diff;
    v_bank := CASE v_diff
      WHEN 'rookie' THEN 250000
      WHEN 'all_star' THEN 500000
      WHEN 'hall_of_fame' THEN 1000000
      ELSE 0
    END;
    v_diffs := v_diffs || jsonb_build_object(v_diff, jsonb_build_object(
      'reward_coins', 0,
      'reward_bank', v_bank,
      'reward_xp', public._cfg_int(v_cfg.trivia_run, ARRAY['xp', v_diff], 0),
      'replay_xp', (public._cfg_int(v_cfg.trivia_run, ARRAY['xp', v_diff], 0)
        * public._cfg_int(v_cfg.trivia_run, ARRAY['replay_xp_percent'], 25)) / 100,
      'full_reward_available', public._trivia_run_full_left(v_uid, v_diff) > 0,
      'clears_today', v_clears,
      'best_step', v_best,
      'timer_seconds', public._trivia_run_timer(v_diff)
    ));
  END LOOP;

  SELECT count(*)::integer INTO v_runs_today
  FROM public.trivia_run_sessions
  WHERE user_id = v_uid AND created_at >= v_today_start;

  SELECT * INTO v_active FROM public.trivia_run_sessions
  WHERE user_id = v_uid AND status IN ('open', 'awaiting_continue')
  ORDER BY created_at DESC LIMIT 1;

  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = v_uid;

  RETURN jsonb_build_object(
    'difficulties', v_diffs,
    'runs_today', v_runs_today,
    'daily_start_cap', public._cfg_int(v_cfg.trivia_run, ARRAY['daily_start_cap'], 30),
    'continues_max', public._cfg_int(v_cfg.trivia_run, ARRAY['continues_max'], 2),
    'continue_coin_cost', public._cfg_int(v_cfg.trivia_run, ARRAY['continue_coin_cost'], 100),
    'coin_balance', coalesce(v_balance, 0),
    'active_run', CASE WHEN v_active.id IS NULL THEN NULL ELSE public._trivia_run_public(v_active) END,
    'resets_at', public._utc_day_start(public._daily_utc_today() + 1),
    'server_now', now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.trivia_run_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trivia_run_overview() TO authenticated;

UPDATE public.game_feature_config
SET trivia_run = trivia_run || '{
      "xp": {"rookie": 100, "all_star": 150, "hall_of_fame": 200},
      "rewards": {"rookie": 0, "all_star": 0, "hall_of_fame": 0},
      "full_rewards_per_day": 1000
    }'::jsonb,
    updated_at = now()
WHERE id = 'default';

COMMIT;
