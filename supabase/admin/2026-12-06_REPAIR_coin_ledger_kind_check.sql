-- Repair coin_ledger_kind_check after 20261205_1 collapsed it to
-- {bank_milestone,level_reward} (regexp only matched quoted IN (...) forms).
-- Safe: widens CHECK only; does not modify balances or existing ledger rows.
-- Idempotent.

DO $$
DECLARE
  vals text[];
BEGIN
  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.coin_ledger
    UNION
    SELECT unnest(ARRAY[
      'admin_adjustment',
      'iap_grant',
      'iap_refund',
      'welcome',
      'run_award',
      'spend',
      'trivia_run',
      'daily_login',
      'daily_challenge',
      'daily_trivia',
      'level_reward',
      'bank_milestone',
      'h2h_entry',
      'h2h_payout',
      'h2h_refund'
    ])
  ) s;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- Verify (expect spend + welcome present)
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'coin_ledger_kind_check';
