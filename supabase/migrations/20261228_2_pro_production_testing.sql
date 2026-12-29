-- 1B RUN PRO: allow explicitly authorized developer accounts to test on production.
-- Apply after 20261228_1_pro_membership.sql. Safe to re-run.
-- Production stays production. Other accounts still cannot create or use simulated subscriptions.
-- On production, Beat the Pro developer controls only affect a private competition for that developer.

BEGIN;
SELECT pg_advisory_xact_lock(84215046);

CREATE TABLE IF NOT EXISTS public.pro_production_testers (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pro_production_testers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pro_production_testers FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._pro_sim_allowed(p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT NOT public._is_production() OR EXISTS (
    SELECT 1 FROM public.pro_production_testers t
    JOIN public.staff_roles r ON r.user_id = t.user_id AND r.role = 'developer'
    WHERE t.user_id = p_uid);
$$;

ALTER TABLE public.btp_competitions ADD COLUMN IF NOT EXISTS test_owner uuid REFERENCES auth.users (id) ON DELETE CASCADE;
DROP INDEX IF EXISTS public.btp_competitions_one_live;
CREATE UNIQUE INDEX btp_competitions_one_live ON public.btp_competitions ((true)) WHERE status = 'live' AND test_owner IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS btp_competitions_one_live_test ON public.btp_competitions (test_owner) WHERE status = 'live' AND test_owner IS NOT NULL;

CREATE OR REPLACE FUNCTION public._btp_mark_test()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v text := nullif(current_setting('oneb.btp_test_owner', true), '');
BEGIN
  IF v IS NOT NULL THEN NEW.test_owner := v::uuid; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS btp_mark_test ON public.btp_competitions;
CREATE TRIGGER btp_mark_test BEFORE INSERT ON public.btp_competitions
FOR EACH ROW EXECUTE FUNCTION public._btp_mark_test();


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
    AND (t.environment IS DISTINCT FROM 'Simulated' OR public._pro_sim_allowed(t.user_id));
$$;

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
    AND (t.environment IS DISTINCT FROM 'Simulated' OR public._pro_sim_allowed(t.user_id));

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
  IF v_env = 'Simulated' AND NOT public._pro_sim_allowed(p_user) THEN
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
  WHERE s.user_id = v_uid AND (s.environment IS DISTINCT FROM 'Simulated' OR public._pro_sim_allowed(s.user_id))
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
    'dev_tools', public._pro_sim_allowed(v_uid) AND public._has_staff_role(v_uid, 'developer')
      AND to_regprocedure('public.pro_dev_action(text)') IS NOT NULL
  );
END;
$$;

-- Expire public and private competitions independently.
CREATE OR REPLACE FUNCTION public._btp_settle_expired()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE c public.btp_competitions%ROWTYPE;
BEGIN
  FOR c IN
    UPDATE public.btp_competitions SET status = 'defended', settled_at = now()
    WHERE status = 'live' AND ends_at <= now()
    RETURNING *
  LOOP
    UPDATE public.btp_submissions SET status = 'completed', updated_at = now() WHERE id = c.submission_id;
    IF c.pro_user_id IS NOT NULL THEN
      PERFORM public.bank_post(c.pro_user_id, c.defense_prize, 'btp_defense', 'btp:' || c.id::text,
        jsonb_build_object('competition_id', c.id, 'target', c.target));
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public._btp_tick()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  sub public.btp_submissions%ROWTYPE;
  v_run jsonb;
BEGIN
  -- Cheap exit for the common case: a window is still running.
  IF EXISTS (SELECT 1 FROM public.btp_competitions WHERE test_owner IS NULL AND ends_at > now() AND status <> 'void') THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.btp_competitions WHERE test_owner IS NULL AND status = 'live')
     AND NOT EXISTS (SELECT 1 FROM public.btp_submissions WHERE status = 'pending') THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(84215046);
  PERFORM public._btp_settle_expired();
  -- A win closes the challenge early; the next one still waits for the 24-hour window.
  IF EXISTS (SELECT 1 FROM public.btp_competitions WHERE test_owner IS NULL AND ends_at > now() AND status <> 'void') THEN RETURN; END IF;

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

