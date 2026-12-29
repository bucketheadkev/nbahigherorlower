-- Reduce level rewards: coins at levels 3-40 are 10 or 5; Bank Money at levels 5-45 is $1M-$5M.
-- Level 50 coins and Bank milestone coins are unchanged.
-- Previously claimed rewards stay as they were. Safe to re-run.
-- Keep in sync with lib/tradeup/progression/config.ts.

CREATE OR REPLACE FUNCTION public.progression_level_reward(p_level integer)
RETURNS TABLE (coins bigint, bank bigint, icon text)
LANGUAGE sql
IMMUTABLE
AS $$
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
$$;

COMMENT ON FUNCTION public.progression_level_reward(integer) IS
  'Level rewards: 5 or 10 coins at levels 3-40; $1M-$5M Bank Money at levels 5-45. No icons.';
