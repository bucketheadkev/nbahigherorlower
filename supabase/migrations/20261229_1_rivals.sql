-- RIVALS: a daily 40-seat Bank Money competition. Safe to re-run.
--
-- Day        2:00 AM to 2:00 AM America/Los_Angeles (23h / 25h on the DST days).
-- Standings  Real players: positive bank_ledger credits of the eligible kinds inside the day.
--            Simulated competitors: a schedule generated in full when the group is created and
--            read by the clock, so progress continues while everyone is offline.
-- Payout     rivals_results (user, day) plus bank_post / coin_post with a per-day source_ref.
-- Balancing  One JSON row: public.rivals_config. Each day freezes its own copy at 2 AM, so the
--            odds on screen are always the odds that get rolled. Edits apply from the next day.
--
-- Clients can only call rivals_state(), rivals_ack(day) and rivals_rules().
-- Apply 20261229_2_rivals_names.sql straight after this file.

-- ---------------------------------------------------------------- ledger kinds

DO $$
DECLARE
  t text;
  def text;
  vals text[];
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_ledger', 'coin_ledger'] LOOP
    SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
    WHERE c.conname = t || '_kind_check' AND c.conrelid = ('public.' || t)::regclass;

    EXECUTE format($q$
      SELECT array_agg(DISTINCT v ORDER BY v) FROM (
        SELECT kind AS v FROM public.%I
        UNION SELECT m[1] FROM regexp_matches(coalesce($1, ''), '''([a-z0-9_]+)''', 'g') AS m
        UNION SELECT unnest(string_to_array((regexp_match(coalesce($1, ''), '\{([a-z0-9_,]+)\}'))[1], ','))
        UNION SELECT 'rivals_reward'
      ) s WHERE nullif(trim(v), '') IS NOT NULL
    $q$, t) INTO vals USING def;

    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_kind_check');
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (kind = ANY (%L::text[])) NOT VALID',
      t, t || '_kind_check', vals);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- tables

