-- Stop issuing profile-icon rewards. Historical claim rows and profile_icon
-- columns stay in place; the active reward catalog no longer grants icons.
-- Safe to re-run. Staging-first.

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
    (10, 250, 0, NULL),
    (15, 0, 10000000, NULL),
    (20, 300, 0, NULL),
    (25, 400, 0, NULL),
    (30, 0, 15000000, NULL),
    (35, 500, 0, NULL),
    (40, 500, 0, NULL),
    (45, 0, 20000000, NULL),
    (50, 1000, 0, NULL)
  ) AS c(level, coins, bank, icon)
  WHERE c.level = p_level;
$$;

COMMENT ON FUNCTION public.progression_level_reward(integer) IS
  'Level rewards pay coins or Bank only. Profile icons are no longer issued.';
