-- Community Voting — weekly RAISE / LOWER polls on A / S / GOAT player cards.
--
-- Requires (already applied with the secure coin bank):
--   _require_permanent_uid, _user_xact_lock, _require_service_role.
--
-- Rules enforced here, never on the client:
--   * Signed-in (non-anonymous) accounts only.
--   * One vote per account, per card (player_id), per UTC week. Votes are final.
--   * player_id must be an authoritative Classic card (classic_player_seat_values).
--   * Results are only returned for cards the caller has voted on this week.
--   * Burst rate limit per account.
--
-- Weeks start Monday 00:00 UTC. Nothing is deleted at reset: every row is keyed
-- by week_start, so history stays queryable. Voting never changes player values.

-- ── Config ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.community_vote_config (
  id text PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  enabled boolean NOT NULL DEFAULT true,
  -- 'everyone' = free for all signed-in players. 'members' is reserved for a
  -- future membership gate and currently blocks every caller.
  access text NOT NULL DEFAULT 'everyone' CHECK (access IN ('everyone', 'members')),
  burst_window_seconds integer NOT NULL DEFAULT 60 CHECK (burst_window_seconds > 0),
  burst_max_votes integer NOT NULL DEFAULT 90 CHECK (burst_max_votes > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.community_vote_config (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

-- ── Votes + weekly tallies ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.community_votes (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  player_id text NOT NULL,
  week_start date NOT NULL,
  direction smallint NOT NULL CHECK (direction IN (1, -1)),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, player_id, week_start)
);
CREATE INDEX IF NOT EXISTS community_votes_user_recent_idx
  ON public.community_votes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS community_votes_week_player_idx
  ON public.community_votes (week_start, player_id);

-- Tallies outlive account deletion so weekly history stays complete.
CREATE TABLE IF NOT EXISTS public.community_vote_tallies (
  week_start date NOT NULL,
  player_id text NOT NULL,
  raise_count integer NOT NULL DEFAULT 0 CHECK (raise_count >= 0),
  lower_count integer NOT NULL DEFAULT 0 CHECK (lower_count >= 0),
  -- Authoritative value when the week's first vote landed (review context only).
  value_at_first_vote bigint,
  first_vote_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (week_start, player_id)
);

ALTER TABLE public.community_vote_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_vote_tallies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.community_vote_config FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.community_votes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.community_vote_tallies FROM PUBLIC, anon, authenticated;

-- ── Helpers ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._community_vote_week_start(p_at timestamptz DEFAULT now())
RETURNS date
LANGUAGE sql IMMUTABLE
AS $$
  SELECT date_trunc('week', p_at AT TIME ZONE 'UTC')::date;
$$;
REVOKE ALL ON FUNCTION public._community_vote_week_start(timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._community_vote_config()
RETURNS public.community_vote_config
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE c public.community_vote_config%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.community_vote_config WHERE id = 'default';
  IF NOT FOUND THEN
    INSERT INTO public.community_vote_config (id) VALUES ('default')
    ON CONFLICT (id) DO NOTHING;
    SELECT * INTO c FROM public.community_vote_config WHERE id = 'default';
  END IF;
  RETURN c;
END;
$$;
REVOKE ALL ON FUNCTION public._community_vote_config() FROM PUBLIC, anon, authenticated;

-- Membership hook: wire a real entitlement check here before switching access to 'members'.
CREATE OR REPLACE FUNCTION public._community_vote_has_access(p_uid uuid, p_cfg public.community_vote_config)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
  SELECT p_uid IS NOT NULL AND p_cfg.access = 'everyone';
$$;
REVOKE ALL ON FUNCTION public._community_vote_has_access(uuid, public.community_vote_config)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._community_vote_result(p_week date, p_player_id text, p_direction smallint)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'player_id', p_player_id,
    'direction', CASE WHEN p_direction = 1 THEN 'raise' ELSE 'lower' END,
    'raise', coalesce(t.raise_count, 0),
    'lower', coalesce(t.lower_count, 0),
    'total', coalesce(t.raise_count, 0) + coalesce(t.lower_count, 0)
  )
  FROM (SELECT 1) one
  LEFT JOIN public.community_vote_tallies t
    ON t.week_start = p_week AND t.player_id = p_player_id;
$$;
REVOKE ALL ON FUNCTION public._community_vote_result(date, text, smallint) FROM PUBLIC, anon, authenticated;

-- ── Player RPCs ──────────────────────────────────────────────────────────────
-- Caller's votes this week (with live tallies for those cards only) + reset clock.
CREATE OR REPLACE FUNCTION public.community_vote_state()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_cfg public.community_vote_config%ROWTYPE := public._community_vote_config();
  v_week date := public._community_vote_week_start(now());
  v_votes jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(public._community_vote_result(v_week, v.player_id, v.direction)
           ORDER BY v.created_at), '[]'::jsonb)
  INTO v_votes
  FROM public.community_votes v
  WHERE v.user_id = v_uid AND v.week_start = v_week;

  RETURN jsonb_build_object(
    'enabled', v_cfg.enabled,
    'access', v_cfg.access,
    'has_access', public._community_vote_has_access(v_uid, v_cfg),
    'week_start', v_week,
    'resets_at', (v_week + 7)::timestamp AT TIME ZONE 'UTC',
    'server_now', now(),
    'votes', v_votes
  );
END;
$$;
REVOKE ALL ON FUNCTION public.community_vote_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.community_vote_state() TO authenticated;

-- Cast one final vote. Duplicate attempts return the existing result, never a second count.
CREATE OR REPLACE FUNCTION public.community_vote_cast(p_player_id text, p_direction text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_cfg public.community_vote_config%ROWTYPE;
  v_week date := public._community_vote_week_start(now());
  v_pid text := trim(coalesce(p_player_id, ''));
  v_dir smallint;
  v_existing smallint;
  v_value bigint;
  v_recent integer;
BEGIN
  v_dir := CASE lower(trim(coalesce(p_direction, '')))
    WHEN 'raise' THEN 1 WHEN 'lower' THEN -1 ELSE NULL END;
  IF v_dir IS NULL THEN
    RAISE EXCEPTION 'invalid_direction' USING ERRCODE = '22023';
  END IF;
  IF v_pid = '' OR length(v_pid) > 120 OR v_pid NOT LIKE 'hist\_%' THEN
    RAISE EXCEPTION 'invalid_player' USING ERRCODE = '22023';
  END IF;

  PERFORM public._user_xact_lock(v_uid);
  v_cfg := public._community_vote_config();
  IF NOT v_cfg.enabled THEN
    RAISE EXCEPTION 'voting_closed' USING ERRCODE = '42501';
  END IF;
  IF NOT public._community_vote_has_access(v_uid, v_cfg) THEN
    RAISE EXCEPTION 'membership_required' USING ERRCODE = '42501';
  END IF;

  SELECT greatest(s.value_pg, s.value_sg, s.value_sf, s.value_pf, s.value_c)
  INTO v_value
  FROM public.classic_player_seat_values s
  WHERE s.player_id = v_pid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_player' USING ERRCODE = '22023';
  END IF;

  SELECT v.direction INTO v_existing
  FROM public.community_votes v
  WHERE v.user_id = v_uid AND v.player_id = v_pid AND v.week_start = v_week;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_voted')
      || public._community_vote_result(v_week, v_pid, v_existing);
  END IF;

  SELECT count(*)::integer INTO v_recent
  FROM public.community_votes v
  WHERE v.user_id = v_uid
    AND v.created_at > now() - make_interval(secs => v_cfg.burst_window_seconds);
  IF v_recent >= v_cfg.burst_max_votes THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.community_votes (user_id, player_id, week_start, direction)
  VALUES (v_uid, v_pid, v_week, v_dir);

  INSERT INTO public.community_vote_tallies AS t
    (week_start, player_id, raise_count, lower_count, value_at_first_vote)
  VALUES (
    v_week, v_pid,
    CASE WHEN v_dir = 1 THEN 1 ELSE 0 END,
    CASE WHEN v_dir = -1 THEN 1 ELSE 0 END,
    v_value
  )
  ON CONFLICT (week_start, player_id) DO UPDATE SET
    raise_count = t.raise_count + excluded.raise_count,
    lower_count = t.lower_count + excluded.lower_count,
    updated_at = now();

  RETURN jsonb_build_object('ok', true) || public._community_vote_result(v_week, v_pid, v_dir);
END;
$$;
REVOKE ALL ON FUNCTION public.community_vote_cast(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.community_vote_cast(text, text) TO authenticated;

-- ── Developer review (service role / SQL editor only) ────────────────────────
CREATE OR REPLACE FUNCTION public.community_vote_week_results(p_week date DEFAULT NULL)
RETURNS TABLE (
  week_start date,
  player_id text,
  raise_count integer,
  lower_count integer,
  total integer,
  raise_pct numeric,
  lower_pct numeric,
  value_at_first_vote bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
BEGIN
  PERFORM public._require_service_role();
  RETURN QUERY
  SELECT t.week_start, t.player_id, t.raise_count, t.lower_count,
         t.raise_count + t.lower_count,
         round(100.0 * t.raise_count / nullif(t.raise_count + t.lower_count, 0), 1),
         round(100.0 * t.lower_count / nullif(t.raise_count + t.lower_count, 0), 1),
         t.value_at_first_vote
  FROM public.community_vote_tallies t
  WHERE t.week_start = coalesce(p_week, public._community_vote_week_start(now()))
  ORDER BY t.raise_count + t.lower_count DESC, t.player_id;
END;
$$;
REVOKE ALL ON FUNCTION public.community_vote_week_results(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.community_vote_week_results(date) TO service_role;
