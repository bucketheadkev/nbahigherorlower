-- Franchise Tycoon Phase 1 (2026-12-12).
-- Bank-funded ownership + sequential upgrades. Earnings / Classic bonuses are schema-ready
-- but NOT activated (Phase 2). Distinct from NBA-team Franchise Ownership (franchise_*).
--
-- Requires: bank_ledger / bank_post (20261017_1), bank_peak (20261025_1),
--           wall_of_fame (20261018_2), progression claims (20261205_1 optional for tests).
--
-- Security
--   * Permanent accounts only. Prices and rates come only from tycoon_levels.
--   * Debits via bank_post (overdraft → insufficient_funds). Idempotent request_id + level once.
--   * Spending never touches Wall of Fame rows or progression_claims.
--   * Coins are never used. Bank leaderboard ranks peak (see 20261213_2); spendable balance is separate.
--
-- In-game Cash only. Safe to re-run.

-- ---------------------------------------------------------------------------
-- Ledger kinds (merge-preserving)
-- ---------------------------------------------------------------------------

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
    SELECT unnest(ARRAY[
      'tycoon_acquire',
      'tycoon_upgrade',
      'tycoon_passive',
      'tycoon_classic_bonus',
      'admin_adjustment'
    ])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;
  ALTER TABLE public.bank_ledger DROP CONSTRAINT IF EXISTS bank_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ---------------------------------------------------------------------------
