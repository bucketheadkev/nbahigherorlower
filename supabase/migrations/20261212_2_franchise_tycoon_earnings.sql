-- Franchise Tycoon Phase 2 — passive income + Classic completion bonuses (2026-12-12).
-- Requires 20261212_1_franchise_tycoon.sql. Earnings default OFF (production-safe).
--
-- Passive
--   * Accrues on get_state / collect / upgrade using server timestamps (no cron).
--   * 24h wall-clock window from income_accrual_started_at; upgrade does not reset the window.
--   * Fractional (ms × rate) carry avoids rounding loss across settles.
--   * Collect posts tycoon_passive via bank_post (idempotent request_id).
--
-- Classic bonus
--   * AFTER INSERT on user_leaderboard_runs; never fails the Classic submit.
--   * First N runs per Pacific day (DST-aware); ledger kind tycoon_classic_bonus.
--
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- Settings + ownership columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.tycoon_settings
  ADD COLUMN IF NOT EXISTS passive_activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS classic_bonus_activated_at timestamptz;

-- Keep production defaults OFF.
UPDATE public.tycoon_settings
SET passive_enabled = false,
    classic_bonus_enabled = false,
    updated_at = now()
WHERE id;

ALTER TABLE public.tycoon_ownership
  ADD COLUMN IF NOT EXISTS income_carry_units bigint NOT NULL DEFAULT 0
    CHECK (income_carry_units >= 0);

COMMENT ON COLUMN public.tycoon_ownership.income_carry_units IS
  'Remainder of (elapsed_ms × $/hr) not yet converted to whole Bank dollars (mod 3_600_000).';
COMMENT ON COLUMN public.tycoon_ownership.income_accrual_started_at IS
  'Start of the current 24h uncollected earnings window (server clock).';
COMMENT ON COLUMN public.tycoon_ownership.income_last_settled_at IS
  'Last server time folded into income_accrued / income_carry_units.';
COMMENT ON COLUMN public.tycoon_ownership.income_rate_snapshot IS
  'Hourly rate for the open accrual segment (previous rate until upgrade settle).';

-- ---------------------------------------------------------------------------
-- Accrual core (server time only)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_effective_accrual_start(
  p_purchased_at timestamptz,
  p_passive_activated_at timestamptz
)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_passive_activated_at IS NULL THEN p_purchased_at
    ELSE greatest(p_purchased_at, p_passive_activated_at)
  END;
$$;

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

  v_rate := greatest(0, coalesce(o.income_rate_snapshot, o.passive_per_hour, 0));
  v_start := coalesce(
    o.income_accrual_started_at,
    public.tycoon_effective_accrual_start(o.purchased_at, s.passive_activated_at)
  );
  -- Never accrue before purchase / feature activation.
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
    -- Still normalize timestamps if missing.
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
  -- units = carry + ms * $/hr ; dollars = units / 3_600_000
  v_units := coalesce(o.income_carry_units, 0)::numeric + (v_elapsed_ms::numeric * v_rate::numeric);
  v_add := floor(v_units / 3600000)::bigint;
  v_carry := (v_units - (v_add::numeric * 3600000))::bigint;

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

