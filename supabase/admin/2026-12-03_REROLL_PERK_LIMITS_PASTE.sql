-- =============================================================================
-- Classic reroll / perk limit update (paste into Supabase SQL editor)
-- =============================================================================
-- Client rules (already shipping):
--   • 1 free Team + 1 free Era per player per run
--   • 4 shared paid/ad rerolls (Team/Era mixable) → max 6 rerolls
--   • Perks (Double Draft, X-Ray, Player Swap): 1 each / run, independent of rerolls
-- =============================================================================

ALTER TABLE public.classic_run_sessions
  DROP CONSTRAINT IF EXISTS classic_run_sessions_boosts_used_check;

ALTER TABLE public.classic_run_sessions
  ADD CONSTRAINT classic_run_sessions_boosts_used_check
  CHECK (boosts_used >= 0 AND boosts_used <= 6);

CREATE OR REPLACE FUNCTION public.classic_boost_reroll(p_session uuid, p_kind text, p_action_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  s public.classic_run_sessions%ROWTYPE;
  v_kind text := lower(trim(coalesce(p_kind, '')));
  v_action text := trim(coalesce(p_action_id, ''));
  v_free boolean := false;
  v_ref text;
  v_balance bigint;
  v_prev jsonb;
  v_picked text[];
  v_open text[];
  v_lock_team text;
  v_lock_era text;
  v_team text;
  v_era text;
  v_xray boolean;
  v_paid_used integer;
BEGIN
  IF length(v_action) < 8 OR length(v_action) > 80 THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;
  s := public._classic_session_get(p_session, false);
  SELECT result INTO v_prev FROM public.classic_run_actions WHERE session_id = s.id AND action_id = v_action;
  IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;

  IF v_kind NOT IN ('reroll_team', 'reroll_era') THEN
    RAISE EXCEPTION 'invalid_boost' USING ERRCODE = '22023';
  END IF;
  IF s.boosts_used >= 6 THEN
    RAISE EXCEPTION 'boost_limit' USING ERRCODE = 'P0001';
  END IF;
  IF s.spin_team IS NULL OR s.spin_era IS NULL THEN
    RAISE EXCEPTION 'no_spin' USING ERRCODE = 'P0001';
  END IF;

  IF v_kind = 'reroll_team' AND s.free_team_left THEN
    v_free := true;
  ELSIF v_kind = 'reroll_era' AND s.free_era_left THEN
    v_free := true;
  END IF;

  IF NOT v_free THEN
    v_paid_used := s.boosts_used
      - (CASE WHEN s.free_team_left THEN 0 ELSE 1 END)
      - (CASE WHEN s.free_era_left THEN 0 ELSE 1 END);
    IF v_paid_used >= 4 THEN
      RAISE EXCEPTION 'boost_limit' USING ERRCODE = 'P0001';
    END IF;
    v_ref := 'reroll:' || s.id::text || ':' || v_action;
    IF NOT public.coin_post(s.user_id, -100, 'spend', v_ref,
         jsonb_build_object('session_id', s.id, 'kind', v_kind, 'action_id', v_action)) THEN
      NULL;
    END IF;
  END IF;

  SELECT coalesce(array_agg(p ->> 'player_id'), ARRAY[]::text[]) INTO v_picked
  FROM jsonb_array_elements(s.picks) p;
  SELECT coalesce(array_agg(slot), ARRAY[]::text[]) INTO v_open
  FROM unnest(ARRAY['PG','SG','SF','PF','C']) slot
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s.picks) p WHERE p ->> 'slot' = slot);

  IF v_kind = 'reroll_team' THEN
    SELECT lower(pool.team_id), pool.era INTO v_team, v_era
    FROM public.franchise_player_pool pool
    WHERE pool.era = s.spin_era
      AND pool.eligible && v_open
      AND NOT (pool.player_id = ANY (v_picked))
      AND lower(pool.team_id) IS DISTINCT FROM lower(s.spin_team)
    GROUP BY lower(pool.team_id), pool.era
    ORDER BY random() LIMIT 1;
  ELSE
    SELECT lower(pool.team_id), pool.era INTO v_team, v_era
    FROM public.franchise_player_pool pool
    WHERE lower(pool.team_id) = lower(s.spin_team)
      AND pool.eligible && v_open
      AND NOT (pool.player_id = ANY (v_picked))
      AND pool.era IS DISTINCT FROM s.spin_era
    GROUP BY lower(pool.team_id), pool.era
    ORDER BY random() LIMIT 1;
  END IF;
  v_lock_team := NULL; v_lock_era := NULL;
  IF false THEN
  SELECT p.team_id, p.era INTO v_team, v_era
  FROM public._classic_pick_fair_pair(v_open, v_picked, v_lock_team, v_lock_era) p;
  END IF;
  IF v_team IS NULL OR v_era IS NULL THEN
    RAISE EXCEPTION 'pool_unavailable' USING ERRCODE = 'P0001';
  END IF;
  IF v_kind = 'reroll_team' AND lower(v_team) = lower(s.spin_team) THEN
    RAISE EXCEPTION 'reroll_unchanged' USING ERRCODE = 'P0001';
  END IF;
  IF v_kind = 'reroll_era' AND v_era = s.spin_era THEN
    RAISE EXCEPTION 'reroll_unchanged' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.classic_run_sessions
  SET boosts_used = boosts_used + 1,
      free_team_left = CASE WHEN v_kind = 'reroll_team' THEN false ELSE free_team_left END,
      free_era_left = CASE WHEN v_kind = 'reroll_era' THEN false ELSE free_era_left END,
      spin_team = v_team,
      spin_era = v_era,
      spin_seq = spin_seq + 1
  WHERE id = s.id RETURNING * INTO s;

  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = s.user_id;
  v_xray := coalesce((s.perks ->> 'xray')::boolean, false);
  v_prev := jsonb_build_object(
    'session_id', s.id,
    'boosts_used', s.boosts_used,
    'free', v_free,
    'spin_team', upper(s.spin_team),
    'spin_era', s.spin_era,
    'spin_seq', s.spin_seq,
    'coins_balance', coalesce(v_balance, 0),
    'picks', public._classic_public_picks(s.picks, v_xray)
  );
  INSERT INTO public.classic_run_actions (session_id, action_id, kind, result)
  VALUES (s.id, v_action, v_kind, v_prev);
  RETURN v_prev;
