-- Player Hub, Cash Cups and the Beat the Pro rule corrections. Safe to re-run.
-- Requires 20261228_1_pro_membership.sql and 20261228_2_pro_production_testing.sql.
--
-- 1. Simulated subscriptions stop working in production, for every account.
-- 2. Beat the Pro: the challenger wins $50M, an unbeaten Pro wins $100M, one random draw a day,
--    and no check of what the best possible lineup would have been.
-- 3. A list of the caller's $1B+ runs with their lineups, for the shared submission flow.
-- 4. Player requests everyone can read.
-- 5. Cash Cups tables for future events. No event is created and entries are switched off.
-- 6. Rivals stops after the day that is already running.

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
        UNION SELECT unnest($2)
      ) s WHERE nullif(trim(v), '') IS NOT NULL
    $q$, t) INTO vals USING def,
      CASE t WHEN 'bank_ledger' THEN ARRAY['cup_prize'] ELSE ARRAY['cup_entry', 'cup_refund'] END;

    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_kind_check');
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (kind = ANY (%L::text[])) NOT VALID',
      t, t || '_kind_check', vals);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- 1. simulated subscriptions

CREATE OR REPLACE FUNCTION public._pro_sim_allowed(p_uid uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$ SELECT NOT public._is_production(); $$;

DO $$
DECLARE v_user uuid;
BEGIN
  IF NOT public._is_production() THEN RETURN; END IF;
  DELETE FROM public.pro_production_testers;
  -- Private test competitions close without paying anyone; a real run used in one can go again.
  UPDATE public.btp_submissions s SET status = 'pending', updated_at = now()
  FROM public.btp_competitions c
  WHERE c.submission_id = s.id AND c.test_owner IS NOT NULL AND c.status = 'live' AND s.status = 'featured'
    AND NOT EXISTS (SELECT 1 FROM public.btp_submissions o WHERE o.user_id = s.user_id AND o.status = 'pending');
  UPDATE public.btp_competitions SET status = 'void', settled_at = now()
  WHERE test_owner IS NOT NULL AND status = 'live';
  FOR v_user IN SELECT DISTINCT user_id FROM public.iap_transactions WHERE environment = 'Simulated' LOOP
    PERFORM public._iap_recompute_entitlements(v_user);
  END LOOP;
  DROP FUNCTION IF EXISTS public.pro_dev_action(text);
END $$;

-- ---------------------------------------------------------------- 2. Beat the Pro

-- New competitions only; one already running keeps the prizes it opened with.
ALTER TABLE public.btp_competitions ALTER COLUMN prize SET DEFAULT 50000000;
ALTER TABLE public.btp_competitions ALTER COLUMN defense_prize SET DEFAULT 100000000;
ALTER TABLE public.btp_competitions ALTER COLUMN best_total DROP NOT NULL;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.btp_competitions'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%best_total%' LOOP
    EXECUTE format('ALTER TABLE public.btp_competitions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

-- One row per daily draw, whether or not a run was waiting. The key is what makes it once a day.
CREATE TABLE IF NOT EXISTS public.btp_draws (
  slot_at timestamptz PRIMARY KEY,
  entrants integer NOT NULL DEFAULT 0,
  competition_id uuid REFERENCES public.btp_competitions(id) ON DELETE SET NULL,
  drawn_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.btp_draws ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.btp_draws FROM PUBLIC, anon, authenticated;

-- The draw is at 17:00 UTC every day: noon Eastern in winter, 1 PM in summer. A fixed UTC time
-- keeps every competition at exactly 24 hours, including the daylight-saving days.
CREATE OR REPLACE FUNCTION public._btp_slot(p_at timestamptz)
RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT (date_trunc('day', (p_at AT TIME ZONE 'UTC') - interval '17 hours') + interval '17 hours') AT TIME ZONE 'UTC';
$$;

-- The first draw at or after a moment.
CREATE OR REPLACE FUNCTION public._btp_next_slot(p_at timestamptz)
RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$ SELECT public._btp_slot(p_at - interval '1 microsecond') + interval '24 hours'; $$;

DROP FUNCTION IF EXISTS public._btp_open(uuid, uuid, text, jsonb, interval);
CREATE OR REPLACE FUNCTION public._btp_open(
  p_submission uuid, p_user uuid, p_label text, p_run jsonb,
  p_starts timestamptz DEFAULT now(), p_ends timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.btp_competitions
    (submission_id, pro_user_id, pro_label, target, best_total, rounds, lineup, starts_at, ends_at)
  VALUES (p_submission, p_user, p_label, (p_run ->> 'target')::bigint, (p_run ->> 'best')::bigint,
          p_run -> 'rounds', p_run -> 'lineup', p_starts, coalesce(p_ends, p_starts + interval '24 hours'))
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

-- Replays a finished run from the server's own log. Same rules as before, minus the search for a
-- better lineup: a run counts when it can be reproduced exactly.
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
  -- Player values can change after a run; the run has to be worth $1B at today's values too.
  IF v_target < 1000000000 THEN RETURN public._btp_fail('below_goal'); END IF;
  RETURN jsonb_build_object('ok', true, 'rounds', v_rounds, 'lineup', v_lineup, 'target', v_target);
END;
$$;

-- Features one random eligible submission from a current Pro member. NULL when there is none.
CREATE OR REPLACE FUNCTION public._btp_draw(p_starts timestamptz, p_ends timestamptz)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  sub public.btp_submissions%ROWTYPE;
  v_run jsonb;
BEGIN
  FOR sub IN
    SELECT q.* FROM public.btp_submissions q
    WHERE q.status = 'pending' AND public._is_pro(q.user_id)
    ORDER BY random()
    FOR UPDATE SKIP LOCKED
  LOOP
    v_run := public._btp_check(sub.user_id, sub.session_id);
    IF (v_run ->> 'ok')::boolean THEN
      RETURN public._btp_open(sub.id, sub.user_id, NULL, v_run, p_starts, p_ends);
    END IF;
    UPDATE public.btp_submissions
    SET status = 'rejected', reject_reason = v_run ->> 'reason', updated_at = now()
    WHERE id = sub.id;
  END LOOP;
  RETURN NULL;
END;
$$;

-- Runs every minute and whenever someone opens the screen. Settles the finished competition, then
-- holds the daily draw. A draw missed by more than an hour waits for the next day, so nobody is
-- featured for less than 23 of their 24 hours.
CREATE OR REPLACE FUNCTION public._btp_tick()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_slot timestamptz := public._btp_slot(now());
  v_due boolean := now() < v_slot + interval '1 hour'
    AND NOT EXISTS (SELECT 1 FROM public.btp_draws WHERE slot_at = v_slot);
  v_entrants integer;
BEGIN
  IF NOT v_due AND NOT EXISTS (
    SELECT 1 FROM public.btp_competitions WHERE status = 'live' AND ends_at <= now()) THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(84215046);
  PERFORM public._btp_settle_expired();
  IF NOT v_due OR EXISTS (
    SELECT 1 FROM public.btp_competitions
    WHERE test_owner IS NULL AND status <> 'void' AND (status = 'live' OR ends_at > now())) THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_entrants FROM public.btp_submissions q
  WHERE q.status = 'pending' AND public._is_pro(q.user_id);
  INSERT INTO public.btp_draws (slot_at, entrants) VALUES (v_slot, v_entrants) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.btp_draws SET competition_id = public._btp_draw(v_slot, v_slot + interval '24 hours')
  WHERE slot_at = v_slot;
END;
$$;

-- The first draw happens at the next scheduled time, not in the middle of this one.
INSERT INTO public.btp_draws (slot_at)
SELECT public._btp_slot(now()) WHERE NOT EXISTS (SELECT 1 FROM public.btp_draws);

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
  WHERE test_owner IS NULL AND status <> 'void' AND (status = 'live' OR ends_at > now())
  ORDER BY (status = 'live') DESC, ends_at DESC LIMIT 1;
  SELECT * INTO prev FROM public.btp_competitions
  WHERE test_owner IS NULL AND status IN ('won', 'defended') AND id IS DISTINCT FROM c.id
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
    'next_draw_at', public._btp_next_slot(greatest(now(), coalesce(c.ends_at, now()))),
    'entrants', (SELECT count(*) FROM public.btp_submissions q WHERE q.status = 'pending' AND public._is_pro(q.user_id)),
    'prize', 50000000, 'defense_prize', 100000000,
    'max_attempts', 3, 'attempts_used', v_used, 'my_best', v_best,
    'open_attempt', CASE WHEN a.id IS NOT NULL THEN public._btp_attempt_json(c, a) END);
END;
$$;

-- ---------------------------------------------------------------- 3. runs a player can submit

-- The caller's best server-played $1B+ runs with lineups. p_session adds one specific run, so a run
-- that just finished is always there.
CREATE OR REPLACE FUNCTION public.btp_my_runs(p_session uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_runs jsonb;
  act public.btp_submissions%ROWTYPE;
BEGIN
  SELECT * INTO act FROM public.btp_submissions q WHERE q.user_id = v_uid AND q.status IN ('pending', 'featured');
  WITH best AS (
    SELECT s.id FROM public.classic_run_sessions s
    WHERE s.user_id = v_uid AND s.status = 'completed' AND s.leaderboard_run_id IS NOT NULL AND s.verified_value >= 1000000000
    ORDER BY s.verified_value DESC, s.completed_at DESC LIMIT 40
  ), chosen AS (
    SELECT id FROM best
    UNION SELECT s.id FROM public.classic_run_sessions s
      WHERE s.id IN (p_session, act.session_id) AND s.user_id = v_uid AND s.status = 'completed' AND s.verified_value >= 1000000000
  ), checked AS MATERIALIZED (
    SELECT s.id, s.completed_at, s.verified_value, s.picks, public._btp_check(v_uid, s.id) AS r
    FROM chosen JOIN public.classic_run_sessions s USING (id)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'session_id', k.id, 'completed_at', k.completed_at,
    'value', coalesce((k.r ->> 'target')::bigint, k.verified_value),
    'eligible', (k.r ->> 'ok')::boolean, 'reason', k.r ->> 'reason',
    'lineup', coalesce(k.r -> 'lineup', (
      SELECT jsonb_agg(jsonb_build_object('slot', p ->> 'slot', 'player_id', p ->> 'player_id',
                                          'team', lower(p ->> 'team'), 'era', p ->> 'era'))
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(k.picks) = 'array' THEN k.picks ELSE '[]'::jsonb END) p), '[]'::jsonb)
  ) ORDER BY k.verified_value DESC, k.completed_at DESC), '[]'::jsonb)
  INTO v_runs FROM checked k;

  RETURN jsonb_build_object(
    'runs', v_runs, 'pro', public._is_pro(v_uid),
    'active', CASE WHEN act.id IS NOT NULL THEN public._btp_submission_json(act) END);
END;
$$;

-- ---------------------------------------------------------------- 4. player requests

ALTER TABLE public.front_office_requests ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS front_office_requests_public_idx
  ON public.front_office_requests (created_at DESC) WHERE NOT hidden;

-- Everyone can read the request itself and the decision. The reasoning and who asked stay between
-- the member and the administrators.
CREATE OR REPLACE FUNCTION public.player_requests_public(
  p_status text DEFAULT NULL, p_before timestamptz DEFAULT NULL, p_limit integer DEFAULT 40
)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'counts', (SELECT jsonb_build_object(
        'pending', count(*) FILTER (WHERE status = 'pending'),
        'approved', count(*) FILTER (WHERE status = 'approved'),
        'declined', count(*) FILTER (WHERE status = 'declined'))
      FROM public.front_office_requests WHERE NOT hidden),
    'requests', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id, 'player_name', q.player_name, 'team_id', upper(q.team_id), 'era', q.era,
        'position', q.position, 'suggested_value', q.suggested_value, 'status', q.status,
        'review_note', q.review_note, 'reviewed_at', q.reviewed_at, 'created_at', q.created_at,
        'mine', q.user_id IS NOT DISTINCT FROM auth.uid()) ORDER BY q.created_at DESC), '[]'::jsonb)
      FROM (
        SELECT * FROM public.front_office_requests r
        WHERE NOT r.hidden AND (p_status IS NULL OR r.status = p_status)
          AND (p_before IS NULL OR r.created_at < p_before)
        ORDER BY r.created_at DESC LIMIT least(greatest(coalesce(p_limit, 40), 1), 100)
      ) q));
