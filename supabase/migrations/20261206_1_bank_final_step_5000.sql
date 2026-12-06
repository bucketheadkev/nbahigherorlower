-- $1B Bank milestone (step 4 of every $1B cycle) pays 5,000 coins (was 1,000).
-- Steps 1–3 unchanged: $250M = 200, $500M = 400, $750M = 600.
-- Keep in sync with BANK_STEP_COINS in lib/tradeup/progression/config.ts.
-- Only affects future claims; already-claimed $1B milestones are not re-paid.

CREATE OR REPLACE FUNCTION public.progression_bank_step_coins(p_index integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE ((greatest(1, p_index) - 1) % 4) + 1
    WHEN 1 THEN 200 WHEN 2 THEN 400 WHEN 3 THEN 600 ELSE 5000 END::bigint;
$$;

-- Verify (expect 200, 400, 600, 5000, 200):
-- SELECT n, public.progression_bank_step_coins(n) FROM generate_series(1, 5) AS n;