REVOKE ALL ON FUNCTION public.tycoon_effective_accrual_start(timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tycoon_accrue_at(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Preview helpers (for get_state JSON)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_cap_remaining_ms(p_uid uuid, p_now timestamptz DEFAULT now())
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.tycoon_settings%ROWTYPE;
  o public.tycoon_ownership%ROWTYPE;
  v_start timestamptz;
  v_window_end timestamptz;
  v_now timestamptz := coalesce(p_now, now());
BEGIN
  SELECT * INTO s FROM public.tycoon_settings WHERE id;
  IF NOT s.passive_enabled THEN
    RETURN 0;
  END IF;
  SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = p_uid;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  v_start := coalesce(
    o.income_accrual_started_at,
    public.tycoon_effective_accrual_start(o.purchased_at, s.passive_activated_at)
  );
  v_window_end := v_start + make_interval(hours => s.passive_cap_hours);
  RETURN greatest(0, floor(extract(epoch FROM (v_window_end - v_now)) * 1000)::bigint);
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_cap_remaining_ms(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Collect earnings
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

  -- Idempotent replay: same collect already posted.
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
      'rate', o.income_rate_snapshot,
      'amount', v_amount
    )
  );

  IF v_posted THEN
    UPDATE public.tycoon_ownership
    SET income_accrued = 0,
        income_carry_units = 0,
        income_accrual_started_at = v_now,
        income_last_settled_at = v_now,
        income_rate_snapshot = passive_per_hour,
        updated_at = now()
    WHERE user_id = v_uid;
  END IF;

  RETURN public.tycoon_get_state();
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_collect_earnings(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_collect_earnings(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Classic completion bonus (never fails the run insert)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tycoon_try_classic_bonus(p_uid uuid, p_run_id text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.tycoon_settings%ROWTYPE;
  o public.tycoon_ownership%ROWTYPE;
  v_day date;
  v_bonus bigint;
  v_posted boolean;
  v_run text := trim(coalesce(p_run_id, ''));
BEGIN
  IF p_uid IS NULL OR char_length(v_run) < 1 THEN
    RETURN 0;
  END IF;

  SELECT * INTO s FROM public.tycoon_settings WHERE id;
  IF NOT FOUND OR NOT s.classic_bonus_enabled THEN
    RETURN 0;
  END IF;

  -- Already paid for this run.
  IF EXISTS (
    SELECT 1 FROM public.bank_ledger
    WHERE user_id = p_uid AND kind = 'tycoon_classic_bonus' AND source_ref = v_run
  ) THEN
    RETURN 0;
  END IF;

  PERFORM public.tycoon_lock_user(p_uid);
  SELECT * INTO o FROM public.tycoon_ownership WHERE user_id = p_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  -- Activation gate: runs before feature-on do not qualify.
  IF s.classic_bonus_activated_at IS NOT NULL AND now() < s.classic_bonus_activated_at THEN
    RETURN 0;
  END IF;

  v_day := public.tycoon_pacific_day(now());
  IF o.classic_bonus_day IS DISTINCT FROM v_day THEN
    UPDATE public.tycoon_ownership
    SET classic_bonus_day = v_day,
        classic_bonus_used = 0,
        updated_at = now()
    WHERE user_id = p_uid
    RETURNING * INTO o;
  END IF;

  IF coalesce(o.classic_bonus_used, 0) >= s.classic_bonus_daily_cap THEN
    RETURN 0;
  END IF;

  v_bonus := greatest(0, coalesce(o.classic_bonus, 0));
  IF v_bonus <= 0 THEN
    RETURN 0;
  END IF;

  v_posted := public.bank_post(
    p_uid,
    v_bonus,
    'tycoon_classic_bonus',
    v_run,
    jsonb_build_object(
      'run_id', v_run,
      'level', o.level,
      'pacific_day', v_day,
      'used_after', o.classic_bonus_used + 1
    )
  );

  IF v_posted THEN
    UPDATE public.tycoon_ownership
    SET classic_bonus_day = v_day,
        classic_bonus_used = classic_bonus_used + 1,
        updated_at = now()
    WHERE user_id = p_uid;
    RETURN v_bonus;
  END IF;

  RETURN 0;
EXCEPTION
  WHEN OTHERS THEN
    -- Never break Classic submit / rollover.
    RETURN 0;
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_try_classic_bonus(uuid, text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tycoon_on_classic_run()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  BEGIN
    PERFORM public.tycoon_try_classic_bonus(NEW.user_id, NEW.id::text);
  EXCEPTION
    WHEN OTHERS THEN
      NULL;
  END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_on_classic_run() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tycoon_on_classic_run_trg ON public.user_leaderboard_runs;
CREATE TRIGGER tycoon_on_classic_run_trg
  AFTER INSERT ON public.user_leaderboard_runs
  FOR EACH ROW
  EXECUTE FUNCTION public.tycoon_on_classic_run();

-- ---------------------------------------------------------------------------
-- Patch purchase / upgrade to initialize + preserve accrual correctly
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
  v_now timestamptz := now();
  v_start timestamptz;
BEGIN
  IF char_length(v_req) < 8 OR char_length(v_req) > 80 THEN
    RAISE EXCEPTION 'invalid_request_id' USING ERRCODE = '22023';
  END IF;

  PERFORM public.tycoon_lock_user(v_uid);
  SELECT * INTO s FROM public.tycoon_settings WHERE id FOR UPDATE;
  SELECT * INTO lvl FROM public.tycoon_levels WHERE level = 1;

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
  v_start := public.tycoon_effective_accrual_start(v_now, s.passive_activated_at);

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
    income_accrued, income_carry_units, income_rate_snapshot,
    income_accrual_started_at, income_last_settled_at,
    purchased_at, upgraded_at
  ) VALUES (
    v_uid, 1, v_name, v_primary, v_secondary,
    lvl.passive_per_hour, lvl.classic_bonus,
    0, 0, lvl.passive_per_hour,
    v_start, v_start,
    v_now, v_now
  );

  RETURN public.tycoon_get_state();
END;
$$;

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
  s public.tycoon_settings%ROWTYPE;
  v_req text := trim(coalesce(p_request_id, ''));
  v_to smallint := p_to_level;
  v_purchase_id uuid;
  v_posted boolean;
  v_now timestamptz := now();
BEGIN
  IF char_length(v_req) < 8 OR char_length(v_req) > 80 THEN
    RAISE EXCEPTION 'invalid_request_id' USING ERRCODE = '22023';
  END IF;
  IF v_to IS NULL OR v_to < 2 OR v_to > 7 THEN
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

  -- Fold outstanding time at the previous rate before switching (preserves cap window).
  IF s.passive_enabled THEN
    PERFORM public.tycoon_accrue_at(v_uid, v_now);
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

  UPDATE public.tycoon_ownership
  SET level = v_to,
      passive_per_hour = lvl.passive_per_hour,
      classic_bonus = lvl.classic_bonus,
      -- Future accrual uses the new rate; accrued + window untouched.
      income_rate_snapshot = lvl.passive_per_hour,
      upgraded_at = v_now,
      updated_at = v_now
  WHERE user_id = v_uid;

  RETURN public.tycoon_get_state();
END;
$$;

-- ---------------------------------------------------------------------------
-- get_state: accrue then expose UI fields (VOLATILE — writes accrued)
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
  v_next public.tycoon_levels%ROWTYPE;
  v_has_next boolean := false;
  v_now timestamptz := now();
  v_cap_ms bigint := 0;
  v_classic_left integer := 0;
  v_day date;
BEGIN
  SELECT * INTO s FROM public.tycoon_settings WHERE id;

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
    END IF;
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
    'server_time', v_now,
    'pacific_day', public.tycoon_pacific_day(v_now),
    'settings', jsonb_build_object(
      'passive_enabled', s.passive_enabled,
      'passive_cap_hours', s.passive_cap_hours,
      'passive_activated_at', s.passive_activated_at,
      'classic_bonus_enabled', s.classic_bonus_enabled,
      'classic_bonus_daily_cap', s.classic_bonus_daily_cap,
      'classic_bonus_activated_at', s.classic_bonus_activated_at,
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
      'income_carry_units', o.income_carry_units,
      'income_rate_snapshot', o.income_rate_snapshot,
      'income_accrual_started_at', o.income_accrual_started_at,
      'income_last_settled_at', o.income_last_settled_at,
      'classic_bonus_day', o.classic_bonus_day,
      'classic_bonus_used', o.classic_bonus_used,
      'purchased_at', o.purchased_at,
      'upgraded_at', o.upgraded_at
    ) END,
    'earnings', CASE WHEN NOT v_owned THEN NULL ELSE jsonb_build_object(
      'collectible', coalesce(o.income_accrued, 0),
      'hourly_income', coalesce(o.passive_per_hour, 0),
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
      'earnings_active', s.passive_enabled OR s.classic_bonus_enabled,
      'passive_enabled', s.passive_enabled,
      'classic_bonus_enabled', s.classic_bonus_enabled,
      'note', CASE
        WHEN s.passive_enabled OR s.classic_bonus_enabled THEN
          'Phase 2 earnings active on this environment.'
        ELSE
          'Phase 2 implemented; earnings flags are OFF (production default).'
      END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tycoon_get_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tycoon_get_state() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Staging helper: flip earnings flags (NOT granted to clients)
-- ---------------------------------------------------------------------------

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
  -- Service / SQL editor only — no GRANT to authenticated.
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

  -- When enabling passive, start windows at max(purchase, activation) without granting past time.
  IF s.passive_enabled THEN
    UPDATE public.tycoon_ownership o
    SET income_accrual_started_at = public.tycoon_effective_accrual_start(
          o.purchased_at, s.passive_activated_at
        ),
        income_last_settled_at = public.tycoon_effective_accrual_start(
          o.purchased_at, s.passive_activated_at
        ),
        income_rate_snapshot = o.passive_per_hour,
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

COMMENT ON FUNCTION public.tycoon_collect_earnings(text) IS
  'Collect accrued Franchise Tycoon passive Bank earnings. Idempotent on request_id.';
COMMENT ON FUNCTION public.tycoon_try_classic_bonus(uuid, text) IS
  'Award Tycoon Classic completion bonus for a verified run (Pacific daily cap). Never raises.';
COMMENT ON FUNCTION public.tycoon_accrue_at(uuid, timestamptz) IS
  'Fold server-time accrual into income_accrued using income_rate_snapshot and the 24h window.';
