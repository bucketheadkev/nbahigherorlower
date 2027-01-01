-- FRANCHISE: every team $100M, arenas $25M / $50M / $75M. Coach prices and arena bonuses are unchanged.
-- Requires 20270102_3_franchise_five.sql. Safe to re-run.
--
-- That leaves $750M to $850M for the five starters, where it was $475M to $575M. Every price, limit and
-- check in the Franchise functions reads the run's own copy of these rules, so no function changes here.
-- Opponents draft from a budget range too. It moves up with the player's, so the season is as hard as it was;
-- the season simulation itself is not touched.
--
-- A franchise that already signed someone keeps the prices it paid. An unfinished one that has not signed
-- anyone moves to the new prices, with its fictional budget worked out again from what it already chose.
-- Coins, Bank balances, Bank history and leaderboards are not touched.

BEGIN;

UPDATE public.fran_config SET
  config = config || jsonb_build_object(
    'team_price', 100000000,
    'arenas', '[{"id":"standard","price":25000000,"home_pct":2},{"id":"premium","price":50000000,"home_pct":4},{"id":"elite","price":75000000,"home_pct":6}]'::jsonb,
    'sim', (config -> 'sim') || '{"rivals_low":690000000,"rivals_high":890000000}'::jsonb
  ),
  updated_at = now()
WHERE id;

UPDATE public.fran_runs r SET
  config = c.config,
  budget_left = (c.config ->> 'budget')::bigint
    - CASE WHEN r.team IS NULL THEN 0 ELSE (c.config ->> 'team_price')::bigint END
    - CASE WHEN r.arena IS NULL THEN 0 ELSE (
        SELECT (a ->> 'price')::bigint FROM jsonb_array_elements(c.config -> 'arenas') a WHERE a ->> 'id' = r.arena
      ) END
    - CASE WHEN r.coach IS NULL THEN 0 ELSE (
        SELECT (a ->> 'price')::bigint FROM jsonb_array_elements(c.config -> 'coaches') a WHERE a ->> 'id' = r.coach
      ) END,
  version = r.version + 1,
  updated_at = now()
FROM public.fran_config c
WHERE c.id
  AND r.status IN ('setup', 'draft')
  AND r.roster = '{}'::jsonb
  AND (r.config ->> 'team_price')::bigint <> (c.config ->> 'team_price')::bigint;

COMMIT;
NOTIFY pgrst, 'reload schema';
