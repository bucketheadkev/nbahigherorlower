-- =============================================================================
-- STAGING: purge achievement economy (triggers / reward fn / mint path)
-- Preserves auth.users, coin/bank ledgers, leaderboards, profiles.
-- Keeps historical bank_ledger rows with kind='achievement' (already paid).
-- Safe to re-run. Do NOT apply to production until explicitly approved.
-- =============================================================================

DROP TRIGGER IF EXISTS bank_credit_achievements_trg ON public.user_achievement_progress;

-- No-op body if anything still calls the trigger function.
CREATE OR REPLACE FUNCTION public.bank_credit_achievements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.bank_credit_achievements() FROM PUBLIC, anon, authenticated;

-- Hard-zero reward lookup (defense in depth).
CREATE OR REPLACE FUNCTION public.achievement_cash_reward(p_id text)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT 0::bigint;
$$;

REVOKE ALL ON FUNCTION public.achievement_cash_reward(text) FROM PUBLIC, anon, authenticated;

-- Stop authenticated clients from writing achievement progress (no mint surface).
DO $$
BEGIN
  IF to_regclass('public.user_achievement_progress') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.user_achievement_progress FROM PUBLIC, anon, authenticated;
    -- Keep service_role for admin/tests; authenticated reads optional for old clients.
    GRANT SELECT ON TABLE public.user_achievement_progress TO authenticated;
  END IF;
END $$;

-- Verify
SELECT
  public.achievement_cash_reward('elite-company') AS elite_company_pays,
  public.achievement_cash_reward('hit-1b') AS hit_1b_pays,
  EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'user_achievement_progress'
      AND t.tgname = 'bank_credit_achievements_trg'
      AND NOT t.tgisinternal
  ) AS trigger_still_present;
-- expect: elite_company_pays 0, hit_1b_pays 0, trigger_still_present false
