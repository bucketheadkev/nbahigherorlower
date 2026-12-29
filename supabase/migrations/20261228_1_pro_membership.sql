-- 1B RUN PRO: $4.99/month membership.
--
-- Entitlement comes only from verified App Store transactions (iap_transactions). Everything a
-- member receives is posted through the existing coin_post / bank_post / _xp_grant ledgers, so
-- there is no new currency and every payout is idempotent on its ledger reference.
--
-- Safe to re-run. Simulated (developer) subscriptions live in a separate staging-only file and
-- are ignored here whenever app_environment says production, which is the default.

-- ---------------------------------------------------------------------------
-- 1. Environment, staff roles
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.app_environment (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  name text NOT NULL DEFAULT 'production' CHECK (name IN ('production', 'staging', 'development'))
);
INSERT INTO public.app_environment (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.staff_roles (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'developer')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE OR REPLACE FUNCTION public._is_production()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT coalesce((SELECT e.name FROM public.app_environment e WHERE e.id), 'production') = 'production';
$$;

CREATE OR REPLACE FUNCTION public._has_staff_role(p_uid uuid, p_role text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.user_id = p_uid AND r.role = p_role);
$$;

-- ---------------------------------------------------------------------------
-- 2. Subscription entitlement
-- ---------------------------------------------------------------------------

UPDATE public.iap_product_catalog SET coins = 0, active = true WHERE product_id = 'com.1brun.pro.monthly';
INSERT INTO public.iap_product_catalog (product_id, kind, coins, billing, active)
VALUES ('com.1brun.pro.monthly', 'pro_monthly', 0, 'subscription', true)
ON CONFLICT (product_id) DO NOTHING;
UPDATE public.iap_product_catalog SET active = false WHERE product_id = 'com.1brun.pro.yearly';

CREATE INDEX IF NOT EXISTS iap_transactions_user_idx ON public.iap_transactions (user_id);
CREATE INDEX IF NOT EXISTS iap_transactions_original_idx ON public.iap_transactions (original_transaction_id);

-- Renewal status as Apple last reported it. Transactions stay the source of paid time.
CREATE TABLE IF NOT EXISTS public.iap_subscriptions (
  original_transaction_id text PRIMARY KEY CHECK (length(original_transaction_id) BETWEEN 4 AND 80),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  product_id text NOT NULL,
  environment text,
  auto_renew boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'grace', 'billing_retry', 'expired', 'revoked')),
  grace_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS iap_subscriptions_user_idx ON public.iap_subscriptions (user_id);

-- Welcome coins: once per account (ledger) and once per Apple subscription (this table). There is
-- deliberately no foreign key: deleting an account must not make the same subscription new again.
CREATE TABLE IF NOT EXISTS public.pro_welcome_claims (
  original_transaction_id text PRIMARY KEY,
  user_id uuid NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now()
);

