-- 1V1 Quick Match: 50-coin AI entry, 100-coin win payout, tie/tech refund.
-- Server-authoritative ledger only — client never invents outcomes for payouts.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Ledger kinds
-- ---------------------------------------------------------------------------

-- Merge kinds safely: table history + both constraint formats + baseline + Quick Match.
-- Never replace the allow-list with only the new kinds (ARRAY '{a,b}' form has no 'quotes').
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'coin_ledger_kind_check';

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.coin_ledger
    UNION
    SELECT m[1] FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m
    UNION
    SELECT unnest(regexp_split_to_array(
      trim(both '{}' from (regexp_match(coalesce(def, ''), '\{([a-z0-9_,]+)\}'))[1]),
      ','
    ))
    WHERE def IS NOT NULL AND def ~ '\{[a-z0-9_,]+\}'
    UNION
    SELECT unnest(ARRAY[
      'admin_adjustment',
      'iap_grant',
      'iap_refund',
      'iap_purchase',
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
      'h2h_refund',
      'halfcourt_second_chance',
      'classic_bonus_retry',
      'h2h_quick_entry',
      'h2h_quick_payout',
      'h2h_quick_refund'
    ])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ---------------------------------------------------------------------------
-- 2. Matches
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.h2h_quick_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entry_fee bigint NOT NULL DEFAULT 50 CHECK (entry_fee = 50),
  pot_amount bigint NOT NULL DEFAULT 100 CHECK (pot_amount = 100),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'won', 'lost', 'tied', 'refunded', 'abandoned')),
  outcome text
    CHECK (outcome IS NULL OR outcome IN ('win', 'loss', 'tie', 'abandon', 'tech')),
  ai_name text NOT NULL DEFAULT 'AI',
  ai_level integer NOT NULL DEFAULT 1,
  ai_personality text NOT NULL DEFAULT 'balanced',
  my_total bigint,
  ai_total bigint,
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS h2h_quick_matches_user_created_idx
  ON public.h2h_quick_matches (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS h2h_quick_matches_user_active_idx
  ON public.h2h_quick_matches (user_id)
  WHERE status = 'active';

ALTER TABLE public.h2h_quick_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS h2h_quick_matches_select_own ON public.h2h_quick_matches;
CREATE POLICY h2h_quick_matches_select_own ON public.h2h_quick_matches
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

REVOKE ALL ON public.h2h_quick_matches FROM PUBLIC, anon;
GRANT SELECT ON public.h2h_quick_matches TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Stats view helper (local streak still client; server owns W/L totals)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.h2h_quick_record()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  wins integer;
  losses integer;
  ties integer;
BEGIN
  SELECT
    count(*) FILTER (WHERE status = 'won'),
    count(*) FILTER (WHERE status = 'lost'),
    count(*) FILTER (WHERE status = 'tied')
  INTO wins, losses, ties
  FROM public.h2h_quick_matches
  WHERE user_id = uid;

  RETURN jsonb_build_object(
    'wins', coalesce(wins, 0),
    'losses', coalesce(losses, 0),
    'ties', coalesce(ties, 0)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Start / settle / abandon / tech-refund
-- ---------------------------------------------------------------------------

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
DECLARE
  uid uuid := public._mp_require_auth();
  bal bigint;
  mid uuid;
  nm text := left(coalesce(nullif(trim(h2h_quick_start.ai_name), ''), 'AI'), 32);
  lv integer := greatest(1, least(99, coalesce(h2h_quick_start.ai_level, 1)));
  pers text := left(coalesce(nullif(trim(h2h_quick_start.ai_personality), ''), 'balanced'), 24);
  active uuid;
BEGIN
  -- One active Quick Match at a time (reconnect resumes it).
  SELECT id INTO active
  FROM public.h2h_quick_matches
  WHERE user_id = uid AND status = 'active'
  ORDER BY created_at DESC
  LIMIT 1;
  IF active IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'match_id', active, 'resumed', true, 'entry_fee', 50, 'pot', 100);
  END IF;

  SELECT public._h2h_v2_coin_balance(uid) INTO bal;
  IF coalesce(bal, 0) < 50 THEN
    RAISE EXCEPTION 'INSUFFICIENT_COINS' USING ERRCODE = 'P0001';
  END IF;

  mid := gen_random_uuid();
  PERFORM public.coin_post(
    uid,
    -50,
    'h2h_quick_entry',
    format('h2h_quick:%s:entry', mid),
    jsonb_build_object('match_id', mid, 'ai_name', nm, 'ai_personality', pers)
  );

  INSERT INTO public.h2h_quick_matches (
    id, user_id, entry_fee, pot_amount, status, ai_name, ai_level, ai_personality
  ) VALUES (mid, uid, 50, 100, 'active', nm, lv, pers);

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', mid,
    'resumed', false,
    'entry_fee', 50,
    'pot', 100,
    'balance', public._h2h_v2_coin_balance(uid)
  );
END;
$$;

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

  -- Idempotent settle.
  IF m.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already', true,
      'status', m.status,
      'outcome', m.outcome,
      'balance', public._h2h_v2_coin_balance(uid)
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

  UPDATE public.h2h_quick_matches q
  SET
    status = next_status,
    outcome = oc,
    my_total = mine,
    ai_total = theirs,
    settled_at = now(),
    updated_at = now()
  WHERE q.id = m.id;

  RETURN jsonb_build_object(
    'ok', true,
    'already', false,
    'status', next_status,
    'outcome', oc,
    'paid', paid,
    'balance', public._h2h_v2_coin_balance(uid)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.h2h_quick_abandon(match_id uuid)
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
  WHERE q.id = h2h_quick_abandon.match_id
  FOR UPDATE;

  IF NOT FOUND OR m.user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'MATCH_INVALID' USING ERRCODE = 'P0001';
  END IF;

  IF m.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'status', m.status);
  END IF;

  -- Intentional leave after entry: forfeit (no refund).
  UPDATE public.h2h_quick_matches q
  SET status = 'abandoned', outcome = 'abandon', settled_at = now(), updated_at = now()
  WHERE q.id = m.id;

  RETURN jsonb_build_object('ok', true, 'already', false, 'status', 'abandoned', 'refunded', 0);
END;
$$;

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

  IF m.status IN ('refunded', 'tied', 'won') THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'status', m.status);
  END IF;

  IF m.status NOT IN ('active', 'abandoned', 'lost') THEN
    RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
  END IF;

  -- Only tech-refund an unsettled active match (or abandoned with no prior payout).
  IF m.status = 'active' OR m.status = 'abandoned' THEN
    PERFORM public.coin_post(
      uid,
      50,
      'h2h_quick_refund',
      format('h2h_quick:%s:tech', m.id),
      jsonb_build_object('match_id', m.id, 'reason', 'tech')
    );
    UPDATE public.h2h_quick_matches q
    SET status = 'refunded', outcome = 'tech', settled_at = now(), updated_at = now()
    WHERE q.id = m.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'refunded',
    'balance', public._h2h_v2_coin_balance(uid)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.h2h_quick_record() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_quick_start(text, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_quick_settle(uuid, text, bigint, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_quick_abandon(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_quick_tech_refund(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.h2h_quick_record() TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_quick_start(text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_quick_settle(uuid, text, bigint, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_quick_abandon(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_quick_tech_refund(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
