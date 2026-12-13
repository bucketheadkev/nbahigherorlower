-- Bank leaderboard: rank by highest-ever Bank (peak), not spendable balance.
-- Home / Franchise continue to use get_my_bank_balance() (current balance).
-- Spending (Franchise purchase/upgrade, etc.) never lowers peak or board rank.
-- Preserves Wall of Fame, progression claims, and historical peaks via backfill from bank_peak().
-- Safe to re-run. Does not change economy rates.

-- ---------------------------------------------------------------------------
-- Cached peak on bank_accounts (maintained by bank_post)
-- ---------------------------------------------------------------------------

ALTER TABLE public.bank_accounts
  ADD COLUMN IF NOT EXISTS peak_balance bigint;

UPDATE public.bank_accounts
SET peak_balance = greatest(coalesce(peak_balance, 0), coalesce(balance, 0))
WHERE peak_balance IS NULL;

-- Authoritative backfill from ledger / WOF peak helper (may exceed current balance).
DO $$
DECLARE
  r record;
  v_peak bigint;
BEGIN
  FOR r IN SELECT user_id FROM public.bank_accounts LOOP
    BEGIN
      v_peak := public.bank_peak(r.user_id);
    EXCEPTION WHEN undefined_function THEN
      v_peak := coalesce((SELECT balance FROM public.bank_accounts WHERE user_id = r.user_id), 0);
    END;
    UPDATE public.bank_accounts
    SET peak_balance = greatest(coalesce(peak_balance, 0), coalesce(v_peak, 0), coalesce(balance, 0))
    WHERE user_id = r.user_id;
  END LOOP;
END $$;

ALTER TABLE public.bank_accounts
  ALTER COLUMN peak_balance SET DEFAULT 0;

UPDATE public.bank_accounts SET peak_balance = 0 WHERE peak_balance IS NULL;

ALTER TABLE public.bank_accounts
  ALTER COLUMN peak_balance SET NOT NULL;

ALTER TABLE public.bank_accounts
  DROP CONSTRAINT IF EXISTS bank_accounts_peak_balance_check;
ALTER TABLE public.bank_accounts
  ADD CONSTRAINT bank_accounts_peak_balance_check CHECK (peak_balance >= 0);

CREATE INDEX IF NOT EXISTS bank_accounts_peak_rank_idx
  ON public.bank_accounts (peak_balance DESC, user_id);

COMMENT ON COLUMN public.bank_accounts.peak_balance IS
  'Highest Bank balance ever reached (ledger-backed). Used for Bank leaderboard; never lowered by spending.';

-- ---------------------------------------------------------------------------
-- bank_post: raise peak on credits; never lower on debits
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.bank_post(
  p_user uuid,
  p_amount bigint,
  p_kind text,
  p_source_ref text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_balance bigint;
  v_peak bigint;
  v_entry bigint;
  v_next bigint;
BEGIN
  IF p_user IS NULL OR p_amount IS NULL OR p_amount = 0 THEN
    RETURN false;
  END IF;

  INSERT INTO public.bank_accounts (user_id) VALUES (p_user)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT balance, coalesce(peak_balance, 0)
  INTO v_balance, v_peak
  FROM public.bank_accounts
  WHERE user_id = p_user
  FOR UPDATE;

  INSERT INTO public.bank_ledger (user_id, amount, kind, source_ref, metadata)
  VALUES (p_user, p_amount, p_kind, p_source_ref, coalesce(p_metadata, '{}'::jsonb))
  ON CONFLICT ON CONSTRAINT bank_ledger_unique_source DO NOTHING
  RETURNING id INTO v_entry;

  IF v_entry IS NULL THEN
    RETURN false; -- already posted
  END IF;

  IF v_balance + p_amount < 0 THEN
    RAISE EXCEPTION 'insufficient_funds' USING ERRCODE = 'P0001';
  END IF;

  v_next := v_balance + p_amount;

  UPDATE public.bank_accounts
  SET balance = v_next,
      peak_balance = greatest(coalesce(v_peak, 0), v_next),
      updated_at = now()
  WHERE user_id = p_user;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.bank_post(uuid, bigint, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Leaderboard RPCs — same shape; bank_total is peak
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_bank_leaderboard_top(p_limit integer DEFAULT 100)
RETURNS TABLE (
  rank bigint,
  username text,
  bank_total bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT
    row_number() OVER (ORDER BY a.peak_balance DESC, p.username_normalized ASC) AS rank,
    p.username,
    a.peak_balance AS bank_total
  FROM public.bank_accounts a
  INNER JOIN public.profiles p ON p.user_id = a.user_id
  WHERE a.peak_balance > 0
  ORDER BY a.peak_balance DESC, p.username_normalized ASC
  LIMIT GREATEST(1, LEAST(coalesce(p_limit, 100), 200));
$$;

REVOKE ALL ON FUNCTION public.get_bank_leaderboard_top(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_bank_leaderboard_top(integer) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_bank_leaderboard_rank()
RETURNS TABLE (
  rank bigint,
  username text,
  bank_total bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_peak bigint;
  v_username text;
  v_normalized text;
BEGIN
  IF v_uid IS NULL OR coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RETURN;
  END IF;

  SELECT a.peak_balance, p.username, p.username_normalized
  INTO v_peak, v_username, v_normalized
  FROM public.bank_accounts a
  INNER JOIN public.profiles p ON p.user_id = a.user_id
  WHERE a.user_id = v_uid AND a.peak_balance > 0;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT 1 + count(*)::bigint INTO rank
  FROM public.bank_accounts o
  INNER JOIN public.profiles op ON op.user_id = o.user_id
  WHERE o.peak_balance > 0
    AND (
      o.peak_balance > v_peak
      OR (o.peak_balance = v_peak AND op.username_normalized < v_normalized)
    );

  username := v_username;
  bank_total := v_peak;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_bank_leaderboard_rank() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_bank_leaderboard_rank() TO authenticated;

-- Spendable balance RPC unchanged (current balance only).
COMMENT ON FUNCTION public.get_bank_leaderboard_top(integer) IS
  'Top Bank leaderboard by highest-ever Bank (peak_balance). bank_total is peak, not spendable.';
COMMENT ON FUNCTION public.get_my_bank_leaderboard_rank() IS
  'Caller Bank leaderboard rank by peak_balance. get_my_bank_balance remains spendable.';
COMMENT ON FUNCTION public.get_my_bank_balance() IS
  'Spendable Bank balance (current). Not used for leaderboard ranking.';