-- Developer "reset reward eligibility" bumps the epoch. It is 0 for every real account.
CREATE TABLE IF NOT EXISTS public.pro_reward_state (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  reward_epoch integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public._pro_until(p_uid uuid)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT max(greatest(
    t.expires_at,
    CASE WHEN s.status = 'grace' THEN s.grace_until END
  ))
  FROM public.iap_transactions t
  JOIN public.iap_product_catalog c ON c.product_id = t.product_id
  LEFT JOIN public.iap_subscriptions s
    ON s.original_transaction_id = coalesce(t.original_transaction_id, t.transaction_id)
   AND s.user_id = t.user_id
  WHERE t.user_id = p_uid
    AND t.status = 'granted'
    AND t.expires_at IS NOT NULL
    AND c.kind IN ('pro_monthly', 'pro_yearly')
    AND (t.environment IS DISTINCT FROM 'Simulated' OR NOT public._is_production());
$$;

CREATE OR REPLACE FUNCTION public._is_pro(p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT p_uid IS NOT NULL AND coalesce(public._pro_until(p_uid) > now(), false);
$$;

-- Same contract as before plus remove_ads_lifetime, so the app can tell a permanent No Ads
-- purchase from ad removal that ends with the membership.
CREATE OR REPLACE FUNCTION public._iap_recompute_entitlements(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_lifetime boolean := false;
  v_premium boolean := false;
  v_until timestamptz := public._pro_until(p_user);
  v_active boolean;
BEGIN
  v_active := coalesce(v_until > now(), false);
  IF NOT v_active THEN v_until := NULL; END IF;

  SELECT coalesce(bool_or(c.kind IN ('remove_ads', 'premium')), false),
         coalesce(bool_or(c.kind = 'premium'), false)
  INTO v_lifetime, v_premium
  FROM public.iap_transactions t
  JOIN public.iap_product_catalog c ON c.product_id = t.product_id
  WHERE t.user_id = p_user
    AND t.status = 'granted'
    AND (t.environment IS DISTINCT FROM 'Simulated' OR NOT public._is_production());

  INSERT INTO public.user_entitlements (user_id) VALUES (p_user) ON CONFLICT DO NOTHING;
  UPDATE public.user_entitlements SET
    remove_ads = v_lifetime OR v_active,
    premium = v_premium,
    pro_active_until = v_until,
    updated_at = now()
  WHERE user_id = p_user;

  RETURN jsonb_build_object(
    'remove_ads', v_lifetime OR v_active,
    'remove_ads_lifetime', v_lifetime,
    'premium', v_premium,
    'pro_active_until', v_until,
    'pro_active', v_active
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Ledger kinds
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t record;
  def text;
  vals text[];
BEGIN
  FOR t IN
    SELECT * FROM (VALUES
      ('coin_ledger', 'coin_ledger_kind_check', ARRAY['pro_welcome', 'pro_daily']),
      ('bank_ledger', 'bank_ledger_kind_check', ARRAY['btp_win', 'btp_defense'])
    ) AS x(tbl, con, extra)
  LOOP
    SELECT pg_get_constraintdef(c.oid) INTO def
    FROM pg_constraint c
    WHERE c.conname = t.con AND c.conrelid = ('public.' || t.tbl)::regclass;
    -- No constraint means nothing to widen.
    CONTINUE WHEN def IS NULL;

    EXECUTE format($q$
      SELECT array_agg(DISTINCT v ORDER BY v) FROM (
        SELECT kind AS v FROM public.%I
        UNION
        SELECT m[1] FROM regexp_matches($1, '''([a-z0-9_]+)''', 'g') AS m
        UNION
        SELECT unnest(regexp_split_to_array((regexp_match($1, '\{([a-z0-9_,]+)\}'))[1], ','))
        UNION
        SELECT unnest($2)
      ) s WHERE nullif(trim(v), '') IS NOT NULL
    $q$, t.tbl) INTO vals USING def, t.extra;

    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t.tbl, t.con);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (kind = ANY (%L::text[])) NOT VALID',
      t.tbl, t.con, vals);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Purchases: one code path for Apple and for the staging simulator
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._pro_reward_suffix(p_uid uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT CASE WHEN coalesce(max(s.reward_epoch), 0) > 0 THEN ':r' || max(s.reward_epoch) ELSE '' END
  FROM public.pro_reward_state s WHERE s.user_id = p_uid;
$$;

CREATE OR REPLACE FUNCTION public._pro_grant_welcome(p_uid uuid, p_tx text, p_original text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_owner uuid;
BEGIN
  INSERT INTO public.pro_welcome_claims (original_transaction_id, user_id)
  VALUES (p_original, p_uid)
  ON CONFLICT (original_transaction_id) DO NOTHING;
  SELECT c.user_id INTO v_owner FROM public.pro_welcome_claims c
  WHERE c.original_transaction_id = p_original;
  IF v_owner IS DISTINCT FROM p_uid THEN RETURN 0; END IF;

  IF NOT public.coin_post(p_uid, 1000, 'pro_welcome', 'pro_welcome_v1' || public._pro_reward_suffix(p_uid),
       jsonb_build_object('transaction_id', p_tx)) THEN
    RETURN 0;
  END IF;
  -- Recorded on the transaction, so a refund takes the welcome coins back through the usual path.
  UPDATE public.iap_transactions
  SET granted_coins = granted_coins + 1000, updated_at = now()
  WHERE transaction_id = p_tx;
  RETURN 1000;
END;
$$;

CREATE OR REPLACE FUNCTION public._iap_apply_transaction(
  p_user uuid, p_transaction_id text, p_product_id text,
  p_original_transaction_id text, p_environment text, p_expires_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_tx text := trim(coalesce(p_transaction_id, ''));
  v_product text := trim(coalesce(p_product_id, ''));
  v_original text := coalesce(nullif(trim(coalesce(p_original_transaction_id, '')), ''), v_tx);
  v_env text := nullif(trim(coalesce(p_environment, '')), '');
  v_cat public.iap_product_catalog%ROWTYPE;
  v_existing public.iap_transactions%ROWTYPE;
  v_balance bigint;
  v_ok boolean := true;
  v_pro boolean;
  v_welcome integer := 0;
  v_owner uuid;
  v_ent jsonb;
BEGIN
  IF p_user IS NULL OR length(v_tx) < 4 OR length(v_product) < 1 THEN
    RAISE EXCEPTION 'invalid_iap' USING ERRCODE = '22023';
  END IF;
  IF v_env IS NOT NULL AND v_env NOT IN ('Sandbox', 'Production', 'Simulated') THEN
    RAISE EXCEPTION 'invalid_iap_environment' USING ERRCODE = '22023';
  END IF;
  IF v_env = 'Simulated' AND public._is_production() THEN
    RAISE EXCEPTION 'simulated_purchases_disabled' USING ERRCODE = '42501';
  END IF;

  PERFORM public._user_xact_lock(p_user);

  SELECT * INTO v_existing FROM public.iap_transactions WHERE transaction_id = v_tx FOR UPDATE;
  IF v_existing.transaction_id IS NOT NULL THEN
    IF v_existing.user_id IS DISTINCT FROM p_user THEN
      RAISE EXCEPTION 'iap_account_mismatch' USING ERRCODE = '42501';
    END IF;
    -- Apple can extend a period that was already recorded (for example after an outage).
    IF v_existing.status = 'granted' AND p_expires_at > v_existing.expires_at THEN
      UPDATE public.iap_transactions SET expires_at = p_expires_at, updated_at = now()
      WHERE transaction_id = v_tx;
    END IF;
    v_ent := public._iap_recompute_entitlements(p_user);
    SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = p_user;
    RETURN jsonb_build_object(
      'ok', true, 'granted', 0, 'duplicate', true, 'welcome_coins', 0,
      'coins_balance', coalesce(v_balance, 0),
      'product_id', v_existing.product_id, 'status', v_existing.status
    ) || v_ent;
  END IF;

  SELECT * INTO v_cat FROM public.iap_product_catalog WHERE product_id = v_product AND active;
  IF v_cat.product_id IS NULL THEN
    RAISE EXCEPTION 'unknown_product' USING ERRCODE = 'P0001';
  END IF;
  v_pro := v_cat.kind IN ('pro_monthly', 'pro_yearly');
  IF v_pro AND p_expires_at IS NULL THEN
    RAISE EXCEPTION 'subscription_expires_required' USING ERRCODE = 'P0001';
  END IF;

  IF v_pro THEN
    -- One Apple subscription belongs to one account.
    INSERT INTO public.iap_subscriptions (original_transaction_id, user_id, product_id, environment)
    VALUES (v_original, p_user, v_product, v_env)
    ON CONFLICT (original_transaction_id) DO NOTHING;
    SELECT s.user_id INTO v_owner FROM public.iap_subscriptions s
    WHERE s.original_transaction_id = v_original FOR UPDATE;
    IF v_owner IS DISTINCT FROM p_user THEN
      RAISE EXCEPTION 'iap_account_mismatch' USING ERRCODE = '42501';
    END IF;
    IF p_expires_at > now() THEN
      UPDATE public.iap_subscriptions
      SET status = 'active', grace_until = NULL, product_id = v_product, updated_at = now()
      WHERE original_transaction_id = v_original;
    END IF;
  END IF;

  INSERT INTO public.iap_transactions (
    transaction_id, user_id, product_id, original_transaction_id, environment, status, granted_coins, expires_at
  ) VALUES (
    v_tx, p_user, v_product, nullif(trim(coalesce(p_original_transaction_id, '')), ''),
    v_env, 'granted', v_cat.coins, CASE WHEN v_pro THEN p_expires_at END
  );

  IF v_cat.coins > 0 THEN
    v_ok := public.coin_post(
      p_user, v_cat.coins, 'iap_grant', 'iap_tx:' || v_tx,
      jsonb_build_object('product_id', v_product, 'kind', v_cat.kind, 'environment', v_env)
    );
  END IF;
  -- A restored transaction that has already lapsed is history, not an activation.
  IF v_pro AND p_expires_at > now() THEN
    v_welcome := public._pro_grant_welcome(p_user, v_tx, v_original);
  END IF;

  v_ent := public._iap_recompute_entitlements(p_user);
  SELECT coalesce(a.balance, 0) INTO v_balance FROM public.coin_accounts a WHERE a.user_id = p_user;
  RETURN jsonb_build_object(
    'ok', true,
    'granted', CASE WHEN v_ok THEN v_cat.coins ELSE 0 END + v_welcome,
    'welcome_coins', v_welcome,
    'duplicate', NOT v_ok,
    'coins_balance', coalesce(v_balance, 0),
    'product_id', v_product,
    'kind', v_cat.kind,
    'billing', v_cat.billing,
    'environment', v_env
  ) || v_ent;
END;
$$;

CREATE OR REPLACE FUNCTION public.coin_grant_iap(
  p_user uuid, p_transaction_id text, p_product_id text,
  p_original_transaction_id text DEFAULT NULL, p_environment text DEFAULT NULL,
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
BEGIN
  PERFORM public._require_service_role();
  IF p_environment IS NOT NULL AND p_environment NOT IN ('Sandbox', 'Production') THEN
    RAISE EXCEPTION 'invalid_iap_environment' USING ERRCODE = '22023';
  END IF;
  RETURN public._iap_apply_transaction(
    p_user, p_transaction_id, p_product_id, p_original_transaction_id, p_environment, p_expires_at);
END;
$$;

-- Renewal status from Apple (auto-renew switched off, billing grace, expiry).
CREATE OR REPLACE FUNCTION public.iap_sync_subscription(
  p_original_transaction_id text, p_auto_renew boolean, p_status text, p_grace_until timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v_user uuid;
BEGIN
  PERFORM public._require_service_role();
  UPDATE public.iap_subscriptions SET
    auto_renew = coalesce(p_auto_renew, auto_renew),
    status = coalesce(p_status, status),
    grace_until = CASE WHEN p_status = 'grace' THEN p_grace_until END,
    updated_at = now()
  WHERE original_transaction_id = p_original_transaction_id
  RETURNING user_id INTO v_user;
  IF v_user IS NULL THEN RETURN jsonb_build_object('ok', true, 'ignored', true); END IF;
  RETURN jsonb_build_object('ok', true) || public._iap_recompute_entitlements(v_user);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Double XP and 10x votes
-- ---------------------------------------------------------------------------

ALTER TABLE public.xp_grant_ledger DROP CONSTRAINT IF EXISTS xp_grant_ledger_xp_check;
ALTER TABLE public.xp_grant_ledger ADD CONSTRAINT xp_grant_ledger_xp_check CHECK (xp > 0 AND xp <= 2000);

-- Every server XP grant passes through here. Games double for members; fixed daily rewards don't.
CREATE OR REPLACE FUNCTION public._xp_grant(p_uid uuid, p_xp integer, p_kind text, p_ref text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v_xp integer;
BEGIN
  IF p_uid IS NULL OR coalesce(p_xp, 0) <= 0 THEN RETURN 0; END IF;
  v_xp := least(p_xp, 1000);
  IF p_kind IN ('classic_run', 'h2h_match', 'trivia_run') AND public._is_pro(p_uid) THEN
    v_xp := v_xp * 2;
  END IF;
  INSERT INTO public.xp_grant_ledger (user_id, source_ref, kind, xp)
  VALUES (p_uid, p_ref, p_kind, v_xp)
  ON CONFLICT (user_id, source_ref) DO NOTHING
  RETURNING xp INTO v_xp;
  RETURN coalesce(v_xp, 0);
END;
$$;

ALTER TABLE public.community_votes ADD COLUMN IF NOT EXISTS weight smallint NOT NULL DEFAULT 1;
DO $$ BEGIN
  ALTER TABLE public.community_votes ADD CONSTRAINT community_votes_weight_check CHECK (weight BETWEEN 1 AND 10);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- community_vote_cast adds 1 to the tally. These triggers record the member weight and add the
-- other 9, which keeps working with either deployed version of the cast function.
CREATE OR REPLACE FUNCTION public._community_vote_weigh()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
BEGIN
  NEW.weight := CASE WHEN public._is_pro(NEW.user_id) THEN 10 ELSE 1 END;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public._community_vote_add_weight()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
BEGIN
  IF NEW.weight > 1 THEN
    INSERT INTO public.community_vote_tallies AS t
      (week_start, player_id, raise_count, lower_count, value_at_first_vote)
    SELECT NEW.week_start, NEW.player_id,
           CASE WHEN NEW.direction = 1 THEN NEW.weight - 1 ELSE 0 END,
           CASE WHEN NEW.direction = -1 THEN NEW.weight - 1 ELSE 0 END,
           (SELECT greatest(s.value_pg, s.value_sg, s.value_sf, s.value_pf, s.value_c)
            FROM public.classic_player_seat_values s WHERE s.player_id = NEW.player_id)
    ON CONFLICT (week_start, player_id) DO UPDATE SET
      raise_count = t.raise_count + excluded.raise_count,
      lower_count = t.lower_count + excluded.lower_count,
      updated_at = now();
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS community_votes_weigh ON public.community_votes;
CREATE TRIGGER community_votes_weigh BEFORE INSERT ON public.community_votes
  FOR EACH ROW EXECUTE FUNCTION public._community_vote_weigh();
DROP TRIGGER IF EXISTS community_votes_add_weight ON public.community_votes;
CREATE TRIGGER community_votes_add_weight AFTER INSERT ON public.community_votes
  FOR EACH ROW EXECUTE FUNCTION public._community_vote_add_weight();

-- ---------------------------------------------------------------------------
-- 6. Front Office
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.front_office_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  player_name text NOT NULL CHECK (length(player_name) BETWEEN 2 AND 60),
  team_id text NOT NULL,
  era text NOT NULL,
  position text NOT NULL CHECK (position IN ('PG', 'SG', 'SF', 'PF', 'C')),
  suggested_value bigint NOT NULL CHECK (suggested_value BETWEEN 1000000 AND 1000000000),
  reasoning text CHECK (length(reasoning) <= 500),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  review_note text CHECK (length(review_note) <= 300),
  reviewed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS front_office_requests_user_idx ON public.front_office_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS front_office_requests_status_idx ON public.front_office_requests (status, created_at);

CREATE OR REPLACE FUNCTION public._front_office_json(r public.front_office_requests)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'player_name', r.player_name, 'team_id', upper(r.team_id), 'era', r.era,
    'position', r.position, 'suggested_value', r.suggested_value, 'reasoning', r.reasoning,
    'status', r.status, 'review_note', r.review_note, 'reviewed_at', r.reviewed_at, 'created_at', r.created_at);
$$;

CREATE OR REPLACE FUNCTION public.front_office_submit(
  p_player_name text, p_team text, p_era text, p_position text, p_value bigint, p_reasoning text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_name text := regexp_replace(trim(coalesce(p_player_name, '')), '\s+', ' ', 'g');
  v_team text := lower(trim(coalesce(p_team, '')));
  v_era text := trim(coalesce(p_era, ''));
  v_pos text := upper(trim(coalesce(p_position, '')));
  v_why text := nullif(trim(coalesce(p_reasoning, '')), '');
  v_slug text;
  r public.front_office_requests%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  IF NOT public._is_pro(v_uid) THEN RAISE EXCEPTION 'pro_required' USING ERRCODE = '42501'; END IF;
  IF length(v_name) NOT BETWEEN 2 AND 60 OR v_name !~ '[[:alpha:]]{2}' OR v_name ~ '[<>{}@/\\]' THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.franchise_player_pool p WHERE lower(p.team_id) = v_team) THEN
    RAISE EXCEPTION 'invalid_team' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.franchise_player_pool p WHERE p.era = v_era) THEN
    RAISE EXCEPTION 'invalid_era' USING ERRCODE = '22023';
  END IF;
  IF v_pos NOT IN ('PG', 'SG', 'SF', 'PF', 'C') THEN
    RAISE EXCEPTION 'invalid_position' USING ERRCODE = '22023';
  END IF;
  IF p_value IS NULL OR p_value NOT BETWEEN 1000000 AND 1000000000 THEN
    RAISE EXCEPTION 'invalid_value' USING ERRCODE = '22023';
  END IF;
  IF length(v_why) > 500 THEN RAISE EXCEPTION 'reasoning_too_long' USING ERRCODE = '22023'; END IF;

  v_slug := trim(both '_' from regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'));
  IF EXISTS (
    SELECT 1 FROM public.franchise_player_pool p
    WHERE lower(p.team_id) = v_team AND p.era = v_era AND public._btp_person(p.player_id) = v_slug
  ) THEN
    RAISE EXCEPTION 'already_in_game' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.front_office_requests q
    WHERE q.user_id = v_uid AND q.status = 'pending' AND lower(q.player_name) = lower(v_name)
      AND q.team_id = v_team AND q.era = v_era
  ) THEN
    RAISE EXCEPTION 'duplicate_request' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.front_office_requests q WHERE q.user_id = v_uid AND q.status = 'pending') >= 10 THEN
    RAISE EXCEPTION 'too_many_pending' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.front_office_requests (user_id, player_name, team_id, era, position, suggested_value, reasoning)
  VALUES (v_uid, v_name, v_team, v_era, v_pos, p_value, v_why)
  RETURNING * INTO r;
  RETURN public._front_office_json(r);
END;
$$;

CREATE OR REPLACE FUNCTION public.front_office_list()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT coalesce(jsonb_agg(public._front_office_json(q.r) ORDER BY (q.r).created_at DESC), '[]'::jsonb)
  FROM (
    SELECT r FROM public.front_office_requests r
    WHERE r.user_id = public._require_permanent_uid()
    ORDER BY r.created_at DESC LIMIT 100
  ) q;
$$;

CREATE OR REPLACE FUNCTION public.front_office_admin_list(p_status text DEFAULT 'pending', p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v_uid uuid := public._require_permanent_uid();
BEGIN
  IF NOT public._has_staff_role(v_uid, 'admin') THEN RAISE EXCEPTION 'admin_required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'pending', (SELECT count(*) FROM public.front_office_requests WHERE status = 'pending'),
    'requests', (
      SELECT coalesce(jsonb_agg(public._front_office_json(q.r) || jsonb_build_object('username', q.username) ORDER BY q.at), '[]'::jsonb)
      FROM (
        SELECT r, p.username,
               CASE WHEN r.status = 'pending' THEN extract(epoch FROM r.created_at)
                    ELSE -extract(epoch FROM r.reviewed_at) END AS at
        FROM public.front_office_requests r
        LEFT JOIN public.profiles p ON p.user_id = r.user_id
        WHERE r.status = coalesce(nullif(p_status, ''), 'pending')
        ORDER BY at LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)
      ) q));
END;
$$;

-- A decision only changes the request. Adding a player to the game stays a manual data release.
CREATE OR REPLACE FUNCTION public.front_office_admin_review(p_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r public.front_office_requests%ROWTYPE;
BEGIN
  IF NOT public._has_staff_role(v_uid, 'admin') THEN RAISE EXCEPTION 'admin_required' USING ERRCODE = '42501'; END IF;
  IF p_decision NOT IN ('approved', 'declined', 'pending') THEN
    RAISE EXCEPTION 'invalid_decision' USING ERRCODE = '22023';
  END IF;
  UPDATE public.front_office_requests SET
    status = p_decision,
    review_note = CASE WHEN p_decision = 'pending' THEN NULL ELSE left(nullif(trim(coalesce(p_note, '')), ''), 300) END,
    reviewed_by = CASE WHEN p_decision = 'pending' THEN NULL ELSE v_uid END,
    reviewed_at = CASE WHEN p_decision = 'pending' THEN NULL ELSE now() END
  WHERE id = p_id RETURNING * INTO r;
  IF r.id IS NULL THEN RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'P0001'; END IF;
  RETURN public._front_office_json(r);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Beat the Pro: tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.btp_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  run_value bigint NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'featured', 'completed', 'replaced', 'withdrawn', 'rejected')),
  reject_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS btp_submissions_one_active
  ON public.btp_submissions (user_id) WHERE status IN ('pending', 'featured');
CREATE INDEX IF NOT EXISTS btp_submissions_pending_idx ON public.btp_submissions (status) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS btp_submissions_session_idx ON public.btp_submissions (session_id);

CREATE TABLE IF NOT EXISTS public.btp_competitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid REFERENCES public.btp_submissions (id) ON DELETE SET NULL,
  pro_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  pro_label text,
  target bigint NOT NULL CHECK (target > 0),
  best_total bigint NOT NULL,
  rounds jsonb NOT NULL,
  lineup jsonb NOT NULL,
  prize bigint NOT NULL DEFAULT 100000000,
  defense_prize bigint NOT NULL DEFAULT 50000000,
  attempts integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'won', 'defended', 'void')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  settled_at timestamptz,
  winner_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  winner_label text,
  winner_total bigint,
  winner_lineup jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (best_total > target)
);
CREATE UNIQUE INDEX IF NOT EXISTS btp_competitions_one_live ON public.btp_competitions ((true)) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS btp_competitions_ends_idx ON public.btp_competitions (ends_at DESC);
CREATE INDEX IF NOT EXISTS btp_competitions_submission_idx ON public.btp_competitions (submission_id);

-- Seat values frozen when the run is featured, so a value update can't move the target mid-day.
CREATE TABLE IF NOT EXISTS public.btp_values (
  competition_id uuid NOT NULL REFERENCES public.btp_competitions (id) ON DELETE CASCADE,
  team_id text NOT NULL,
  era text NOT NULL,
  player_id text NOT NULL,
  person text NOT NULL,
  slot text NOT NULL,
  value bigint NOT NULL,
  PRIMARY KEY (competition_id, player_id, slot)
);

CREATE TABLE IF NOT EXISTS public.btp_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES public.btp_competitions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  attempt_no smallint NOT NULL CHECK (attempt_no BETWEEN 1 AND 3),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'short', 'late', 'forfeit')),
  round smallint NOT NULL DEFAULT 0,
  board smallint NOT NULL DEFAULT 0,
  revealed boolean NOT NULL DEFAULT false,
  picks jsonb NOT NULL DEFAULT '[]'::jsonb,
  total bigint,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (competition_id, user_id, attempt_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS btp_attempts_one_open
  ON public.btp_attempts (competition_id, user_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS btp_attempts_user_idx ON public.btp_attempts (user_id);

-- ---------------------------------------------------------------------------
-- 8. Beat the Pro: replaying and scoring a run
-- ---------------------------------------------------------------------------

-- hist_1990s_CHI_michael_jordan -> michael_jordan. One person per lineup, as in Classic.
CREATE OR REPLACE FUNCTION public._btp_person(p_player_id text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public
AS $$ SELECT regexp_replace(lower(p_player_id), '^hist_[^_]+_[^_]+_', ''); $$;

CREATE OR REPLACE FUNCTION public._btp_board_values(p_rounds jsonb)
RETURNS TABLE (rnd integer, team_id text, era text, player_id text, person text, slot text, value bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT DISTINCT (r.ord - 1)::integer, lower(pool.team_id), pool.era, pool.player_id,
         public._btp_person(pool.player_id), s.slot, public.classic_seat_value(pool.player_id, s.slot)
  FROM jsonb_array_elements(p_rounds) WITH ORDINALITY AS r(v, ord)
  CROSS JOIN LATERAL jsonb_array_elements(r.v -> 'boards') AS b(v)
  JOIN public.franchise_player_pool pool
    ON lower(pool.team_id) = lower(b.v ->> 'team') AND pool.era = b.v ->> 'era'
  -- The shared pool still lists a few players the app no longer offers on these boards, and one
  -- with old positions. A run must not count as beatable because of someone nobody can pick.
  -- scripts/staging-btp-pool-parity.ts compares this function with the app.
  CROSS JOIN LATERAL unnest(CASE WHEN pool.player_id = 'hist_1980s_LAC_michael_brooks'
    THEN ARRAY['SG', 'SF', 'PF'] ELSE pool.eligible END) AS s(slot)
  WHERE pool.player_id <> ALL (ARRAY['hist_1980s_GSW_eric_sleepy_whitehead', 'hist_1980s_POR_mike_schuler',
      'hist_1980s_SAC_billy_owens', 'hist_1980s_SAC_lionel_simmons', 'hist_2020s_DET_jalen_brunson',
      'hist_2020s_PHI_tyrese_haliburton', 'hist_2020s_SAS_demar_derozan', 'hist_2020s_SAS_kawhi_leonard'])
    AND public.classic_seat_value(pool.player_id, s.slot) IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public._btp_search(p_cand jsonb, p_round integer, p_slots text[], p_people text[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public
AS $$
DECLARE
  v_slot text;
  c jsonb;
  v_sub jsonb;
  v_total bigint;
  v_best bigint := NULL;
  v_picks jsonb := NULL;
BEGIN
  IF p_round >= 5 THEN RETURN jsonb_build_object('total', 0, 'picks', '[]'::jsonb); END IF;
  FOREACH v_slot IN ARRAY ARRAY['PG', 'SG', 'SF', 'PF', 'C'] LOOP
    CONTINUE WHEN v_slot = ANY (p_slots);
    FOR c IN SELECT * FROM jsonb_array_elements(coalesce(p_cand -> (p_round || ':' || v_slot), '[]'::jsonb)) LOOP
      CONTINUE WHEN (c ->> 'person') = ANY (p_people);
      v_sub := public._btp_search(p_cand, p_round + 1, p_slots || v_slot, p_people || (c ->> 'person'));
      CONTINUE WHEN v_sub IS NULL;
      v_total := (c ->> 'value')::bigint + (v_sub ->> 'total')::bigint;
      IF v_best IS NULL OR v_total > v_best THEN
        v_best := v_total;
        v_picks := jsonb_build_array(c || jsonb_build_object('slot', v_slot)) || (v_sub -> 'picks');
      END IF;
    END LOOP;
  END LOOP;
  IF v_best IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('total', v_best, 'picks', v_picks);
END;
$$;

-- The best total anyone can reach with these rounds: exact, one player per round, one per seat.
-- For each round and seat only the leading candidates matter, down to the first player who
-- appears in no other round (nobody below them can ever be the better choice).
CREATE OR REPLACE FUNCTION public._btp_best(p_rounds jsonb)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  WITH pl AS (SELECT * FROM public._btp_board_values(p_rounds)),
  shared AS (SELECT person FROM pl GROUP BY person HAVING count(DISTINCT rnd) > 1),
  ranked AS (
    SELECT pl.*, pl.person NOT IN (SELECT person FROM shared) AS solo,
           row_number() OVER (PARTITION BY rnd, slot ORDER BY value DESC, player_id) AS rn
    FROM pl
  ),
  cut AS (SELECT rnd, slot, min(rn) FILTER (WHERE solo) AS stop FROM ranked GROUP BY rnd, slot),
  lists AS (
    SELECT r.rnd || ':' || r.slot AS k,
           jsonb_agg(jsonb_build_object('player_id', r.player_id, 'person', r.person, 'team', r.team_id,
                                        'era', r.era, 'value', r.value) ORDER BY r.rn) AS v
    FROM ranked r JOIN cut USING (rnd, slot)
    WHERE r.rn <= coalesce(cut.stop, r.rn)
    GROUP BY r.rnd, r.slot
  )
  SELECT public._btp_search(coalesce(jsonb_object_agg(k, v), '{}'::jsonb), 0, ARRAY[]::text[], ARRAY[]::text[])
  FROM lists;
$$;

CREATE OR REPLACE FUNCTION public._btp_fail(p_reason text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public
AS $$ SELECT jsonb_build_object('ok', false, 'reason', p_reason); $$;

-- Rebuilds a finished Classic run from its server action log. Anything that can't be replayed
-- exactly by someone else (perks, paid rerolls, unverified or unlogged runs) is refused.
CREATE OR REPLACE FUNCTION public._btp_extract_run(p_uid uuid, p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  s public.classic_run_sessions%ROWTYPE;
  a record;
  v_board jsonb;
  v_boards jsonb := NULL;
  v_rounds jsonb := '[]'::jsonb;
  v_round jsonb;
  v_pick jsonb;
  v_value bigint;
  v_lineup jsonb := '[]'::jsonb;
  v_target bigint := 0;
  v_best jsonb;
BEGIN
  SELECT * INTO s FROM public.classic_run_sessions WHERE id = p_session AND user_id = p_uid;
  IF s.id IS NULL OR s.status IS DISTINCT FROM 'completed' OR s.leaderboard_run_id IS NULL
     OR s.verified_value IS NULL OR jsonb_typeof(s.picks) IS DISTINCT FROM 'array'
     OR jsonb_array_length(s.picks) <> 5 THEN
    RETURN public._btp_fail('not_verified');
  END IF;
  IF s.verified_value < 1000000000 THEN RETURN public._btp_fail('below_goal'); END IF;
  IF coalesce(s.perks, '{}'::jsonb)::text LIKE '%"used_%' OR EXISTS (
    SELECT 1 FROM public.classic_run_actions x
    WHERE x.session_id = s.id AND (x.kind LIKE 'perk%' OR x.kind = 'swap')
  ) THEN
    RETURN public._btp_fail('perks_used');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.classic_run_actions x
    WHERE x.session_id = s.id AND x.kind IN ('reroll_team', 'reroll_era')
      AND (x.result ->> 'free') IS DISTINCT FROM 'true'
  ) THEN
    RETURN public._btp_fail('paid_rerolls');
  END IF;

  FOR a IN
    SELECT x.kind, x.result FROM public.classic_run_actions x
    WHERE x.session_id = s.id AND x.kind IN ('spin', 'reroll_team', 'reroll_era')
    ORDER BY (x.result ->> 'spin_seq')::integer
  LOOP
    v_board := jsonb_build_object(
      'team', lower(a.result ->> 'spin_team'), 'era', a.result ->> 'spin_era',
      'seq', (a.result ->> 'spin_seq')::integer,
      'via', CASE a.kind WHEN 'reroll_team' THEN 'team' WHEN 'reroll_era' THEN 'era' END);
    IF a.kind = 'spin' THEN
      IF v_boards IS NOT NULL THEN v_rounds := v_rounds || jsonb_build_array(jsonb_build_object('boards', v_boards)); END IF;
      v_boards := jsonb_build_array(v_board);
    ELSE
      IF v_boards IS NULL THEN RETURN public._btp_fail('not_reproducible'); END IF;
      v_boards := v_boards || jsonb_build_array(v_board);
    END IF;
  END LOOP;
  IF v_boards IS NOT NULL THEN v_rounds := v_rounds || jsonb_build_array(jsonb_build_object('boards', v_boards)); END IF;
  IF jsonb_array_length(v_rounds) <> 5 THEN RETURN public._btp_fail('not_reproducible'); END IF;

  FOR v_round IN SELECT * FROM jsonb_array_elements(v_rounds) LOOP
    v_board := v_round -> 'boards' -> -1;
    SELECT p INTO v_pick FROM jsonb_array_elements(s.picks) p
    WHERE (p ->> 'spin_seq')::integer = (v_board ->> 'seq')::integer
      AND lower(p ->> 'team') = v_board ->> 'team' AND p ->> 'era' = v_board ->> 'era';
    IF v_pick IS NULL THEN RETURN public._btp_fail('not_reproducible'); END IF;
    SELECT b.value INTO v_value FROM public._btp_board_values(jsonb_build_array(v_round)) b
    WHERE b.player_id = v_pick ->> 'player_id' AND b.slot = v_pick ->> 'slot';
    IF v_value IS NULL THEN RETURN public._btp_fail('not_reproducible'); END IF;
    v_target := v_target + v_value;
    v_lineup := v_lineup || jsonb_build_array(jsonb_build_object(
      'slot', v_pick ->> 'slot', 'player_id', v_pick ->> 'player_id',
      'team', v_board ->> 'team', 'era', v_board ->> 'era', 'value', v_value));
  END LOOP;
  IF (SELECT count(DISTINCT public._btp_person(l ->> 'player_id')) FROM jsonb_array_elements(v_lineup) l) <> 5 THEN
    RETURN public._btp_fail('not_reproducible');
  END IF;
  IF v_target < 1000000000 THEN RETURN public._btp_fail('below_goal'); END IF;

  v_best := public._btp_best(v_rounds);
  IF v_best IS NULL OR (v_best ->> 'total')::bigint <= v_target THEN
    RETURN public._btp_fail('unbeatable');
  END IF;
  RETURN jsonb_build_object('ok', true, 'rounds', v_rounds, 'lineup', v_lineup,
                            'target', v_target, 'best', (v_best ->> 'total')::bigint);
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Beat the Pro: competitions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._btp_open(
  p_submission uuid, p_user uuid, p_label text, p_run jsonb, p_length interval DEFAULT interval '24 hours'
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.btp_competitions
    (submission_id, pro_user_id, pro_label, target, best_total, rounds, lineup, starts_at, ends_at)
  VALUES (p_submission, p_user, p_label, (p_run ->> 'target')::bigint, (p_run ->> 'best')::bigint,
          p_run -> 'rounds', p_run -> 'lineup', now(), now() + p_length)
  RETURNING id INTO v_id;
  INSERT INTO public.btp_values (competition_id, team_id, era, player_id, person, slot, value)
  SELECT DISTINCT v_id, b.team_id, b.era, b.player_id, b.person, b.slot, b.value
  FROM public._btp_board_values(p_run -> 'rounds') b;
  UPDATE public.btp_submissions
  SET status = 'featured', run_value = (p_run ->> 'target')::bigint, updated_at = now()
  WHERE id = p_submission;
  RETURN v_id;
END;
$$;

-- Caller holds the competition row lock. Status leaves 'live' exactly once, and the ledger
-- reference is the competition id, so a competition can only ever pay one prize once.
CREATE OR REPLACE FUNCTION public._btp_settle_win(
  p_comp uuid, p_winner uuid, p_label text, p_total bigint, p_lineup jsonb
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE c public.btp_competitions%ROWTYPE;
BEGIN
  UPDATE public.btp_competitions SET
    status = 'won', settled_at = now(), winner_user_id = p_winner, winner_label = p_label,
    winner_total = p_total, winner_lineup = p_lineup
  WHERE id = p_comp AND status = 'live' AND p_total > target
    AND now() < ends_at AND p_winner IS DISTINCT FROM pro_user_id
  RETURNING * INTO c;
  IF c.id IS NULL THEN RETURN false; END IF;
  UPDATE public.btp_submissions SET status = 'completed', updated_at = now() WHERE id = c.submission_id;
  IF p_winner IS NOT NULL THEN
    PERFORM public.bank_post(p_winner, c.prize, 'btp_win', 'btp:' || c.id::text,
      jsonb_build_object('competition_id', c.id, 'target', c.target, 'total', p_total));
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public._btp_settle_expired()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE c public.btp_competitions%ROWTYPE;
BEGIN
  UPDATE public.btp_competitions SET status = 'defended', settled_at = now()
  WHERE status = 'live' AND ends_at <= now()
  RETURNING * INTO c;
  IF c.id IS NULL THEN RETURN; END IF;
  UPDATE public.btp_submissions SET status = 'completed', updated_at = now() WHERE id = c.submission_id;
  IF c.pro_user_id IS NOT NULL THEN
    PERFORM public.bank_post(c.pro_user_id, c.defense_prize, 'btp_defense', 'btp:' || c.id::text,
      jsonb_build_object('competition_id', c.id, 'target', c.target));
  END IF;
END;
$$;

-- Settles an expired competition and features the next run. Called every minute by pg_cron and
-- by anyone opening the mode, so it never depends on the schedule being healthy.
CREATE OR REPLACE FUNCTION public._btp_tick()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  sub public.btp_submissions%ROWTYPE;
  v_run jsonb;
BEGIN
  -- Cheap exit for the common case: a window is still running.
  IF EXISTS (SELECT 1 FROM public.btp_competitions WHERE ends_at > now() AND status <> 'void') THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.btp_competitions WHERE status = 'live')
     AND NOT EXISTS (SELECT 1 FROM public.btp_submissions WHERE status = 'pending') THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(84215046);
  PERFORM public._btp_settle_expired();
  -- A win closes the challenge early; the next one still waits for the 24-hour window.
  IF EXISTS (SELECT 1 FROM public.btp_competitions WHERE ends_at > now() AND status <> 'void') THEN RETURN; END IF;

  FOR sub IN
    SELECT q.* FROM public.btp_submissions q
    WHERE q.status = 'pending' AND public._is_pro(q.user_id)
    ORDER BY random()
    FOR UPDATE SKIP LOCKED
  LOOP
    v_run := public._btp_extract_run(sub.user_id, sub.session_id);
    IF (v_run ->> 'ok')::boolean THEN
      PERFORM public._btp_open(sub.id, sub.user_id, NULL, v_run);
      RETURN;
    END IF;
    UPDATE public.btp_submissions
    SET status = 'rejected', reject_reason = v_run ->> 'reason', updated_at = now()
    WHERE id = sub.id;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public._btp_name(p_uid uuid, p_label text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT coalesce((SELECT p.username FROM public.profiles p WHERE p.user_id = p_uid), p_label, 'Former player');
$$;

CREATE OR REPLACE FUNCTION public._btp_competition_json(c public.btp_competitions, p_uid uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'status', c.status, 'pro', public._btp_name(c.pro_user_id, c.pro_label),
    'is_mine', p_uid IS NOT NULL AND c.pro_user_id = p_uid,
    'target', c.target, 'prize', c.prize, 'defense_prize', c.defense_prize, 'attempts', c.attempts,
    'starts_at', c.starts_at, 'ends_at', c.ends_at, 'settled_at', c.settled_at
  ) || CASE WHEN c.status = 'live' THEN '{}'::jsonb ELSE jsonb_build_object(
    'pro_lineup', c.lineup,
    'winner', CASE WHEN c.status = 'won' THEN jsonb_build_object(
      'name', public._btp_name(c.winner_user_id, c.winner_label),
      'is_me', p_uid IS NOT NULL AND c.winner_user_id = p_uid,
      'total', c.winner_total, 'lineup', c.winner_lineup) END
  ) END;
$$;

CREATE OR REPLACE FUNCTION public._btp_board(c public.btp_competitions, a public.btp_attempts)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public
AS $$ SELECT c.rounds -> a.round::integer -> 'boards' -> a.board::integer; $$;

-- Seats that can be opened by moving players already placed (each move goes to an empty seat).
CREATE OR REPLACE FUNCTION public._btp_reachable_slots(p_comp uuid, p_picks jsonb)
RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_open text[];
  v_more text[];
BEGIN
  SELECT coalesce(array_agg(s), ARRAY[]::text[]) INTO v_open
  FROM unnest(ARRAY['PG', 'SG', 'SF', 'PF', 'C']) s
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_picks) p WHERE p ->> 'slot' = s);
  IF cardinality(v_open) = 0 THEN RETURN v_open; END IF;
  LOOP
    SELECT coalesce(array_agg(p ->> 'slot'), ARRAY[]::text[]) INTO v_more
    FROM jsonb_array_elements(p_picks) p
    WHERE NOT (p ->> 'slot' = ANY (v_open)) AND EXISTS (
      SELECT 1 FROM public.btp_values v
      WHERE v.competition_id = p_comp AND v.player_id = p ->> 'player_id' AND v.slot = ANY (v_open));
    EXIT WHEN cardinality(v_more) = 0;
    v_open := v_open || v_more;
  END LOOP;
  RETURN v_open;
END;
$$;

CREATE OR REPLACE FUNCTION public._btp_attempt_json(c public.btp_competitions, a public.btp_attempts)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_board jsonb;
  v_next text;
  v_open boolean := a.status = 'open';
BEGIN
  IF v_open AND a.revealed THEN
    v_board := public._btp_board(c, a);
    v_next := c.rounds -> a.round::integer -> 'boards' -> (a.board + 1) ->> 'via';
  END IF;
  RETURN jsonb_build_object(
    'id', a.id, 'competition_id', a.competition_id, 'attempt_no', a.attempt_no, 'status', a.status, 'round', a.round,
    'board', CASE WHEN v_board IS NOT NULL THEN
      jsonb_build_object('team', upper(v_board ->> 'team'), 'era', v_board ->> 'era') END,
    'reroll', v_next,
    'stuck', v_board IS NOT NULL AND v_next IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.btp_values v
      WHERE v.competition_id = c.id AND v.team_id = v_board ->> 'team' AND v.era = v_board ->> 'era'
        AND v.slot = ANY (public._btp_reachable_slots(c.id, a.picks))
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(a.picks) p
                        WHERE public._btp_person(p ->> 'player_id') = v.person)),
    -- Player values stay hidden until the lineup is scored, exactly like a Classic draft.
    'picks', CASE WHEN v_open THEN
      (SELECT coalesce(jsonb_agg(p - 'value'), '[]'::jsonb) FROM jsonb_array_elements(a.picks) p) ELSE a.picks END,
    'total', CASE WHEN NOT v_open THEN a.total END);
END;
$$;

CREATE OR REPLACE FUNCTION public.btp_state()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_guest boolean := v_uid IS NULL OR coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  c public.btp_competitions%ROWTYPE;
  prev public.btp_competitions%ROWTYPE;
  a public.btp_attempts%ROWTYPE;
  v_used integer := 0;
  v_best bigint;
BEGIN
  PERFORM public._btp_tick();
  SELECT * INTO c FROM public.btp_competitions
  WHERE status <> 'void' AND (status = 'live' OR ends_at > now())
  ORDER BY (status = 'live') DESC, ends_at DESC LIMIT 1;
  SELECT * INTO prev FROM public.btp_competitions
  WHERE status IN ('won', 'defended') AND id IS DISTINCT FROM c.id
  ORDER BY settled_at DESC LIMIT 1;

  IF c.id IS NOT NULL AND NOT v_guest THEN
    SELECT count(*), max(t.total) INTO v_used, v_best
    FROM public.btp_attempts t WHERE t.competition_id = c.id AND t.user_id = v_uid;
    IF c.status = 'live' THEN
      SELECT * INTO a FROM public.btp_attempts t
      WHERE t.competition_id = c.id AND t.user_id = v_uid AND t.status = 'open';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'server_now', now(),
    'signed_in', NOT v_guest,
    'competition', CASE WHEN c.id IS NOT NULL THEN public._btp_competition_json(c, v_uid) END,
    'previous', CASE WHEN prev.id IS NOT NULL THEN public._btp_competition_json(prev, v_uid) END,
    'max_attempts', 3, 'attempts_used', v_used, 'my_best', v_best,
    'open_attempt', CASE WHEN a.id IS NOT NULL THEN public._btp_attempt_json(c, a) END);
END;
$$;

-- ---------------------------------------------------------------------------
-- 10. Beat the Pro: attempts
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.btp_attempt_begin(p_competition uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  c public.btp_competitions%ROWTYPE;
  a public.btp_attempts%ROWTYPE;
  v_used integer;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO c FROM public.btp_competitions WHERE id = p_competition FOR UPDATE;
  IF c.id IS NULL OR c.status <> 'live' OR c.ends_at <= now() THEN
    RAISE EXCEPTION 'competition_closed' USING ERRCODE = 'P0001';
  END IF;
  IF c.pro_user_id = v_uid THEN RAISE EXCEPTION 'own_run' USING ERRCODE = 'P0001'; END IF;

  SELECT * INTO a FROM public.btp_attempts
  WHERE competition_id = c.id AND user_id = v_uid AND status = 'open';
  IF a.id IS NULL THEN
    SELECT count(*) INTO v_used FROM public.btp_attempts WHERE competition_id = c.id AND user_id = v_uid;
    IF v_used >= 3 THEN RAISE EXCEPTION 'no_attempts_left' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO public.btp_attempts (competition_id, user_id, attempt_no)
    VALUES (c.id, v_uid, v_used + 1) RETURNING * INTO a;
    UPDATE public.btp_competitions SET attempts = attempts + 1 WHERE id = c.id;
  END IF;
  RETURN public._btp_attempt_json(c, a);
END;
$$;

-- Locks the caller, their open attempt, and hands both rows back.
CREATE OR REPLACE FUNCTION public._btp_open_attempt(
  p_attempt uuid, OUT c public.btp_competitions, OUT a public.btp_attempts
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v_uid uuid := public._require_permanent_uid();
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO a FROM public.btp_attempts WHERE id = p_attempt AND user_id = v_uid FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'attempt_not_found' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO c FROM public.btp_competitions WHERE id = a.competition_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.btp_attempt_spin(p_attempt uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  c public.btp_competitions%ROWTYPE;
  a public.btp_attempts%ROWTYPE;
  r record;
BEGIN
  SELECT * INTO r FROM public._btp_open_attempt(p_attempt);
  c := r.c; a := r.a;
  IF a.status = 'open' AND NOT a.revealed THEN
    UPDATE public.btp_attempts SET revealed = true WHERE id = a.id RETURNING * INTO a;
  END IF;
  RETURN public._btp_attempt_json(c, a);
END;
$$;

-- The original run's free reroll, offered in the same round and landing on the same board.
CREATE OR REPLACE FUNCTION public.btp_attempt_reroll(p_attempt uuid, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  c public.btp_competitions%ROWTYPE;
  a public.btp_attempts%ROWTYPE;
  r record;
BEGIN
  SELECT * INTO r FROM public._btp_open_attempt(p_attempt);
  c := r.c; a := r.a;
  IF a.status <> 'open' OR NOT a.revealed
     OR (c.rounds -> a.round::integer -> 'boards' -> (a.board + 1) ->> 'via') IS DISTINCT FROM p_kind THEN
    RAISE EXCEPTION 'reroll_unavailable' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.btp_attempts SET board = board + 1 WHERE id = a.id RETURNING * INTO a;
  RETURN public._btp_attempt_json(c, a);
END;
$$;

CREATE OR REPLACE FUNCTION public.btp_attempt_move(p_attempt uuid, p_from text, p_to text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  c public.btp_competitions%ROWTYPE;
  a public.btp_attempts%ROWTYPE;
  r record;
  v_from text := upper(coalesce(p_from, ''));
  v_to text := upper(coalesce(p_to, ''));
  v_pick jsonb;
  v_value bigint;
BEGIN
  SELECT * INTO r FROM public._btp_open_attempt(p_attempt);
  c := r.c; a := r.a;
  IF a.status <> 'open' THEN RAISE EXCEPTION 'attempt_closed' USING ERRCODE = 'P0001'; END IF;
  SELECT p INTO v_pick FROM jsonb_array_elements(a.picks) p WHERE p ->> 'slot' = v_from;
  IF v_pick IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(a.picks) p WHERE p ->> 'slot' = v_to) THEN
    RAISE EXCEPTION 'invalid_move' USING ERRCODE = 'P0001';
  END IF;
  SELECT v.value INTO v_value FROM public.btp_values v
  WHERE v.competition_id = c.id AND v.player_id = v_pick ->> 'player_id' AND v.slot = v_to;
  IF v_value IS NULL THEN RAISE EXCEPTION 'invalid_move' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.btp_attempts SET picks = (
    SELECT jsonb_agg(CASE WHEN p ->> 'slot' = v_from
      THEN p || jsonb_build_object('slot', v_to, 'value', v_value) ELSE p END ORDER BY ord)
    FROM jsonb_array_elements(a.picks) WITH ORDINALITY AS x(p, ord))
  WHERE id = a.id RETURNING * INTO a;
  RETURN public._btp_attempt_json(c, a);
END;
$$;

CREATE OR REPLACE FUNCTION public.btp_attempt_pick(p_attempt uuid, p_player_id text, p_slot text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  c public.btp_competitions%ROWTYPE;
  a public.btp_attempts%ROWTYPE;
  r record;
  v_slot text := upper(trim(coalesce(p_slot, '')));
  v_board jsonb;
  v_value bigint;
  v_picks jsonb;
  v_total bigint;
  v_won boolean := false;
  v_balance bigint;
BEGIN
  SELECT * INTO r FROM public._btp_open_attempt(p_attempt);
  c := r.c; a := r.a;

  -- A retried request whose first try landed gets the same answer.
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(a.picks) p
                 WHERE p ->> 'player_id' = p_player_id AND p ->> 'slot' = v_slot) THEN
    IF a.status <> 'open' THEN RAISE EXCEPTION 'attempt_closed' USING ERRCODE = 'P0001'; END IF;
    IF NOT a.revealed THEN RAISE EXCEPTION 'no_spin' USING ERRCODE = 'P0001'; END IF;
    v_board := public._btp_board(c, a);
    SELECT v.value INTO v_value FROM public.btp_values v
    WHERE v.competition_id = c.id AND v.player_id = p_player_id AND v.slot = v_slot
      AND v.team_id = v_board ->> 'team' AND v.era = v_board ->> 'era';
    IF v_value IS NULL OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(a.picks) p
      WHERE p ->> 'slot' = v_slot
         OR public._btp_person(p ->> 'player_id') = public._btp_person(p_player_id)
    ) THEN
      RAISE EXCEPTION 'invalid_pick' USING ERRCODE = 'P0001';
    END IF;
    v_picks := a.picks || jsonb_build_array(jsonb_build_object(
      'slot', v_slot, 'player_id', p_player_id, 'team', v_board ->> 'team', 'era', v_board ->> 'era', 'value', v_value));

    IF jsonb_array_length(v_picks) < 5 THEN
      UPDATE public.btp_attempts SET picks = v_picks, round = round + 1, board = 0, revealed = false
      WHERE id = a.id RETURNING * INTO a;
    ELSE
      SELECT sum((p ->> 'value')::bigint) INTO v_total FROM jsonb_array_elements(v_picks) p;
      -- The competition row lock decides simultaneous finishes: the first commit wins, and
      -- everyone after it sees a closed competition.
      SELECT * INTO c FROM public.btp_competitions WHERE id = a.competition_id FOR UPDATE;
      IF v_total > c.target THEN
        v_won := public._btp_settle_win(c.id, a.user_id, NULL, v_total, v_picks);
      END IF;
      UPDATE public.btp_attempts SET
        picks = v_picks, total = v_total, finished_at = now(),
        status = CASE WHEN v_won THEN 'won'
                      WHEN c.status <> 'live' OR c.ends_at <= now() THEN 'late' ELSE 'short' END
      WHERE id = a.id RETURNING * INTO a;
      SELECT * INTO c FROM public.btp_competitions WHERE id = a.competition_id;
    END IF;
  END IF;

  IF a.status = 'won' THEN
    SELECT b.balance INTO v_balance FROM public.bank_accounts b WHERE b.user_id = a.user_id;
  END IF;
  RETURN public._btp_attempt_json(c, a) || jsonb_build_object('bank_balance', v_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.btp_attempt_forfeit(p_attempt uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  a public.btp_attempts%ROWTYPE;
  c public.btp_competitions%ROWTYPE;
  r record;
BEGIN
  SELECT * INTO r FROM public._btp_open_attempt(p_attempt);
  c := r.c; a := r.a;
  IF a.status = 'open' THEN
    UPDATE public.btp_attempts SET status = 'forfeit', finished_at = now() WHERE id = a.id RETURNING * INTO a;
  END IF;
  RETURN public._btp_attempt_json(c, a);
END;
$$;

-- ---------------------------------------------------------------------------
-- 11. Beat the Pro: submissions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._btp_check(p_uid uuid, p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
BEGIN
  -- Its picks were already revealed once.
  IF EXISTS (SELECT 1 FROM public.btp_submissions s
             WHERE s.session_id = p_session AND s.status IN ('featured', 'completed')) THEN
    RETURN public._btp_fail('already_featured');
  END IF;
  RETURN public._btp_extract_run(p_uid, p_session);
END;
$$;

CREATE OR REPLACE FUNCTION public._btp_submission_json(s public.btp_submissions)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'id', s.id, 'session_id', s.session_id, 'value', s.run_value, 'status', s.status,
    'reject_reason', s.reject_reason, 'created_at', s.created_at, 'updated_at', s.updated_at,
    'competition', (
      SELECT jsonb_build_object('status', c.status, 'ends_at', c.ends_at, 'attempts', c.attempts,
        'payout', CASE WHEN c.status = 'defended' THEN c.defense_prize ELSE 0 END,
        'winner', CASE WHEN c.status = 'won' THEN public._btp_name(c.winner_user_id, c.winner_label) END)
      FROM public.btp_competitions c WHERE c.submission_id = s.id ORDER BY c.created_at DESC LIMIT 1));
$$;

-- What My Runs shows under a run: whether it can be submitted, and if not, why.
CREATE OR REPLACE FUNCTION public.btp_check_run(p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_run jsonb := public._btp_check(v_uid, p_session);
  s public.btp_submissions%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.btp_submissions q
  WHERE q.user_id = v_uid AND q.status IN ('pending', 'featured');
  RETURN jsonb_build_object(
    'eligible', (v_run ->> 'ok')::boolean, 'reason', v_run ->> 'reason', 'target', v_run -> 'target',
    'pro', public._is_pro(v_uid),
    'active', CASE WHEN s.id IS NOT NULL THEN public._btp_submission_json(s) END);
END;
$$;

CREATE OR REPLACE FUNCTION public.btp_submit_run(p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_run jsonb;
  s public.btp_submissions%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  IF NOT public._is_pro(v_uid) THEN RAISE EXCEPTION 'pro_required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.btp_submissions q
  WHERE q.user_id = v_uid AND q.status IN ('pending', 'featured') FOR UPDATE;
  IF s.status = 'featured' THEN RAISE EXCEPTION 'submission_live' USING ERRCODE = 'P0001'; END IF;
  IF s.id IS NOT NULL AND s.session_id = p_session THEN RETURN public._btp_submission_json(s); END IF;

  v_run := public._btp_check(v_uid, p_session);
  IF NOT (v_run ->> 'ok')::boolean THEN
    RAISE EXCEPTION '%', v_run ->> 'reason' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.btp_submissions SET status = 'replaced', updated_at = now() WHERE id = s.id;
  INSERT INTO public.btp_submissions (user_id, session_id, run_value)
  VALUES (v_uid, p_session, (v_run ->> 'target')::bigint) RETURNING * INTO s;
  RETURN public._btp_submission_json(s);
END;
$$;

CREATE OR REPLACE FUNCTION public.btp_withdraw_submission()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v_uid uuid := public._require_permanent_uid();
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  UPDATE public.btp_submissions SET status = 'withdrawn', updated_at = now()
  WHERE user_id = v_uid AND status = 'pending';
  RETURN jsonb_build_object('ok', FOUND);
END;
$$;

-- ---------------------------------------------------------------------------
-- 12. Membership state, daily coins
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._pro_daily_ref(p_uid uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$ SELECT 'pro_daily:' || public._daily_utc_today()::text || public._pro_reward_suffix(p_uid); $$;

CREATE OR REPLACE FUNCTION public.pro_state()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_until timestamptz := public._pro_until(v_uid);
  v_active boolean := coalesce(v_until > now(), false);
  sub public.iap_subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO sub FROM public.iap_subscriptions s
  WHERE s.user_id = v_uid AND (s.environment IS DISTINCT FROM 'Simulated' OR NOT public._is_production())
  ORDER BY s.updated_at DESC LIMIT 1;

  RETURN jsonb_build_object(
    'server_now', now(),
    'active', v_active,
    'until', v_until,
    'auto_renew', v_active AND coalesce(sub.auto_renew, false),
    'in_grace', v_active AND coalesce(sub.status = 'grace', false),
    'simulated', v_active AND coalesce(sub.environment = 'Simulated', false),
    'welcome_received', EXISTS (
      SELECT 1 FROM public.coin_ledger l WHERE l.user_id = v_uid AND l.kind = 'pro_welcome'
        AND l.source_ref = 'pro_welcome_v1' || public._pro_reward_suffix(v_uid)),
    'daily', jsonb_build_object(
      'amount', 100,
      'claimed', EXISTS (
        SELECT 1 FROM public.coin_ledger l
        WHERE l.user_id = v_uid AND l.kind = 'pro_daily' AND l.source_ref = public._pro_daily_ref(v_uid)),
      'resets_at', public._halfcourt_day_end(public._daily_utc_today())),
    'coins_balance', coalesce((SELECT a.balance FROM public.coin_accounts a WHERE a.user_id = v_uid), 0),
    'submissions', (
      SELECT coalesce(jsonb_agg(public._btp_submission_json(q.s) ORDER BY (q.s).created_at DESC), '[]'::jsonb)
      FROM (SELECT s FROM public.btp_submissions s
            WHERE s.user_id = v_uid AND s.status NOT IN ('replaced', 'withdrawn')
            ORDER BY s.created_at DESC LIMIT 5) q),
    'front_office', (
      SELECT jsonb_build_object(
        'pending', count(*) FILTER (WHERE r.status = 'pending'),
        'approved', count(*) FILTER (WHERE r.status = 'approved'),
        'declined', count(*) FILTER (WHERE r.status = 'declined'))
      FROM public.front_office_requests r WHERE r.user_id = v_uid),
    'is_admin', public._has_staff_role(v_uid, 'admin'),
    -- The simulator's functions are only ever installed on staging.
    'dev_tools', NOT public._is_production() AND public._has_staff_role(v_uid, 'developer')
      AND to_regprocedure('public.pro_dev_action(text)') IS NOT NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.pro_claim_daily()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_posted boolean;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  IF NOT public._is_pro(v_uid) THEN RAISE EXCEPTION 'pro_required' USING ERRCODE = '42501'; END IF;
  v_posted := public.coin_post(v_uid, 100, 'pro_daily', public._pro_daily_ref(v_uid), '{}'::jsonb);
  RETURN jsonb_build_object(
    'granted', CASE WHEN v_posted THEN 100 ELSE 0 END,
    'coins_balance', coalesce((SELECT a.balance FROM public.coin_accounts a WHERE a.user_id = v_uid), 0),
    'resets_at', public._halfcourt_day_end(public._daily_utc_today()),
    'server_now', now());
END;
$$;

-- ---------------------------------------------------------------------------
-- 13. Access: tables are server-only, internal functions are not callable by clients
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
  f record;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_environment', 'staff_roles', 'iap_subscriptions', 'pro_welcome_claims',
    'pro_reward_state', 'front_office_requests', 'btp_submissions', 'btp_competitions', 'btp_values', 'btp_attempts']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;

  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname AS name
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND (
      p.proname LIKE '\_btp\_%' OR p.proname LIKE '\_pro\_%' OR p.proname LIKE 'btp\_%'
      OR p.proname LIKE '\_front\_office\_%' OR p.proname LIKE 'front\_office\_%'
      OR p.proname IN ('_is_production', '_has_staff_role', '_is_pro', '_iap_apply_transaction', '_xp_grant',
        '_iap_recompute_entitlements', 'coin_grant_iap', 'iap_sync_subscription',
        '_community_vote_weigh', '_community_vote_add_weight', 'pro_state', 'pro_claim_daily'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.name IN ('coin_grant_iap', 'iap_sync_subscription', '_iap_recompute_entitlements') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    ELSIF f.name NOT LIKE '\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
  -- Anyone can watch the challenge, including players who haven't signed in.
  GRANT EXECUTE ON FUNCTION public.btp_state() TO anon;
  -- The purchase function reads these two directly; without it every verification fails.
  GRANT SELECT ON public.iap_product_catalog, public.iap_subscriptions TO service_role;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('btp-tick', '* * * * *', 'SELECT public._btp_tick()');
  ELSE
    RAISE NOTICE 'pg_cron missing: Beat the Pro still advances whenever someone opens it';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
