-- Launch economy: Franchise entry 25 and restored coin payouts, restored level coins,
-- Rivals jackpots 1,000 and 500 at the same odds. Bank level rewards, placement Bank/XP,
-- Classic, dailies, Pro and Bank milestones stay as they are. Safe to re-run.
-- Open Franchise runs that have not finished pick up the new coin payouts.
-- Finished unclaimed Franchise rewards stay as they were snapshotted.
-- Settled Rivals prizes stay as they were rolled. Unsettled days follow the new coin amounts.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.fran_config') IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.fran_config
  SET config = config
    || '{"entry_coins":25}'::jsonb
    || jsonb_build_object(
      'rewards', jsonb_build_object(
        'miss', (config->'rewards'->'miss') || '{"coins":0}'::jsonb,
        'playin', (config->'rewards'->'playin') || '{"coins":5}'::jsonb,
        'r1', (config->'rewards'->'r1') || '{"coins":10}'::jsonb,
        'r2', (config->'rewards'->'r2') || '{"coins":15}'::jsonb,
        'cf', (config->'rewards'->'cf') || '{"coins":25}'::jsonb,
        'finals', (config->'rewards'->'finals') || '{"coins":50}'::jsonb,
        'champion', (config->'rewards'->'champion') || '{"coins":100}'::jsonb
      )
    ),
    updated_at = now()
  WHERE id;

  UPDATE public.fran_runs r
  SET config = r.config
    || '{"entry_coins":25}'::jsonb
    || jsonb_build_object('rewards', (SELECT config->'rewards' FROM public.fran_config LIMIT 1)),
    updated_at = now()
  WHERE r.status IN ('setup', 'draft', 'playing');
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.progression_level_reward(integer)') IS NULL THEN
    RETURN;
  END IF;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.progression_level_reward(p_level integer)
    RETURNS TABLE (coins bigint, bank bigint, icon text)
    LANGUAGE sql
    IMMUTABLE
    AS $body$
      SELECT c.coins, c.bank, c.icon
      FROM (VALUES
        (3, 5::bigint, 0::bigint, NULL::text),
        (5, 0, 1000000, NULL),
        (7, 10, 0, NULL),
        (10, 10, 0, NULL),
        (15, 0, 2000000, NULL),
        (20, 10, 0, NULL),
        (25, 5, 0, NULL),
        (30, 0, 3000000, NULL),
        (35, 10, 0, NULL),
        (40, 10, 0, NULL),
        (45, 0, 5000000, NULL),
        (50, 400, 0, NULL)
      ) AS c(level, coins, bank, icon)
      WHERE c.level = p_level;
    $body$;
  $fn$;
END $$;

DO $$
BEGIN
  IF to_regclass('public.rivals_config') IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.rivals_config
  SET config = jsonb_set(
        jsonb_set(
          jsonb_set(config, '{rewards,0,coins,amount}', '1000'::jsonb),
          '{rewards,1,coins,amount}', '1000'::jsonb
        ),
        '{rewards,2,coins,amount}', '500'::jsonb
      );

  UPDATE public.rivals_days d
  SET config = jsonb_set(
        jsonb_set(
          jsonb_set(d.config, '{rewards,0,coins,amount}', '1000'::jsonb),
          '{rewards,1,coins,amount}', '1000'::jsonb
        ),
        '{rewards,2,coins,amount}', '500'::jsonb
      )
  WHERE d.settled_at IS NULL
    AND d.config ? 'rewards';
END $$;

DO $$
BEGIN
  IF to_regprocedure('public._progression_snapshot(uuid)') IS NULL
     OR to_regprocedure('public.progression_level_reward(integer)') IS NULL THEN
    RETURN;
  END IF;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public._progression_snapshot(p_uid uuid)
    RETURNS jsonb
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = public
    SET row_security = off
    AS $body$
    DECLARE
      v_state public.progression_state%ROWTYPE;
      v_total bigint := public.xp_total_for(p_uid);
      v_level integer := public.xp_level_for(v_total);
      v_peak bigint := public.bank_peak(p_uid);
      v_balance bigint := coalesce((SELECT balance FROM public.bank_accounts WHERE user_id = p_uid), 0);
      v_coins bigint := coalesce((SELECT balance FROM public.coin_accounts WHERE user_id = p_uid), 0);
      v_steps integer := least(4, floor(v_peak::numeric / 250000000)::integer);
      v_claimed text[];
      v_claimable text[];
      v_icons text[];
      v_icon text;
    BEGIN
      SELECT * INTO v_state FROM public.progression_state WHERE user_id = p_uid;
      SELECT coalesce(array_agg(reward_key ORDER BY claimed_at, reward_key), ARRAY[]::text[])
        INTO v_claimed FROM public.progression_claims WHERE user_id = p_uid;

      SELECT coalesce(array_agg(k ORDER BY ord), ARRAY[]::text[]) INTO v_claimable
      FROM (
        SELECT 'level:' || l AS k, l AS ord
        FROM unnest(ARRAY[3, 5, 7, 10, 15, 20, 25, 30, 35, 40, 45, 50]) AS l
        WHERE l <= v_level
          AND EXISTS (
            SELECT 1 FROM public.progression_level_reward(l) r
            WHERE coalesce(r.coins, 0) > 0 OR coalesce(r.bank, 0) > 0
          )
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
      SELECT coalesce(v_icons, ARRAY['chrome']) || coalesce(array_agg(avatar ORDER BY granted_at), ARRAY[]::text[])
        INTO v_icons FROM public.avatar_grants WHERE user_id = p_uid;

      v_icon := coalesce(v_state.profile_icon, 'chrome');
      IF NOT public._avatar_owned(p_uid, v_icon) AND v_icon NOT IN ('gold', 'emerald', 'inferno', 'diamond', 'crown') THEN
        v_icon := 'chrome';
      END IF;
      IF v_icon IN ('gold', 'emerald', 'inferno', 'diamond', 'crown') THEN
        v_icon := 'chrome';
      END IF;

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
        'profile_icon', v_icon
      );
    END;
    $body$;
  $fn$;
END $$;

COMMIT;
