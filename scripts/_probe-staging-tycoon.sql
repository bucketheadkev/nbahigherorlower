-- Read-only probe: Franchise Tycoon presence on staging
SELECT
  to_regclass('public.tycoon_ownership') IS NOT NULL AS has_ownership,
  to_regclass('public.tycoon_levels') IS NOT NULL AS has_levels,
  to_regclass('public.tycoon_settings') IS NOT NULL AS has_settings,
  to_regprocedure('public.tycoon_purchase(text,text,text,text)') IS NOT NULL AS has_purchase,
  to_regprocedure('public.tycoon_collect_earnings(text)') IS NOT NULL AS has_collect,
  to_regprocedure('public.tycoon_accrue_at(uuid,timestamptz)') IS NOT NULL AS has_accrue,
  to_regprocedure('public.tycoon_admin_set_earnings(boolean,boolean)') IS NOT NULL AS has_admin,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'tycoon_on_classic_run_trg') AS has_tycoon_classic_trg,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'classic_rollover_on_run_trg') AS has_rollover_trg;