-- Config (server-authoritative economy)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tycoon_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Phase 2: passive accrual (inactive in Phase 1 RPCs).
  passive_enabled boolean NOT NULL DEFAULT false,
  passive_cap_hours integer NOT NULL DEFAULT 24 CHECK (passive_cap_hours > 0),
  -- Phase 2: Classic completion bonuses (inactive in Phase 1 RPCs).
  classic_bonus_enabled boolean NOT NULL DEFAULT false,
  classic_bonus_daily_cap integer NOT NULL DEFAULT 5 CHECK (classic_bonus_daily_cap >= 0),
  -- Eligibility: peak Bank Cash required before acquisition is offered.
  acquire_peak_required bigint NOT NULL DEFAULT 1000000000 CHECK (acquire_peak_required > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.tycoon_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.tycoon_levels (
  level smallint PRIMARY KEY CHECK (level BETWEEN 1 AND 7),
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  cost bigint NOT NULL CHECK (cost > 0),
  passive_per_hour bigint NOT NULL CHECK (passive_per_hour >= 0),
  classic_bonus bigint NOT NULL CHECK (classic_bonus >= 0)
);

COMMENT ON TABLE public.tycoon_levels IS
  'Franchise Tycoon upgrade ladder. Clients must never trust these values from the UI.';

INSERT INTO public.tycoon_levels (level, code, title, cost, passive_per_hour, classic_bonus) VALUES
  (1, 'acquisition', 'Franchise Acquisition', 1000000000, 100000, 1000000),
  (2, 'concessions', 'Premium Concessions', 100000000, 150000, 2000000),
  (3, 'suites', 'Luxury Suites', 250000000, 250000, 3000000),
  (4, 'seating', 'Seating Expansion', 500000000, 400000, 5000000),
  (5, 'broadcast', 'National Broadcasting Deal', 1000000000, 650000, 8000000),
  (6, 'district', 'Entertainment District', 2000000000, 1000000, 12000000),
  (7, 'arena', 'World-Class Arena Complex', 5000000000, 1500000, 20000000)
ON CONFLICT (level) DO UPDATE SET
  code = EXCLUDED.code,
  title = EXCLUDED.title,
  cost = EXCLUDED.cost,
  passive_per_hour = EXCLUDED.passive_per_hour,
  classic_bonus = EXCLUDED.classic_bonus;

-- ---------------------------------------------------------------------------
-- Ownership (one franchise per account)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tycoon_ownership (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  level smallint NOT NULL REFERENCES public.tycoon_levels (level),
  display_name text NOT NULL
    CHECK (char_length(trim(display_name)) BETWEEN 2 AND 32),
  primary_color text NOT NULL DEFAULT '#0B1F3A'
    CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  secondary_color text NOT NULL DEFAULT '#F26A2C'
    CHECK (secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  -- Snapshot of rates at the current level (replaced on upgrade; not stacked).
  passive_per_hour bigint NOT NULL CHECK (passive_per_hour >= 0),
  classic_bonus bigint NOT NULL CHECK (classic_bonus >= 0),
  -- Phase 2 accrual fields (written only when passive_enabled; unused in Phase 1).
  income_accrued bigint NOT NULL DEFAULT 0 CHECK (income_accrued >= 0),
  income_rate_snapshot bigint NOT NULL DEFAULT 0 CHECK (income_rate_snapshot >= 0),
  income_accrual_started_at timestamptz,
  income_last_settled_at timestamptz,
  -- Phase 2 Classic bonus daily counter (Pacific day key).
  classic_bonus_day date,
  classic_bonus_used integer NOT NULL DEFAULT 0 CHECK (classic_bonus_used >= 0),
  purchased_at timestamptz NOT NULL DEFAULT now(),
  upgraded_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tycoon_ownership_level_idx
  ON public.tycoon_ownership (level);

-- Append-only purchase / upgrade audit (idempotency + history).
CREATE TABLE IF NOT EXISTS public.tycoon_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  from_level smallint NOT NULL CHECK (from_level BETWEEN 0 AND 6),
  to_level smallint NOT NULL REFERENCES public.tycoon_levels (level),
  cost_paid bigint NOT NULL CHECK (cost_paid > 0),
  request_id text NOT NULL CHECK (char_length(request_id) BETWEEN 8 AND 80),
  passive_per_hour bigint NOT NULL,
  classic_bonus bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tycoon_purchases_level_once UNIQUE (user_id, to_level),
  CONSTRAINT tycoon_purchases_request_once UNIQUE (user_id, request_id),
  CONSTRAINT tycoon_purchases_step CHECK (to_level = from_level + 1)
);

CREATE INDEX IF NOT EXISTS tycoon_purchases_user_idx
  ON public.tycoon_purchases (user_id, created_at DESC);

ALTER TABLE public.tycoon_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tycoon_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tycoon_ownership ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tycoon_purchases ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.tycoon_settings, public.tycoon_levels,
  public.tycoon_ownership, public.tycoon_purchases
  FROM PUBLIC, anon, authenticated;

-- Public read of economy ladder (no user data). Ownership via RPCs only.
GRANT SELECT ON TABLE public.tycoon_levels TO anon, authenticated;
GRANT SELECT ON TABLE public.tycoon_settings TO authenticated;

DROP POLICY IF EXISTS tycoon_levels_select ON public.tycoon_levels;
CREATE POLICY tycoon_levels_select
  ON public.tycoon_levels FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS tycoon_settings_select ON public.tycoon_settings;
CREATE POLICY tycoon_settings_select
  ON public.tycoon_settings FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS tycoon_ownership_select_own ON public.tycoon_ownership;
CREATE POLICY tycoon_ownership_select_own
  ON public.tycoon_ownership FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS tycoon_purchases_select_own ON public.tycoon_purchases;
CREATE POLICY tycoon_purchases_select_own
  ON public.tycoon_purchases FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

GRANT SELECT ON TABLE public.tycoon_ownership TO authenticated;
GRANT SELECT ON TABLE public.tycoon_purchases TO authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_require_user()
RETURNS uuid
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'permanent_account_required' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_lock_user(p_uid uuid)
RETURNS void
LANGUAGE sql
AS $$ SELECT pg_advisory_xact_lock(hashtext('tycoon:' || p_uid::text)); $$;

-- Pacific calendar day for Phase 2 daily Classic bonus resets.
CREATE OR REPLACE FUNCTION public.tycoon_pacific_day(p_at timestamptz DEFAULT now())
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (p_at AT TIME ZONE 'America/Los_Angeles')::date;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_sanitize_name(p_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v text := trim(coalesce(p_name, ''));
BEGIN
  IF char_length(v) < 2 OR char_length(v) > 32 THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  IF v !~ '^[A-Za-z0-9][A-Za-z0-9 ._''-]{0,31}$' THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_sanitize_color(p_color text, p_fallback text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v text := upper(trim(coalesce(p_color, '')));
BEGIN
  IF v ~ '^#[0-9A-F]{6}$' THEN
    RETURN v;
  END IF;
  IF p_fallback ~ '^#[0-9A-Fa-f]{6}$' THEN
    RETURN upper(p_fallback);
  END IF;
  RAISE EXCEPTION 'invalid_color' USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_require_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_lock_user(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_pacific_day(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_sanitize_name(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_sanitize_color(text, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- State (read)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_get_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  s public.tycoon_settings%ROWTYPE;
  o public.tycoon_ownership%ROWTYPE;
  v_owned boolean := false;
  v_balance bigint := 0;
  v_peak bigint := 0;
  v_eligible boolean := false;
  v_next public.tycoon_levels%ROWTYPE;
  v_has_next boolean := false;
BEGIN
  SELECT * INTO s FROM public.tycoon_settings WHERE id;

  IF v_uid IS NOT NULL AND NOT v_anon THEN
    SELECT balance INTO v_balance FROM public.bank_accounts WHERE user_id = v_uid;
    v_balance := coalesce(v_balance, 0);
    BEGIN
      v_peak := public.bank_peak(v_uid);
    EXCEPTION WHEN undefined_function THEN
      v_peak := v_balance;
    END;
    SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = v_uid;
    v_owned := FOUND;
  END IF;

  v_eligible := v_uid IS NOT NULL AND NOT v_anon AND v_peak >= s.acquire_peak_required;

  IF v_owned AND o.level < 7 THEN
    SELECT * INTO v_next FROM public.tycoon_levels WHERE level = o.level + 1;
    v_has_next := FOUND;
  ELSIF NOT v_owned THEN
    SELECT * INTO v_next FROM public.tycoon_levels WHERE level = 1;
    v_has_next := FOUND;
  END IF;

  RETURN jsonb_build_object(
    'server_time', now(),
    'pacific_day', public.tycoon_pacific_day(now()),
    'settings', jsonb_build_object(
      'passive_enabled', s.passive_enabled,
      'passive_cap_hours', s.passive_cap_hours,
      'classic_bonus_enabled', s.classic_bonus_enabled,
      'classic_bonus_daily_cap', s.classic_bonus_daily_cap,
      'acquire_peak_required', s.acquire_peak_required
    ),
    'levels', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'level', l.level,
        'code', l.code,
        'title', l.title,
        'cost', l.cost,
        'passive_per_hour', l.passive_per_hour,
        'classic_bonus', l.classic_bonus
      ) ORDER BY l.level)
      FROM public.tycoon_levels l
    ), '[]'::jsonb),
    'bank', jsonb_build_object(
      'balance', v_balance,
      'peak', v_peak
    ),
    'eligible', v_eligible,
    'owned', CASE WHEN NOT v_owned THEN NULL ELSE jsonb_build_object(
      'level', o.level,
      'display_name', o.display_name,
      'primary_color', o.primary_color,
      'secondary_color', o.secondary_color,
      'passive_per_hour', o.passive_per_hour,
      'classic_bonus', o.classic_bonus,
      'income_accrued', o.income_accrued,
      'income_rate_snapshot', o.income_rate_snapshot,
      'income_accrual_started_at', o.income_accrual_started_at,
      'income_last_settled_at', o.income_last_settled_at,
      'classic_bonus_day', o.classic_bonus_day,
      'classic_bonus_used', o.classic_bonus_used,
      'purchased_at', o.purchased_at,
      'upgraded_at', o.upgraded_at
    ) END,
    'next', CASE WHEN NOT v_has_next THEN NULL ELSE jsonb_build_object(
      'level', v_next.level,
      'code', v_next.code,
      'title', v_next.title,
      'cost', v_next.cost,
      'passive_per_hour', v_next.passive_per_hour,
      'classic_bonus', v_next.classic_bonus,
      'can_afford', v_balance >= v_next.cost,
      'is_acquire', NOT v_owned
    ) END,
    'phase', jsonb_build_object(
      'earnings_active', false,
      'note', 'Phase 1: purchase and upgrades only. Passive income and Classic bonuses are dormant.'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_get_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_get_state() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Acquire (Level 1)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_purchase(
  p_request_id text,
  p_display_name text DEFAULT 'My Franchise',
  p_primary_color text DEFAULT '#0B1F3A',
  p_secondary_color text DEFAULT '#F26A2C'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public.tycoon_require_user();
  s public.tycoon_settings%ROWTYPE;
  lvl public.tycoon_levels%ROWTYPE;
  v_req text := trim(coalesce(p_request_id, ''));
  v_name text;
  v_primary text;
  v_secondary text;
  v_peak bigint;
  v_purchase_id uuid;
  v_posted boolean;
BEGIN
  IF char_length(v_req) < 8 OR char_length(v_req) > 80 THEN
    RAISE EXCEPTION 'invalid_request_id' USING ERRCODE = '22023';
  END IF;

  PERFORM public.tycoon_lock_user(v_uid);
  SELECT * INTO s FROM public.tycoon_settings WHERE id FOR UPDATE;
  SELECT * INTO lvl FROM public.tycoon_levels WHERE level = 1;

  -- Idempotent replay: same request already applied.
  IF EXISTS (
    SELECT 1 FROM public.tycoon_purchases WHERE user_id = v_uid AND request_id = v_req
  ) THEN
    RETURN public.tycoon_get_state();
  END IF;

  IF EXISTS (SELECT 1 FROM public.tycoon_ownership WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'already_owned' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    v_peak := public.bank_peak(v_uid);
  EXCEPTION WHEN undefined_function THEN
    SELECT coalesce(balance, 0) INTO v_peak FROM public.bank_accounts WHERE user_id = v_uid;
    v_peak := coalesce(v_peak, 0);
  END;

  IF v_peak < s.acquire_peak_required THEN
    RAISE EXCEPTION 'not_eligible' USING ERRCODE = 'P0001';
  END IF;

  v_name := public.tycoon_sanitize_name(p_display_name);
  v_primary := public.tycoon_sanitize_color(p_primary_color, '#0B1F3A');
  v_secondary := public.tycoon_sanitize_color(p_secondary_color, '#F26A2C');
  v_purchase_id := gen_random_uuid();

  -- Debit first; overdraft raises and rolls back the whole transaction.
  v_posted := public.bank_post(
    v_uid,
    -lvl.cost,
    'tycoon_acquire',
    v_purchase_id::text,
    jsonb_build_object(
      'request_id', v_req,
      'to_level', 1,
      'cost', lvl.cost,
      'purchase_id', v_purchase_id
    )
  );
  IF NOT v_posted THEN
    -- Unique source collision without a purchases row — treat as replay.
    RETURN public.tycoon_get_state();
  END IF;

  INSERT INTO public.tycoon_purchases (
    id, user_id, from_level, to_level, cost_paid, request_id,
    passive_per_hour, classic_bonus
  ) VALUES (
    v_purchase_id, v_uid, 0, 1, lvl.cost, v_req,
    lvl.passive_per_hour, lvl.classic_bonus
  );

  INSERT INTO public.tycoon_ownership (
    user_id, level, display_name, primary_color, secondary_color,
    passive_per_hour, classic_bonus,
    income_rate_snapshot, income_accrual_started_at, income_last_settled_at
  ) VALUES (
    v_uid, 1, v_name, v_primary, v_secondary,
    lvl.passive_per_hour, lvl.classic_bonus,
    -- Phase 2: snapshot ready; accrual stays dormant while passive_enabled = false.
    lvl.passive_per_hour, now(), now()
  );

  RETURN public.tycoon_get_state();
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_purchase(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_purchase(text, text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Upgrade (Level N → N+1, sequential)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_upgrade(
  p_request_id text,
  p_to_level smallint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public.tycoon_require_user();
  o public.tycoon_ownership%ROWTYPE;
  lvl public.tycoon_levels%ROWTYPE;
  v_req text := trim(coalesce(p_request_id, ''));
  v_to smallint := p_to_level;
  v_purchase_id uuid;
  v_posted boolean;
BEGIN
  IF char_length(v_req) < 8 OR char_length(v_req) > 80 THEN
    RAISE EXCEPTION 'invalid_request_id' USING ERRCODE = '22023';
  END IF;
  IF v_to IS NULL OR v_to < 2 OR v_to > 7 THEN
    RAISE EXCEPTION 'invalid_level' USING ERRCODE = '22023';
  END IF;

  PERFORM public.tycoon_lock_user(v_uid);

  IF EXISTS (
    SELECT 1 FROM public.tycoon_purchases WHERE user_id = v_uid AND request_id = v_req
  ) THEN
    RETURN public.tycoon_get_state();
  END IF;

  -- Already at or past this level (double tap / race).
  IF EXISTS (
    SELECT 1 FROM public.tycoon_purchases WHERE user_id = v_uid AND to_level = v_to
  ) THEN
    RETURN public.tycoon_get_state();
  END IF;

  SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_owned' USING ERRCODE = 'P0001';
  END IF;
  IF o.level + 1 <> v_to THEN
    RAISE EXCEPTION 'level_skip' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO lvl FROM public.tycoon_levels WHERE level = v_to;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_level' USING ERRCODE = '22023';
  END IF;

  v_purchase_id := gen_random_uuid();
  v_posted := public.bank_post(
    v_uid,
    -lvl.cost,
    'tycoon_upgrade',
    v_purchase_id::text,
    jsonb_build_object(
      'request_id', v_req,
      'from_level', o.level,
      'to_level', v_to,
      'cost', lvl.cost,
      'purchase_id', v_purchase_id
    )
  );
  IF NOT v_posted THEN
    RETURN public.tycoon_get_state();
  END IF;

  INSERT INTO public.tycoon_purchases (
    id, user_id, from_level, to_level, cost_paid, request_id,
    passive_per_hour, classic_bonus
  ) VALUES (
    v_purchase_id, v_uid, o.level, v_to, lvl.cost, v_req,
    lvl.passive_per_hour, lvl.classic_bonus
  );

  -- Replace rates (do not stack). Preserve accrued balance for Phase 2 historical settle.
  UPDATE public.tycoon_ownership
  SET level = v_to,
      passive_per_hour = lvl.passive_per_hour,
      classic_bonus = lvl.classic_bonus,
      -- Phase 2: keep income_accrued; refresh rate snapshot from the new level.
      income_rate_snapshot = lvl.passive_per_hour,
      income_accrual_started_at = coalesce(income_accrual_started_at, now()),
      upgraded_at = now(),
      updated_at = now()
  WHERE user_id = v_uid;

  RETURN public.tycoon_get_state();
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_upgrade(text, smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_upgrade(text, smallint) TO authenticated;

-- ---------------------------------------------------------------------------
-- Cosmetics (no Bank spend)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_set_identity(
  p_display_name text,
  p_primary_color text DEFAULT NULL,
  p_secondary_color text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public.tycoon_require_user();
  o public.tycoon_ownership%ROWTYPE;
BEGIN
  PERFORM public.tycoon_lock_user(v_uid);
  SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_owned' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.tycoon_ownership
  SET display_name = public.tycoon_sanitize_name(p_display_name),
      primary_color = public.tycoon_sanitize_color(
        coalesce(p_primary_color, o.primary_color), o.primary_color
      ),
      secondary_color = public.tycoon_sanitize_color(
        coalesce(p_secondary_color, o.secondary_color), o.secondary_color
      ),
      updated_at = now()
  WHERE user_id = v_uid;

  RETURN public.tycoon_get_state();
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_set_identity(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_set_identity(text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Phase 2 stubs (present, gated OFF — do not wire Classic submit / cron yet)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_settle_passive(p_uid uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.tycoon_settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.tycoon_settings WHERE id;
  IF NOT s.passive_enabled THEN
    RETURN 0;
  END IF;
  -- Phase 2: compute hours since last settle (cap), credit bank_post tycoon_passive,
  -- preserve historical rate via income_rate_snapshot across upgrades.
  RAISE EXCEPTION 'not_implemented' USING ERRCODE = 'P0001';
END;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_try_classic_bonus(p_uid uuid, p_run_id text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.tycoon_settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.tycoon_settings WHERE id;
  IF NOT s.classic_bonus_enabled THEN
    RETURN 0;
  END IF;
  -- Phase 2: Pacific daily cap (classic_bonus_daily_cap), ledger kind tycoon_classic_bonus.
  RAISE EXCEPTION 'not_implemented' USING ERRCODE = 'P0001';
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_settle_passive(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_try_classic_bonus(uuid, text) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tycoon_purchase(text, text, text, text) IS
  'Acquire Franchise Tycoon Level 1 for Bank Cash. Idempotent on request_id.';
COMMENT ON FUNCTION public.tycoon_upgrade(text, smallint) IS
  'Buy the next Tycoon level with Bank Cash. Sequential only. Idempotent on request_id.';
COMMENT ON FUNCTION public.tycoon_get_state() IS
  'Franchise Tycoon snapshot for the signed-in permanent account (or empty guest view).';
