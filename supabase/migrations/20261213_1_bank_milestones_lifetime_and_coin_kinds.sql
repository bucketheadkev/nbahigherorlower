-- Bank milestones: lifetime $250M / $500M / $750M / $1B only (bank:1..4).
-- Crossing further billions must never re-arm coin rewards. Peak-based (spending never resets).
-- Also restore coin_ledger_kind_check kinds required by classic_run_submit and existing flows.
-- Does not change reward amounts or claw back prior claims.
-- Safe to re-run. Staging-first; do not apply to production without explicit ops approval.

-- ── coin_ledger kinds (merge; never collapse) ────────────────────────────────
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'coin_ledger_kind_check';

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
    SELECT unnest(ARRAY[
      'admin_adjustment',
      'iap_grant',
      'iap_refund',
      'iap_purchase',
      'welcome',
      'run_award',
      'spend',
      'trivia_run',
      'daily_login',
      'daily_challenge',
      'daily_trivia',
      'level_reward',
      'bank_milestone',
      'h2h_entry',
      'h2h_payout',
      'h2h_refund'
    ])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ── Lifetime Bank milestones (bank:1..4 only) ────────────────────────────────

CREATE OR REPLACE FUNCTION public._progression_snapshot(p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_state public.progression_state%ROWTYPE;
  v_total bigint := public.xp_total_for(p_uid);
  v_level integer := public.xp_level_for(v_total);
  v_peak bigint := public.bank_peak(p_uid);
  v_balance bigint := coalesce((SELECT balance FROM public.bank_accounts WHERE user_id = p_uid), 0);
  v_coins bigint := coalesce((SELECT balance FROM public.coin_accounts WHERE user_id = p_uid), 0);
  -- Lifetime cap: four $250M steps → $1B. Extra billions never add claimable keys.
  v_steps integer := least(4, floor(v_peak::numeric / 250000000)::integer);
  v_claimed text[];
  v_claimable text[];
  v_icons text[];
BEGIN
  SELECT * INTO v_state FROM public.progression_state WHERE user_id = p_uid;
  SELECT coalesce(array_agg(reward_key ORDER BY claimed_at, reward_key), ARRAY[]::text[])
    INTO v_claimed FROM public.progression_claims WHERE user_id = p_uid;

  SELECT coalesce(array_agg(k ORDER BY ord), ARRAY[]::text[]) INTO v_claimable
  FROM (
    SELECT 'level:' || l AS k, l AS ord
    FROM unnest(ARRAY[3, 5, 7, 10, 15, 20, 25, 30, 35, 40, 45, 50]) AS l
    WHERE l <= v_level
    UNION ALL
    SELECT 'bank:' || n, 100000 + n
    FROM generate_series(
      coalesce(v_state.bank_ms_baseline, 0) + 1,
      greatest(v_steps, 0)
    ) AS n
    WHERE n <= 4
  ) c
  WHERE NOT (c.k = ANY (v_claimed))
  LIMIT 200;

  SELECT ARRAY['chrome'] || coalesce(array_agg(icon ORDER BY claimed_at), ARRAY[]::text[])
    INTO v_icons FROM public.progression_claims WHERE user_id = p_uid AND icon IS NOT NULL;

  RETURN jsonb_build_object(
    'total_xp', v_total,
    'level', v_level,
    'bank_balance', v_balance,
    'bank_peak', v_peak,
    'bank_baseline', coalesce(v_state.bank_ms_baseline, 0),
    'coin_balance', v_coins,
    'claimed', to_jsonb(v_claimed),
    'claimable', to_jsonb(v_claimable),
    'unlocked_icons', to_jsonb(v_icons),
    'profile_icon', coalesce(v_state.profile_icon, 'chrome')
  );
END;
$$;

REVOKE ALL ON FUNCTION public._progression_snapshot(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_progression_reward(p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._progression_require_user();
  v_state public.progression_state%ROWTYPE;
  v_key text := lower(trim(coalesce(p_key, '')));
  v_m text[];
  v_n integer;
  v_coins bigint := 0;
  v_bank bigint := 0;
  v_icon text;
  v_rows integer;
  v_cycle integer;
  v_step integer;
BEGIN
  INSERT INTO public.progression_state (user_id) VALUES (v_uid) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_state FROM public.progression_state WHERE user_id = v_uid FOR UPDATE;

  v_m := regexp_match(v_key, '^(level|bank):([0-9]{1,6})$');
  IF v_m IS NULL THEN
    RAISE EXCEPTION 'invalid_reward' USING ERRCODE = '22023';
  END IF;
  v_n := v_m[2]::integer;

  IF EXISTS (SELECT 1 FROM public.progression_claims WHERE user_id = v_uid AND reward_key = v_key) THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'key', v_key)
      || jsonb_build_object('state', public._progression_snapshot(v_uid));
  END IF;

  IF v_m[1] = 'level' THEN
    SELECT r.coins, r.bank, r.icon INTO v_coins, v_bank, v_icon FROM public.progression_level_reward(v_n) r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_reward' USING ERRCODE = '22023';
    END IF;
    IF public.xp_level_for(public.xp_total_for(v_uid)) < v_n THEN
      RAISE EXCEPTION 'reward_locked' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    -- Lifetime Bank milestones only: bank:1..4 ($250M / $500M / $750M / $1B).
    IF v_n < 1 OR v_n > 4 THEN
      RAISE EXCEPTION 'invalid_reward' USING ERRCODE = '22023';
    END IF;
    IF v_n <= v_state.bank_ms_baseline OR public.bank_peak(v_uid) < v_n::bigint * 250000000 THEN
      RAISE EXCEPTION 'reward_locked' USING ERRCODE = 'P0001';
    END IF;
    v_coins := public.progression_bank_step_coins(v_n);
  END IF;

  INSERT INTO public.progression_claims (user_id, reward_key, coins, bank, icon)
  VALUES (v_uid, v_key, v_coins, v_bank, v_icon)
  ON CONFLICT (user_id, reward_key) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'key', v_key)
      || jsonb_build_object('state', public._progression_snapshot(v_uid));
  END IF;

  IF v_coins > 0 THEN
    PERFORM public.coin_post(v_uid, v_coins,
      CASE WHEN v_m[1] = 'level' THEN 'level_reward' ELSE 'bank_milestone' END,
      v_key, jsonb_build_object('reward', v_key));
  END IF;
  IF v_bank > 0 THEN
    PERFORM public.bank_post(v_uid, v_bank, 'level_reward', v_key, jsonb_build_object('reward', v_key));
  END IF;

  v_cycle := CASE WHEN v_m[1] = 'bank' THEN ((v_n - 1) / 4) + 1 ELSE NULL END;
  v_step := CASE WHEN v_m[1] = 'bank' THEN ((v_n - 1) % 4) + 1 ELSE NULL END;

  RETURN jsonb_build_object(
    'ok', true,
    'already', false,
    'key', v_key,
    'coins', v_coins,
    'bank', v_bank,
    'icon', v_icon,
    'cycle', v_cycle,
    'step', v_step,
    'wall_of_fame', coalesce(v_step = 4 AND EXISTS (SELECT 1 FROM public.wall_of_fame WHERE user_id = v_uid), false),
    'state', public._progression_snapshot(v_uid)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_progression_reward(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_progression_reward(text) TO authenticated;

COMMENT ON FUNCTION public.claim_progression_reward(text) IS
  'Claim one level or Bank milestone reward. Bank milestones are lifetime bank:1..4 only.';
