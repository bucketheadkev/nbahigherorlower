-- =============================================================================
-- PRODUCTION (approval required): purge achievement economy mint path.
-- Identical intent to staging 2026-11-28_PURGE_ACHIEVEMENT_ECONOMY.sql
-- Preserves auth.users, coin/bank ledgers, leaderboards, profiles.
-- Keeps historical bank_ledger rows with kind='achievement'.
-- Does NOT stub Classic submit — App Store binary stays compatible.
-- Do NOT run until explicitly approved.
-- =============================================================================

DROP TRIGGER IF EXISTS bank_credit_achievements_trg ON public.user_achievement_progress;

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

CREATE OR REPLACE FUNCTION public.achievement_cash_reward(p_id text)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT 0::bigint;
$$;

REVOKE ALL ON FUNCTION public.achievement_cash_reward(text) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.user_achievement_progress') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.user_achievement_progress FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.user_achievement_progress TO authenticated;
  END IF;
END $$;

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
