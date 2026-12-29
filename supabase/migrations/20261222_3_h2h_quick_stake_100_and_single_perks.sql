-- Public 1v1 at 100 to enter / 200 to the winner, and single perks at 100 coins.
--
-- Requires: 20261221_3_h2h_quick_match, 20261222_1_h2h_quick_bank_rollover, _user_xact_lock.
-- Apply BEFORE shipping the client that calls h2h_quick_start(stake, ...).
-- Safe to re-run.
--
-- The price lives on each match row. Every settle, refund and payout reads that row, so:
--   * matches already open at 50 / 100 finish at 50 / 100;
--   * released clients that still show 50 keep calling the 3-argument start and are charged 50.
-- Drop the 3-argument h2h_quick_start once no released client shows the old price.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Allowed prices
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.h2h_quick_matches'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) ILIKE '%entry_fee%' OR pg_get_constraintdef(oid) ILIKE '%pot_amount%')
  LOOP
    EXECUTE format('ALTER TABLE public.h2h_quick_matches DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.h2h_quick_matches
  ADD CONSTRAINT h2h_quick_matches_price_check
  CHECK ((entry_fee, pot_amount) IN ((50, 100), (100, 200)));

ALTER TABLE public.h2h_quick_matches ALTER COLUMN entry_fee SET DEFAULT 100;
ALTER TABLE public.h2h_quick_matches ALTER COLUMN pot_amount SET DEFAULT 200;

-- ---------------------------------------------------------------------------
-- 2. Start
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._h2h_quick_open(
  p_uid uuid,
  p_stake bigint,
  p_name text,
  p_level integer,
  p_personality text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  m public.h2h_quick_matches%ROWTYPE;
  mid uuid;
  nm text := left(coalesce(nullif(trim(p_name), ''), 'CPU'), 32);
  lv integer := greatest(1, least(99, coalesce(p_level, 1)));
  pers text := left(coalesce(nullif(trim(p_personality), ''), 'balanced'), 24);
BEGIN
  IF p_stake NOT IN (50, 100) THEN
    RAISE EXCEPTION 'INVALID_STAKE' USING ERRCODE = 'P0001';
  END IF;

  -- Two taps or two tabs at once must not open (and charge for) two matches.
  PERFORM public._user_xact_lock(p_uid);

  SELECT * INTO m
  FROM public.h2h_quick_matches q
  WHERE q.user_id = p_uid AND q.status = 'active'
  ORDER BY q.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'match_id', m.id,
      'resumed', true,
      'entry_fee', m.entry_fee,
      'pot', m.pot_amount,
      'ai_name', m.ai_name,
      'ai_level', m.ai_level,
      'ai_personality', m.ai_personality,
      'balance', public._h2h_v2_coin_balance(p_uid)
    );
  END IF;

  IF public._h2h_v2_coin_balance(p_uid) < p_stake THEN
    RAISE EXCEPTION 'INSUFFICIENT_COINS' USING ERRCODE = 'P0001';
  END IF;

  mid := gen_random_uuid();
  PERFORM public.coin_post(
    p_uid,
    -p_stake,
    'h2h_quick_entry',
    format('h2h_quick:%s:entry', mid),
    jsonb_build_object('match_id', mid, 'cpu', true, 'ai_name', nm, 'ai_personality', pers, 'stake', p_stake)
  );

  INSERT INTO public.h2h_quick_matches (
    id, user_id, entry_fee, pot_amount, status, ai_name, ai_level, ai_personality
  ) VALUES (mid, p_uid, p_stake, p_stake * 2, 'active', nm, lv, pers);

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', mid,
    'resumed', false,
    'entry_fee', p_stake,
    'pot', p_stake * 2,
    'ai_name', nm,
    'ai_level', lv,
    'ai_personality', pers,
    'balance', public._h2h_v2_coin_balance(p_uid)
  );
END;
$$;

