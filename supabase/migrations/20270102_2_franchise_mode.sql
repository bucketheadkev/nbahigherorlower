-- FRANCHISE: one billion, one season, one championship.
-- Requires 20270102_1_franchise_mode_players.sql. Safe to re-run.
--
-- Everything lives in new fran_* tables. Classic, 1v1, Bounty, Rivals, the old tycoon tables and every
-- existing balance are left alone. The one shared object it widens is the list of allowed ledger kinds.
--
-- Money        fran_start() takes the 25-coin entry. fran_claim() pays the one reward a run earned.
--              Both go through coin_post / bank_post / _xp_grant, which refuse a second entry per run.
--              The $1,000,000,000 budget is a number on the run. It never touches Bank Money.
-- Outcome      fran_simulate() locks the roster and plays the whole season once. The result is stored and
--              handed out one stage at a time, so nothing can be re-rolled or read ahead.
-- Retries      Every action names the version it saw. A repeated or late tap gets the current run back.

BEGIN;

-- ---------------------------------------------------------------- ledger kinds (widened, never narrowed)

DO $$
DECLARE
  t text;
  def text;
  vals text[];
  add_kinds text[];
BEGIN
  FOREACH t IN ARRAY ARRAY['bank_ledger', 'coin_ledger'] LOOP
    add_kinds := CASE t WHEN 'coin_ledger' THEN ARRAY['franchise_entry', 'franchise_reward'] ELSE ARRAY['franchise_reward'] END;
    SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
    WHERE c.conname = t || '_kind_check' AND c.conrelid = ('public.' || t)::regclass;
    CONTINUE WHEN def IS NOT NULL AND NOT EXISTS (SELECT 1 FROM unnest(add_kinds) k WHERE def !~ ('\m' || k || '\M'));

    EXECUTE format($q$
      SELECT array_agg(DISTINCT v ORDER BY v) FROM (
        SELECT kind AS v FROM public.%I
        UNION SELECT m[1] FROM regexp_matches(coalesce($1, ''), '''([a-z0-9_]+)''', 'g') AS m
        UNION SELECT unnest(string_to_array((regexp_match(coalesce($1, ''), '\{([a-z0-9_,]+)\}'))[1], ','))
        UNION SELECT unnest($2)
      ) s WHERE nullif(trim(v), '') IS NOT NULL
    $q$, t) INTO vals USING def, add_kinds;

    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_kind_check');
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (kind = ANY (%L::text[])) NOT VALID',
      t, t || '_kind_check', vals);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- tables

CREATE TABLE IF NOT EXISTS public.fran_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fran_teams (
  idx smallint PRIMARY KEY,
  id text NOT NULL UNIQUE,
  conf text NOT NULL CHECK (conf IN ('East', 'West'))
);

CREATE TABLE IF NOT EXISTS public.fran_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'setup' CHECK (status IN ('setup', 'draft', 'playing', 'complete', 'abandoned')),
  config jsonb NOT NULL,
  seed bigint NOT NULL,
  budget_left bigint NOT NULL CHECK (budget_left >= 0),
  team text REFERENCES public.fran_teams (id),
  arena text,
  coach text,
  roster jsonb NOT NULL DEFAULT '{}'::jsonb,
  spins integer NOT NULL DEFAULT 0,
  spin_team text,
  spin_replaced text,
  last_team text,
  rerolls_left integer NOT NULL DEFAULT 2 CHECK (rerolls_left >= 0),
  /** 0 nothing yet, 1 season, 2 play-in, 3 to 5 conference rounds, 6 Finals. */
  revealed integer NOT NULL DEFAULT 0,
  result text,
  reward jsonb,
  paid jsonb,
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One unfinished or unclaimed franchise per account.
CREATE UNIQUE INDEX IF NOT EXISTS fran_runs_one_open ON public.fran_runs (user_id)
  WHERE status IN ('setup', 'draft', 'playing') OR (status = 'complete' AND claimed_at IS NULL);