CREATE OR REPLACE FUNCTION public._btp_settle_private()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.btp_competitions WHERE test_owner IS NOT NULL AND status = 'live' AND ends_at <= now()) THEN
    PERFORM pg_advisory_xact_lock(84215046);
    PERFORM public._btp_settle_expired();
  END IF;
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
  PERFORM public._btp_settle_private();
  PERFORM public._btp_tick();
  SELECT * INTO c FROM public.btp_competitions
  WHERE status <> 'void' AND (status = 'live' OR ends_at > now())
    AND (test_owner IS NULL OR (test_owner = v_uid AND public._pro_sim_allowed(v_uid)))
  ORDER BY (test_owner IS NOT NULL) DESC, (status = 'live') DESC, ends_at DESC LIMIT 1;
  SELECT * INTO prev FROM public.btp_competitions
  WHERE status IN ('won', 'defended') AND id IS DISTINCT FROM c.id
    AND (test_owner IS NULL OR (test_owner = v_uid AND public._pro_sim_allowed(v_uid)))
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
  IF c.test_owner IS NOT NULL AND (c.test_owner <> v_uid OR NOT public._pro_sim_allowed(v_uid)) THEN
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
  IF c.test_owner IS NOT NULL AND (c.test_owner <> v_uid OR NOT public._pro_sim_allowed(v_uid)) THEN
    RAISE EXCEPTION 'competition_closed' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.pro_dev_action(p_action text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_original text := 'sim-orig-' || v_uid::text;
  v_until timestamptz;
  v_extra jsonb := '{}'::jsonb;
  c public.btp_competitions%ROWTYPE;
  sub public.btp_submissions%ROWTYPE;
  v_run jsonb;
  v_rounds jsonb;
  v_best jsonb;
  v_picks jsonb;
  v_total bigint;
  v_try integer := 0;
BEGIN
  IF NOT public._pro_sim_allowed(v_uid) THEN RAISE EXCEPTION 'dev_tools_disabled' USING ERRCODE = '42501'; END IF;
  IF NOT public._has_staff_role(v_uid, 'developer') THEN
    RAISE EXCEPTION 'developer_required' USING ERRCODE = '42501';
  END IF;
  PERFORM public._user_xact_lock(v_uid);
  IF public._is_production() AND p_action IN ('activate', 'renew') AND EXISTS (
    SELECT 1 FROM public.iap_transactions t
    JOIN public.iap_product_catalog pc ON pc.product_id = t.product_id
    WHERE t.user_id = v_uid AND t.status = 'granted' AND t.environment IS DISTINCT FROM 'Simulated'
      AND pc.kind IN ('pro_monthly', 'pro_yearly') AND t.expires_at > now()
  ) THEN
    RAISE EXCEPTION 'already_active' USING ERRCODE = 'P0001';
  END IF;
  IF public._is_production() AND starts_with(p_action, 'btp_') THEN
    PERFORM pg_advisory_xact_lock(84215046);
    PERFORM set_config('oneb.btp_test_owner', v_uid::text, true);
  END IF;

  CASE p_action
  WHEN 'activate', 'renew' THEN
    v_until := greatest(coalesce(public._pro_until(v_uid), now()), now());
    IF p_action = 'activate' AND v_until > now() THEN RAISE EXCEPTION 'already_active' USING ERRCODE = 'P0001'; END IF;
    v_extra := public._iap_apply_transaction(
      v_uid, 'sim-' || gen_random_uuid()::text, 'com.1brun.pro.monthly', v_original, 'Simulated',
      v_until + interval '1 month');
    UPDATE public.iap_subscriptions SET auto_renew = true, status = 'active', updated_at = now()
    WHERE original_transaction_id = v_original;

  WHEN 'cancel' THEN
    -- What Apple does when auto-renew is switched off: access runs to the end of the paid period.
    UPDATE public.iap_subscriptions SET auto_renew = false, updated_at = now()
    WHERE original_transaction_id = v_original;

  WHEN 'expire' THEN
    UPDATE public.iap_transactions SET expires_at = least(expires_at, now()), updated_at = now()
    WHERE user_id = v_uid AND environment = 'Simulated' AND expires_at > now();
    UPDATE public.iap_subscriptions
    SET auto_renew = false, status = 'expired', grace_until = NULL, updated_at = now()
    WHERE original_transaction_id = v_original;
    PERFORM public._iap_recompute_entitlements(v_uid);

  WHEN 'reset_rewards' THEN
    INSERT INTO public.pro_reward_state AS s (user_id, reward_epoch) VALUES (v_uid, 1)
    ON CONFLICT (user_id) DO UPDATE SET reward_epoch = s.reward_epoch + 1, updated_at = now();

  WHEN 'btp_feature_mine' THEN
    PERFORM pg_advisory_xact_lock(84215046);
    SELECT * INTO sub FROM public.btp_submissions WHERE user_id = v_uid AND status = 'pending' FOR UPDATE;
    IF sub.id IS NULL THEN RAISE EXCEPTION 'no_pending_submission' USING ERRCODE = 'P0001'; END IF;
    v_run := public._btp_extract_run(v_uid, sub.session_id);
    IF NOT (v_run ->> 'ok')::boolean THEN RAISE EXCEPTION '%', v_run ->> 'reason' USING ERRCODE = 'P0001'; END IF;
    PERFORM public._btp_dev_clear();
    PERFORM public._btp_open(sub.id, v_uid, NULL, v_run);

  WHEN 'btp_feature_rival' THEN
    -- A run by a pretend member, so one developer can play the challenger's side.
    PERFORM pg_advisory_xact_lock(84215046);
    LOOP
      v_try := v_try + 1;
      SELECT jsonb_agg(jsonb_build_object('boards', jsonb_build_array(
        jsonb_build_object('team', b.team_id, 'era', b.era, 'via', NULL))) || CASE WHEN b.n = 2 THEN
          jsonb_build_object('boards', jsonb_build_array(
            jsonb_build_object('team', b.team_id, 'era', b.era, 'via', NULL),
            jsonb_build_object('team', b.other, 'era', b.era, 'via', 'team'))) ELSE '{}'::jsonb END ORDER BY b.n)
      INTO v_rounds
      FROM (
        SELECT g.*, row_number() OVER () AS n,
          (SELECT lower(p.team_id) FROM public.franchise_player_pool p
           WHERE p.era = g.era AND lower(p.team_id) <> g.team_id ORDER BY random() LIMIT 1) AS other
        FROM (SELECT lower(team_id) AS team_id, era FROM public.franchise_player_pool
              GROUP BY 1, 2 HAVING count(*) >= 8 ORDER BY random() LIMIT 5) g
      ) b;
      v_best := public._btp_best(v_rounds);
      EXIT WHEN v_best IS NOT NULL;
      IF v_try > 20 THEN RAISE EXCEPTION 'pool_unavailable' USING ERRCODE = 'P0001'; END IF;
    END LOOP;
    PERFORM public._btp_dev_clear();
    -- A target a little under the best possible, so it can be beaten on purpose.
    PERFORM public._btp_open(NULL, NULL, 'Test Pro', jsonb_build_object(
      'rounds', v_rounds, 'lineup', v_best -> 'picks', 'best', v_best -> 'total',
      'target', greatest(1, floor((v_best ->> 'total')::numeric * 0.7)::bigint)));

  WHEN 'btp_win' THEN
    -- Finishes the live challenge with its best possible lineup, through the normal payout.
    SELECT * INTO c FROM public.btp_competitions WHERE status = 'live' AND (CASE WHEN public._is_production() THEN test_owner = v_uid ELSE test_owner IS NULL END) FOR UPDATE;
    IF c.id IS NULL THEN RAISE EXCEPTION 'competition_closed' USING ERRCODE = 'P0001'; END IF;
    v_best := public._btp_best(c.rounds);
    v_picks := v_best -> 'picks';
    v_total := (v_best ->> 'total')::bigint;
    IF c.pro_user_id = v_uid THEN
      PERFORM public._btp_settle_win(c.id, NULL, 'Test Challenger', v_total, v_picks);
    ELSE
      PERFORM public._btp_settle_win(c.id, v_uid, NULL, v_total, v_picks);
    END IF;

  WHEN 'btp_expire' THEN
    UPDATE public.btp_competitions SET ends_at = now() WHERE status = 'live' AND (CASE WHEN public._is_production() THEN test_owner = v_uid ELSE test_owner IS NULL END);
    PERFORM public._btp_settle_expired();

  WHEN 'btp_next' THEN
    -- Skips the wait after a win and features the next pending run, if there is one.
    IF public._is_production() THEN
      -- Leave the private test competition and return to the public one.
      PERFORM public._btp_dev_clear();
    ELSE
      UPDATE public.btp_competitions SET ends_at = now() WHERE test_owner IS NULL AND status IN ('won', 'defended') AND ends_at > now();
    END IF;
    PERFORM public._btp_tick();

  WHEN 'btp_reset_attempts' THEN
    DELETE FROM public.btp_attempts a USING public.btp_competitions q
    WHERE a.competition_id = q.id AND q.status = 'live' AND a.user_id = v_uid
      AND (NOT public._is_production() OR q.test_owner = v_uid);

  ELSE
    RAISE EXCEPTION 'unknown_action' USING ERRCODE = '22023';
  END CASE;

  PERFORM set_config('oneb.btp_test_owner', '', true);
  RETURN public.pro_state() || jsonb_build_object('welcome_coins', coalesce(v_extra -> 'welcome_coins', '0'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public._btp_dev_clear()
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  UPDATE public.btp_submissions s SET status = 'pending', updated_at = now()
  FROM public.btp_competitions c
  WHERE c.submission_id = s.id AND c.status = 'live' AND s.status = 'featured'
    AND c.test_owner IS NOT DISTINCT FROM nullif(current_setting('oneb.btp_test_owner', true), '')::uuid
    AND NOT EXISTS (SELECT 1 FROM public.btp_submissions o
                    WHERE o.user_id = s.user_id AND o.status = 'pending');
  UPDATE public.btp_competitions SET status = 'void', settled_at = now()
  WHERE status = 'live'
    AND test_owner IS NOT DISTINCT FROM nullif(current_setting('oneb.btp_test_owner', true), '')::uuid;
  UPDATE public.btp_competitions SET ends_at = now()
  WHERE status IN ('won', 'defended') AND ends_at > now()
    AND test_owner IS NOT DISTINCT FROM nullif(current_setting('oneb.btp_test_owner', true), '')::uuid;
$$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      '_pro_sim_allowed', '_btp_mark_test', '_btp_settle_private', '_btp_dev_clear', 'pro_dev_action')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.pro_dev_action(text) TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('btp-tick', '* * * * *', 'SELECT public._btp_settle_private(); SELECT public._btp_tick();');
  END IF;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