CREATE TABLE IF NOT EXISTS public.rivals_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rivals_days (
  day date PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  config jsonb NOT NULL,
  settled_at timestamptz,
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS rivals_days_open_idx ON public.rivals_days (day) WHERE settled_at IS NULL;

CREATE TABLE IF NOT EXISTS public.rivals_groups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day date NOT NULL REFERENCES public.rivals_days(day) ON DELETE CASCADE,
  real_count integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
CREATE INDEX IF NOT EXISTS rivals_groups_day_idx ON public.rivals_groups (day, id);

-- user_id NULL = simulated. ticks are seconds after the day starts; gains are the Bank earned then
-- (0 = active without earning).
CREATE TABLE IF NOT EXISTS public.rivals_entries (
  group_id bigint NOT NULL REFERENCES public.rivals_groups(id) ON DELETE CASCADE,
  seat integer NOT NULL,
  day date NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  name text,
  ticks integer[],
  gains bigint[],
  entered_at timestamptz NOT NULL,
  final_rank integer,
  final_earned bigint,
  final_reached_at timestamptz,
  PRIMARY KEY (group_id, seat)
);
CREATE UNIQUE INDEX IF NOT EXISTS rivals_entries_user_day_uidx
  ON public.rivals_entries (user_id, day) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.rivals_results (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  rank integer NOT NULL,
  group_size integer NOT NULL,
  earned bigint NOT NULL,
  bank_reward bigint NOT NULL DEFAULT 0,
  coin_reward bigint NOT NULL DEFAULT 0,
  rolls jsonb NOT NULL DEFAULT '{}'::jsonb,
  podium jsonb NOT NULL DEFAULT '[]'::jsonb,
  settled_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS public.rivals_names (
  name text PRIMARY KEY CHECK (name ~ '^[A-Za-z0-9_]{3,20}$'),
  stem text NOT NULL
);

-- Classic Bank only counts when the run came from a server-issued spin session.
CREATE INDEX IF NOT EXISTS classic_run_sessions_leaderboard_run_idx
  ON public.classic_run_sessions (leaderboard_run_id) WHERE leaderboard_run_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rivals_config','rivals_days','rivals_groups','rivals_entries','rivals_results','rivals_names'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- calendar

CREATE OR REPLACE FUNCTION public._rivals_day_of(p_at timestamptz)
RETURNS date LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT ((p_at AT TIME ZONE 'America/Los_Angeles') - interval '2 hours')::date;
$$;

CREATE OR REPLACE FUNCTION public._rivals_start_of(p_day date)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT (p_day + time '02:00') AT TIME ZONE 'America/Los_Angeles';
$$;

-- ---------------------------------------------------------------- balancing

CREATE OR REPLACE FUNCTION public._rivals_config_check()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  c jsonb := NEW.config;
  r jsonb;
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
    IF (SELECT sum((o->>'bps')::integer) FROM jsonb_array_elements(r->'bank') o) <> 10000 THEN
      RAISE EXCEPTION 'rivals_config: odds for place % must total 10000', r->>'from';
    END IF;
    IF coalesce((r#>>'{coins,bps}')::integer, 0) NOT BETWEEN 0 AND 10000 THEN
      RAISE EXCEPTION 'rivals_config: coin odds must be 0 to 10000';
    END IF;
  END LOOP;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rivals_config_check_trg ON public.rivals_config;
CREATE TRIGGER rivals_config_check_trg BEFORE INSERT OR UPDATE ON public.rivals_config
  FOR EACH ROW EXECUTE FUNCTION public._rivals_config_check();

-- Weights are out of 10,000. Money in sim.tiers and sim.chunks is in millions.
-- eligible: ledger kind -> { label, daily_cap (null = none) }.
-- hour_weights: how likely a session starts in each hour after 2 AM Pacific.
-- max_real_per_group: raise it and real players take over $0 simulated seats.
INSERT INTO public.rivals_config (config)
SELECT $json${
  "enabled": true,
  "group_size": 40,
  "max_real_per_group": 1,
  "settle_grace_seconds": 20,
  "rotation_days": 14,
  "retention_days": 45,
  "eligible": {
    "classic_run_bonus":  { "label": "Classic run payouts", "daily_cap": null },
    "classic_shot_bonus": { "label": "Classic bonus shot", "daily_cap": null },
    "trivia_bonus":       { "label": "Classic trivia bonus", "daily_cap": null },
    "trivia_run":         { "label": "1B Trivia prizes", "daily_cap": null },
    "halfcourt_shot":     { "label": "Daily Shot", "daily_cap": null },
    "btp_win":            { "label": "Beat the Pro", "daily_cap": null },
    "h2h_win":            { "label": "Private 1v1 wins", "daily_cap": null }
  },
  "not_counted": ["Public 1v1 rollover", "Level and challenge rewards", "Franchise income", "Rivals prizes"],
  "sim": {
    "tick_min_seconds": 300,
    "tick_max_seconds": 600,
    "earn_chance": 0.58,
    "session_gap_seconds": 2700,
    "sessions": [ { "w": 40, "n": 1 }, { "w": 35, "n": 2 }, { "w": 18, "n": 3 }, { "w": 7, "n": 4 } ],
    "hour_weights": [4,3,2,2,3,4,5,6,6,7,8,8,8,8,9,11,13,15,16,16,14,11,8,6],
    "tiers": [
      { "w": 2000, "min": 0,  "max": 0 },
      { "w": 3400, "min": 1,  "max": 4 },
      { "w": 2400, "min": 5,  "max": 9 },
      { "w": 1600, "min": 10, "max": 17 },
      { "w": 520,  "min": 18, "max": 29 },
      { "w": 70,   "min": 30, "max": 49 },
      { "w": 10,   "min": 50, "max": 62 }
    ],
    "chunks": [
      { "w": 22, "m": 1 }, { "w": 22, "m": 2 }, { "w": 17, "m": 3 }, { "w": 11, "m": 4 }, { "w": 11, "m": 5 },
      { "w": 6, "m": 6 }, { "w": 4, "m": 7 }, { "w": 3, "m": 8 }, { "w": 3, "m": 10 }, { "w": 1, "m": 12 }
    ]
  },
  "rewards": [
    { "from": 1, "to": 1,
      "bank": [ { "amount": 10000000, "bps": 7000 }, { "amount": 15000000, "bps": 2000 },
                { "amount": 25000000, "bps": 900 }, { "amount": 50000000, "bps": 100 } ],
      "coins": { "amount": 1000, "bps": 50 } },
    { "from": 2, "to": 2,
      "bank": [ { "amount": 5000000, "bps": 7500 }, { "amount": 7000000, "bps": 2000 }, { "amount": 10000000, "bps": 500 } ] },
    { "from": 3, "to": 3,
      "bank": [ { "amount": 3000000, "bps": 8000 }, { "amount": 4000000, "bps": 1700 }, { "amount": 5000000, "bps": 300 } ] },
    { "from": 4, "to": 5,  "bank": [ { "amount": 2000000, "bps": 10000 } ] },
    { "from": 6, "to": 10, "bank": [ { "amount": 1000000, "bps": 10000 } ] }
  ]
}$json$::jsonb || jsonb_build_object('starts_on', public._rivals_day_of(now()))
ON CONFLICT (id) DO NOTHING;

-- One row per competition day, including days nobody opened the app.
CREATE OR REPLACE FUNCTION public._rivals_ensure_days(p_at timestamptz)
RETURNS date LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_today date := public._rivals_day_of(p_at);
  v_from date;
BEGIN
  IF EXISTS (SELECT 1 FROM rivals_days WHERE day = v_today) THEN RETURN v_today; END IF;
  SELECT coalesce((SELECT max(day) + 1 FROM rivals_days WHERE day < v_today), (config->>'starts_on')::date, v_today)
  INTO v_from FROM rivals_config;
  INSERT INTO rivals_days (day, starts_at, ends_at, config)
  SELECT d::date, public._rivals_start_of(d::date), public._rivals_start_of(d::date + 1), c.config
  FROM rivals_config c, generate_series(v_from::timestamp, v_today::timestamp, interval '1 day') d
  ON CONFLICT (day) DO NOTHING;
  RETURN v_today;
END;
$$;

-- ---------------------------------------------------------------- simulated competitors

CREATE OR REPLACE FUNCTION public._rivals_weighted(p_items jsonb)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path = public AS $$
  WITH i AS MATERIALIZED (
    SELECT value, sum((value->>'w')::numeric) OVER (ORDER BY ordinality) AS hi
    FROM jsonb_array_elements(p_items) WITH ORDINALITY
  ), r AS MATERIALIZED (SELECT random()::numeric * (SELECT max(hi) FROM i) AS x)
  SELECT i.value FROM i, r WHERE i.hi > r.x ORDER BY i.hi LIMIT 1;
$$;

-- A full day for one competitor. It takes only the balancing config and the day length, so no
-- player's score can influence it.
CREATE OR REPLACE FUNCTION public._rivals_schedule(p_sim jsonb, p_len integer, OUT ticks integer[], OUT gains bigint[])
LANGUAGE plpgsql VOLATILE SET search_path = public AS $$
DECLARE
  v_tier jsonb := public._rivals_weighted(p_sim->'tiers');
  v_left integer;
  v_piece integer;
  v_pieces integer[] := '{}';
  v_sessions integer;
  v_gap integer := (p_sim->>'session_gap_seconds')::integer;
  v_min integer := (p_sim->>'tick_min_seconds')::integer;
  v_max integer := (p_sim->>'tick_max_seconds')::integer;
  v_hours jsonb;
  v_starts integer[];
  v_durs integer[] := '{}';
  v_blocks jsonb := '[]'::jsonb;
  v_block jsonb;
  v_quota integer;
  v_used integer := 0;
  v_t integer;
  v_gain integer;
  v_bound integer;
  i integer;
  e jsonb;
BEGIN
  ticks := '{}';
  gains := '{}';
  v_left := (v_tier->>'min')::integer + floor(random() * ((v_tier->>'max')::integer - (v_tier->>'min')::integer + 1))::integer;
  IF v_left <= 0 THEN RETURN; END IF;

  WHILE v_left > 0 LOOP
    v_piece := least(v_left, (public._rivals_weighted(p_sim->'chunks')->>'m')::integer);
    v_pieces := v_pieces || v_piece;
    v_left := v_left - v_piece;
  END LOOP;

  v_sessions := least((public._rivals_weighted(p_sim->'sessions')->>'n')::integer, array_length(v_pieces, 1));

  FOR i IN 1..v_sessions LOOP
    -- Split what is left across the remaining sessions, always at least one credit each.
    v_quota := CASE WHEN i = v_sessions THEN array_length(v_pieces, 1) - v_used
      ELSE 1 + floor(random() * (array_length(v_pieces, 1) - v_used - (v_sessions - i)))::integer END;
    v_t := 0;
    v_block := '[]'::jsonb;
    WHILE v_quota > 0 LOOP
      v_gain := 0;
      IF random() < (p_sim->>'earn_chance')::double precision THEN
        v_used := v_used + 1;
        v_quota := v_quota - 1;
        v_gain := v_pieces[v_used];
      END IF;
      v_block := v_block || jsonb_build_array(jsonb_build_array(v_t, v_gain));
      IF v_quota > 0 THEN v_t := v_t + v_min + floor(random() * (v_max - v_min + 1))::integer; END IF;
    END LOOP;
    v_durs := v_durs || v_t;
    v_blocks := v_blocks || jsonb_build_array(v_block);
  END LOOP;

  SELECT jsonb_agg(jsonb_build_object('w', value::text::numeric, 'h', ordinality - 1) ORDER BY ordinality)
  INTO v_hours FROM jsonb_array_elements(p_sim->'hour_weights') WITH ORDINALITY;
  SELECT array_agg(s ORDER BY s) INTO v_starts FROM (
    SELECT least(p_len - 60, (public._rivals_weighted(v_hours)->>'h')::integer * 3600 + 30 + floor(random() * 3540)::integer) AS s
    FROM generate_series(1, v_sessions)
  ) q;

  -- Keep sessions apart, then pull them back inside the day.
  FOR i IN 2..v_sessions LOOP
    v_starts[i] := greatest(v_starts[i], v_starts[i - 1] + v_durs[i - 1] + v_gap);
  END LOOP;
  v_bound := p_len - 30;
  FOR i IN REVERSE v_sessions..1 LOOP
    v_starts[i] := greatest(1, least(v_starts[i], v_bound - v_durs[i]));
    v_bound := v_starts[i] - v_gap;
  END LOOP;

  FOR i IN 1..v_sessions LOOP
    FOR e IN SELECT value FROM jsonb_array_elements(v_blocks->(i - 1)) LOOP
      ticks := ticks || (v_starts[i] + (e->>0)::integer);
      gains := gains || ((e->>1)::bigint * 1000000);
    END LOOP;
  END LOOP;
END;
$$;

-- Fills every open seat. Names never repeat a stem inside a group, never match a real account and
-- skip everyone this player met in the last rotation_days.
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
      WHERE NOT EXISTS (SELECT 1 FROM profiles p WHERE p.username_normalized = lower(n.name) OR lower(p.username) = lower(n.name))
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

-- ---------------------------------------------------------------- standings

-- Eligible Bank for one player inside a window, and when that total was reached.
CREATE OR REPLACE FUNCTION public._rivals_earned(
  p_user uuid, p_from timestamptz, p_to timestamptz, p_eligible jsonb,
  OUT earned bigint, OUT reached_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  WITH credits AS (
    SELECT l.created_at,
      nullif(p_eligible->l.kind->>'daily_cap', '')::numeric AS cap,
      l.amount::numeric AS amount,
      sum(l.amount) OVER (PARTITION BY l.kind ORDER BY l.created_at, l.id) AS running
    FROM bank_ledger l
    WHERE l.user_id = p_user
      AND l.created_at >= p_from AND l.created_at < p_to
      AND l.amount > 0
      AND l.kind <> 'rivals_reward'
      AND p_eligible ? l.kind
      AND (l.kind <> 'classic_run_bonus' OR EXISTS (
        SELECT 1 FROM classic_run_sessions s
        WHERE s.user_id = p_user AND s.leaderboard_run_id IS NOT NULL AND s.leaderboard_run_id::text = l.source_ref
      ))
  ), counted AS (
    SELECT created_at, CASE WHEN cap IS NULL THEN amount
      ELSE greatest(0, least(running, cap) - least(running - amount, cap)) END AS amount
    FROM credits
  )
  SELECT coalesce(sum(amount), 0)::bigint, max(created_at) FILTER (WHERE amount > 0) FROM counted;
$$;

-- Most earned first. Ties go to whoever reached the total first, then whoever entered first.
CREATE OR REPLACE FUNCTION public._rivals_standings(p_group bigint, p_at timestamptz)
RETURNS TABLE (rank integer, seat integer, user_id uuid, name text, earned bigint, reached_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  WITH d AS (
    SELECT rd.*, least(p_at, rd.ends_at) AS upto
    FROM rivals_days rd JOIN rivals_groups g ON g.day = rd.day WHERE g.id = p_group
  ), live AS (
    SELECT e.seat, e.user_id, e.entered_at,
      CASE WHEN e.user_id IS NULL THEN e.name ELSE coalesce(p.username, 'Player') END AS name,
      CASE WHEN e.user_id IS NULL THEN sim.earned ELSE real.earned END AS earned,
      CASE WHEN e.user_id IS NULL THEN d.starts_at + make_interval(secs => sim.last_tick) ELSE real.reached_at END AS reached_at
    FROM rivals_entries e CROSS JOIN d
    LEFT JOIN profiles p ON p.user_id = e.user_id
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(u.g), 0)::bigint AS earned, max(u.t) AS last_tick
      FROM unnest(e.ticks, e.gains) AS u(t, g)
      WHERE u.g > 0 AND d.starts_at + make_interval(secs => u.t) <= d.upto
    ) sim ON e.user_id IS NULL
    LEFT JOIN LATERAL public._rivals_earned(e.user_id, d.starts_at, d.upto, d.config->'eligible') real ON e.user_id IS NOT NULL
    WHERE e.group_id = p_group
  )
  SELECT (row_number() OVER (ORDER BY l.earned DESC, l.reached_at ASC NULLS LAST, l.entered_at, l.seat))::integer,
    l.seat, l.user_id, l.name, l.earned, l.reached_at
  FROM live l ORDER BY 1;
$$;

-- ---------------------------------------------------------------- matchmaking

-- p_wait false: give up (NULL) when this player is being entered by another request right now.
CREATE OR REPLACE FUNCTION public._rivals_enter(p_user uuid, p_day date, p_at timestamptz, p_wait boolean DEFAULT true)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  d rivals_days%ROWTYPE;
  v_group bigint;
  v_seat integer;
  v_max integer;
BEGIN
  SELECT group_id INTO v_group FROM rivals_entries WHERE user_id = p_user AND day = p_day;
  IF v_group IS NOT NULL THEN RETURN v_group; END IF;

  IF p_wait THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('rivals-enter:' || p_user::text, 0));
  ELSIF NOT pg_try_advisory_xact_lock(hashtextextended('rivals-enter:' || p_user::text, 0)) THEN
    RETURN NULL;
  END IF;
  SELECT group_id INTO v_group FROM rivals_entries WHERE user_id = p_user AND day = p_day;
  IF v_group IS NOT NULL THEN RETURN v_group; END IF;

  SELECT * INTO d FROM rivals_days WHERE day = p_day;
  IF d.day IS NULL OR d.settled_at IS NOT NULL THEN RETURN NULL; END IF;
  v_max := (d.config->>'max_real_per_group')::integer;

  -- A real player takes the seat of a simulated competitor who is still on $0, so nobody's visible
  -- score changes.
  IF v_max > 1 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('rivals-match:' || p_day::text, 0));
    SELECT g.id, e.seat INTO v_group, v_seat
    FROM rivals_groups g JOIN rivals_entries e ON e.group_id = g.id
    WHERE g.day = p_day AND g.settled_at IS NULL AND g.real_count < v_max AND e.user_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM unnest(e.ticks, e.gains) AS u(t, m)
        WHERE u.m > 0 AND d.starts_at + make_interval(secs => u.t) <= p_at
      )
    ORDER BY g.id, (SELECT coalesce(sum(m), 0) FROM unnest(e.gains) m), e.seat
    LIMIT 1;
    IF v_group IS NOT NULL THEN
      UPDATE rivals_entries SET user_id = p_user, name = NULL, ticks = NULL, gains = NULL, entered_at = p_at
      WHERE group_id = v_group AND seat = v_seat;
      UPDATE rivals_groups SET real_count = real_count + 1 WHERE id = v_group;
      RETURN v_group;
    END IF;
  END IF;

  INSERT INTO rivals_groups (day) VALUES (p_day) RETURNING id INTO v_group;
  INSERT INTO rivals_entries (group_id, seat, day, user_id, entered_at)
  VALUES (v_group, 1 + floor(random() * (d.config->>'group_size')::integer)::integer, p_day, p_user, p_at);
  PERFORM public._rivals_fill(v_group, p_user);
  RETURN v_group;
END;
$$;

-- ---------------------------------------------------------------- rewards

-- 0 to 9999 from the server's cryptographic random source.
CREATE OR REPLACE FUNCTION public._rivals_roll()
RETURNS integer LANGUAGE sql VOLATILE SET search_path = public AS $$
  SELECT (('x' || substr(md5(gen_random_uuid()::text), 1, 12))::bit(48)::bigint % 10000)::integer;
$$;

CREATE OR REPLACE FUNCTION public._rivals_pick(p_options jsonb, p_roll integer)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT amount FROM (
    SELECT (value->>'amount')::bigint AS amount, sum((value->>'bps')::integer) OVER (ORDER BY ordinality) AS hi
    FROM jsonb_array_elements(p_options) WITH ORDINALITY
  ) o WHERE p_roll < hi ORDER BY hi LIMIT 1;
$$;

-- Settles one group exactly once: row lock, settled_at, results primary key, then the ledger's own
-- unique (user, kind, source_ref).
CREATE OR REPLACE FUNCTION public._rivals_settle_group(p_group bigint, p_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  g rivals_groups%ROWTYPE;
  d rivals_days%ROWTYPE;
  r record;
  v_podium jsonb;
  v_prize jsonb;
  v_bank bigint;
  v_coins bigint;
  v_roll integer;
  v_coin_roll integer;
  v_ref text;
  v_new boolean;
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

  v_ref := 'rivals:' || g.day::text;
  FOR r IN SELECT * FROM rivals_entries WHERE group_id = g.id AND user_id IS NOT NULL ORDER BY user_id LOOP
    v_bank := 0; v_coins := 0; v_roll := NULL; v_coin_roll := NULL; v_prize := NULL;
    IF r.final_earned > 0 THEN
      SELECT value INTO v_prize FROM jsonb_array_elements(d.config->'rewards')
      WHERE r.final_rank BETWEEN (value->>'from')::integer AND (value->>'to')::integer;
    END IF;
    IF v_prize IS NOT NULL THEN
      v_roll := public._rivals_roll();
      v_bank := coalesce(public._rivals_pick(v_prize->'bank', v_roll), 0);
      IF v_prize ? 'coins' THEN
        v_coin_roll := public._rivals_roll();
        IF v_coin_roll < (v_prize#>>'{coins,bps}')::integer THEN v_coins := (v_prize#>>'{coins,amount}')::bigint; END IF;
      END IF;
    END IF;

    INSERT INTO rivals_results (user_id, day, rank, group_size, earned, bank_reward, coin_reward, rolls, podium)
    VALUES (r.user_id, g.day, r.final_rank, (d.config->>'group_size')::integer, r.final_earned, v_bank, v_coins,
      jsonb_strip_nulls(jsonb_build_object('bank', v_roll, 'coins', v_coin_roll)),
      (SELECT jsonb_agg((p - 'seat') || jsonb_build_object('me', (p->>'seat')::integer = r.seat) ORDER BY o)
       FROM jsonb_array_elements(v_podium) WITH ORDINALITY AS x(p, o)))
    ON CONFLICT (user_id, day) DO NOTHING
    RETURNING true INTO v_new;

    IF v_new AND (v_bank > 0 OR v_coins > 0) THEN
      PERFORM public._user_xact_lock(r.user_id);
      IF v_bank > 0 THEN
        PERFORM public.bank_post(r.user_id, v_bank, 'rivals_reward', v_ref,
          jsonb_build_object('day', g.day, 'rank', r.final_rank, 'earned', r.final_earned, 'roll', v_roll));
      END IF;
      IF v_coins > 0 THEN
        PERFORM public.coin_post(r.user_id, v_coins, 'rivals_reward', v_ref,
          jsonb_build_object('day', g.day, 'rank', r.final_rank, 'roll', v_coin_roll));
      END IF;
    END IF;
    v_new := NULL;
  END LOOP;

  UPDATE rivals_entries SET ticks = NULL, gains = NULL WHERE group_id = g.id;
  UPDATE rivals_groups SET settled_at = p_at WHERE id = g.id;
  RETURN true;
END;
$$;

-- Permanent accounts with eligible Bank inside a day and no seat yet. `pending` counts the ones that
-- still need another pass.
CREATE OR REPLACE FUNCTION public._rivals_enter_earners(p_day date, p_at timestamptz, OUT entered integer, OUT pending integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  d rivals_days%ROWTYPE;
  v_user uuid;
BEGIN
  entered := 0;
  pending := 0;
  SELECT * INTO d FROM rivals_days WHERE day = p_day;
  IF d.day IS NULL OR d.settled_at IS NOT NULL OR NOT coalesce((d.config->>'enabled')::boolean, false) THEN RETURN; END IF;
  FOR v_user IN
    SELECT u.id FROM auth.users u
    WHERE coalesce(u.is_anonymous, false) = false
      AND NOT EXISTS (SELECT 1 FROM rivals_entries e WHERE e.user_id = u.id AND e.day = p_day)
      AND EXISTS (
        SELECT 1 FROM bank_ledger l WHERE l.user_id = u.id AND l.amount > 0 AND d.config->'eligible' ? l.kind
          AND l.created_at >= d.starts_at AND l.created_at < least(d.ends_at, p_at)
      )
    LIMIT 500
  LOOP
    BEGIN
      IF public._rivals_enter(v_user, p_day, least(p_at, d.ends_at), false) IS NULL THEN
        pending := pending + 1;
      ELSE
        entered := entered + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      pending := pending + 1;
      RAISE WARNING 'rivals: entry failed for % on %: %', v_user, p_day, SQLERRM;
    END;
  END LOOP;
  IF entered + pending >= 500 THEN pending := pending + 1; END IF;
END;
$$;

-- Runs every minute. Enters anyone who earned without opening Rivals and pays out finished days,
-- whether or not the player is online.
CREATE OR REPLACE FUNCTION public._rivals_tick(p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_today date := public._rivals_ensure_days(p_at);
  v_entered integer := 0;
  v_settled integer := 0;
  v_failed integer := 0;
  d rivals_days%ROWTYPE;
  e record;
  v_group bigint;
BEGIN
  e := public._rivals_enter_earners(v_today, p_at);
  v_entered := e.entered;

  FOR d IN
    SELECT * FROM rivals_days
    WHERE settled_at IS NULL AND day < v_today
      AND p_at >= ends_at + make_interval(secs => (config->>'settle_grace_seconds')::integer)
    ORDER BY day LIMIT 14 FOR NO KEY UPDATE SKIP LOCKED
  LOOP
    e := public._rivals_enter_earners(d.day, p_at);
    v_entered := v_entered + e.entered;
    FOR v_group IN SELECT id FROM rivals_groups WHERE day = d.day AND settled_at IS NULL ORDER BY id FOR NO KEY UPDATE SKIP LOCKED LOOP
      BEGIN
        IF public._rivals_settle_group(v_group, p_at) THEN v_settled := v_settled + 1; END IF;
      EXCEPTION WHEN OTHERS THEN
        v_failed := v_failed + 1;
        RAISE WARNING 'rivals: settle failed for group %: %', v_group, SQLERRM;
      END;
    END LOOP;
    -- Close the day once everyone who earned has been seated (retrying for up to two days) and paid.
    IF (e.pending = 0 OR p_at > d.ends_at + interval '2 days')
      AND NOT EXISTS (SELECT 1 FROM rivals_groups WHERE day = d.day AND settled_at IS NULL) THEN
      UPDATE rivals_days SET settled_at = p_at WHERE day = d.day;
    END IF;
  END LOOP;

  IF extract(minute FROM p_at) = 17 THEN
    DELETE FROM rivals_groups g USING rivals_config c
    WHERE g.settled_at IS NOT NULL AND g.day < v_today - (c.config->>'retention_days')::integer;
  END IF;
  RETURN jsonb_build_object('day', v_today, 'entered', v_entered, 'settled', v_settled, 'failed', v_failed);
END;
$$;

CREATE OR REPLACE FUNCTION public.rivals_tick()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT public._rivals_tick(now());
$$;

-- ---------------------------------------------------------------- client API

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

  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.day DESC), '[]'::jsonb) INTO v_results FROM (
    SELECT x.day, x.rank, x.group_size, x.earned, x.bank_reward AS bank, x.coin_reward AS coins, x.podium,
      x.seen_at IS NOT NULL AS seen,
      (SELECT w->'bank' FROM rivals_days rd, jsonb_array_elements(rd.config->'rewards') w
       WHERE rd.day = x.day AND x.rank BETWEEN (w->>'from')::integer AND (w->>'to')::integer) AS options
    FROM rivals_results x WHERE x.user_id = p_user ORDER BY x.day DESC LIMIT 10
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
    'results', v_results,
    'bank_balance', coalesce((SELECT balance FROM bank_accounts WHERE user_id = p_user), 0),
    'coin_balance', coalesce((SELECT balance FROM coin_accounts WHERE user_id = p_user), 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rivals_state()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT public._rivals_state(public._require_permanent_uid(), now());
$$;

CREATE OR REPLACE FUNCTION public.rivals_ack(p_day date)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  UPDATE public.rivals_results SET seen_at = now()
  WHERE user_id = public._require_permanent_uid() AND day <= p_day AND seen_at IS NULL;
$$;

-- Prizes, odds and the reset time for players without an account.
CREATE OR REPLACE FUNCTION public.rivals_rules()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((c.config->>'enabled')::boolean, false),
    'server_now', now(),
    'starts_at', public._rivals_start_of(public._rivals_day_of(now())),
    'ends_at', public._rivals_start_of(public._rivals_day_of(now()) + 1),
    'group_size', (k.config->>'group_size')::integer,
    'rewards', k.config->'rewards',
    'counts', (SELECT jsonb_agg(value->>'label' ORDER BY value->>'label') FROM jsonb_each(k.config->'eligible')),
    'not_counted', k.config->'not_counted'
  )
  FROM rivals_config c
  CROSS JOIN LATERAL (
    SELECT coalesce((SELECT config FROM rivals_days WHERE day = public._rivals_day_of(now())), c.config) AS config
  ) k;
$$;

-- Balancing helper (service role): what real players earn on active days next to what the current
-- config generates.
CREATE OR REPLACE FUNCTION public.rivals_activity_report(p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  c jsonb;
  v_real jsonb;
  v_sim jsonb;
BEGIN
  SELECT config INTO c FROM rivals_config;
  WITH played AS (
    SELECT DISTINCT l.user_id, public._rivals_day_of(l.created_at) AS day FROM bank_ledger l
    WHERE l.created_at > now() - make_interval(days => p_days) AND l.amount > 0 AND c->'eligible' ? l.kind
  ), totals AS (
    SELECT p.user_id, e.earned FROM played p
    CROSS JOIN LATERAL public._rivals_earned(p.user_id, public._rivals_start_of(p.day), public._rivals_start_of(p.day + 1), c->'eligible') e
    WHERE e.earned > 0
  )
  SELECT jsonb_build_object('player_days', count(*), 'players', count(DISTINCT user_id),
    'p25', percentile_disc(0.25) WITHIN GROUP (ORDER BY earned), 'p50', percentile_disc(0.5) WITHIN GROUP (ORDER BY earned),
    'p75', percentile_disc(0.75) WITHIN GROUP (ORDER BY earned), 'p90', percentile_disc(0.9) WITHIN GROUP (ORDER BY earned))
  INTO v_real FROM totals;

  WITH sims AS MATERIALIZED (
    SELECT g, (SELECT coalesce(sum(m), 0) FROM unnest((public._rivals_schedule(c->'sim', 86400 + 0 * (g + s))).gains) m) AS total
    FROM generate_series(1, 200) g, generate_series(1, (c->>'group_size')::integer - 1) s
  ), ranked AS (SELECT g, total, row_number() OVER (PARTITION BY g ORDER BY total DESC) AS rn FROM sims)
  SELECT jsonb_build_object('groups', 200,
    'first_p50', percentile_disc(0.5) WITHIN GROUP (ORDER BY total) FILTER (WHERE rn = 1),
    'first_p90', percentile_disc(0.9) WITHIN GROUP (ORDER BY total) FILTER (WHERE rn = 1),
    'third_p50', percentile_disc(0.5) WITHIN GROUP (ORDER BY total) FILTER (WHERE rn = 3),
    'tenth_p50', percentile_disc(0.5) WITHIN GROUP (ORDER BY total) FILTER (WHERE rn = 10))
  INTO v_sim FROM ranked;
  RETURN jsonb_build_object('real', v_real, 'simulated', v_sim);
END;
$$;

-- ---------------------------------------------------------------- permissions

DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE '\_rivals\_%' OR p.proname LIKE 'rivals\_%')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname IN ('rivals_state', 'rivals_ack') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    ELSIF f.proname = 'rivals_rules' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', f.sig);
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- schedule

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('rivals-tick', '* * * * *', 'SELECT public.rivals_tick()');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