-- Current clients. `stake` is the price on the player's screen; anything else is refused.
CREATE OR REPLACE FUNCTION public.h2h_quick_start(
  stake bigint,
  ai_name text DEFAULT 'CPU',
  ai_level integer DEFAULT 1,
  ai_personality text DEFAULT 'balanced'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF h2h_quick_start.stake IS DISTINCT FROM 100 THEN
    RAISE EXCEPTION 'INVALID_STAKE' USING ERRCODE = 'P0001';
  END IF;
  RETURN public._h2h_quick_open(
    public._mp_require_auth(), 100, h2h_quick_start.ai_name, h2h_quick_start.ai_level, h2h_quick_start.ai_personality
  );
END;
$$;

-- Released clients that display 50.
CREATE OR REPLACE FUNCTION public.h2h_quick_start(
  ai_name text DEFAULT 'AI',
  ai_level integer DEFAULT 1,
  ai_personality text DEFAULT 'balanced'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  RETURN public._h2h_quick_open(
    public._mp_require_auth(), 50, h2h_quick_start.ai_name, h2h_quick_start.ai_level, h2h_quick_start.ai_personality
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Settle — price and pot come from the match row
-- ---------------------------------------------------------------------------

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

  oc := CASE WHEN mine > theirs THEN 'win' WHEN theirs > mine THEN 'loss' ELSE 'tie' END;

  SELECT * INTO m
  FROM public.h2h_quick_matches q
  WHERE q.id = h2h_quick_settle.match_id
  FOR UPDATE;

  IF NOT FOUND OR m.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'MATCH_INVALID' USING ERRCODE = 'P0001';
  END IF;

  bank_ref := format('h2h_quick:%s:rollover', m.id);

  -- Already settled: report exactly what was paid, move nothing.
  IF m.status IS DISTINCT FROM 'active' THEN
    SELECT coalesce(sum(cl.amount), 0) INTO paid
    FROM public.coin_ledger cl
    WHERE cl.user_id = uid
      AND cl.kind IN ('h2h_quick_payout', 'h2h_quick_refund')
      AND cl.source_ref IN (
        format('h2h_quick:%s:payout', m.id),
        format('h2h_quick:%s:refund', m.id),
        format('h2h_quick:%s:tech', m.id)
      );
    SELECT coalesce(sum(bl.amount), 0) INTO bank_paid
    FROM public.bank_ledger bl
    WHERE bl.user_id = uid AND bl.source_ref = bank_ref;
    SELECT ba.balance INTO bank_balance FROM public.bank_accounts ba WHERE ba.user_id = uid;
    RETURN jsonb_build_object(
      'ok', true,
      'already', true,
      'status', m.status,
      'outcome', m.outcome,
      'my_total', m.my_total,
      'ai_total', m.ai_total,
      'entry_fee', m.entry_fee,
      'pot', m.pot_amount,
      'paid', paid,
      'balance', public._h2h_v2_coin_balance(uid),
      'bank_paid', bank_paid,
      'bank_balance', coalesce(bank_balance, 0)
    );
  END IF;

  IF oc = 'win' THEN
    next_status := 'won';
    paid := m.pot_amount;
    PERFORM public.coin_post(
      uid, paid, 'h2h_quick_payout', format('h2h_quick:%s:payout', m.id),
      jsonb_build_object('match_id', m.id, 'cpu', true, 'net', m.pot_amount - m.entry_fee)
    );
  ELSIF oc = 'tie' THEN
    next_status := 'tied';
    paid := m.entry_fee;
    PERFORM public.coin_post(
      uid, paid, 'h2h_quick_refund', format('h2h_quick:%s:refund', m.id),
      jsonb_build_object('match_id', m.id, 'reason', 'tie')
    );
  ELSE
    next_status := 'lost';
  END IF;

  -- Surplus over $1B, using the same totals that decide the match.
  -- Cap the counted five at $3B so a spoofed total cannot mint unbounded Bank.
  IF mine > 1000000000 THEN
    surplus := least(mine, 3000000000) - 1000000000;
    PERFORM public.bank_post(
      uid, surplus, 'h2h_quick_rollover', bank_ref,
      jsonb_build_object('match_id', m.id, 'my_total', mine, 'surplus', surplus)
    );
    bank_paid := surplus;
  END IF;

  UPDATE public.h2h_quick_matches q
  SET status = next_status, outcome = oc, my_total = mine, ai_total = theirs,
      settled_at = now(), updated_at = now()
  WHERE q.id = m.id;

  SELECT ba.balance INTO bank_balance FROM public.bank_accounts ba WHERE ba.user_id = uid;

  RETURN jsonb_build_object(
    'ok', true,
    'already', false,
    'status', next_status,
    'outcome', oc,
    'my_total', mine,
    'ai_total', theirs,
    'entry_fee', m.entry_fee,
    'pot', m.pot_amount,
    'paid', paid,
    'balance', public._h2h_v2_coin_balance(uid),
    'bank_paid', bank_paid,
    'bank_balance', coalesce(bank_balance, 0)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Refund — only an unsettled match, once, at the price it was charged
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.h2h_quick_tech_refund(match_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  m public.h2h_quick_matches%ROWTYPE;
BEGIN
  SELECT * INTO m
  FROM public.h2h_quick_matches q
  WHERE q.id = h2h_quick_tech_refund.match_id
  FOR UPDATE;

  IF NOT FOUND OR m.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'MATCH_INVALID' USING ERRCODE = 'P0001';
  END IF;

  -- A forfeited or finished match keeps its result: leaving a game is not a refund path.
  IF m.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object(
      'ok', true, 'already', true, 'status', m.status, 'refunded', 0,
      'balance', public._h2h_v2_coin_balance(uid)
    );
  END IF;

  PERFORM public.coin_post(
    uid, m.entry_fee, 'h2h_quick_refund', format('h2h_quick:%s:tech', m.id),
    jsonb_build_object('match_id', m.id, 'reason', 'tech')
  );
  UPDATE public.h2h_quick_matches q
  SET status = 'refunded', outcome = 'tech', settled_at = now(), updated_at = now()
  WHERE q.id = m.id;

  RETURN jsonb_build_object(
    'ok', true, 'already', false, 'status', 'refunded', 'refunded', m.entry_fee,
    'balance', public._h2h_v2_coin_balance(uid)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. One perk, 100 coins
-- ---------------------------------------------------------------------------

-- Adds one stored charge. Nothing is activated or consumed.
-- Guest perk stock lives on the device, so a guest gets the debit here and `granted: false`.
CREATE OR REPLACE FUNCTION public.coin_buy_perk_single(p_perk text, p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  guest boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  perk text := lower(trim(coalesce(p_perk, '')));
  req text := trim(coalesce(p_request_id, ''));
  fresh boolean;
  r public.user_perk_inventory%ROWTYPE;
BEGIN
  IF perk NOT IN ('double_draft', 'xray', 'player_swap') THEN
    RAISE EXCEPTION 'invalid_perk' USING ERRCODE = '22023';
  END IF;
  IF length(req) < 8 OR length(req) > 80 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  PERFORM public._user_xact_lock(uid);

  -- False when this request already went through: report the balances, charge nothing.
  fresh := public.coin_post(
    uid, -100, 'spend', format('perk_single:%s:%s', perk, req),
    jsonb_build_object('perk', perk, 'qty', 1)
  );

  IF NOT guest THEN
    INSERT INTO public.user_perk_inventory (user_id) VALUES (uid) ON CONFLICT DO NOTHING;
    IF fresh THEN
      UPDATE public.user_perk_inventory i
      SET double_draft = i.double_draft + (perk = 'double_draft')::int,
          xray = i.xray + (perk = 'xray')::int,
          player_swap = i.player_swap + (perk = 'player_swap')::int,
          updated_at = now()
      WHERE i.user_id = uid;
    END IF;
    SELECT * INTO r FROM public.user_perk_inventory i WHERE i.user_id = uid;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'charged', fresh,
    'granted', NOT guest,
    'balance', public._h2h_v2_coin_balance(uid),
    'inventory', CASE WHEN guest THEN NULL ELSE jsonb_build_object(
      'double_draft', coalesce(r.double_draft, 0),
      'xray', coalesce(r.xray, 0),
      'player_swap', coalesce(r.player_swap, 0)
    ) END
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public._h2h_quick_open(uuid, bigint, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.h2h_quick_start(bigint, text, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_quick_start(text, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_quick_settle(uuid, text, bigint, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_quick_tech_refund(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.coin_buy_perk_single(text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.h2h_quick_start(bigint, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_quick_start(text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_quick_settle(uuid, text, bigint, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_quick_tech_refund(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.coin_buy_perk_single(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
