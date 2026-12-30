-- RIVALS returns: new prizes, XP, and rewards that wait for the player to claim them.
-- Requires 20261229_1_rivals.sql, 20261229_2_rivals_names.sql and 20261228_1_pro_membership.sql.
-- Safe to re-run.
--
-- Settlement   decides placement and rolls every prize once, then stores it in rivals_results.
--              Nothing is paid yet, and rivals_state() only says that something is waiting.
-- Claim        rivals_claim(day) pays Bank, XP and coins together and returns what was stored.
--              Asking again returns the same prize and pays nothing.
-- Unclaimed    prizes stay until they are claimed, across resets and restarts.

BEGIN;
SELECT pg_advisory_xact_lock(84215047);

-- ---------------------------------------------------------------- results

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'rivals_results' AND column_name = 'claimed_at') THEN
    ALTER TABLE public.rivals_results ADD COLUMN xp_reward integer NOT NULL DEFAULT 0;
    ALTER TABLE public.rivals_results ADD COLUMN claimed_at timestamptz;
    -- Everything settled before this migration was already paid at settlement.
    UPDATE public.rivals_results SET claimed_at = settled_at, seen_at = coalesce(seen_at, settled_at);
  END IF;
END $$;
ALTER TABLE public.rivals_results ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS rivals_results_unclaimed_idx ON public.rivals_results (user_id, day) WHERE claimed_at IS NULL;

-- ---------------------------------------------------------------- prize table

-- bank: ranges in dollars. `bps` picks the range, then every `step` inside it is equally likely.
CREATE OR REPLACE FUNCTION public._rivals_config_check()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  c jsonb := NEW.config;
  r jsonb;
  o jsonb;
  v_next integer := 1;
  v_size integer := (c->>'group_size')::integer;
