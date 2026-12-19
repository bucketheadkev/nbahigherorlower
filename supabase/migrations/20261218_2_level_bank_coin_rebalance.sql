-- Rebalance level + Bank milestone coin payouts (staging-first).
-- Levels: 3=100, 7=150, 10=100, 20=200, 25=100, 35=200, 40=300, 50=400 (1,550 total).
-- Bank: $250M=100, $500M=250, $750M=400, $1B=500 (1,250 total). $1B still reports Wall of Fame.
-- Bank money level rewards unchanged. Icons still not issued.
-- Does NOT retroactively credit or reset claimed rewards. Safe to re-run.
-- Keep in sync with lib/tradeup/progression/config.ts.

CREATE OR REPLACE FUNCTION public.progression_level_reward(p_level integer)
RETURNS TABLE (coins bigint, bank bigint, icon text)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT c.coins, c.bank, c.icon
  FROM (VALUES
    (3, 100::bigint, 0::bigint, NULL::text),
    (5, 0, 5000000, NULL),
    (7, 150, 0, NULL),
    (10, 100, 0, NULL),
    (15, 0, 10000000, NULL),
    (20, 200, 0, NULL),
    (25, 100, 0, NULL),
    (30, 0, 15000000, NULL),
    (35, 200, 0, NULL),
    (40, 300, 0, NULL),
    (45, 0, 20000000, NULL),
    (50, 400, 0, NULL)
  ) AS c(level, coins, bank, icon)
  WHERE c.level = p_level;
$$;

COMMENT ON FUNCTION public.progression_level_reward(integer) IS
  'Level rewards: coin amounts per 2026-12-18 rebalance. Bank money steps unchanged. No icons.';

CREATE OR REPLACE FUNCTION public.progression_bank_step_coins(p_index integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE ((greatest(1, p_index) - 1) % 4) + 1
    WHEN 1 THEN 100 WHEN 2 THEN 250 WHEN 3 THEN 400 ELSE 500 END::bigint;
$$;

COMMENT ON FUNCTION public.progression_bank_step_coins(integer) IS
  'Bank milestone coins: $250M=100, $500M=250, $750M=400, $1B=500. Keep in sync with BANK_STEP_COINS.';