$$;

-- Takes an unsuitable request off the public list. Its author still sees it with its status.
CREATE OR REPLACE FUNCTION public.front_office_admin_hide(p_id uuid, p_hidden boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  r public.front_office_requests%ROWTYPE;
BEGIN
  IF NOT public._has_staff_role(v_uid, 'admin') THEN RAISE EXCEPTION 'admin_required' USING ERRCODE = '42501'; END IF;
  UPDATE public.front_office_requests SET hidden = coalesce(p_hidden, true) WHERE id = p_id RETURNING * INTO r;
  IF r.id IS NULL THEN RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'P0001'; END IF;
  RETURN public._front_office_json(r);
END;
$$;

CREATE OR REPLACE FUNCTION public._front_office_json(r public.front_office_requests)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'player_name', r.player_name, 'team_id', upper(r.team_id), 'era', r.era,
    'position', r.position, 'suggested_value', r.suggested_value, 'reasoning', r.reasoning,
    'status', r.status, 'review_note', r.review_note, 'reviewed_at', r.reviewed_at,
    'created_at', r.created_at, 'hidden', r.hidden);
$$;

-- ---------------------------------------------------------------- 5. Cash Cups

CREATE TABLE IF NOT EXISTS public.cash_cups_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Turning this on is the decision to launch entries. Nothing in the app can do it.
  entries_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO public.cash_cups_settings (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.cash_cups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,60}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 60),
  mode text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'settled', 'cancelled')),
  entry_opens_at timestamptz NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  -- Coins only. There is no Bank Money fee column on purpose.
  entry_fee_coins integer NOT NULL DEFAULT 0 CHECK (entry_fee_coins BETWEEN 0 AND 100000),
  max_entries integer CHECK (max_entries > 0),
  entries integer NOT NULL DEFAULT 0,
  -- [{"from": 1, "to": 1, "bank": 50000000, "avatar": "cup-silver"}, ...]
  prizes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(prizes) = 'array'),
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  art text,
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (entry_opens_at <= starts_at AND starts_at < ends_at)
);
CREATE INDEX IF NOT EXISTS cash_cups_schedule_idx ON public.cash_cups (starts_at) WHERE status <> 'draft';