BEGIN
  IF v_size NOT BETWEEN 2 AND 200 THEN RAISE EXCEPTION 'rivals_config: group_size must be 2 to 200'; END IF;
  IF (c->>'max_real_per_group')::integer NOT BETWEEN 1 AND v_size THEN
    RAISE EXCEPTION 'rivals_config: max_real_per_group must be 1 to group_size';
  END IF;
  IF c->'eligible' ? 'rivals_reward' THEN
    RAISE EXCEPTION 'rivals_config: Rivals prizes can never count toward Rivals standings';
  END IF;
  IF (SELECT sum((t->>'w')::integer) FROM jsonb_array_elements(c#>'{sim,tiers}') t) <> 10000 THEN
    RAISE EXCEPTION 'rivals_config: sim.tiers weights must total 10000';
  END IF;
  IF jsonb_array_length(c#>'{sim,hour_weights}') <> 24 THEN
    RAISE EXCEPTION 'rivals_config: sim.hour_weights needs 24 values';
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(c->'rewards') LOOP
    IF (r->>'from')::integer <> v_next OR (r->>'to')::integer < v_next OR (r->>'to')::integer > v_size THEN
      RAISE EXCEPTION 'rivals_config: reward places must be continuous from 1st';
    END IF;
    v_next := (r->>'to')::integer + 1;
    IF (SELECT sum((b->>'bps')::integer) FROM jsonb_array_elements(r->'bank') b) IS DISTINCT FROM 10000 THEN
      RAISE EXCEPTION 'rivals_config: odds for place % must total 10000', r->>'from';
    END IF;
    FOR o IN SELECT value FROM jsonb_array_elements(r->'bank') LOOP
      IF coalesce((o->>'min')::bigint, 0) <= 0 OR coalesce((o->>'step')::bigint, 0) <= 0
         OR coalesce((o->>'max')::bigint, 0) < (o->>'min')::bigint
         OR ((o->>'max')::bigint - (o->>'min')::bigint) % (o->>'step')::bigint <> 0 THEN
        RAISE EXCEPTION 'rivals_config: bank ranges for place % need min, max and an even step', r->>'from';
      END IF;
    END LOOP;
    IF coalesce((r->>'xp')::integer, 0) NOT BETWEEN 0 AND 1000 THEN
      RAISE EXCEPTION 'rivals_config: xp must be 0 to 1000';
    END IF;
    IF coalesce((r#>>'{coins,bps}')::integer, 0) NOT BETWEEN 0 AND 10000 THEN
      RAISE EXCEPTION 'rivals_config: coin odds must be 0 to 10000';
    END IF;
  END LOOP;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- p_roll (0 to 9999) picks the range, p_spot (0 up to but not including 1) picks the amount in it.
CREATE OR REPLACE FUNCTION public._rivals_prize(p_ranges jsonb, p_roll integer, p_spot numeric)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT lo + step * floor(p_spot * ((hi - lo) / step + 1))::bigint FROM (
    SELECT (value->>'min')::bigint AS lo, (value->>'max')::bigint AS hi, (value->>'step')::bigint AS step,
      sum((value->>'bps')::integer) OVER (ORDER BY ordinality) AS upto
    FROM jsonb_array_elements(p_ranges) WITH ORDINALITY
  ) o WHERE p_roll < upto ORDER BY upto LIMIT 1;
$$;

-- 0 up to but not including 1, from the same cryptographic source as _rivals_roll().
CREATE OR REPLACE FUNCTION public._rivals_spot()
RETURNS numeric LANGUAGE sql VOLATILE SET search_path = public AS $$
  SELECT ('x' || substr(md5(gen_random_uuid()::text), 1, 12))::bit(48)::bigint::numeric / 281474976710656;
$$;

DO $$
DECLARE
  v_rewards jsonb := $json$[
    { "from": 1, "to": 1, "xp": 1000,
      "bank": [ { "min": 8000000, "max": 14000000, "step": 1000000, "bps": 9000 },
                { "min": 15000000, "max": 25000000, "step": 1000000, "bps": 1000 } ],
      "coins": { "amount": 1000, "bps": 100 } },
    { "from": 2, "to": 2, "xp": 750,
      "bank": [ { "min": 4000000, "max": 7000000, "step": 1000000, "bps": 10000 } ],
      "coins": { "amount": 1000, "bps": 100 } },
    { "from": 3, "to": 3, "xp": 500,
      "bank": [ { "min": 1000000, "max": 3000000, "step": 1000000, "bps": 10000 } ],
      "coins": { "amount": 1000, "bps": 100 } },
    { "from": 4, "to": 10, "xp": 250,
      "bank": [ { "min": 250000, "max": 750000, "step": 50000, "bps": 10000 } ] }
  ]$json$::jsonb;
  v_today date := public._rivals_day_of(now());
BEGIN
  -- Only the first run turns Rivals back on, so later tuning survives a re-run.
  IF EXISTS (SELECT 1 FROM public.rivals_config WHERE NOT config ? 'claims') THEN
    -- Starting today means the days it was switched off are never opened or paid.
    UPDATE public.rivals_config SET config = config || jsonb_build_object(
      'claims', true, 'enabled', true, 'starts_on', v_today, 'rewards', v_rewards);
    -- Races still running were promised nothing yet under these rules.
    UPDATE public.rivals_days d SET config = d.config || jsonb_build_object('claims', true, 'rewards', v_rewards)
    WHERE d.settled_at IS NULL;
    UPDATE public.rivals_days d SET config = d.config || '{"enabled": true}'::jsonb WHERE d.day = v_today AND d.settled_at IS NULL;
  END IF;

  -- Round prizes: whole millions for the top three, $50K steps below them.
  IF EXISTS (SELECT 1 FROM public.rivals_config, jsonb_array_elements(config->'rewards') r, jsonb_array_elements(r->'bank') b
             WHERE (b->>'step')::bigint IN (10000, 100000)) THEN
    UPDATE public.rivals_config SET config = config || jsonb_build_object('rewards', v_rewards);
    UPDATE public.rivals_days d SET config = d.config || jsonb_build_object('rewards', v_rewards) WHERE d.settled_at IS NULL;
    UPDATE public.rivals_results x SET bank_reward = CASE WHEN x.rank <= 3 THEN round(x.bank_reward / 1000000.0) * 1000000
      ELSE round(x.bank_reward / 50000.0) * 50000 END
    WHERE x.claimed_at IS NULL AND x.bank_reward > 0;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public._rivals_ensure_days(p_at timestamptz)
RETURNS date LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_today date := public._rivals_day_of(p_at);
  v_from date;
BEGIN
  IF EXISTS (SELECT 1 FROM rivals_days WHERE day = v_today) THEN RETURN v_today; END IF;
  SELECT least(v_today, greatest((SELECT max(day) + 1 FROM rivals_days WHERE day < v_today), (config->>'starts_on')::date))
  INTO v_from FROM rivals_config;
  INSERT INTO rivals_days (day, starts_at, ends_at, config)
  SELECT d::date, public._rivals_start_of(d::date), public._rivals_start_of(d::date + 1), c.config
  FROM rivals_config c, generate_series(coalesce(v_from, v_today)::timestamp, v_today::timestamp, interval '1 day') d
  ON CONFLICT (day) DO NOTHING;
  RETURN v_today;
END;
$$;

-- Same seats and names as before. Account names are matched on the indexed username_normalized
-- alone, so a first visit stays quick however many accounts there are.
CREATE OR REPLACE FUNCTION public._rivals_fill(p_group bigint, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  d rivals_days%ROWTYPE;
  v_size integer;
  v_need integer;
  v_names text[];
  v_seat integer;
  v_i integer := 0;
  s record;
BEGIN
  SELECT rd.* INTO d FROM rivals_days rd JOIN rivals_groups g ON g.day = rd.day WHERE g.id = p_group;
  v_size := (d.config->>'group_size')::integer;
  v_need := v_size - (SELECT count(*) FROM rivals_entries WHERE group_id = p_group);

  SELECT array_agg(name) INTO v_names FROM (
    SELECT name FROM (
      SELECT DISTINCT ON (n.stem) n.name,
        EXISTS (
          SELECT 1 FROM rivals_entries mine JOIN rivals_entries met ON met.group_id = mine.group_id
          WHERE mine.user_id = p_user AND met.user_id IS NULL AND met.name = n.name
            AND mine.day >= d.day - (d.config->>'rotation_days')::integer
        ) AS met,
        random() AS r
      FROM rivals_names n
      WHERE NOT EXISTS (SELECT 1 FROM profiles p WHERE p.username_normalized = lower(n.name))
      ORDER BY n.stem, 2, random()
    ) one_per_stem
    ORDER BY met, r
    LIMIT v_need
  ) q;
  IF coalesce(array_length(v_names, 1), 0) < v_need THEN
    RAISE EXCEPTION 'rivals_names has too few names (apply 20261229_2_rivals_names.sql)';
  END IF;

  FOR v_seat IN
    SELECT x FROM generate_series(1, v_size) x
    WHERE NOT EXISTS (SELECT 1 FROM rivals_entries WHERE group_id = p_group AND seat = x)
  LOOP
    v_i := v_i + 1;
    s := public._rivals_schedule(d.config->'sim', extract(epoch FROM d.ends_at - d.starts_at)::integer);
    INSERT INTO rivals_entries (group_id, seat, day, name, ticks, gains, entered_at)
    VALUES (p_group, v_seat, d.day, v_names[v_i], s.ticks, s.gains, d.starts_at);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------- settlement

-- Settles one group exactly once: row lock, settled_at, then the results primary key.
CREATE OR REPLACE FUNCTION public._rivals_settle_group(p_group bigint, p_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  g rivals_groups%ROWTYPE;
  d rivals_days%ROWTYPE;
  r record;
  v_podium jsonb;
  v_prize jsonb;
  v_bank bigint;
  v_xp integer;
  v_coins bigint;
  v_roll integer;
  v_spot numeric;
  v_coin_roll integer;
BEGIN
  SELECT * INTO g FROM rivals_groups WHERE id = p_group FOR NO KEY UPDATE;
  IF g.id IS NULL OR g.settled_at IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO d FROM rivals_days WHERE day = g.day;
  IF p_at < d.ends_at + make_interval(secs => (d.config->>'settle_grace_seconds')::integer) THEN RETURN false; END IF;

  UPDATE rivals_entries e
  SET final_rank = s.rank, final_earned = s.earned, final_reached_at = s.reached_at, name = s.name
  FROM public._rivals_standings(g.id, d.ends_at) s
  WHERE e.group_id = g.id AND e.seat = s.seat;

  SELECT jsonb_agg(jsonb_build_object('name', name, 'earned', final_earned, 'me', false, 'seat', seat) ORDER BY final_rank)
  INTO v_podium FROM rivals_entries WHERE group_id = g.id AND final_rank <= 3;

  FOR r IN SELECT * FROM rivals_entries WHERE group_id = g.id AND user_id IS NOT NULL ORDER BY user_id LOOP
    v_bank := 0; v_xp := 0; v_coins := 0; v_roll := NULL; v_spot := NULL; v_coin_roll := NULL; v_prize := NULL;
    IF r.final_earned > 0 THEN
      SELECT value INTO v_prize FROM jsonb_array_elements(d.config->'rewards')
      WHERE r.final_rank BETWEEN (value->>'from')::integer AND (value->>'to')::integer;
    END IF;
    IF v_prize IS NOT NULL THEN
      v_roll := public._rivals_roll();
      v_spot := public._rivals_spot();
      v_bank := coalesce(public._rivals_prize(v_prize->'bank', v_roll, v_spot), 0);
      v_xp := coalesce((v_prize->>'xp')::integer, 0);
      IF v_prize ? 'coins' THEN
        v_coin_roll := public._rivals_roll();
        IF v_coin_roll < (v_prize#>>'{coins,bps}')::integer THEN v_coins := (v_prize#>>'{coins,amount}')::bigint; END IF;
      END IF;
    END IF;

    INSERT INTO rivals_results (user_id, day, rank, group_size, earned, bank_reward, xp_reward, coin_reward, rolls, podium, claimed_at)
    VALUES (r.user_id, g.day, r.final_rank, (d.config->>'group_size')::integer, r.final_earned, v_bank, v_xp, v_coins,
      jsonb_strip_nulls(jsonb_build_object('bank', v_roll, 'spot', v_spot, 'coins', v_coin_roll)),
      (SELECT jsonb_agg((p - 'seat') || jsonb_build_object('me', (p->>'seat')::integer = r.seat) ORDER BY o)
       FROM jsonb_array_elements(v_podium) WITH ORDINALITY AS x(p, o)),
      -- Nothing to claim, nothing left waiting.
      CASE WHEN v_bank > 0 OR v_xp > 0 OR v_coins > 0 THEN NULL ELSE p_at END)
    ON CONFLICT (user_id, day) DO NOTHING;
  END LOOP;

  UPDATE rivals_entries SET ticks = NULL, gains = NULL WHERE group_id = g.id;
  UPDATE rivals_groups SET settled_at = p_at WHERE id = g.id;
  RETURN true;
END;
$$;

-- ---------------------------------------------------------------- claim

CREATE OR REPLACE FUNCTION public._rivals_claim(p_user uuid, p_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  r rivals_results%ROWTYPE;
  v_ref text := 'rivals:' || p_day::text;
  v_paid boolean := false;
BEGIN
  PERFORM public._user_xact_lock(p_user);
  SELECT * INTO r FROM rivals_results WHERE user_id = p_user AND day = p_day FOR UPDATE;
  IF r.user_id IS NULL OR (r.bank_reward = 0 AND r.xp_reward = 0 AND r.coin_reward = 0) THEN
    RAISE EXCEPTION 'nothing_to_claim' USING ERRCODE = 'P0001';
  END IF;

  IF r.claimed_at IS NULL THEN
    -- The ledgers also refuse a second entry for the same day.
    IF r.bank_reward > 0 THEN
      PERFORM public.bank_post(p_user, r.bank_reward, 'rivals_reward', v_ref,
        jsonb_build_object('day', r.day, 'rank', r.rank, 'earned', r.earned, 'rolls', r.rolls));
    END IF;
    IF r.coin_reward > 0 THEN
      PERFORM public.coin_post(p_user, r.coin_reward, 'rivals_reward', v_ref,
        jsonb_build_object('day', r.day, 'rank', r.rank, 'rolls', r.rolls));
    END IF;
    IF r.xp_reward > 0 THEN PERFORM public._xp_grant(p_user, r.xp_reward, 'rivals_reward', v_ref); END IF;
    UPDATE rivals_results SET claimed_at = now(), seen_at = coalesce(seen_at, now()) WHERE user_id = p_user AND day = p_day;
    v_paid := true;
  END IF;

  RETURN jsonb_build_object(
    'day', r.day, 'rank', r.rank, 'paid_now', v_paid,
    'bank', r.bank_reward, 'xp', r.xp_reward, 'coins', r.coin_reward,
    'bank_balance', coalesce((SELECT balance FROM bank_accounts WHERE user_id = p_user), 0),
    'coin_balance', coalesce((SELECT balance FROM coin_accounts WHERE user_id = p_user), 0),
    'xp_total', public.xp_total_for(p_user)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rivals_claim(p_day date)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT public._rivals_claim(public._require_permanent_uid(), p_day);
$$;

-- ---------------------------------------------------------------- client state

CREATE OR REPLACE FUNCTION public._rivals_state(p_user uuid, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_live jsonb;
  v_today date;
  d rivals_days%ROWTYPE;
  p record;
  v_group bigint;
  v_old bigint;
  v_settling boolean := false;
  v_players jsonb;
  v_results jsonb;
  v_waiting jsonb;
BEGIN
  SELECT config INTO v_live FROM rivals_config;
  IF v_live IS NULL OR NOT coalesce((v_live->>'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('enabled', false, 'server_now', p_at);
  END IF;
  v_today := public._rivals_ensure_days(p_at);

  -- Finish this player's earlier days here too, so a prize never waits on the scheduler.
  FOR p IN SELECT * FROM rivals_days WHERE settled_at IS NULL AND day < v_today ORDER BY day LOOP
    SELECT group_id INTO v_old FROM rivals_entries WHERE user_id = p_user AND day = p.day;
    IF v_old IS NULL AND (public._rivals_earned(p_user, p.starts_at, p.ends_at, p.config->'eligible')).earned > 0 THEN
      v_old := public._rivals_enter(p_user, p.day, p.ends_at);
    END IF;
    IF v_old IS NOT NULL THEN
      PERFORM public._rivals_settle_group(v_old, p_at);
      v_settling := v_settling OR EXISTS (SELECT 1 FROM rivals_groups WHERE id = v_old AND settled_at IS NULL);
    END IF;
  END LOOP;

  SELECT * INTO d FROM rivals_days WHERE day = v_today;
  v_group := public._rivals_enter(p_user, v_today, p_at);

  SELECT jsonb_agg(jsonb_build_object('id', s.seat, 'rank', s.rank, 'name', s.name, 'earned', s.earned,
    'me', s.user_id IS NOT DISTINCT FROM p_user) ORDER BY s.rank)
  INTO v_players FROM public._rivals_standings(v_group, p_at) s;

  -- Every unclaimed prize however old, oldest first. Amounts stay on the server until the claim.
  SELECT coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'rank', x.rank, 'group_size', x.group_size, 'earned', x.earned) ORDER BY x.day), '[]'::jsonb)
  INTO v_waiting FROM rivals_results x WHERE x.user_id = p_user AND x.claimed_at IS NULL;

  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.day DESC), '[]'::jsonb) INTO v_results FROM (
    SELECT x.day, x.rank, x.group_size, x.earned, x.bank_reward AS bank, x.xp_reward AS xp, x.coin_reward AS coins
    FROM rivals_results x WHERE x.user_id = p_user AND x.claimed_at IS NOT NULL AND NOT x.is_test
    ORDER BY x.day DESC LIMIT 10
  ) r;

  RETURN jsonb_build_object(
    'enabled', true,
    'server_now', p_at,
    'day', d.day,
    'starts_at', d.starts_at,
    'ends_at', d.ends_at,
    'group_size', (d.config->>'group_size')::integer,
    'players', v_players,
    'rewards', d.config->'rewards',
    'counts', (SELECT jsonb_agg(value->>'label' ORDER BY value->>'label') FROM jsonb_each(d.config->'eligible')),
    'not_counted', d.config->'not_counted',
    'settling', v_settling,
    'waiting', v_waiting,
    'results', v_results,
    'test_tools', NOT public._is_production()
  );
END;
$$;

-- ---------------------------------------------------------------- test tools

-- Puts one real, claimable reward on the caller's own account for the placement they pick, on a day
-- in 2001 no race can use. It goes through the same rolls, storage and claim as a finished race.
-- Refused on production for everyone.
CREATE OR REPLACE FUNCTION public.rivals_test_reward(p_rank integer, p_bonus boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  c jsonb;
  w jsonb;
  v_day date;
  v_roll integer := public._rivals_roll();
  v_spot numeric := public._rivals_spot();
BEGIN
  IF public._is_production() THEN RAISE EXCEPTION 'not_available' USING ERRCODE = '42501'; END IF;
  SELECT config INTO c FROM rivals_config;
  SELECT value INTO w FROM jsonb_array_elements(c->'rewards')
  WHERE p_rank BETWEEN (value->>'from')::integer AND (value->>'to')::integer;
  IF w IS NULL THEN RAISE EXCEPTION 'nothing_to_claim' USING ERRCODE = 'P0001'; END IF;

  PERFORM public._user_xact_lock(v_uid);
  SELECT coalesce(max(day), '2001-01-01'::date) + 1 INTO v_day FROM rivals_results WHERE user_id = v_uid AND is_test;
  INSERT INTO rivals_results (user_id, day, rank, group_size, earned, bank_reward, xp_reward, coin_reward, rolls, is_test)
  VALUES (v_uid, v_day, p_rank, (c->>'group_size')::integer, greatest(1, 34 - 3 * p_rank) * 1000000::bigint,
    public._rivals_prize(w->'bank', v_roll, v_spot), coalesce((w->>'xp')::integer, 0),
    CASE WHEN p_bonus AND w ? 'coins' THEN (w#>>'{coins,amount}')::bigint ELSE 0 END,
    jsonb_build_object('bank', v_roll, 'spot', v_spot, 'test', true), true);
  RETURN jsonb_build_object('day', v_day);
END;
$$;

-- ---------------------------------------------------------------- permissions

DROP FUNCTION IF EXISTS public._rivals_pick(jsonb, integer);

DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE '\_rivals\_%' OR p.proname LIKE 'rivals\_%')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname IN ('rivals_state', 'rivals_ack', 'rivals_claim', 'rivals_test_reward') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    ELSIF f.proname = 'rivals_rules' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', f.sig);
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('rivals-tick', '* * * * *', 'SELECT public.rivals_tick()');
  END IF;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
