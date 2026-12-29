-- Public 1v1: lineup value above $1,000,000,000 is deposited to Bank.
-- Example: $1,009,000,000 pays $9,000,000. Idempotent per match.
-- Safe to re-run. Does not change the 50 / 100 coin settle.

DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'bank_ledger_kind_check';

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.bank_ledger
    UNION
    SELECT m[1] FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m
    UNION
    SELECT unnest(regexp_split_to_array(
      trim(both '{}' from (regexp_match(coalesce(def, ''), '\{([a-z0-9_,]+)\}'))[1]),
      ','
    ))
    WHERE def IS NOT NULL AND def ~ '\{[a-z0-9_,]+\}'
    UNION
    SELECT unnest(ARRAY['h2h_quick_rollover'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.bank_ledger DROP CONSTRAINT IF EXISTS bank_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

CREATE OR REPLACE FUNCTION public.h2h_quick_settle(
  match_id uuid,
  outcome text,
  my_total bigint DEFAULT NULL,
  ai_total bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  m public.h2h_quick_matches%ROWTYPE;
  -- Outcome is ALWAYS derived from totals. Client `outcome` is ignored (anti-spoof).
  mine bigint := coalesce(h2h_quick_settle.my_total, -1);
  theirs bigint := coalesce(h2h_quick_settle.ai_total, -1);
  oc text;
  paid bigint := 0;
  next_status text;
  surplus bigint := 0;
  bank_paid bigint := 0;
  bank_balance bigint := 0;
  bank_ref text;
BEGIN
  IF mine < 0 OR theirs < 0 THEN
    RAISE EXCEPTION 'INVALID_TOTALS' USING ERRCODE = 'P0001';
  END IF;

  IF mine > theirs THEN
    oc := 'win';
  ELSIF theirs > mine THEN
    oc := 'loss';
  ELSE
    oc := 'tie';
  END IF;

  SELECT * INTO m
  FROM public.h2h_quick_matches q
  WHERE q.id = h2h_quick_settle.match_id
  FOR UPDATE;

  IF NOT FOUND OR m.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'MATCH_INVALID' USING ERRCODE = 'P0001';
  END IF;

  bank_ref := format('h2h_quick:%s:rollover', m.id);

  -- Idempotent settle. Still report any Bank surplus already posted for this match.
  IF m.status IS DISTINCT FROM 'active' THEN
    SELECT coalesce(bl.amount, 0) INTO bank_paid
    FROM public.bank_ledger bl
    WHERE bl.user_id = uid AND bl.source_ref = bank_ref
    LIMIT 1;
    SELECT coalesce(ba.balance, 0) INTO bank_balance
    FROM public.bank_accounts ba
    WHERE ba.user_id = uid;
    RETURN jsonb_build_object(
      'ok', true,
      'already', true,
      'status', m.status,
      'outcome', m.outcome,
      'balance', public._h2h_v2_coin_balance(uid),
      'bank_paid', coalesce(bank_paid, 0),
      'bank_balance', coalesce(bank_balance, 0)
    );
  END IF;

  IF oc = 'win' THEN
    next_status := 'won';
    PERFORM public.coin_post(
      uid,
      100,
      'h2h_quick_payout',
      format('h2h_quick:%s:payout', m.id),
      jsonb_build_object('match_id', m.id, 'net', 50)
    );
    paid := 100;
  ELSIF oc = 'tie' THEN
    next_status := 'tied';
    PERFORM public.coin_post(
      uid,
      50,
      'h2h_quick_refund',
      format('h2h_quick:%s:refund', m.id),
      jsonb_build_object('match_id', m.id, 'reason', 'tie')
    );
    paid := 50;
  ELSE
    next_status := 'lost';
    paid := 0;
  END IF;

  -- Surplus over $1B, using the same totals that decide the match.
  -- Cap the counted five at $3B so a spoofed total cannot mint unbounded Bank.
  IF mine > 1000000000 THEN
    surplus := least(mine, 3000000000) - 1000000000;
  END IF;

  IF surplus > 0 THEN
    PERFORM public.bank_post(
      uid,
      surplus,
      'h2h_quick_rollover',
      bank_ref,
      jsonb_build_object('match_id', m.id, 'my_total', mine, 'surplus', surplus)
    );
    bank_paid := surplus;
  END IF;

  UPDATE public.h2h_quick_matches q
  SET
    status = next_status,
    outcome = oc,
    my_total = mine,
    ai_total = theirs,
    settled_at = now(),
    updated_at = now()
  WHERE q.id = m.id;

  SELECT coalesce(ba.balance, 0) INTO bank_balance
  FROM public.bank_accounts ba
  WHERE ba.user_id = uid;

  RETURN jsonb_build_object(
    'ok', true,
    'already', false,
    'status', next_status,
    'outcome', oc,
    'paid', paid,
    'balance', public._h2h_v2_coin_balance(uid),
    'bank_paid', bank_paid,
    'bank_balance', coalesce(bank_balance, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.h2h_quick_settle(uuid, text, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.h2h_quick_settle(uuid, text, bigint, bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