CREATE TABLE IF NOT EXISTS public.cash_cup_entries (
  cup_id uuid NOT NULL REFERENCES public.cash_cups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  fee_coins integer NOT NULL DEFAULT 0,
  score bigint,
  scored_at timestamptz,
  placement integer,
  status text NOT NULL DEFAULT 'entered' CHECK (status IN ('entered', 'refunded', 'finished')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cup_id, user_id)
);
CREATE INDEX IF NOT EXISTS cash_cup_entries_user_idx ON public.cash_cup_entries (user_id);
CREATE INDEX IF NOT EXISTS cash_cup_entries_rank_idx ON public.cash_cup_entries (cup_id, score DESC, scored_at);

CREATE TABLE IF NOT EXISTS public.avatar_grants (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  avatar text NOT NULL,
  source_ref text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, avatar)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cash_cups_settings', 'cash_cups', 'cash_cup_entries', 'avatar_grants'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;

-- Upcoming, running and recently finished cups, with the caller's own entry.
CREATE OR REPLACE FUNCTION public.cash_cups_state()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'server_now', now(),
    'entries_enabled', (SELECT entries_enabled FROM public.cash_cups_settings),
    'cups', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'slug', c.slug, 'title', c.title, 'mode', c.mode, 'art', c.art,
        'phase', CASE WHEN c.status = 'settled' THEN 'settled' WHEN now() >= c.ends_at THEN 'settling'
                      WHEN now() >= c.starts_at THEN 'live' WHEN now() >= c.entry_opens_at THEN 'open' ELSE 'soon' END,
        'entry_opens_at', c.entry_opens_at, 'starts_at', c.starts_at, 'ends_at', c.ends_at,
        'entry_fee_coins', c.entry_fee_coins, 'entries', c.entries, 'max_entries', c.max_entries,
        'prizes', c.prizes, 'rules', c.rules,
        'me', (SELECT jsonb_build_object('status', e.status, 'score', e.score, 'placement', e.placement)
               FROM public.cash_cup_entries e WHERE e.cup_id = c.id AND e.user_id = auth.uid())
      ) ORDER BY c.starts_at), '[]'::jsonb)
      FROM public.cash_cups c
      WHERE c.status IN ('published', 'settled') AND c.ends_at > now() - interval '7 days'));