CREATE INDEX IF NOT EXISTS fran_runs_user_idx ON public.fran_runs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.fran_sims (
  run_id uuid PRIMARY KEY REFERENCES public.fran_runs (id) ON DELETE CASCADE,
  sim jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fran_careers (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  seasons integer NOT NULL DEFAULT 0,
  playoffs integer NOT NULL DEFAULT 0,
  finals integer NOT NULL DEFAULT 0,
  championships integer NOT NULL DEFAULT 0,
  title_streak integer NOT NULL DEFAULT 0,
  best_title_streak integer NOT NULL DEFAULT 0,
  best_wins integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fran_config', 'fran_teams', 'fran_players', 'fran_runs', 'fran_sims', 'fran_careers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;

INSERT INTO public.fran_teams (idx, id, conf)
SELECT o, t, CASE WHEN o <= 15 THEN 'East' ELSE 'West' END
FROM unnest(ARRAY['ATL','BOS','BKN','CHA','CHI','CLE','DET','IND','MIA','MIL','NYK','ORL','PHI','TOR','WAS',
                  'DAL','DEN','GSW','HOU','LAC','LAL','MEM','MIN','NOP','OKC','PHX','POR','SAC','SAS','UTA']) WITH ORDINALITY x(t, o)
ON CONFLICT (idx) DO NOTHING;

-- Every economy and balance number. A run keeps the copy it started with.
INSERT INTO public.fran_config (config) VALUES ($json${
  "enabled": true,
  "entry_coins": 25,
  "budget": 1000000000,
  "team_price": 150000000,
  "rerolls": 2,
  "reserve_per_spot": 12000000,
  "arenas": [
    { "id": "standard", "price": 75000000,  "home_pct": 2 },
    { "id": "premium",  "price": 100000000, "home_pct": 4 },
    { "id": "elite",    "price": 125000000, "home_pct": 6 }
  ],
  "coaches": [
    { "id": "balanced",  "price": 25000000, "off": [0.5, 0.5], "def": [0.5, 0.5], "fit": {"sco":1,"sho":1,"def":1,"ply":1,"reb":1} },
    { "id": "offensive", "price": 40000000, "off": [0.3, 2.6], "def": [0, 0],     "fit": {"sco":1,"sho":1} },
    { "id": "defensive", "price": 40000000, "off": [0, 0],     "def": [0.3, 2.6], "fit": {"def":1,"reb":1} },
    { "id": "pace",      "price": 50000000, "off": [0.3, 3.3], "def": [0, 0],     "fit": {"sho":2,"ply":1}, "group": "guards", "tempo": 4 },
    { "id": "interior",  "price": 50000000, "off": [0.2, 1.9], "def": [0.1, 1.4], "fit": {"sco":1,"reb":1}, "group": "bigs", "tempo": -2 },
    { "id": "elite",     "price": 75000000, "off": [1.3, 0.8], "def": [1.3, 0.8], "fit": {"sco":1,"sho":1,"def":1,"ply":1,"reb":1} }
  ],
  "rewards": {
    "miss":     { "coins": 0,   "bank": 0,        "xp": 25 },
    "playin":   { "coins": 5,   "bank": 0,        "xp": 40 },
    "r1":       { "coins": 10,  "bank": 0,        "xp": 50 },
    "r2":       { "coins": 15,  "bank": 1000000,  "xp": 75 },
    "cf":       { "coins": 25,  "bank": 2000000,  "xp": 100 },
    "finals":   { "coins": 50,  "bank": 5000000,  "xp": 150 },
    "champion": { "coins": 100, "bank": 10000000, "xp": 300 }
  },
  "sim": {
    "level": 62, "slope": 0.72, "starters": 0.70, "starters_playoffs": 0.76,
    "points": 112, "swing": 8.6, "weak_at": 54, "weak_cost": 0.16,
    "rivals_low": 400000000, "rivals_high": 790000000, "starter_share": 0.72
  }
}$json$::jsonb) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- small helpers

-- Repeatable randomness: the same run and key always give the same number, whatever order it is asked in.
CREATE OR REPLACE FUNCTION public._fran_u(p_seed bigint, p_key text)
RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT ((hashtextextended(p_key, p_seed) & 4503599627370495)::double precision + 0.5) / 4503599627370496;
$$;

CREATE OR REPLACE FUNCTION public._fran_n(p_seed bigint, p_key text)
RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT sqrt(-2 * ln(public._fran_u(p_seed, p_key))) * cos(2 * pi() * public._fran_u(p_seed, p_key || '~'));
$$;

CREATE OR REPLACE FUNCTION public._fran_slots()
RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT ARRAY['PG','SG','SF','PF','C','BPG','BSG','BSF','BPF','BC'];
$$;

CREATE OR REPLACE FUNCTION public._fran_pos(p_slot text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN length(p_slot) > 1 AND left(p_slot, 1) = 'B' THEN substr(p_slot, 2) ELSE p_slot END;
$$;

-- Player ids in slot order, null where a spot is open.
CREATE OR REPLACE FUNCTION public._fran_ids(p_roster jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT array_agg(p_roster ->> s ORDER BY o) FROM unnest(public._fran_slots()) WITH ORDINALITY x(s, o);
$$;

-- Team ratings on the 0-99 scale, coach fit, and what they are worth in points.
-- Starters carry p_sw of the weight and the bench the rest. Works on a half-built roster too.
CREATE OR REPLACE FUNCTION public._fran_rate(p_ids text[], p_coach jsonb, p_sim jsonb, p_sw double precision,
  OUT sco double precision, OUT sho double precision, OUT def double precision, OUT ply double precision, OUT reb double precision,
  OUT fit double precision, OUT off_pts double precision, OUT def_pts double precision, OUT value bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_group text := p_coach ->> 'group';
  v_fit double precision;
  v_level double precision := (p_sim ->> 'level')::double precision;
  v_slope double precision := (p_sim ->> 'slope')::double precision;
  v_weak double precision;
BEGIN
  WITH r AS (
    SELECT p.*, x.o, CASE WHEN x.o <= 5 THEN p_sw ELSE 1 - p_sw END AS w, (x.o - 1) % 5 AS spot
    FROM unnest(p_ids) WITH ORDINALITY x(id, o) JOIN fran_players p ON p.player_id = x.id
  )
  SELECT sum(r.sco * w) / sum(w), sum(r.sho * w) / sum(w), sum(r.def * w) / sum(w), sum(r.ply * w) / sum(w), sum(r.reb * w) / sum(w),
    sum(w * CASE WHEN v_group = 'guards' AND spot > 2 OR v_group = 'bigs' AND spot < 3 THEN 0 ELSE
      (r.sco * coalesce((f ->> 'sco')::float8, 0) + r.sho * coalesce((f ->> 'sho')::float8, 0) + r.def * coalesce((f ->> 'def')::float8, 0)
       + r.ply * coalesce((f ->> 'ply')::float8, 0) + r.reb * coalesce((f ->> 'reb')::float8, 0)) / g.total END)
      / nullif(sum(CASE WHEN v_group = 'guards' AND spot > 2 OR v_group = 'bigs' AND spot < 3 THEN 0 ELSE w END), 0),
    sum(price)
  INTO sco, sho, def, ply, reb, v_fit, value
  FROM r, LATERAL (SELECT coalesce(p_coach -> 'fit', '{}'::jsonb) AS f) c,
    LATERAL (SELECT greatest(1, (SELECT sum(e.value::float8) FROM jsonb_each_text(c.f) e)) AS total) g;

  IF sco IS NULL THEN value := 0; fit := 0; off_pts := 0; def_pts := 0; RETURN; END IF;
  -- Group specialists read the players they rely on, whose numbers run higher at their own spots.
  fit := least(1, greatest(0, (coalesce(v_fit, 0) - CASE WHEN v_group IS NULL THEN 57 ELSE 62 END) / 15));
  -- A hole anywhere costs points, so five good ratings beat three great ones.
  v_weak := (p_sim ->> 'weak_cost')::double precision * (
    SELECT sum(greatest(0, (p_sim ->> 'weak_at')::double precision - a)) FROM unnest(ARRAY[sco, sho, def, ply, reb]) a);
  off_pts := v_slope * (0.40 * sco + 0.30 * sho + 0.30 * ply - v_level) - v_weak / 2
    + coalesce((p_coach #>> '{off,0}')::float8, 0) + coalesce((p_coach #>> '{off,1}')::float8, 0) * fit;
  def_pts := v_slope * (0.65 * def + 0.35 * reb - v_level) - v_weak / 2
    + coalesce((p_coach #>> '{def,0}')::float8, 0) + coalesce((p_coach #>> '{def,1}')::float8, 0) * fit;
END;
$$;

-- One game. Returns home points, away points, overtimes. Never a tie.
-- p_home is the home team's arena share: 0.04 lifts its score 2% and trims the visitor's 2%.
CREATE OR REPLACE FUNCTION public._fran_game(p_seed bigint, p_key text, p_points double precision, p_swing double precision,
  h_off double precision, h_def double precision, a_off double precision, a_def double precision, p_edge double precision, p_home double precision)
RETURNS integer[] LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  n double precision[];
  h integer;
  a integer;
  ot integer := 0;
BEGIN
  n := ARRAY[public._fran_n(p_seed, p_key || 'h'), public._fran_n(p_seed, p_key || 'a')];
  h := greatest(70, round(p_points * (1 + p_home / 2) + h_off - a_def + p_edge / 2 + n[1] * p_swing))::integer;
  a := greatest(70, round(p_points * (1 - p_home / 2) + a_off - h_def - p_edge / 2 + n[2] * p_swing))::integer;
  WHILE h = a LOOP
    ot := ot + 1;
    IF ot > 4 THEN h := h + 1; EXIT; END IF;
    h := h + greatest(3, round(11 + (h_off - a_def) / 10 + 3.4 * public._fran_n(p_seed, p_key || 'H' || ot)))::integer;
    a := a + greatest(3, round(10.6 + (a_off - h_def) / 10 + 3.4 * public._fran_n(p_seed, p_key || 'A' || ot)))::integer;
  END LOOP;
  RETURN ARRAY[h, a, ot];
END;
$$;

-- Box scores for one team over a list of finished games, averaged per player.
-- Points always add up to the team's real score; the rest follows minutes, role and ratings.
-- A game's lines depend only on its key, so the same game reads the same wherever it is counted.
CREATE OR REPLACE FUNCTION public._fran_box(p_seed bigint, p_ids text[], p_keys text[], p_scores integer[], p_ots integer[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  WITH team AS (
    SELECT x.o::integer AS o, p.player_id, p.name, p.sco, p.sho, p.def, p.ply, p.reb, ((x.o - 1) % 5)::integer AS spot,
      CASE WHEN x.o <= 5 THEN 33.5 ELSE 14.5 END + (p.sco + p.def + p.ply + p.reb + p.sho - 310) * 0.012 AS base
    FROM unnest(p_ids) WITH ORDINALITY x(id, o) JOIN fran_players p ON p.player_id = x.id
  ), lvl AS (
    SELECT avg(reb) AS reb, avg(ply) AS ply, avg(sho) AS sho FROM team
  ), g AS (
    SELECT k.key, k.g, p_scores[k.g] AS pts, p_ots[k.g] AS ot,
      round(43.5 + (l.reb - 60) * 0.3 + 3.6 * _fran_n(p_seed, k.key || 'R'))::integer AS t_reb,
      round(p_scores[k.g] * 0.225 + (l.ply - 60) * 0.18 + 2.4 * _fran_n(p_seed, k.key || 'S'))::integer AS t_ast,
      greatest(1, round(7.7 + 1.9 * _fran_n(p_seed, k.key || 'L')))::integer AS t_stl,
      greatest(0, round(4.9 + 1.6 * _fran_n(p_seed, k.key || 'B')))::integer AS t_blk,
      least(p_scores[k.g] / 4, greatest(3, round(13 + (l.sho - 58) * 0.3 + 2.7 * _fran_n(p_seed, k.key || 'T')))::integer) AS t_tpm
    FROM unnest(p_keys) WITH ORDINALITY k(key, g), lvl l
  ), w AS (
    SELECT g.*, t.o, t.spot, t.base * exp(0.09 * _fran_n(p_seed, g.key || 'm' || t.o)) AS m,
      power(t.sco / 60.0, 2.1) * exp(0.3 * _fran_n(p_seed, g.key || 'p' || t.o)) AS wp,
      power(t.reb / 60.0, 2.3) * exp(0.25 * _fran_n(p_seed, g.key || 'r' || t.o)) AS wr,
      power(t.ply / 60.0, 2.6) * exp(0.28 * _fran_n(p_seed, g.key || 's' || t.o)) AS wa,
      power(t.def / 60.0, 1.6) * (ARRAY[1.3, 1.2, 1.0, 0.8, 0.65])[t.spot + 1] AS wl,
      power(t.def / 60.0, 2.4) * (ARRAY[0.3, 0.4, 0.8, 1.5, 2.6])[t.spot + 1] AS wb,
      power(t.sho / 60.0, 4.5) AS wt
    FROM g CROSS JOIN team t
  ), c AS (
    -- Running shares turned into whole numbers: neighbours round against each other, so totals are exact.
    SELECT w.*, 1.0 * (240 + 25 * ot) / sum(m) OVER team_game AS per_min,
      sum(m * wp) OVER upto / sum(m * wp) OVER team_game AS cp, sum(m * wr) OVER upto / sum(m * wr) OVER team_game AS cr,
      sum(m * wa) OVER upto / sum(m * wa) OVER team_game AS ca, sum(m * wl) OVER upto / sum(m * wl) OVER team_game AS cl,
      sum(m * wb) OVER upto / sum(m * wb) OVER team_game AS cb, sum(m * wt) OVER upto / sum(m * wt) OVER team_game AS ct,
      _fran_u(p_seed, key || 'u') AS u
    FROM w WINDOW team_game AS (PARTITION BY g), upto AS (PARTITION BY g ORDER BY o)
  ), n AS (
    SELECT c.*, CASE WHEN o = 10 THEN 1 ELSE cp END AS ep, CASE WHEN o = 10 THEN 1 ELSE cr END AS er, CASE WHEN o = 10 THEN 1 ELSE ca END AS ea,
      CASE WHEN o = 10 THEN 1 ELSE cl END AS el, CASE WHEN o = 10 THEN 1 ELSE cb END AS eb, CASE WHEN o = 10 THEN 1 ELSE ct END AS et
    FROM c
  ), line AS (
    SELECT o, g, least(48 + 5 * ot, m * per_min) AS mins,
      floor(ep * pts + u) - coalesce(lag(floor(ep * pts + u)) OVER s, 0) AS pts,
      floor(er * t_reb + u) - coalesce(lag(floor(er * t_reb + u)) OVER s, 0) AS reb,
      floor(ea * t_ast + u) - coalesce(lag(floor(ea * t_ast + u)) OVER s, 0) AS ast,
      floor(el * t_stl + u) - coalesce(lag(floor(el * t_stl + u)) OVER s, 0) AS stl,
      floor(eb * t_blk + u) - coalesce(lag(floor(eb * t_blk + u)) OVER s, 0) AS blk,
      floor(et * t_tpm + u) - coalesce(lag(floor(et * t_tpm + u)) OVER s, 0) AS tpm
    FROM n WINDOW s AS (PARTITION BY g ORDER BY o)
  ), a AS (
    SELECT o, count(*) AS gp, avg(mins) AS mins, avg(pts) AS pts, avg(reb) AS reb, avg(ast) AS ast, avg(stl) AS stl, avg(blk) AS blk,
      avg(least(tpm, floor(pts / 3))) AS tpm
    FROM line GROUP BY o
  )
  SELECT jsonb_agg(jsonb_build_object('slot', (_fran_slots())[a.o], 'id', t.player_id, 'name', t.name, 'g', a.gp,
    'min', round(a.mins::numeric, 1), 'pts', round(a.pts::numeric, 1), 'reb', round(a.reb::numeric, 1), 'ast', round(a.ast::numeric, 1),
    'stl', round(a.stl::numeric, 1), 'blk', round(a.blk::numeric, 1), 'tpm', round(a.tpm::numeric, 1)) ORDER BY a.o)
  FROM a JOIN team t USING (o);
$$;

-- ---------------------------------------------------------------- the season

-- Plays everything for a finished roster: 29 opponents, 1,230 games, play-in, and four rounds.
-- A pure function of the roster and the seed. Nothing is written here.
CREATE OR REPLACE FUNCTION public._fran_season(p_team text, p_arena text, p_coach text, p_roster jsonb, p_config jsonb, p_seed bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  c jsonb := p_config -> 'sim';
  v_points float8 := (c ->> 'points')::float8;
  v_swing float8 := (c ->> 'swing')::float8;
  v_low float8 := (c ->> 'rivals_low')::float8;
  v_high float8 := (c ->> 'rivals_high')::float8;
  v_share float8 := (c ->> 'starter_share')::float8;
  me integer := (SELECT idx FROM fran_teams WHERE id = p_team);
  v_slots text[] := public._fran_slots();
  v_names text[] := (SELECT array_agg(id ORDER BY idx) FROM fran_teams);
  used jsonb := '{}';
  ids text[];
  all_ids text[] := array_fill(NULL::text, ARRAY[300]);
  arena text[] := array_fill(NULL::text, ARRAY[30]);
  coach text[] := array_fill(NULL::text, ARRAY[30]);
  home float8[] := array_fill(0::float8, ARRAY[30]);
  tempo float8[] := array_fill(0::float8, ARRAY[30]);
  so float8[] := array_fill(0::float8, ARRAY[30]);
  sd float8[] := array_fill(0::float8, ARRAY[30]);
  po float8[] := array_fill(0::float8, ARRAY[30]);
  pd float8[] := array_fill(0::float8, ARRAY[30]);
  ovr float8[] := array_fill(0::float8, ARRAY[150]);
  val bigint[] := array_fill(0::bigint, ARRAY[30]);
  five jsonb[] := array_fill(NULL::jsonb, ARRAY[30]);
  rate jsonb[] := array_fill(NULL::jsonb, ARRAY[30]);
  w integer[] := array_fill(0, ARRAY[30]);
  hw integer[] := array_fill(0, ARRAY[30]);
  aw integer[] := array_fill(0, ARRAY[30]);
  cw integer[] := array_fill(0, ARRAY[30]);
  pf integer[] := array_fill(0, ARRAY[30]);
  pa integer[] := array_fill(0, ARRAY[30]);
  run_now integer[] := array_fill(0, ARRAY[30]);
  run_best integer[] := array_fill(0, ARRAY[30]);
  h2h integer[] := array_fill(0, ARRAY[900]);
  logs text[] := array_fill(''::text, ARRAY[30]);
  today text[];
  seeds integer[];
  place integer[] := array_fill(0, ARRAY[30]);
  perm integer[];
  days integer[];
  r record;
  rt record;
  s integer[];
  k text;
  i integer; j integer; d integer; t integer; x integer; y integer; h integer; a integer; n integer; rd integer;
  left_money float8; left_weight float8; want float8; weight float8;
  slot_order integer[];
  edge float8;
  pick record;
  my_games jsonb[] := '{}';
  my_keys text[] := '{}'; my_scores integer[] := '{}'; my_ots integer[] := '{}';
  po_keys text[] := '{}'; po_scores integer[] := '{}'; po_ots integer[] := '{}';
  f_keys text[] := '{}'; f_hi integer[] := '{}'; f_lo integer[] := '{}'; f_ots integer[] := '{}';
  playin jsonb := '{}';
  rounds jsonb := '[]';
  series jsonb;
  games jsonb;
  field integer[];
  nxt integer[];
  hi integer; lo integer; whi integer; wlo integer; win integer; lose integer;
  p7 integer; p8 integer; l78 integer; w910 integer;
  g1 jsonb; g2 jsonb; g3 jsonb;
  v_result text := 'miss';
  v_champ integer;
  v_fin jsonb;
  v_mvp jsonb;
  v_conf text;
BEGIN
  -- The user's ten players are taken before anyone else drafts.
  ids := public._fran_ids(p_roster);
  all_ids[(me - 1) * 10 + 1 : me * 10] := ids;
  SELECT jsonb_object_agg(person, 1) INTO used FROM fran_players WHERE player_id = ANY (ids);
  arena[me] := p_arena;
  coach[me] := p_coach;

  -- Opponents spend from a fixed spread of budgets dealt at random. The user's team is never looked at.
  i := 0;
  FOR r IN SELECT idx, id FROM fran_teams WHERE idx <> me ORDER BY public._fran_u(p_seed, 'deal' || idx) LOOP
    i := i + 1;
    t := r.idx;
    arena[t] := (ARRAY['standard', 'premium', 'elite'])[1 + floor(3 * public._fran_u(p_seed, 'arena' || t))::integer];
    coach[t] := (ARRAY['balanced', 'offensive', 'defensive', 'pace', 'interior', 'elite'])[1 + floor(6 * public._fran_u(p_seed, 'coach' || t))::integer];
    left_money := v_low + (v_high - v_low) * (i - 0.5) / 29 + 18000000 * public._fran_n(p_seed, 'money' || t);
    SELECT array_agg(o ORDER BY (o > 5), public._fran_u(p_seed, 'order' || t || '.' || o)) INTO slot_order FROM generate_series(1, 10) o;
    left_weight := 1;
    FOREACH j IN ARRAY slot_order LOOP
      weight := CASE WHEN j <= 5 THEN v_share / 5 ELSE (1 - v_share) / 5 END;
      want := greatest(9000000, left_money * weight / left_weight * exp(0.34 * public._fran_n(p_seed, 'want' || t || '.' || j)));
      SELECT p.player_id, p.person, p.price INTO pick FROM fran_players p
      WHERE p.team = r.id AND public._fran_pos(v_slots[j]) = ANY (p.eligible) AND NOT used ? p.person
      ORDER BY abs(p.price - want) / 1000000 + CASE WHEN p.eligible[1] = public._fran_pos(v_slots[j]) THEN 0 ELSE 14 END
        + 9 * public._fran_u(p_seed, 'pick' || p.player_id), p.player_id LIMIT 1;
      IF pick.player_id IS NULL THEN
        SELECT p.player_id, p.person, p.price INTO pick FROM fran_players p
        WHERE p.eligible[1] = public._fran_pos(v_slots[j]) AND NOT used ? p.person
        ORDER BY abs(p.price - want), p.player_id LIMIT 1;
      END IF;
      all_ids[(t - 1) * 10 + j] := pick.player_id;
      used := used || jsonb_build_object(pick.person, 1);
      left_money := greatest(0, left_money - pick.price);
      left_weight := greatest(0.02, left_weight - weight);
    END LOOP;
  END LOOP;

  FOR t IN 1..30 LOOP
    ids := all_ids[(t - 1) * 10 + 1 : t * 10];
    -- Coaches start their best man at each spot. The user's own choice stands.
    IF t <> me THEN
      FOR j IN 1..5 LOOP
        IF (SELECT b.price > s1.price FROM fran_players b, fran_players s1 WHERE b.player_id = ids[j + 5] AND s1.player_id = ids[j]) THEN
          k := ids[j]; ids[j] := ids[j + 5]; ids[j + 5] := k;
        END IF;
      END LOOP;
      all_ids[(t - 1) * 10 + 1 : t * 10] := ids;
    END IF;
    SELECT value INTO g1 FROM jsonb_array_elements(p_config -> 'coaches') WHERE value ->> 'id' = coach[t];
    SELECT * INTO rt FROM public._fran_rate(ids, g1, c, (c ->> 'starters')::float8);
    so[t] := rt.off_pts; sd[t] := rt.def_pts; val[t] := rt.value;
    tempo[t] := coalesce((g1 ->> 'tempo')::float8, 0);
    rate[t] := jsonb_build_array(round(rt.sco), round(rt.sho), round(rt.def), round(rt.ply), round(rt.reb));
    SELECT * INTO rt FROM public._fran_rate(ids, g1, c, (c ->> 'starters_playoffs')::float8);
    po[t] := rt.off_pts; pd[t] := rt.def_pts;
    home[t] := (SELECT (value ->> 'home_pct')::float8 / 100 FROM jsonb_array_elements(p_config -> 'arenas') WHERE value ->> 'id' = arena[t]);
    FOR r IN SELECT q.o, (p.sco + p.sho + p.def + p.ply + p.reb) / 5.0 AS lvl
             FROM unnest(ids[1:5]) WITH ORDINALITY q(id, o) JOIN fran_players p ON p.player_id = q.id LOOP
      ovr[(t - 1) * 5 + r.o] := r.lvl;
    END LOOP;
    five[t] := (SELECT jsonb_agg(jsonb_build_object('n', p.name, 'p', v_slots[q.o], 'c', p.price, 'e', p.era) ORDER BY q.o)
                FROM unnest(ids[1:5]) WITH ORDINALITY q(id, o) JOIN fran_players p ON p.player_id = q.id);
  END LOOP;

  -- Schedule: two full round robins (58 games), one conference round robin (14), and ten more against
  -- the conference. 82 games each, 41 home and 41 away, over 88 dates in a shuffled order.
  SELECT array_agg(o ORDER BY (o > 15), public._fran_u(p_seed, 'seat' || o)) INTO perm FROM generate_series(1, 30) o;
  SELECT array_agg(o ORDER BY public._fran_u(p_seed, 'day' || o)) INTO days FROM generate_series(0, 87) o;
  FOR d IN 1..88 LOOP
    rd := days[d];
    today := array_fill('-'::text, ARRAY[30]);
    FOR n IN 0..CASE WHEN rd < 58 THEN 14 ELSE 29 END LOOP
      IF rd < 58 THEN
        x := (rd % 29 + n) % 29;
        y := CASE WHEN n = 0 THEN 29 ELSE ((rd % 29) - n + 29) % 29 END;
        -- Circle method: alternate who hosts so each round robin and its mirror balance out.
        IF (n + CASE WHEN n = 0 THEN rd % 29 ELSE 0 END) % 2 = 1 THEN h := x; x := y; y := h; END IF;
        IF rd >= 29 THEN h := x; x := y; y := h; END IF;
        h := perm[x + 1]; a := perm[y + 1];
      ELSE
        -- Fifteen teams per conference, so one rests each date.
        i := n / 15;
        x := n % 15;
        y := ((rd - 58) % 15 - x + 15) % 15;
        t := (y - x + 15) % 15;
        CONTINUE WHEN t = 0 OR t > 7 OR (rd >= 73 AND t > 5);
        IF rd >= 73 THEN h := perm[i * 15 + y + 1]; a := perm[i * 15 + x + 1];
        ELSE h := perm[i * 15 + x + 1]; a := perm[i * 15 + y + 1]; END IF;
      END IF;

      edge := 0;
      FOR j IN 1..5 LOOP
        edge := edge + 0.25 * least(1, greatest(-1, (ovr[(h - 1) * 5 + j] - ovr[(a - 1) * 5 + j]) / 12));
      END LOOP;
      k := 'g' || d || '.' || h;
      s := public._fran_game(p_seed, k, v_points + (tempo[h] + tempo[a]) / 2, v_swing, so[h], sd[h], so[a], sd[a], edge, home[h]);

      pf[h] := pf[h] + s[1]; pa[h] := pa[h] + s[2]; pf[a] := pf[a] + s[2]; pa[a] := pa[a] + s[1];
      IF s[1] > s[2] THEN win := h; lose := a; hw[h] := hw[h] + 1; ELSE win := a; lose := h; aw[a] := aw[a] + 1; END IF;
      w[win] := w[win] + 1;
      IF (win <= 15) = (lose <= 15) THEN cw[win] := cw[win] + 1; END IF;
      h2h[(win - 1) * 30 + lose] := h2h[(win - 1) * 30 + lose] + 1;
      run_now[win] := run_now[win] + 1;
      IF run_now[win] > run_best[win] THEN run_best[win] := run_now[win]; END IF;
      run_now[lose] := 0;
      today[win] := 'W'; today[lose] := 'L';
      IF h = me OR a = me THEN
        my_games := my_games || jsonb_build_array(d, v_names[CASE WHEN h = me THEN a ELSE h END], (h = me)::integer,
          CASE WHEN h = me THEN s[1] ELSE s[2] END, CASE WHEN h = me THEN s[2] ELSE s[1] END, s[3]);
        my_keys := my_keys || k; my_ots := my_ots || s[3];
        my_scores := my_scores || CASE WHEN h = me THEN s[1] ELSE s[2] END;
      END IF;
    END LOOP;
    FOR t IN 1..30 LOOP logs[t] := logs[t] || today[t]; END LOOP;
  END LOOP;

  -- Ties: head to head among the tied teams, conference wins, point difference, then a fixed draw.
  SELECT array_agg(q.t ORDER BY q.east DESC, q.rk) INTO seeds FROM (
    SELECT z.t, z.t <= 15 AS east, row_number() OVER (PARTITION BY z.t <= 15 ORDER BY z.won DESC, z.vs DESC, z.cwon DESC, z.diff DESC, z.draw) AS rk
    FROM (
      SELECT o AS t, w[o] AS won, cw[o] AS cwon, pf[o] - pa[o] AS diff, public._fran_u(p_seed, 'tie' || o) AS draw,
        (SELECT coalesce(sum(h2h[(o - 1) * 30 + e])::float8 / nullif(sum(h2h[(o - 1) * 30 + e] + h2h[(e - 1) * 30 + o]), 0), 0.5)
         FROM generate_series(1, 30) e WHERE e <> o AND (e <= 15) = (o <= 15) AND w[e] = w[o]) AS vs
      FROM generate_series(1, 30) o
    ) z
  ) q;
  FOR i IN 1..30 LOOP place[seeds[i]] := (i - 1) % 15 + 1; END LOOP;

  -- Play-in, then four rounds. Keys name the matchup so every game keeps its own luck.
  FOR i IN 0..1 LOOP
    v_conf := CASE i WHEN 0 THEN 'East' ELSE 'West' END;
    FOR n IN 1..3 LOOP
      IF n = 1 THEN h := seeds[i * 15 + 7]; a := seeds[i * 15 + 8];
      ELSIF n = 2 THEN h := seeds[i * 15 + 9]; a := seeds[i * 15 + 10];
      ELSE h := l78; a := w910; END IF;
      k := 'i' || i || n;
      s := public._fran_game(p_seed, k, v_points, v_swing, po[h], pd[h], po[a], pd[a], 0, home[h]);
      win := CASE WHEN s[1] > s[2] THEN h ELSE a END; lose := h + a - win;
      g1 := jsonb_build_object('h', v_names[h], 'a', v_names[a], 'hs', s[1], 'as', s[2], 'ot', s[3], 'w', v_names[win]);
      IF n = 1 THEN p7 := win; l78 := lose; g2 := g1; ELSIF n = 2 THEN w910 := win; g3 := g1; ELSE p8 := win; END IF;
      IF h = me OR a = me THEN
        v_result := 'playin';
        po_keys := po_keys || k; po_ots := po_ots || s[3]; po_scores := po_scores || CASE WHEN h = me THEN s[1] ELSE s[2] END;
      END IF;
    END LOOP;
    playin := playin || jsonb_build_object(v_conf, jsonb_build_array(g2, g3, g1));
    seeds[i * 15 + 7] := p7; seeds[i * 15 + 8] := p8;
  END LOOP;
  IF me = ANY (seeds[1:8] || seeds[16:23]) THEN v_result := 'r1'; END IF;

  field := ARRAY[seeds[1], seeds[8], seeds[4], seeds[5], seeds[3], seeds[6], seeds[2], seeds[7],
                 seeds[16], seeds[23], seeds[19], seeds[20], seeds[18], seeds[21], seeds[17], seeds[22]];
  FOR n IN 1..4 LOOP
    series := '[]';
    nxt := '{}';
    FOR j IN 1..array_length(field, 1) / 2 LOOP
      hi := field[j * 2 - 1]; lo := field[j * 2];
      -- Better seed hosts in the conference; better record hosts the Finals.
      IF n < 4 AND array_position(seeds, lo) < array_position(seeds, hi)
         OR n = 4 AND (w[lo], pf[lo] - pa[lo], lo) > (w[hi], pf[hi] - pa[hi], hi) THEN t := hi; hi := lo; lo := t; END IF;
      whi := 0; wlo := 0; games := '[]';
      FOR d IN 1..7 LOOP
        k := 'p' || n || '.' || j || '.' || d;
        h := CASE WHEN d IN (1, 2, 5, 7) THEN hi ELSE lo END; a := hi + lo - h;
        edge := 0;
        FOR t IN 1..5 LOOP
          edge := edge + 0.25 * least(1, greatest(-1, (ovr[(h - 1) * 5 + t] - ovr[(a - 1) * 5 + t]) / 12));
        END LOOP;
        s := public._fran_game(p_seed, k, v_points - 2, v_swing, po[h], pd[h], po[a], pd[a], edge, home[h]);
        IF h = lo THEN s := ARRAY[s[2], s[1], s[3]]; END IF;
        games := games || jsonb_build_array(jsonb_build_array(s[1], s[2], s[3], (h = hi)::integer));
        IF s[1] > s[2] THEN whi := whi + 1; ELSE wlo := wlo + 1; END IF;
        IF hi = me OR lo = me THEN
          po_keys := po_keys || k; po_ots := po_ots || s[3]; po_scores := po_scores || CASE WHEN hi = me THEN s[1] ELSE s[2] END;
        END IF;
        IF n = 4 THEN f_keys := f_keys || k; f_hi := f_hi || s[1]; f_lo := f_lo || s[2]; f_ots := f_ots || s[3]; END IF;
        EXIT WHEN whi = 4 OR wlo = 4;
      END LOOP;
      win := CASE WHEN whi = 4 THEN hi ELSE lo END;
      nxt := nxt || win;
      series := series || jsonb_build_array(jsonb_build_object(
        'c', CASE WHEN n = 4 THEN 'Finals' WHEN hi <= 15 THEN 'East' ELSE 'West' END,
        'hi', v_names[hi], 'lo', v_names[lo], 'g', games, 'w', v_names[win]));
      IF win = me THEN v_result := (ARRAY['r2', 'cf', 'finals', 'champion'])[n]; END IF;
      IF n = 4 THEN
        v_champ := win;
        v_fin := public._fran_box(p_seed, all_ids[(win - 1) * 10 + 1 : win * 10], f_keys, CASE WHEN win = hi THEN f_hi ELSE f_lo END, f_ots);
      END IF;
    END LOOP;
    rounds := rounds || jsonb_build_array(series);
    field := nxt;
  END LOOP;

  SELECT value || jsonb_build_object('team', v_names[v_champ]) INTO v_mvp FROM jsonb_array_elements(v_fin)
  ORDER BY (value ->> 'pts')::numeric + 0.9 * (value ->> 'reb')::numeric + 1.2 * (value ->> 'ast')::numeric
    + 2 * ((value ->> 'stl')::numeric + (value ->> 'blk')::numeric) DESC, value ->> 'id' LIMIT 1;

  RETURN jsonb_build_object(
    'me', p_team, 'days', 88,
    'teams', (
      SELECT jsonb_object_agg(v_names[o], jsonb_build_object(
        'conf', CASE WHEN o <= 15 THEN 'East' ELSE 'West' END, 'w', w[o], 'l', 82 - w[o], 'seed', place[o],
        'hw', hw[o], 'aw', aw[o], 'ppg', round(pf[o] / 82.0, 1), 'opp', round(pa[o] / 82.0, 1), 'streak', run_best[o],
        'off', x1.off_rank, 'def', x1.def_rank, 'arena', arena[o], 'coach', coach[o], 'value', val[o], 'rate', rate[o], 'five', five[o],
        'log', CASE WHEN (o <= 15) = (me <= 15) THEN logs[o] END))
      FROM (SELECT q AS o, row_number() OVER (ORDER BY pf[q] DESC, q) AS off_rank, row_number() OVER (ORDER BY pa[q], q) AS def_rank
            FROM generate_series(1, 30) q) x1),
    'games', to_jsonb(my_games),
    'stats', public._fran_box(p_seed, all_ids[(me - 1) * 10 + 1 : me * 10], my_keys, my_scores, my_ots),
    'post_stats', CASE WHEN array_length(po_keys, 1) > 0 THEN public._fran_box(p_seed, all_ids[(me - 1) * 10 + 1 : me * 10], po_keys, po_scores, po_ots) END,
    'playin', playin,
    'rounds', rounds,
    'champion', v_names[v_champ],
    'mvp', v_mvp,
    'result', v_result,
    'rosters', to_jsonb(all_ids));
END;
$$;

-- ---------------------------------------------------------------- what the app may see

CREATE OR REPLACE FUNCTION public._fran_card(p public.fran_players)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('id', p.player_id, 'n', p.name, 't', p.team, 'e', p.era, 'p', to_jsonb(p.eligible), 'c', p.price,
    'r', jsonb_build_array(p.sco, p.sho, p.def, p.ply, p.reb));
$$;

CREATE OR REPLACE FUNCTION public._fran_people(p_roster jsonb)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT coalesce(array_agg(p.person), '{}') FROM jsonb_each_text(p_roster) r JOIN fran_players p ON p.player_id = r.value;
$$;

-- The most one pick may cost: every other open spot keeps enough for a player who is always available.
CREATE OR REPLACE FUNCTION public._fran_cap(r public.fran_runs)
RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT r.budget_left - (r.config ->> 'reserve_per_spot')::bigint * greatest(0, 9 - (SELECT count(*) FROM jsonb_object_keys(r.roster)));
$$;

CREATE OR REPLACE FUNCTION public._fran_can_use(r public.fran_runs, p_team text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT EXISTS (
    SELECT 1 FROM fran_players p
    WHERE p.team = p_team AND p.price <= public._fran_cap(r) AND p.person <> ALL (public._fran_people(r.roster))
      AND EXISTS (SELECT 1 FROM unnest(public._fran_slots()) s WHERE NOT r.roster ? s AND public._fran_pos(s) = ANY (p.eligible)));
$$;

-- Results up to the stage the player has reached, and nothing past it.
CREATE OR REPLACE FUNCTION public._fran_visible(p_sim jsonb, p_revealed integer, p_done boolean)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_sim IS NULL OR p_revealed < 1 THEN NULL WHEN p_done THEN p_sim - 'rosters' ELSE
    (p_sim - 'rosters' - 'playin' - 'rounds' - 'champion' - 'mvp' - 'result' - 'post_stats')
    || jsonb_build_object('rounds', coalesce((SELECT jsonb_agg(value ORDER BY ordinality) FROM jsonb_array_elements(p_sim -> 'rounds') WITH ORDINALITY
         WHERE ordinality <= p_revealed - 2), '[]'::jsonb))
    || CASE WHEN p_revealed >= 2 THEN jsonb_build_object('playin', p_sim -> 'playin') ELSE '{}'::jsonb END END;
$$;

CREATE OR REPLACE FUNCTION public._fran_run_json(r public.fran_runs)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_coach jsonb;
  v_rate record;
  v_people text[];
BEGIN
  IF r.id IS NULL THEN RETURN NULL; END IF;
  SELECT value INTO v_coach FROM jsonb_array_elements(r.config -> 'coaches') WHERE value ->> 'id' = r.coach;
  SELECT * INTO v_rate FROM public._fran_rate(public._fran_ids(r.roster), coalesce(v_coach, '{}'::jsonb), r.config -> 'sim', (r.config #>> '{sim,starters}')::float8);
  v_people := public._fran_people(r.roster);
  RETURN jsonb_build_object(
    'id', r.id, 'version', r.version, 'status', r.status, 'team', r.team, 'arena', r.arena, 'coach', r.coach,
    'left', r.budget_left, 'cap', public._fran_cap(r), 'rerolls', r.rerolls_left, 'revealed', r.revealed,
    'config', r.config - 'sim',
    'roster', (SELECT coalesce(jsonb_object_agg(x.key, public._fran_card(p)), '{}'::jsonb)
               FROM jsonb_each_text(r.roster) x JOIN fran_players p ON p.player_id = x.value),
    'strength', CASE WHEN v_rate.sco IS NULL THEN NULL ELSE jsonb_build_object('r', jsonb_build_array(round(v_rate.sco), round(v_rate.sho),
      round(v_rate.def), round(v_rate.ply), round(v_rate.reb)), 'fit', round((v_rate.fit * 100)::numeric)) END,
    'spin', CASE WHEN r.spin_team IS NOT NULL THEN jsonb_build_object('team', r.spin_team, 'no', r.spins, 'replaced', r.spin_replaced,
      'board', (SELECT jsonb_agg(public._fran_card(p) || CASE WHEN p.person = ANY (v_people) THEN '{"used":true}'::jsonb ELSE '{}'::jsonb END
                ORDER BY p.price DESC, p.player_id) FROM fran_players p WHERE p.team = r.spin_team)) END,
    'sim', public._fran_visible((SELECT sim FROM fran_sims WHERE run_id = r.id), r.revealed, r.status = 'complete'),
    'result', CASE WHEN r.status = 'complete' THEN r.result END,
    'reward', CASE WHEN r.status = 'complete' THEN r.reward END,
    'paid', r.paid);
END;
$$;

CREATE OR REPLACE FUNCTION public._fran_state(p_user uuid, p_run public.fran_runs)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT jsonb_build_object(
    'enabled', true,
    'config', (SELECT config - 'sim' FROM fran_config),
    'coins', coalesce((SELECT balance FROM coin_accounts WHERE user_id = p_user), 0),
    'pro', public._is_pro(p_user),
    'career', coalesce((SELECT to_jsonb(c) - 'user_id' - 'updated_at' FROM fran_careers c WHERE c.user_id = p_user), '{}'::jsonb),
    'run', public._fran_run_json(p_run));
$$;

-- ---------------------------------------------------------------- actions

CREATE OR REPLACE FUNCTION public._fran_open(p_user uuid)
RETURNS public.fran_runs LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT r FROM fran_runs r WHERE r.user_id = p_user
    AND (r.status IN ('setup', 'draft', 'playing') OR (r.status = 'complete' AND r.claimed_at IS NULL));
$$;

CREATE OR REPLACE FUNCTION public._fran_take(p_user uuid, p_run uuid)
RETURNS public.fran_runs LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE r fran_runs%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(p_user);
  SELECT * INTO r FROM fran_runs WHERE id = p_run AND user_id = p_user FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'run_not_found' USING ERRCODE = 'P0001'; END IF;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.fran_rules()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
  SELECT jsonb_build_object('enabled', coalesce((config ->> 'enabled')::boolean, false), 'config', config - 'sim') FROM fran_config;
$$;

CREATE OR REPLACE FUNCTION public.fran_state()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE v_uid uuid := public._require_permanent_uid();
BEGIN
  RETURN public._fran_state(v_uid, public._fran_open(v_uid));
END;
$$;

CREATE OR REPLACE FUNCTION public._fran_claim(p_user uuid, r public.fran_runs)
RETURNS public.fran_runs LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_ref text := 'franchise:' || r.id::text;
  v_meta jsonb := jsonb_build_object('run', r.id, 'result', r.result);
  v_coins bigint := (r.reward ->> 'coins')::bigint;
  v_bank bigint := (r.reward ->> 'bank')::bigint;
  v_xp integer := (r.reward ->> 'xp')::integer;
BEGIN
  IF r.status <> 'complete' THEN RAISE EXCEPTION 'nothing_to_claim' USING ERRCODE = 'P0001'; END IF;
  IF r.claimed_at IS NOT NULL THEN RETURN r; END IF;
  IF v_coins > 0 THEN PERFORM public.coin_post(p_user, v_coins, 'franchise_reward', v_ref, v_meta); END IF;
  IF v_bank > 0 THEN PERFORM public.bank_post(p_user, v_bank, 'franchise_reward', v_ref, v_meta); END IF;
  -- Franchise is a game, so members earn double like they do in Classic, 1v1 and Trivia.
  IF v_xp > 0 THEN v_xp := public._xp_grant(p_user, v_xp * CASE WHEN public._is_pro(p_user) THEN 2 ELSE 1 END, 'franchise_run', v_ref); END IF;
  UPDATE fran_runs SET claimed_at = now(), updated_at = now(), version = version + 1, paid = jsonb_build_object(
    'coins', v_coins, 'bank', v_bank, 'xp', v_xp,
    'coin_balance', coalesce((SELECT balance FROM coin_accounts WHERE user_id = p_user), 0),
    'bank_balance', coalesce((SELECT balance FROM bank_accounts WHERE user_id = p_user), 0),
    'xp_total', public.xp_total_for(p_user))
  WHERE id = r.id RETURNING * INTO r;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.fran_start()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  c jsonb;
  r fran_runs%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  r := public._fran_open(v_uid);
  -- A second tap, or a retry after a lost reply, lands on the franchise already paid for.
  IF r.id IS NOT NULL AND r.status <> 'complete' THEN RETURN public._fran_state(v_uid, r); END IF;
  -- Never leave a reward behind.
  IF r.id IS NOT NULL THEN PERFORM public._fran_claim(v_uid, r); END IF;

  SELECT config INTO c FROM fran_config;
  IF c IS NULL OR NOT coalesce((c ->> 'enabled')::boolean, false) THEN RAISE EXCEPTION 'not_available' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO fran_runs (user_id, config, seed, budget_left, rerolls_left)
  VALUES (v_uid, c, ('x' || substr(md5(gen_random_uuid()::text), 1, 15))::bit(60)::bigint, (c ->> 'budget')::bigint, (c ->> 'rerolls')::integer)
  RETURNING * INTO r;
  -- Raises insufficient_coins and undoes the run with it.
  IF NOT public.coin_post(v_uid, -(c ->> 'entry_coins')::bigint, 'franchise_entry', 'franchise:' || r.id::text, jsonb_build_object('run', r.id)) THEN
    RAISE EXCEPTION 'entry_failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN public._fran_state(v_uid, r);
END;
$$;

CREATE OR REPLACE FUNCTION public.fran_buy(p_run uuid, p_version integer, p_step text, p_choice text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
  v_price bigint;
BEGIN
  IF r.version <> p_version THEN RETURN public._fran_state(v_uid, r); END IF;
  IF r.status <> 'setup' OR p_step IS DISTINCT FROM (CASE WHEN r.team IS NULL THEN 'team' WHEN r.arena IS NULL THEN 'arena' ELSE 'coach' END) THEN
    RAISE EXCEPTION 'wrong_step' USING ERRCODE = 'P0001';
  END IF;
  IF p_step = 'team' THEN
    SELECT (r.config ->> 'team_price')::bigint INTO v_price FROM fran_teams WHERE id = p_choice;
  ELSE
    SELECT (value ->> 'price')::bigint INTO v_price FROM jsonb_array_elements(r.config -> (CASE p_step WHEN 'arena' THEN 'arenas' ELSE 'coaches' END))
    WHERE value ->> 'id' = p_choice;
  END IF;
  IF v_price IS NULL THEN RAISE EXCEPTION 'invalid_choice' USING ERRCODE = '22023'; END IF;
  UPDATE fran_runs SET
    team = CASE p_step WHEN 'team' THEN p_choice ELSE team END,
    arena = CASE p_step WHEN 'arena' THEN p_choice ELSE arena END,
    coach = CASE p_step WHEN 'coach' THEN p_choice ELSE coach END,
    status = CASE p_step WHEN 'coach' THEN 'draft' ELSE status END,
    budget_left = budget_left - v_price, version = version + 1, updated_at = now()
  WHERE id = r.id RETURNING * INTO r;
  RETURN public._fran_state(v_uid, r);
END;
$$;

-- A spin lands on any of the 30 teams. If that team has nobody who fits and is affordable, the server spins
-- again for free, says so, and never counts it as a reroll.
CREATE OR REPLACE FUNCTION public._fran_deal(r public.fran_runs)
RETURNS public.fran_runs LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_team text;
  v_from text;
BEGIN
  SELECT id INTO v_team FROM fran_teams WHERE id IS DISTINCT FROM coalesce(r.spin_team, r.last_team) ORDER BY gen_random_uuid() LIMIT 1;
  IF NOT public._fran_can_use(r, v_team) THEN
    v_from := v_team;
    SELECT id INTO v_team FROM fran_teams WHERE id NOT IN (v_from, coalesce(r.spin_team, r.last_team, '')) AND public._fran_can_use(r, id)
    ORDER BY gen_random_uuid() LIMIT 1;
    -- The team just used is still a fair fallback.
    IF v_team IS NULL THEN SELECT id INTO v_team FROM fran_teams WHERE public._fran_can_use(r, id) ORDER BY gen_random_uuid() LIMIT 1; END IF;
    IF v_team IS NULL THEN RAISE EXCEPTION 'no_players_available'; END IF;
  END IF;
  UPDATE fran_runs SET spin_team = v_team, spin_replaced = v_from, last_team = v_team, spins = spins + 1, version = version + 1, updated_at = now()
  WHERE id = r.id RETURNING * INTO r;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.fran_spin(p_run uuid, p_version integer, p_reroll boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
BEGIN
  IF r.version <> p_version THEN RETURN public._fran_state(v_uid, r); END IF;
  IF r.status <> 'draft' OR (SELECT count(*) FROM jsonb_object_keys(r.roster)) >= 10 THEN RAISE EXCEPTION 'wrong_step' USING ERRCODE = 'P0001'; END IF;
  IF p_reroll THEN
    IF r.spin_team IS NULL THEN RAISE EXCEPTION 'wrong_step' USING ERRCODE = 'P0001'; END IF;
    IF r.rerolls_left < 1 THEN RAISE EXCEPTION 'no_rerolls' USING ERRCODE = 'P0001'; END IF;
    UPDATE fran_runs SET rerolls_left = rerolls_left - 1 WHERE id = r.id RETURNING * INTO r;
  ELSIF r.spin_team IS NOT NULL THEN
    RETURN public._fran_state(v_uid, r);
  END IF;
  RETURN public._fran_state(v_uid, public._fran_deal(r));
END;
$$;

CREATE OR REPLACE FUNCTION public.fran_pick(p_run uuid, p_version integer, p_player text, p_slot text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
  p fran_players%ROWTYPE;
BEGIN
  IF r.version <> p_version THEN RETURN public._fran_state(v_uid, r); END IF;
  IF r.status <> 'draft' OR r.spin_team IS NULL THEN RAISE EXCEPTION 'wrong_step' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO p FROM fran_players WHERE player_id = p_player AND team = r.spin_team;
  IF p.player_id IS NULL THEN RAISE EXCEPTION 'player_not_available' USING ERRCODE = 'P0001'; END IF;
  IF p_slot IS NULL OR p_slot <> ALL (public._fran_slots()) OR r.roster ? p_slot THEN RAISE EXCEPTION 'spot_taken' USING ERRCODE = 'P0001'; END IF;
  IF public._fran_pos(p_slot) <> ALL (p.eligible) THEN RAISE EXCEPTION 'wrong_position' USING ERRCODE = 'P0001'; END IF;
  IF p.person = ANY (public._fran_people(r.roster)) THEN RAISE EXCEPTION 'already_drafted' USING ERRCODE = 'P0001'; END IF;
  IF p.price > public._fran_cap(r) THEN RAISE EXCEPTION 'over_budget' USING ERRCODE = 'P0001'; END IF;
  UPDATE fran_runs SET roster = roster || jsonb_build_object(p_slot, p.player_id), budget_left = budget_left - p.price,
    spin_team = NULL, spin_replaced = NULL, version = version + 1, updated_at = now()
  WHERE id = r.id RETURNING * INTO r;
  RETURN public._fran_state(v_uid, r);
END;
$$;

CREATE OR REPLACE FUNCTION public.fran_move(p_run uuid, p_version integer, p_from text, p_to text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
  a text := r.roster ->> p_from;
  b text := r.roster ->> p_to;
  v_next jsonb;
BEGIN
  IF r.version <> p_version THEN RETURN public._fran_state(v_uid, r); END IF;
  IF r.status <> 'draft' OR a IS NULL OR p_from = p_to OR p_to IS NULL OR p_to <> ALL (public._fran_slots()) THEN
    RAISE EXCEPTION 'wrong_step' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fran_players WHERE player_id = a AND public._fran_pos(p_to) = ANY (eligible))
     OR b IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fran_players WHERE player_id = b AND public._fran_pos(p_from) = ANY (eligible)) THEN
    RAISE EXCEPTION 'wrong_position' USING ERRCODE = 'P0001';
  END IF;
  v_next := (r.roster - p_from) || jsonb_build_object(p_to, a);
  IF b IS NOT NULL THEN v_next := v_next || jsonb_build_object(p_from, b); END IF;
  UPDATE fran_runs SET roster = v_next, version = version + 1, updated_at = now() WHERE id = r.id RETURNING * INTO r;
  -- Moving someone can leave this spin with nobody who fits the spots that are left.
  IF r.spin_team IS NOT NULL AND NOT public._fran_can_use(r, r.spin_team) THEN
    v_next := to_jsonb(r.spin_team);
    r := public._fran_deal(r);
    UPDATE fran_runs SET spin_replaced = v_next #>> '{}' WHERE id = r.id RETURNING * INTO r;
  END IF;
  RETURN public._fran_state(v_uid, r);
END;
$$;

-- Closes the run once its story is over: picks the single reward and adds the season to the career.
CREATE OR REPLACE FUNCTION public._fran_finish(r public.fran_runs, p_sim jsonb)
RETURNS public.fran_runs LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_res text := p_sim ->> 'result';
  v_wins integer := (p_sim #>> ARRAY['teams', r.team, 'w'])::integer;
  v_title integer := (v_res = 'champion')::integer;
  o fran_careers%ROWTYPE;
  n fran_careers%ROWTYPE;
BEGIN
  INSERT INTO fran_careers (user_id) VALUES (r.user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO o FROM fran_careers WHERE user_id = r.user_id FOR UPDATE;
  UPDATE fran_careers SET
    seasons = seasons + 1,
    playoffs = playoffs + (v_res NOT IN ('miss', 'playin'))::integer,
    finals = finals + (v_res IN ('finals', 'champion'))::integer,
    championships = championships + v_title,
    title_streak = CASE v_title WHEN 1 THEN title_streak + 1 ELSE 0 END,
    best_title_streak = greatest(best_title_streak, CASE v_title WHEN 1 THEN title_streak + 1 ELSE 0 END),
    best_wins = greatest(best_wins, v_wins), updated_at = now()
  WHERE user_id = r.user_id RETURNING * INTO n;
  UPDATE fran_runs SET status = 'complete', revealed = 6, result = v_res, version = version + 1, updated_at = now(),
    reward = (config #> ARRAY['rewards', v_res]) || jsonb_build_object(
      'first_title', v_title = 1 AND o.championships = 0,
      'best_record', o.best_wins IS NOT NULL AND v_wins > o.best_wins,
      'title_streak', n.title_streak, 'titles', n.championships)
  WHERE id = r.id RETURNING * INTO r;
  RETURN r;
END;
$$;

-- The last stage a result is still playing in: 1 season, 2 play-in, 3 to 6 the rounds.
CREATE OR REPLACE FUNCTION public._fran_last_stage(p_result text)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_result WHEN 'miss' THEN 1 WHEN 'playin' THEN 2 WHEN 'r1' THEN 3 WHEN 'r2' THEN 4 WHEN 'cf' THEN 5 ELSE 6 END;
$$;

CREATE OR REPLACE FUNCTION public.fran_simulate(p_run uuid, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
  v_sim jsonb;
BEGIN
  IF r.version <> p_version THEN RETURN public._fran_state(v_uid, r); END IF;
  IF r.status <> 'draft' OR (SELECT count(*) FROM jsonb_object_keys(r.roster)) <> 10 THEN RAISE EXCEPTION 'wrong_step' USING ERRCODE = 'P0001'; END IF;
  v_sim := public._fran_season(r.team, r.arena, r.coach, r.roster, r.config, r.seed);
  INSERT INTO fran_sims (run_id, sim) VALUES (r.id, v_sim);
  UPDATE fran_runs SET status = 'playing', revealed = 1, version = version + 1, updated_at = now() WHERE id = r.id RETURNING * INTO r;
  RETURN public._fran_state(v_uid, r);
END;
$$;

-- Opens the next stage that the stored result says was played. Asking twice opens it once.
CREATE OR REPLACE FUNCTION public.fran_advance(p_run uuid, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
  v_sim jsonb;
  v_last integer;
  v_next integer;
BEGIN
  IF r.version <> p_version OR r.status = 'complete' THEN RETURN public._fran_state(v_uid, r); END IF;
  IF r.status <> 'playing' THEN RAISE EXCEPTION 'wrong_step' USING ERRCODE = 'P0001'; END IF;
  SELECT sim INTO v_sim FROM fran_sims WHERE run_id = r.id;
  v_last := public._fran_last_stage(v_sim ->> 'result');
  v_next := r.revealed + 1;
  IF v_next >= v_last THEN
    r := public._fran_finish(r, v_sim);
  ELSE
    UPDATE fran_runs SET revealed = v_next, version = version + 1, updated_at = now() WHERE id = r.id RETURNING * INTO r;
  END IF;
  RETURN public._fran_state(v_uid, r);
END;
$$;

CREATE OR REPLACE FUNCTION public.fran_claim(p_run uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
BEGIN
  RETURN public._fran_state(v_uid, public._fran_claim(v_uid, r));
END;
$$;

-- Walking away is only possible before the season is played. The entry is not returned.
CREATE OR REPLACE FUNCTION public.fran_abandon(p_run uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r fran_runs%ROWTYPE := public._fran_take(v_uid, p_run);
BEGIN
  IF r.status IN ('playing', 'complete') THEN RAISE EXCEPTION 'season_started' USING ERRCODE = 'P0001'; END IF;
  UPDATE fran_runs SET status = 'abandoned', version = version + 1, updated_at = now() WHERE id = r.id AND status <> 'abandoned';
  RETURN public._fran_state(v_uid, public._fran_open(v_uid));
END;
$$;

-- ---------------------------------------------------------------- permissions

DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE '\_fran\_%' OR p.proname LIKE 'fran\_%')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname = 'fran_rules' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', f.sig);
    ELSIF f.proname IN ('fran_state', 'fran_start', 'fran_buy', 'fran_spin', 'fran_pick', 'fran_move', 'fran_simulate', 'fran_advance', 'fran_claim', 'fran_abandon') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