END;
$$;

-- Perks: one of each per run; do NOT consume / share boosts_used.
CREATE OR REPLACE FUNCTION public.classic_perk_activate(p_session uuid, p_perk text, p_action_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  s public.classic_run_sessions%ROWTYPE;
  v_perk text := lower(trim(coalesce(p_perk, '')));
  v_action text := trim(coalesce(p_action_id, ''));
  v_stock integer := 0;
  v_used_inv boolean := false;
  v_ref text;
  v_balance bigint;
  v_prev jsonb;
BEGIN
  IF length(v_action) < 8 OR length(v_action) > 80 THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;
  s := public._classic_session_get(p_session, false);
  SELECT result INTO v_prev FROM public.classic_run_actions WHERE session_id = s.id AND action_id = v_action;
  IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;

  IF v_perk NOT IN ('double_draft', 'xray', 'player_swap') THEN
    RAISE EXCEPTION 'invalid_perk' USING ERRCODE = '22023';
  END IF;
  IF coalesce(s.perks ->> ('used_' || v_perk), 'false') = 'true' THEN
    RAISE EXCEPTION 'perk_already_used' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.user_perk_inventory (user_id) VALUES (s.user_id) ON CONFLICT DO NOTHING;
  SELECT CASE v_perk WHEN 'double_draft' THEN double_draft WHEN 'xray' THEN xray ELSE player_swap END
  INTO v_stock FROM public.user_perk_inventory WHERE user_id = s.user_id FOR UPDATE;

  IF coalesce(v_stock, 0) > 0 THEN
    IF v_perk = 'double_draft' THEN
      UPDATE public.user_perk_inventory SET double_draft = double_draft - 1, updated_at = now() WHERE user_id = s.user_id;
    ELSIF v_perk = 'xray' THEN
      UPDATE public.user_perk_inventory SET xray = xray - 1, updated_at = now() WHERE user_id = s.user_id;
    ELSE
      UPDATE public.user_perk_inventory SET player_swap = player_swap - 1, updated_at = now() WHERE user_id = s.user_id;
    END IF;
    INSERT INTO public.user_perk_consumptions (user_id, perk, run_ref)
    VALUES (s.user_id, v_perk, s.id::text) ON CONFLICT DO NOTHING;
    v_used_inv := true;
  ELSE
    v_ref := 'perk_activate:' || v_perk || ':' || s.id::text || ':' || v_action;
    IF NOT public.coin_post(s.user_id, -100, 'spend', v_ref,
         jsonb_build_object('session_id', s.id, 'perk', v_perk, 'action_id', v_action)) THEN
      NULL;
    END IF;
  END IF;

  UPDATE public.classic_run_sessions
  SET perks = perks
        || jsonb_build_object('used_' || v_perk, true)
        || CASE
             WHEN v_perk = 'double_draft' THEN jsonb_build_object('double_draft_left', 2)
             WHEN v_perk = 'xray' THEN jsonb_build_object('xray', true)
             WHEN v_perk = 'player_swap' THEN jsonb_build_object('player_swap', true, 'player_swap_left', 1)
             ELSE '{}'::jsonb
           END
  WHERE id = s.id RETURNING * INTO s;

  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = s.user_id;
  v_prev := jsonb_build_object(
    'session_id', s.id,
    'boosts_used', s.boosts_used,
    'used_inventory', v_used_inv,
    'perks', jsonb_build_object(
      'xray', coalesce((s.perks ->> 'xray')::boolean, false),
      'double_draft_left', coalesce((s.perks ->> 'double_draft_left')::int, 0),
      'player_swap_left', coalesce((s.perks ->> 'player_swap_left')::int, 0)
    ),
    'coins_balance', coalesce(v_balance, 0),
    'inventory', public.perk_inventory_get(),
    'picks', public._classic_public_picks(s.picks, coalesce((s.perks ->> 'xray')::boolean, false))
  );
  INSERT INTO public.classic_run_actions (session_id, action_id, kind, result)
  VALUES (s.id, v_action, 'perk_' || v_perk, v_prev);
  RETURN v_prev;
END;
$$;