$$;

CREATE OR REPLACE FUNCTION public.cash_cup_enter(p_cup uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  c public.cash_cups%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO c FROM public.cash_cups WHERE id = p_cup FOR UPDATE;
  IF NOT coalesce((SELECT entries_enabled FROM public.cash_cups_settings), false)
     OR c.id IS NULL OR c.status <> 'published' OR now() < c.entry_opens_at OR now() >= c.starts_at THEN
    RAISE EXCEPTION 'entries_closed' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cash_cup_entries WHERE cup_id = c.id AND user_id = v_uid) THEN
    IF c.max_entries IS NOT NULL AND c.entries >= c.max_entries THEN
      RAISE EXCEPTION 'cup_full' USING ERRCODE = 'P0001';
    END IF;
    IF c.entry_fee_coins > 0 AND NOT public.coin_post(v_uid, -c.entry_fee_coins, 'cup_entry', 'cup:' || c.id::text,
         jsonb_build_object('cup', c.slug)) THEN
      RAISE EXCEPTION 'already_entered' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.cash_cup_entries (cup_id, user_id, fee_coins) VALUES (c.id, v_uid, c.entry_fee_coins);
    UPDATE public.cash_cups SET entries = entries + 1 WHERE id = c.id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'coins_balance',
    coalesce((SELECT a.balance FROM public.coin_accounts a WHERE a.user_id = v_uid), 0));
