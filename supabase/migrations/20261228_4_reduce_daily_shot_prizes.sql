-- Daily Shot: $1M on streak day 1, increasing by $1M for each consecutive day.
-- A broken streak restarts at $1M through the existing streak rules.
-- Previously awarded prizes are unchanged. Safe to re-run.
-- Client mirror: lib/tradeup/halfcourt/config.ts.

BEGIN;

CREATE OR REPLACE FUNCTION public._halfcourt_prize_for_streak(p_streak integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT greatest(coalesce(p_streak, 1), 1)::bigint * 1000000::bigint;
$$;

-- Update only the ladder returned by the current state function, preserving its other behavior.
DO $$
DECLARE
  def text;
  old_ladder text := 'jsonb_build_array(25000000, 35000000, 45000000, 55000000, 65000000)';
  new_ladder text := 'jsonb_build_array(1000000, 2000000, 3000000, 4000000, 5000000)';
BEGIN
  def := pg_get_functiondef('public.halfcourt_state()'::regprocedure);
  IF position(old_ladder IN def) > 0 THEN
    EXECUTE replace(def, old_ladder, new_ladder);
  ELSIF position(new_ladder IN def) = 0 THEN
    RAISE EXCEPTION 'halfcourt_state prize ladder not found';
  END IF;
END $$;

-- Shots that have not been resolved yet pay the new prize.
UPDATE public.halfcourt_sessions
SET prize_amount = public._halfcourt_prize_for_streak(participation_streak_at_issue)
WHERE status = 'issued'
  AND bank_posted IS NOT TRUE;

COMMIT;
