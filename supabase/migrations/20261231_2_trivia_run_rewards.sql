-- 1B Trivia full clears: Rookie $250,000 + 100 XP, All-Star $500,000 + 150 XP,
-- Hall of Fame $1,000,000 + 200 XP.
-- Every full clear pays both in full. The daily start cap (30 runs) is the only limit.
-- Members still earn double XP through _xp_grant. Past payouts are unchanged. Safe to re-run.
-- Client mirror: lib/tradeup/triviaRun/config.ts.

BEGIN;

-- Swap only the prize amounts, preserving the rest of the live function.
DO $$
DECLARE
  def text := pg_get_functiondef('public.trivia_run_answer(uuid, integer)'::regprocedure);
  pair text[];
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ['WHEN ''rookie'' THEN 1000000', 'WHEN ''rookie'' THEN 250000'],
    ['WHEN ''all_star'' THEN 5000000', 'WHEN ''all_star'' THEN 500000'],
    ['WHEN ''hall_of_fame'' THEN 10000000', 'WHEN ''hall_of_fame'' THEN 1000000']
  ] LOOP
    IF position(pair[1] || E'\n' IN replace(def, E'\r', '')) > 0 THEN
      def := replace(def, pair[1], pair[2]);
    ELSIF position(pair[2] || E'\n' IN replace(def, E'\r', '')) = 0 THEN
      RAISE EXCEPTION 'trivia_run_answer prize not found: %', pair[1];
    END IF;
  END LOOP;
  EXECUTE def;
END $$;

-- full_rewards_per_day sits above the start cap, so every clear counts as a full reward.
UPDATE public.game_feature_config
SET trivia_run = trivia_run || '{
      "xp": {"rookie": 100, "all_star": 150, "hall_of_fame": 200},
      "full_rewards_per_day": 1000
    }'::jsonb,
    updated_at = now()
WHERE id = 'default';

COMMIT;
