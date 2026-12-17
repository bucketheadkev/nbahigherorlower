-- Franchise Tycoon economy rebalance (2026-12-16).
-- $25M entry, 10 categories × 10 sequential upgrades, additive daily income,
-- arena stages from total upgrades. Staging-first. Safe to re-run.
--
-- Does not refund or credit Bank. Existing ownership, accrued income, Bank
-- balances, Wall of Fame rows, and Classic/Trivia ledgers are preserved.
-- Requires 20261212_1 and 20261212_2.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

ALTER TABLE public.tycoon_settings
  ADD COLUMN IF NOT EXISTS acquire_cost bigint NOT NULL DEFAULT 25000000;

UPDATE public.tycoon_settings
SET acquire_cost = 25000000,
    acquire_peak_required = 25000000,
    updated_at = now()
WHERE id;

COMMENT ON COLUMN public.tycoon_settings.acquire_cost IS
  'Available Bank required and charged to acquire a Franchise. Peak is not required.';
COMMENT ON COLUMN public.tycoon_settings.acquire_peak_required IS
  'Legacy column. Eligibility now uses acquire_cost and available Bank, not peak.';

-- ---------------------------------------------------------------------------
-- Economy tables (authoritative prices and arena stages)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tycoon_categories (
  code text PRIMARY KEY,
  title text NOT NULL,
  blurb text NOT NULL,
  sort_order smallint NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS public.tycoon_upgrade_steps (
  level smallint PRIMARY KEY CHECK (level BETWEEN 1 AND 10),
  cost bigint NOT NULL CHECK (cost > 0),
  income_add_daily bigint NOT NULL CHECK (income_add_daily > 0)
);

INSERT INTO public.tycoon_categories (code, title, blurb, sort_order) VALUES
  ('arena_capacity', 'Arena Capacity', 'Open more seats for every home night.', 1),
  ('ticket_sales', 'Ticket Sales', 'Fill the building with a stronger gate.', 2),
  ('concessions', 'Concessions', 'Turn every sold-out night into a richer take.', 3),
  ('merchandise', 'Merchandise', 'Make the franchise wearable after the final buzzer.', 4),
  ('broadcasting', 'Broadcasting', 'Carry the franchise beyond the arena walls.', 5),
  ('sponsorships', 'Sponsorships', 'Lock in partners who pay to stand with the club.', 6),
  ('luxury_suites', 'Luxury Suites', 'Private boxes for the highest-value nights.', 7),
  ('parking', 'Parking', 'Capture the arrival and departure of every crowd.', 8),
  ('entertainment', 'Entertainment', 'Keep the arena alive before and after tip-off.', 9),
  ('global_expansion', 'Global Expansion', 'Take the franchise name into new markets.', 10)
ON CONFLICT (code) DO UPDATE SET
  title = EXCLUDED.title,
  blurb = EXCLUDED.blurb,
  sort_order = EXCLUDED.sort_order;

INSERT INTO public.tycoon_upgrade_steps (level, cost, income_add_daily) VALUES
  (1, 30000000, 1500000),
  (2, 40000000, 1750000),
  (3, 55000000, 2000000),
  (4, 75000000, 2250000),
  (5, 100000000, 2500000),
  (6, 150000000, 3000000),
  (7, 225000000, 3500000),
  (8, 350000000, 4000000),
  (9, 550000000, 5000000),
  (10, 850000000, 6000000)
ON CONFLICT (level) DO UPDATE SET
  cost = EXCLUDED.cost,
  income_add_daily = EXCLUDED.income_add_daily;

-- Arena stages reuse tycoon_levels. Evolution has no fee and no income multiplier.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.tycoon_levels'::regclass
      AND c.contype = 'c'
  LOOP
    EXECUTE format('ALTER TABLE public.tycoon_levels DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.tycoon_levels
  DROP CONSTRAINT IF EXISTS tycoon_levels_level_check;
ALTER TABLE public.tycoon_levels
  ADD CONSTRAINT tycoon_levels_level_check CHECK (level BETWEEN 1 AND 10);

INSERT INTO public.tycoon_levels (level, code, title, cost, passive_per_hour, classic_bonus) VALUES
  (1, 'community', 'Community Arena', 25000000, 0, 1000000),
  (2, 'local', 'Local Arena', 1, 0, 2000000),
  (3, 'city', 'City Arena', 1, 0, 3000000),
  (4, 'regional', 'Regional Arena', 1, 0, 5000000),
  (5, 'metropolitan', 'Metropolitan Arena', 1, 0, 8000000),
  (6, 'professional', 'Professional Arena', 1, 0, 12000000),
  (7, 'allstar', 'All-Star Arena', 1, 0, 16000000),
  (8, 'championship', 'Championship Arena', 1, 0, 18000000),
  (9, 'world_class', 'World-Class Arena', 1, 0, 20000000),
  (10, 'billionaire', 'Billionaire Arena', 1, 0, 20000000)
ON CONFLICT (level) DO UPDATE SET
  code = EXCLUDED.code,
  title = EXCLUDED.title,
  cost = EXCLUDED.cost,
  passive_per_hour = EXCLUDED.passive_per_hour,
  classic_bonus = EXCLUDED.classic_bonus;

ALTER TABLE public.tycoon_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tycoon_upgrade_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tycoon_categories, public.tycoon_upgrade_steps FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.tycoon_categories, public.tycoon_upgrade_steps TO anon, authenticated;

DROP POLICY IF EXISTS tycoon_categories_select ON public.tycoon_categories;
CREATE POLICY tycoon_categories_select
  ON public.tycoon_categories FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS tycoon_upgrade_steps_select ON public.tycoon_upgrade_steps;
CREATE POLICY tycoon_upgrade_steps_select
  ON public.tycoon_upgrade_steps FOR SELECT TO anon, authenticated
  USING (true);

-- ---------------------------------------------------------------------------
-- Ownership + purchase audit
-- ---------------------------------------------------------------------------

ALTER TABLE public.tycoon_ownership
  ADD COLUMN IF NOT EXISTS upgrade_levels jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS upgrades_purchased smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS passive_per_day bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS economy_version smallint NOT NULL DEFAULT 1;

ALTER TABLE public.tycoon_purchases
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS income_add_daily bigint NOT NULL DEFAULT 0;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.tycoon_purchases'::regclass
      AND c.contype IN ('c', 'f', 'u')
      AND c.conname <> 'tycoon_purchases_request_once'
  LOOP
    EXECUTE format('ALTER TABLE public.tycoon_purchases DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.tycoon_purchases
  DROP CONSTRAINT IF EXISTS tycoon_purchases_level_once;
ALTER TABLE public.tycoon_purchases
  DROP CONSTRAINT IF EXISTS tycoon_purchases_step;

CREATE UNIQUE INDEX IF NOT EXISTS tycoon_purchases_category_step_uidx
  ON public.tycoon_purchases (user_id, category, to_level)
  WHERE category IS NOT NULL;

COMMENT ON COLUMN public.tycoon_ownership.passive_per_day IS
  'Authoritative daily passive income. Accrual uses this rate, not a displayed hourly figure.';
COMMENT ON COLUMN public.tycoon_ownership.income_rate_snapshot IS
  'Daily rate for the open accrual segment. Upgrade settles the previous rate first.';
COMMENT ON COLUMN public.tycoon_ownership.income_carry_units IS
  'Remainder of (elapsed_ms × daily rate) not yet converted to whole Bank dollars (mod 86_400_000).';

-- ---------------------------------------------------------------------------
-- Economy helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_category_level(p_levels jsonb, p_code text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT greatest(0, least(10, coalesce((p_levels ->> p_code)::integer, 0)));
$$;

CREATE OR REPLACE FUNCTION public.tycoon_upgrades_purchased(p_levels jsonb)
RETURNS integer
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(sum(public.tycoon_category_level(p_levels, c.code)), 0)::integer
  FROM public.tycoon_categories c;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_daily_income(p_levels jsonb)
RETURNS bigint
LANGUAGE sql
STABLE
AS $$
  SELECT (
    5000000 + coalesce((
      SELECT sum(s.income_add_daily)
      FROM public.tycoon_categories c
      JOIN public.tycoon_upgrade_steps s
        ON s.level <= public.tycoon_category_level(p_levels, c.code)
    ), 0)
  )::bigint;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_arena_level(p_upgrades integer)
RETURNS smallint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN coalesce(p_upgrades, 0) >= 100 THEN 10
    WHEN p_upgrades >= 80 THEN 9
    WHEN p_upgrades >= 65 THEN 8
    WHEN p_upgrades >= 50 THEN 7
    WHEN p_upgrades >= 40 THEN 6
    WHEN p_upgrades >= 30 THEN 5
    WHEN p_upgrades >= 20 THEN 4
    WHEN p_upgrades >= 10 THEN 3
    WHEN p_upgrades >= 5 THEN 2
    ELSE 1
  END::smallint;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_empty_levels()
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'arena_capacity', 0,
    'ticket_sales', 0,
    'concessions', 0,
    'merchandise', 0,
    'broadcasting', 0,
    'sponsorships', 0,
    'luxury_suites', 0,
    'parking', 0,
    'entertainment', 0,
    'global_expansion', 0
  );
$$;

REVOKE ALL ON FUNCTION public.tycoon_category_level(jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_upgrades_purchased(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_daily_income(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_arena_level(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_empty_levels() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Accrual uses daily rates and an 86_400_000 modulus
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_accrue_at(p_uid uuid, p_now timestamptz)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.tycoon_settings%ROWTYPE;
  o public.tycoon_ownership%ROWTYPE;
  v_now timestamptz := coalesce(p_now, now());
  v_start timestamptz;
  v_last timestamptz;
  v_window_end timestamptz;
  v_effective timestamptz;
  v_elapsed_ms bigint;
  v_units numeric;
  v_add bigint;
  v_carry bigint;
  v_rate bigint;
BEGIN
  IF p_uid IS NULL THEN
    RETURN 0;
  END IF;

  SELECT * INTO s FROM public.tycoon_settings WHERE id;
  IF NOT FOUND OR NOT s.passive_enabled THEN
    RETURN 0;
  END IF;

  SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = p_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  v_rate := greatest(0, coalesce(nullif(o.income_rate_snapshot, 0), o.passive_per_day, 0));
  v_start := coalesce(
    o.income_accrual_started_at,
    public.tycoon_effective_accrual_start(o.purchased_at, s.passive_activated_at)
  );
  v_start := greatest(
    v_start,
    public.tycoon_effective_accrual_start(o.purchased_at, s.passive_activated_at)
  );
  v_last := coalesce(o.income_last_settled_at, v_start);
  IF v_last < v_start THEN
    v_last := v_start;
  END IF;

  v_window_end := v_start + make_interval(hours => s.passive_cap_hours);
  v_effective := least(v_now, v_window_end);
  IF v_effective <= v_last OR v_rate <= 0 THEN
    UPDATE public.tycoon_ownership
    SET income_accrual_started_at = coalesce(income_accrual_started_at, v_start),
        income_last_settled_at = coalesce(income_last_settled_at, v_last),
        income_rate_snapshot = coalesce(nullif(income_rate_snapshot, 0), v_rate),
        updated_at = now()
    WHERE user_id = p_uid
      AND (
        income_accrual_started_at IS NULL
        OR income_last_settled_at IS NULL
        OR coalesce(income_rate_snapshot, 0) = 0
      );
    RETURN coalesce(o.income_accrued, 0);
  END IF;

  v_elapsed_ms := greatest(
    0,
    floor(extract(epoch FROM (v_effective - v_last)) * 1000)::bigint
  );
  -- units = carry + ms × daily rate; dollars = units / 86_400_000
  v_units := coalesce(o.income_carry_units, 0)::numeric + (v_elapsed_ms::numeric * v_rate::numeric);
  v_add := floor(v_units / 86400000)::bigint;
  v_carry := (v_units - (v_add::numeric * 86400000))::bigint;

  UPDATE public.tycoon_ownership
  SET income_accrued = income_accrued + v_add,
      income_carry_units = greatest(0, v_carry),
      income_accrual_started_at = v_start,
      income_last_settled_at = v_effective,
      income_rate_snapshot = v_rate,
      updated_at = now()
  WHERE user_id = p_uid
  RETURNING income_accrued INTO o.income_accrued;

  RETURN coalesce(o.income_accrued, 0);
END;
$$;

-- ---------------------------------------------------------------------------
-- Migrate existing owners once. Preserve franchises, accrued income, Bank.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  o record;
  s public.tycoon_settings%ROWTYPE;
  v_levels jsonb;
  v_old_daily bigint;
  v_new_daily bigint;
  v_upgrades integer;
  v_arena smallint;
  v_now timestamptz := now();
  v_start timestamptz;
  v_last timestamptz;
  v_window_end timestamptz;
  v_effective timestamptz;
  v_elapsed_ms bigint;
  v_units numeric;
  v_add bigint;
  v_carry bigint;
BEGIN
  SELECT * INTO s FROM public.tycoon_settings WHERE id;

  FOR o IN
    SELECT * FROM public.tycoon_ownership WHERE coalesce(economy_version, 1) < 2
  LOOP
    -- Settle any open window at the previous rate before changing it.
    IF coalesce(o.income_rate_snapshot, 0) > 0 AND coalesce(o.income_rate_snapshot, 0) < 5000000 THEN
      v_old_daily := o.income_rate_snapshot * 24;
      v_carry := coalesce(o.income_carry_units, 0) * 24;
    ELSE
      v_old_daily := greatest(coalesce(o.income_rate_snapshot, 0), coalesce(o.passive_per_day, 0), coalesce(o.passive_per_hour, 0) * 24);
      v_carry := coalesce(o.income_carry_units, 0);
    END IF;

    IF s.passive_enabled AND v_old_daily > 0 THEN
      v_start := coalesce(
        o.income_accrual_started_at,
        public.tycoon_effective_accrual_start(o.purchased_at, s.passive_activated_at)
      );
      v_start := greatest(
        v_start,
        public.tycoon_effective_accrual_start(o.purchased_at, s.passive_activated_at)
      );
      v_last := coalesce(o.income_last_settled_at, v_start);
      IF v_last < v_start THEN
        v_last := v_start;
      END IF;
      v_window_end := v_start + make_interval(hours => coalesce(s.passive_cap_hours, 24));
      v_effective := least(v_now, v_window_end);
      IF v_effective > v_last THEN
        v_elapsed_ms := greatest(0, floor(extract(epoch FROM (v_effective - v_last)) * 1000)::bigint);
        v_units := v_carry::numeric + (v_elapsed_ms::numeric * v_old_daily::numeric);
        v_add := floor(v_units / 86400000)::bigint;
        v_carry := (v_units - (v_add::numeric * 86400000))::bigint;
        UPDATE public.tycoon_ownership
        SET income_accrued = income_accrued + v_add,
            income_carry_units = greatest(0, v_carry),
            income_accrual_started_at = v_start,
            income_last_settled_at = v_effective
        WHERE user_id = o.user_id;
      ELSE
        UPDATE public.tycoon_ownership
        SET income_carry_units = greatest(0, v_carry)
        WHERE user_id = o.user_id;
      END IF;
    ELSE
      UPDATE public.tycoon_ownership
      SET income_carry_units = greatest(0, v_carry)
      WHERE user_id = o.user_id;
    END IF;

    v_levels := public.tycoon_empty_levels();
    -- Preserve equivalent purchased upgrades from the previous sequential ladder.
    IF o.level >= 2 THEN
      v_levels := jsonb_set(v_levels, '{concessions}', '1'::jsonb);
    END IF;
    IF o.level >= 3 THEN
      v_levels := jsonb_set(v_levels, '{luxury_suites}', '1'::jsonb);
    END IF;
    IF o.level >= 4 THEN
      v_levels := jsonb_set(v_levels, '{arena_capacity}', '1'::jsonb);
    END IF;
    IF o.level >= 5 THEN
      v_levels := jsonb_set(v_levels, '{broadcasting}', '1'::jsonb);
    END IF;
    IF o.level >= 6 THEN
      v_levels := jsonb_set(v_levels, '{entertainment}', '1'::jsonb);
    END IF;
    IF o.level >= 7 THEN
      v_levels := jsonb_set(v_levels, '{global_expansion}', '1'::jsonb);
    END IF;

    v_upgrades := public.tycoon_upgrades_purchased(v_levels);
    v_new_daily := public.tycoon_daily_income(v_levels);
    v_arena := public.tycoon_arena_level(v_upgrades);

    UPDATE public.tycoon_ownership
    SET upgrade_levels = v_levels,
        upgrades_purchased = v_upgrades,
        passive_per_day = v_new_daily,
        passive_per_hour = v_new_daily,
        income_rate_snapshot = v_new_daily,
        level = v_arena,
        economy_version = 2,
        updated_at = v_now
    WHERE user_id = o.user_id;
  END LOOP;

  UPDATE public.tycoon_purchases
  SET category = CASE to_level
    WHEN 1 THEN 'acquire'
    WHEN 2 THEN 'concessions'
    WHEN 3 THEN 'luxury_suites'
    WHEN 4 THEN 'arena_capacity'
    WHEN 5 THEN 'broadcasting'
    WHEN 6 THEN 'entertainment'
    WHEN 7 THEN 'global_expansion'
    ELSE category
  END
  WHERE category IS NULL;
END $$;

-- ---------------------------------------------------------------------------
-- State
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_get_state()
RETURNS jsonb
LANGUAGE plpgsql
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
  v_now timestamptz := now();
  v_cap_ms bigint := 0;
  v_classic_left integer := 0;
  v_day date;
  v_cost bigint := 25000000;
  v_arena public.tycoon_levels%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.tycoon_settings WHERE id;
  v_cost := coalesce(s.acquire_cost, 25000000);

  IF v_uid IS NOT NULL AND NOT v_anon THEN
    IF s.passive_enabled THEN
      PERFORM public.tycoon_accrue_at(v_uid, v_now);
    END IF;
    SELECT balance INTO v_balance FROM public.bank_accounts WHERE user_id = v_uid;
    v_balance := coalesce(v_balance, 0);
    BEGIN
      v_peak := public.bank_peak(v_uid);
    EXCEPTION WHEN undefined_function THEN
      v_peak := v_balance;
    END;
    SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = v_uid;
    v_owned := FOUND;
    IF v_owned THEN
      v_cap_ms := public.tycoon_cap_remaining_ms(v_uid, v_now);
      v_day := public.tycoon_pacific_day(v_now);
      IF o.classic_bonus_day IS DISTINCT FROM v_day THEN
        v_classic_left := s.classic_bonus_daily_cap;
      ELSE
        v_classic_left := greatest(0, s.classic_bonus_daily_cap - coalesce(o.classic_bonus_used, 0));
      END IF;
      SELECT * INTO v_arena FROM public.tycoon_levels WHERE level = o.level;
    END IF;
  END IF;

  v_eligible := v_uid IS NOT NULL AND NOT v_anon AND v_balance >= v_cost;

  RETURN jsonb_build_object(
    'server_time', v_now,
    'pacific_day', public.tycoon_pacific_day(v_now),
    'settings', jsonb_build_object(
      'passive_enabled', s.passive_enabled,
      'passive_cap_hours', s.passive_cap_hours,
      'passive_activated_at', s.passive_activated_at,
      'classic_bonus_enabled', s.classic_bonus_enabled,
      'classic_bonus_daily_cap', s.classic_bonus_daily_cap,
      'classic_bonus_activated_at', s.classic_bonus_activated_at,
      'acquire_peak_required', v_cost,
      'acquire_cost', v_cost
    ),
    'levels', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'level', l.level,
        'code', l.code,
        'title', l.title,
        'cost', l.cost,
        'passive_per_hour', 0,
        'classic_bonus', l.classic_bonus
      ) ORDER BY l.level)
      FROM public.tycoon_levels l
    ), '[]'::jsonb),
    'upgrade_steps', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'level', st.level,
        'cost', st.cost,
        'income_add_daily', st.income_add_daily
      ) ORDER BY st.level)
      FROM public.tycoon_upgrade_steps st
    ), '[]'::jsonb),
    'bank', jsonb_build_object(
      'balance', v_balance,
      'peak', v_peak
    ),
    'eligible', v_eligible,
    'owned', CASE WHEN NOT v_owned THEN NULL ELSE jsonb_build_object(
      'level', o.level,
      'arena_name', coalesce(v_arena.title, 'Community Arena'),
      'upgrades_purchased', o.upgrades_purchased,
      'upgrade_levels', coalesce(o.upgrade_levels, public.tycoon_empty_levels()),
      'display_name', o.display_name,
      'primary_color', o.primary_color,
      'secondary_color', o.secondary_color,
      'passive_per_day', o.passive_per_day,
      'passive_per_hour', o.passive_per_day,
      'classic_bonus', o.classic_bonus,
      'income_accrued', o.income_accrued,
      'income_carry_units', o.income_carry_units,
      'income_rate_snapshot', o.income_rate_snapshot,
      'income_accrual_started_at', o.income_accrual_started_at,
      'income_last_settled_at', o.income_last_settled_at,
      'classic_bonus_day', o.classic_bonus_day,
      'classic_bonus_used', o.classic_bonus_used,
      'purchased_at', o.purchased_at,
      'upgraded_at', o.upgraded_at
    ) END,
    'categories', CASE WHEN NOT v_owned THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'code', c.code,
        'title', c.title,
        'blurb', c.blurb,
        'level', public.tycoon_category_level(o.upgrade_levels, c.code),
        'max_level', 10,
        'completed', public.tycoon_category_level(o.upgrade_levels, c.code) >= 10,
        'next_level', CASE
          WHEN public.tycoon_category_level(o.upgrade_levels, c.code) >= 10 THEN NULL
          ELSE public.tycoon_category_level(o.upgrade_levels, c.code) + 1
        END,
        'next_cost', CASE
          WHEN public.tycoon_category_level(o.upgrade_levels, c.code) >= 10 THEN NULL
          ELSE (SELECT st.cost FROM public.tycoon_upgrade_steps st
                WHERE st.level = public.tycoon_category_level(o.upgrade_levels, c.code) + 1)
        END,
        'can_afford', CASE
          WHEN public.tycoon_category_level(o.upgrade_levels, c.code) >= 10 THEN false
          ELSE v_balance >= (SELECT st.cost FROM public.tycoon_upgrade_steps st
                             WHERE st.level = public.tycoon_category_level(o.upgrade_levels, c.code) + 1)
        END
      ) ORDER BY c.sort_order)
      FROM public.tycoon_categories c
    ), '[]'::jsonb) END,
    'earnings', CASE WHEN NOT v_owned THEN NULL ELSE jsonb_build_object(
      'collectible', coalesce(o.income_accrued, 0),
      'daily_income', coalesce(o.passive_per_day, 0),
      'hourly_income', 0,
      'cap_remaining_ms', v_cap_ms,
      'cap_hours', s.passive_cap_hours,
      'capped', s.passive_enabled AND v_cap_ms <= 0,
      'passive_enabled', s.passive_enabled
    ) END,
    'classic_revenue', CASE WHEN NOT v_owned THEN NULL ELSE jsonb_build_object(
      'bonus_per_run', coalesce(o.classic_bonus, 0),
      'daily_cap', s.classic_bonus_daily_cap,
      'used_today', CASE
        WHEN o.classic_bonus_day IS DISTINCT FROM public.tycoon_pacific_day(v_now) THEN 0
        ELSE coalesce(o.classic_bonus_used, 0)
      END,
      'remaining_today', v_classic_left,
      'enabled', s.classic_bonus_enabled,
      'pacific_day', public.tycoon_pacific_day(v_now)
    ) END,
    'next', CASE
      WHEN v_owned THEN NULL
      ELSE jsonb_build_object(
        'level', 1,
        'code', 'acquisition',
        'title', 'Community Arena',
        'cost', v_cost,
        'passive_per_hour', 0,
        'classic_bonus', 1000000,
        'can_afford', v_balance >= v_cost,
        'is_acquire', true
      )
    END,
    'phase', jsonb_build_object(
      'earnings_active', s.passive_enabled OR s.classic_bonus_enabled,
      'passive_enabled', s.passive_enabled,
      'classic_bonus_enabled', s.classic_bonus_enabled,
      'note', CASE
        WHEN s.passive_enabled OR s.classic_bonus_enabled THEN
          'Franchise earnings active on this environment.'
        ELSE
          'Franchise earnings flags are OFF.'
      END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_get_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_get_state() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Acquire at $25M available Bank. No $1B peak gate.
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
  v_req text := trim(coalesce(p_request_id, ''));
  v_name text;
  v_primary text;
  v_secondary text;
  v_balance bigint := 0;
  v_cost bigint;
  v_purchase_id uuid;
  v_posted boolean;
  v_now timestamptz := now();
  v_start timestamptz;
  v_levels jsonb := public.tycoon_empty_levels();
  v_daily bigint;
BEGIN
  IF char_length(v_req) < 8 OR char_length(v_req) > 80 THEN
    RAISE EXCEPTION 'invalid_request_id' USING ERRCODE = '22023';
  END IF;

  PERFORM public.tycoon_lock_user(v_uid);
  SELECT * INTO s FROM public.tycoon_settings WHERE id FOR UPDATE;
  v_cost := coalesce(s.acquire_cost, 25000000);
  v_daily := public.tycoon_daily_income(v_levels);

  IF EXISTS (
    SELECT 1 FROM public.tycoon_purchases WHERE user_id = v_uid AND request_id = v_req
  ) THEN
    RETURN public.tycoon_get_state();
  END IF;

  IF EXISTS (SELECT 1 FROM public.tycoon_ownership WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'already_owned' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(balance, 0) INTO v_balance FROM public.bank_accounts WHERE user_id = v_uid;
  IF coalesce(v_balance, 0) < v_cost THEN
    RAISE EXCEPTION 'not_eligible' USING ERRCODE = 'P0001';
  END IF;

  v_name := public.tycoon_sanitize_name(p_display_name);
  v_primary := public.tycoon_sanitize_color(p_primary_color, '#0B1F3A');
  v_secondary := public.tycoon_sanitize_color(p_secondary_color, '#F26A2C');
  v_purchase_id := gen_random_uuid();
  v_start := public.tycoon_effective_accrual_start(v_now, s.passive_activated_at);

  v_posted := public.bank_post(
    v_uid,
    -v_cost,
    'tycoon_acquire',
    v_purchase_id::text,
    jsonb_build_object(
      'request_id', v_req,
      'to_level', 1,
      'cost', v_cost,
      'purchase_id', v_purchase_id
    )
  );
  IF NOT v_posted THEN
    RETURN public.tycoon_get_state();
  END IF;

  INSERT INTO public.tycoon_purchases (
    id, user_id, from_level, to_level, cost_paid, request_id,
    passive_per_hour, classic_bonus, category, income_add_daily
  ) VALUES (
    v_purchase_id, v_uid, 0, 1, v_cost, v_req,
    v_daily, 1000000, 'acquire', 0
  );

  INSERT INTO public.tycoon_ownership (
    user_id, level, display_name, primary_color, secondary_color,
    passive_per_hour, passive_per_day, classic_bonus,
    upgrade_levels, upgrades_purchased, economy_version,
    income_accrued, income_carry_units, income_rate_snapshot,
    income_accrual_started_at, income_last_settled_at,
    purchased_at, upgraded_at
  ) VALUES (
    v_uid, 1, v_name, v_primary, v_secondary,
    v_daily, v_daily, 1000000,
    v_levels, 0, 2,
    0, 0, v_daily,
    v_start, v_start,
    v_now, v_now
  );

  RETURN public.tycoon_get_state();
END;
$$;

-- Legacy sequential upgrade. New clients call the category overload.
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
BEGIN
  RAISE EXCEPTION 'invalid_level' USING ERRCODE = '22023';
END;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_upgrade(
  p_request_id text,
  p_category text,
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
  s public.tycoon_settings%ROWTYPE;
  step public.tycoon_upgrade_steps%ROWTYPE;
  stage public.tycoon_levels%ROWTYPE;
  v_req text := trim(coalesce(p_request_id, ''));
  v_cat text := trim(coalesce(p_category, ''));
  v_to smallint := p_to_level;
  v_from integer;
  v_purchase_id uuid;
  v_posted boolean;
  v_now timestamptz := now();
  v_levels jsonb;
  v_upgrades integer;
  v_daily bigint;
  v_arena smallint;
BEGIN
  IF char_length(v_req) < 8 OR char_length(v_req) > 80 THEN
    RAISE EXCEPTION 'invalid_request_id' USING ERRCODE = '22023';
  END IF;
  IF v_to IS NULL OR v_to < 1 OR v_to > 10 THEN
    RAISE EXCEPTION 'invalid_level' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tycoon_categories WHERE code = v_cat) THEN
    RAISE EXCEPTION 'invalid_level' USING ERRCODE = '22023';
  END IF;

  PERFORM public.tycoon_lock_user(v_uid);
  SELECT * INTO s FROM public.tycoon_settings WHERE id;

  IF EXISTS (
    SELECT 1 FROM public.tycoon_purchases WHERE user_id = v_uid AND request_id = v_req
  ) THEN
    RETURN public.tycoon_get_state();
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tycoon_purchases
    WHERE user_id = v_uid AND category = v_cat AND to_level = v_to
  ) THEN
    RETURN public.tycoon_get_state();
  END IF;

  SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_owned' USING ERRCODE = 'P0001';
  END IF;

  v_from := public.tycoon_category_level(o.upgrade_levels, v_cat);
  IF v_from + 1 <> v_to THEN
    RAISE EXCEPTION 'level_skip' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO step FROM public.tycoon_upgrade_steps WHERE level = v_to;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_level' USING ERRCODE = '22023';
  END IF;

  -- Fold outstanding time at the previous daily rate before switching.
  IF s.passive_enabled THEN
    PERFORM public.tycoon_accrue_at(v_uid, v_now);
  END IF;

  v_purchase_id := gen_random_uuid();
  v_posted := public.bank_post(
    v_uid,
    -step.cost,
    'tycoon_upgrade',
    v_purchase_id::text,
    jsonb_build_object(
      'request_id', v_req,
      'category', v_cat,
      'from_level', v_from,
      'to_level', v_to,
      'cost', step.cost,
      'purchase_id', v_purchase_id
    )
  );
  IF NOT v_posted THEN
    RETURN public.tycoon_get_state();
  END IF;

  v_levels := jsonb_set(coalesce(o.upgrade_levels, public.tycoon_empty_levels()), ARRAY[v_cat], to_jsonb(v_to), true);
  v_upgrades := public.tycoon_upgrades_purchased(v_levels);
  v_daily := public.tycoon_daily_income(v_levels);
  v_arena := public.tycoon_arena_level(v_upgrades);
  SELECT * INTO stage FROM public.tycoon_levels WHERE level = v_arena;

  INSERT INTO public.tycoon_purchases (
    id, user_id, from_level, to_level, cost_paid, request_id,
    passive_per_hour, classic_bonus, category, income_add_daily
  ) VALUES (
    v_purchase_id, v_uid, v_from, v_to, step.cost, v_req,
    v_daily, coalesce(stage.classic_bonus, o.classic_bonus), v_cat, step.income_add_daily
  );

  UPDATE public.tycoon_ownership
  SET upgrade_levels = v_levels,
      upgrades_purchased = v_upgrades,
      level = v_arena,
      passive_per_day = v_daily,
      passive_per_hour = v_daily,
      classic_bonus = greatest(classic_bonus, coalesce(stage.classic_bonus, classic_bonus)),
      income_rate_snapshot = v_daily,
      upgraded_at = v_now,
      updated_at = v_now
  WHERE user_id = v_uid;

  RETURN public.tycoon_get_state();
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_upgrade(text, smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_upgrade(text, smallint) TO authenticated;
REVOKE ALL ON FUNCTION public.tycoon_upgrade(text, text, smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_upgrade(text, text, smallint) TO authenticated;

-- ---------------------------------------------------------------------------
-- Collect: resume earning after the authoritative collectible is posted
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_collect_earnings(p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public.tycoon_require_user();
  s public.tycoon_settings%ROWTYPE;
  o public.tycoon_ownership%ROWTYPE;
  v_req text := trim(coalesce(p_request_id, ''));
  v_amount bigint;
  v_posted boolean;
  v_source text;
  v_now timestamptz := now();
BEGIN
  IF char_length(v_req) < 8 OR char_length(v_req) > 80 THEN
    RAISE EXCEPTION 'invalid_request_id' USING ERRCODE = '22023';
  END IF;

  PERFORM public.tycoon_lock_user(v_uid);
  SELECT * INTO s FROM public.tycoon_settings WHERE id;
  IF NOT s.passive_enabled THEN
    RAISE EXCEPTION 'passive_disabled' USING ERRCODE = 'P0001';
  END IF;

  v_source := 'collect:' || v_req;

  IF EXISTS (
    SELECT 1 FROM public.bank_ledger
    WHERE user_id = v_uid AND kind = 'tycoon_passive' AND source_ref = v_source
  ) THEN
    RETURN public.tycoon_get_state();
  END IF;

  PERFORM public.tycoon_accrue_at(v_uid, v_now);
  SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_owned' USING ERRCODE = 'P0001';
  END IF;

  v_amount := coalesce(o.income_accrued, 0);
  IF v_amount <= 0 THEN
    RETURN public.tycoon_get_state();
  END IF;

  v_posted := public.bank_post(
    v_uid,
    v_amount,
    'tycoon_passive',
    v_source,
    jsonb_build_object(
      'request_id', v_req,
      'level', o.level,
      'amount', v_amount
    )
  );

  IF v_posted THEN
    UPDATE public.tycoon_ownership
    SET income_accrued = 0,
        income_carry_units = 0,
        income_accrual_started_at = v_now,
        income_last_settled_at = v_now,
        income_rate_snapshot = passive_per_day,
        updated_at = now()
    WHERE user_id = v_uid;
  END IF;

  RETURN public.tycoon_get_state();
END;
$$;

CREATE OR REPLACE FUNCTION public.tycoon_admin_set_earnings(
  p_passive boolean,
  p_classic boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_now timestamptz := now();
  s public.tycoon_settings%ROWTYPE;
BEGIN
  UPDATE public.tycoon_settings
  SET passive_enabled = coalesce(p_passive, passive_enabled),
      classic_bonus_enabled = coalesce(p_classic, classic_bonus_enabled),
      passive_activated_at = CASE
        WHEN coalesce(p_passive, false) AND passive_activated_at IS NULL THEN v_now
        ELSE passive_activated_at
      END,
      classic_bonus_activated_at = CASE
        WHEN coalesce(p_classic, false) AND classic_bonus_activated_at IS NULL THEN v_now
        ELSE classic_bonus_activated_at
      END,
      updated_at = v_now
  WHERE id
  RETURNING * INTO s;

  IF s.passive_enabled THEN
    UPDATE public.tycoon_ownership o
    SET income_accrual_started_at = public.tycoon_effective_accrual_start(
          o.purchased_at, s.passive_activated_at
        ),
        income_last_settled_at = public.tycoon_effective_accrual_start(
          o.purchased_at, s.passive_activated_at
        ),
        income_rate_snapshot = o.passive_per_day,
        updated_at = v_now
    WHERE o.income_last_settled_at IS NULL
       OR o.income_accrual_started_at IS NULL
       OR o.income_accrual_started_at < public.tycoon_effective_accrual_start(
            o.purchased_at, s.passive_activated_at
          );
  END IF;

  RETURN jsonb_build_object(
    'passive_enabled', s.passive_enabled,
    'classic_bonus_enabled', s.classic_bonus_enabled,
    'passive_activated_at', s.passive_activated_at,
    'classic_bonus_activated_at', s.classic_bonus_activated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_admin_set_earnings(boolean, boolean)
  FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tycoon_upgrade(text, text, smallint) IS
  'Buy the next sequential level in one Franchise category. Settles the previous daily rate first.';
COMMENT ON FUNCTION public.tycoon_purchase(text, text, text, text) IS
  'Acquire a Level 1 Franchise for the configured available-Bank price. Peak is not required.';
