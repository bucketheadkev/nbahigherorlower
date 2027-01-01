-- Game-wide economy, private 1v1 XP, Franchise entry, Rivals prizes and Bounty window.
-- Safe to re-run. Does not change purchases, Pro welcome coins, Pro daily coins, refunds or balances.

BEGIN;

-- Franchise: 50 coins to start a new run. Resume still returns the open run before any charge.
UPDATE public.fran_config
SET config = config
  || jsonb_build_object('entry_coins', 50)
  || jsonb_build_object(
    'rewards',
    jsonb_build_object(
      'miss', (config->'rewards'->'miss') || '{"coins": 0}'::jsonb,
      'playin', (config->'rewards'->'playin') || '{"coins": 0}'::jsonb,
      'r1', (config->'rewards'->'r1') || '{"coins": 0}'::jsonb,
      'r2', (config->'rewards'->'r2') || '{"coins": 5}'::jsonb,
      'cf', (config->'rewards'->'cf') || '{"coins": 15}'::jsonb,
      'finals', (config->'rewards'->'finals') || '{"coins": 40}'::jsonb,
      'champion', (config->'rewards'->'champion') || '{"coins": 90}'::jsonb
    )
  );

-- Daily login, challenges and Question of the Day. Pro daily coins stay 100.
UPDATE public.game_feature_config
SET daily = daily
  || jsonb_build_object(
    'login_coins', '[15, 25, 40, 55, 70, 90, 190]'::jsonb,
    'daily_trivia_coins', 40,
    'challenges', jsonb_build_object(
      'classic', (daily->'challenges'->'classic') || '{"coins": 65}'::jsonb,
      'trivia_clear', (daily->'challenges'->'trivia_clear') || '{"coins": 65}'::jsonb,
      'trivia_correct', (daily->'challenges'->'trivia_correct') || '{"coins": 40}'::jsonb
    )
  ),
  updated_at = now()
WHERE id = 'default';

CREATE OR REPLACE FUNCTION public.progression_level_reward(p_level integer)
RETURNS TABLE (coins bigint, bank bigint, icon text)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT c.coins, c.bank, c.icon
  FROM (VALUES
    (3, 0::bigint, 0::bigint, NULL::text),
    (5, 0, 1000000, NULL),
    (7, 0, 0, NULL),
    (10, 0, 0, NULL),
    (15, 0, 2000000, NULL),
    (20, 0, 0, NULL),
    (25, 0, 0, NULL),
    (30, 0, 3000000, NULL),
    (35, 0, 0, NULL),
    (40, 0, 0, NULL),
    (45, 0, 5000000, NULL),
    (50, 390, 0, NULL)
  ) AS c(level, coins, bank, icon)
  WHERE c.level = p_level;
$$;