END;
$$;

-- For the game mode that runs a cup: keeps each entrant's best score.
CREATE OR REPLACE FUNCTION public._cash_cup_score(p_cup uuid, p_user uuid, p_score bigint)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
BEGIN
  UPDATE public.cash_cup_entries e SET score = p_score, scored_at = now()
  FROM public.cash_cups c
  WHERE c.id = p_cup AND c.status = 'published' AND now() >= c.starts_at AND now() < c.ends_at
    AND e.cup_id = c.id AND e.user_id = p_user AND e.status = 'entered'
    AND (e.score IS NULL OR p_score > e.score);
  RETURN FOUND;
END;
$$;

-- Ranks the field and pays each placement once. An equal score goes to whoever reached it first.
CREATE OR REPLACE FUNCTION public._cash_cup_settle(p_cup uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  c public.cash_cups%ROWTYPE;
  e record;
  v_prize jsonb;
  v_paid integer := 0;
BEGIN
  SELECT * INTO c FROM public.cash_cups WHERE id = p_cup FOR UPDATE;
  IF c.id IS NULL OR c.status <> 'published' OR now() < c.ends_at THEN RETURN 0; END IF;
  FOR e IN
    SELECT user_id, score, row_number() OVER (ORDER BY score DESC NULLS LAST, scored_at, user_id) AS place
    FROM public.cash_cup_entries WHERE cup_id = c.id AND status = 'entered' ORDER BY user_id
  LOOP
    UPDATE public.cash_cup_entries SET status = 'finished', placement = CASE WHEN e.score IS NOT NULL THEN e.place END
    WHERE cup_id = c.id AND user_id = e.user_id;
    CONTINUE WHEN e.score IS NULL;
    SELECT p INTO v_prize FROM jsonb_array_elements(c.prizes) p
    WHERE e.place BETWEEN (p ->> 'from')::integer AND (p ->> 'to')::integer LIMIT 1;
    CONTINUE WHEN v_prize IS NULL;
    IF coalesce((v_prize ->> 'bank')::bigint, 0) > 0 AND public.bank_post(e.user_id, (v_prize ->> 'bank')::bigint,
         'cup_prize', 'cup:' || c.id::text, jsonb_build_object('cup', c.slug, 'placement', e.place)) THEN
      v_paid := v_paid + 1;
    END IF;
    IF v_prize ->> 'avatar' IS NOT NULL THEN
      INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
      VALUES (e.user_id, v_prize ->> 'avatar', 'cup:' || c.id::text) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
  UPDATE public.cash_cups SET status = 'settled', settled_at = now() WHERE id = c.id;
  RETURN v_paid;
END;
$$;

CREATE OR REPLACE FUNCTION public._cash_cup_cancel(p_cup uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
DECLARE
  c public.cash_cups%ROWTYPE;
  e record;
  v_refunded integer := 0;
BEGIN
  SELECT * INTO c FROM public.cash_cups WHERE id = p_cup FOR UPDATE;
  IF c.id IS NULL OR c.status NOT IN ('draft', 'published') THEN RETURN 0; END IF;
  FOR e IN SELECT * FROM public.cash_cup_entries WHERE cup_id = c.id AND status = 'entered' ORDER BY user_id LOOP
    IF e.fee_coins > 0 THEN
      PERFORM public.coin_post(e.user_id, e.fee_coins, 'cup_refund', 'cup:' || c.id::text, jsonb_build_object('cup', c.slug));
      v_refunded := v_refunded + 1;
    END IF;
    UPDATE public.cash_cup_entries SET status = 'refunded' WHERE cup_id = c.id AND user_id = e.user_id;
  END LOOP;
  UPDATE public.cash_cups SET status = 'cancelled', settled_at = now() WHERE id = c.id;
  RETURN v_refunded;
END;
$$;

-- ---------------------------------------------------------------- 6. Rivals

-- Each day runs on the settings it started with, so the current race still finishes and pays.
DO $$
BEGIN
  IF to_regclass('public.rivals_config') IS NOT NULL THEN
    UPDATE public.rivals_config SET config = jsonb_set(config, '{enabled}', 'false'), updated_at = now()
    WHERE (config ->> 'enabled')::boolean IS TRUE;
  END IF;
END $$;

-- ---------------------------------------------------------------- permissions

DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      '_pro_sim_allowed', '_btp_slot', '_btp_next_slot', '_btp_open', '_btp_extract_run', '_btp_draw', '_btp_tick',
      '_front_office_json', '_cash_cup_score', '_cash_cup_settle', '_cash_cup_cancel',
      'btp_state', 'btp_my_runs', 'player_requests_public', 'front_office_admin_hide', 'cash_cups_state', 'cash_cup_enter')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.name IN ('btp_state', 'player_requests_public', 'cash_cups_state') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', f.sig);
    ELSIF f.name IN ('btp_my_runs', 'front_office_admin_hide', 'cash_cup_enter') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