CREATE OR REPLACE FUNCTION public.progression_bank_step_coins(p_index integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE ((greatest(1, p_index) - 1) % 4) + 1
    WHEN 1 THEN 15 WHEN 2 THEN 40 WHEN 3 THEN 65 ELSE 90 END::bigint;
$$;

-- Classic finish pays 5. Replace only the live 15-coin award.
DO $$
DECLARE
  d text;
  n text;
BEGIN
  FOREACH n IN ARRAY ARRAY['classic_run_submit', 'coin_award_classic_run', 'submit_classic_leaderboard_lineup'] LOOP
    SELECT pg_get_functiondef(p.oid) INTO d
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.proname = n;
    IF d IS NULL THEN
      RAISE EXCEPTION 'missing function %', n;
    END IF;
    IF position('v_uid, 5, ''run_award''' in d) = 0 AND position('v_uid, 15, ''run_award''' in d) = 0 THEN
      RAISE EXCEPTION '% classic coin award not found', n;
    END IF;
    d := replace(d, 'v_uid, 15, ''run_award''', 'v_uid, 5, ''run_award''');
    d := replace(d, 'Every finished run pays 15', 'Every finished run pays 5');
    EXECUTE d;
  END LOOP;
END $$;

-- Private 1v1 and Friends Trivia: winner XP 150 -> 100. Loss and tie stay 50.
DO $$
DECLARE
  d text;
  n text;
BEGIN
  FOREACH n IN ARRAY ARRAY['_xp_on_h2h_finish', '_h2h_trivia_finish'] LOOP
    SELECT pg_get_functiondef(p.oid) INTO d
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.proname = n;
    IF d IS NULL THEN
      RAISE EXCEPTION 'missing function %', n;
    END IF;
    IF position('THEN 100 ELSE 50' in d) = 0 AND position('THEN 150 ELSE 50' in d) = 0 THEN
      RAISE EXCEPTION '% winner XP not found', n;
    END IF;
    d := replace(d, 'THEN 150 ELSE 50', 'THEN 100 ELSE 50');
    d := replace(d, 'win 150, loss/tie 50', 'win 100, loss/tie 50');
    EXECUTE d;
  END LOOP;
END $$;

-- Rivals: new placement prizes, rare $100M and avatar, slightly livelier simulated earnings.
-- Already settled unclaimed prizes stay as they were rolled.
UPDATE public.rivals_config
SET config = config
  || jsonb_build_object(
    'sim', (config->'sim') || '{"earn_chance": 0.64}'::jsonb,
    'rewards', $json$[
      { "from": 1, "to": 1, "xp": 500,
        "bank": [
          { "min": 8000000, "max": 14000000, "step": 1000000, "bps": 7800 },
          { "min": 15000000, "max": 25000000, "step": 1000000, "bps": 1600 },
          { "min": 26000000, "max": 50000000, "step": 1000000, "bps": 450 },
          { "min": 51000000, "max": 99000000, "step": 1000000, "bps": 140 },
          { "min": 100000000, "max": 100000000, "step": 1, "bps": 10 }
        ],
        "coins": { "amount": 990, "bps": 100 },
        "avatar": { "id": "red-diamond", "bps": 8 } },
      { "from": 2, "to": 2, "xp": 375,
        "bank": [
          { "min": 4000000, "max": 7000000, "step": 1000000, "bps": 8200 },
          { "min": 8000000, "max": 20000000, "step": 1000000, "bps": 1400 },
          { "min": 21000000, "max": 60000000, "step": 1000000, "bps": 340 },
          { "min": 61000000, "max": 99000000, "step": 1000000, "bps": 55 },
          { "min": 100000000, "max": 100000000, "step": 1, "bps": 5 }
        ],
        "coins": { "amount": 990, "bps": 80 },
        "avatar": { "id": "red-diamond", "bps": 5 } },
      { "from": 3, "to": 3, "xp": 250,
        "bank": [
          { "min": 1000000, "max": 3000000, "step": 1000000, "bps": 8600 },
          { "min": 4000000, "max": 12000000, "step": 1000000, "bps": 1150 },
          { "min": 13000000, "max": 40000000, "step": 1000000, "bps": 220 },
          { "min": 41000000, "max": 99000000, "step": 1000000, "bps": 28 },
          { "min": 100000000, "max": 100000000, "step": 1, "bps": 2 }
        ],
        "coins": { "amount": 490, "bps": 80 },
        "avatar": { "id": "red-diamond", "bps": 3 } },
      { "from": 4, "to": 10, "xp": 125,
        "bank": [ { "min": 250000, "max": 750000, "step": 50000, "bps": 10000 } ] }
    ]$json$::jsonb
  );

UPDATE public.rivals_days d
SET config = d.config || jsonb_build_object(
  'rewards', (SELECT config->'rewards' FROM public.rivals_config LIMIT 1),
  'sim', (SELECT config->'sim' FROM public.rivals_config LIMIT 1)
)
WHERE d.settled_at IS NULL;

-- Featured window starts when the lineup is actually drawn, not at the scheduled slot.
CREATE OR REPLACE FUNCTION public._btp_tick()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_slot timestamptz := public._btp_slot(now());
  v_due boolean := now() < v_slot + interval '1 hour'
    AND NOT EXISTS (SELECT 1 FROM public.btp_draws WHERE slot_at = v_slot);
  v_entrants integer;
BEGIN
  IF NOT v_due AND NOT EXISTS (
    SELECT 1 FROM public.btp_competitions WHERE status = 'live' AND ends_at <= now()) THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(84215046);
  PERFORM public._btp_settle_expired();
  IF NOT v_due OR EXISTS (
    SELECT 1 FROM public.btp_competitions
    WHERE test_owner IS NULL AND status <> 'void' AND (status = 'live' OR ends_at > now())) THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_entrants FROM public.btp_submissions q
  WHERE q.status = 'pending' AND public._btp_in_draw(q.user_id);
  INSERT INTO public.btp_draws (slot_at, entrants) VALUES (v_slot, v_entrants) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.btp_draws SET competition_id = public._btp_draw(now(), now() + interval '24 hours')
  WHERE slot_at = v_slot;
END;
$$;

COMMIT;
