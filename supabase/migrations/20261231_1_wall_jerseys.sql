-- Wall of Fame jerseys (2026-12-31).
-- Requires 20261018_2_wall_of_fame.sql and 20261115_classic_wins_leaderboard.sql. Safe to re-run.
--
--   * Qualifying is unchanged: a $1,000,000,000 Bank writes the wall_of_fame row (existing trigger).
--   * wall_jerseys holds what a member chose. It is a separate table on purpose: induction dates,
--     order and old signatures are never written by anything in this file.
--   * Two players may wear the same number, and the same name.
--   * Older app builds keep using get_wall_of_fame_page / search_wall_of_fame / stamp_wall_of_fame.
-- Keep client sync with lib/account/wallJerseys.ts.

CREATE TABLE IF NOT EXISTS public.wall_jerseys (
  user_id uuid PRIMARY KEY REFERENCES public.wall_of_fame (user_id) ON DELETE CASCADE,
  name text NOT NULL,
  number text NOT NULL,
  team text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wall_jerseys_name_chk CHECK (name ~ '^[A-ZÀ-ÖØ-Þ0-9][A-ZÀ-ÖØ-Þ0-9 .''-]{0,11}$'),
  CONSTRAINT wall_jerseys_number_chk CHECK (number ~ '^(00|[0-9]|[1-9][0-9])$'),
  CONSTRAINT wall_jerseys_team_chk CHECK (team IN (
    'ATL','BOS','BKN','CHA','CHI','CLE','DET','IND','MIA','MIL','NYK','ORL','PHI','TOR','WAS',
    'DAL','DEN','GSW','HOU','LAC','LAL','MEM','MIN','NOP','OKC','PHX','POR','SAC','SAS','UTA'))
);
ALTER TABLE public.wall_jerseys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.wall_jerseys FROM PUBLIC, anon, authenticated;

-- Pages are read straight off this order, so a page deep in a long wall stays cheap.
CREATE INDEX IF NOT EXISTS wall_of_fame_order_idx ON public.wall_of_fame (inducted_at, user_id);

-- ---------------------------------------------------------------------------
-- Name filter. Patterns are matched against letters only, after digits used as letters are undone.
--   any    anywhere in the name          ("XXFUCKXX", "F U C K", "FUUUCK")
--   word   a whole word of the name      ("BAD ASS", but not BASS or CASSIDY)
--   whole  the entire name               (DYKE, but not VAN DYKE)
-- More can be added with a plain INSERT.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.wall_name_blocks (
  pattern text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('any', 'word', 'whole')),
  PRIMARY KEY (pattern, scope)
);
ALTER TABLE public.wall_name_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.wall_name_blocks FROM PUBLIC, anon, authenticated;

INSERT INTO public.wall_name_blocks (pattern, scope)
SELECT p, 'any' FROM unnest(ARRAY[
  'f+u+c+k+', 'p+h+u+c+k+', 'f+v+c+k+', 's+h+i+t+(?!a)', 's+h+i+t+a+s{2,}', 'c+u+n+t+', 'b+i+t+c+h+', 'b+a+s+t+a+r+d+',
  'n+i+g{2,}(e+r+|a+|u+h*|l+e+t+)', 'n+i+q{2,}a+', 'f+a+g+o+t+', 't+r+a+n{2,}y+', 'r+e+t+a+r+d+', 'w+e+t+b+a+c+k+',
  't+o+w+e+l+h+e+a+d+', 'j+i+g+a+b+o+', 's+a+n+d+n+i+g+', 'p+o+r+c+h+m+o+n+k+e+y+',
  'h+i+t+l+e+r+', 's+i+e+g+h+e+i+l+', 'h+e+i+l+h+i+t+', 'n+e+o+n+a+z+i+', 'w+h+i+t+e+p+o+w+e+r+', 'g+a+s+c+h+a+m+b+e+r+', 'b+i+n+l+a+d+e+n+',
  'p+a*e+d+o+p+h+', 'm+o+l+e+s+t+', 'i+n+c+e+s+t+', 'g+a+n+g+b+a+n+g+',
  'p+o+r+n+', 'c+o+c+k+s+u+c+k+', 'd+i+c+k+(h+e+a+d+|s+u+c+k+|f+a+c+e+)', 'p+u+s{2,}y+', 'p+e+n+i+s+', 'v+a+g+i+n+a+',
  'c+u+m+s+h+o+t+', 'j+i+z{2,}', 'b+l+o+w+j+o+b+', 'h+a+n+d+j+o+b+', 'r+i+m+j+o+b+', 'd+i+l+d+o+', 's+l+u+t+', 'w+h+o+r+e+', 'h+o+r+n+y+',
  'o+r+g+a+s+m+', 'c+l+i+t+o+r+', 's+c+r+o+t+u+m+', 't+e+s+t+i+c+l+e+', 'b+a+l{2,}s+a+c+k+', 'b+u+t{2,}p+l+u+g+', 'm+a+s+t+u+r+b+',
  '(s+u+c+k+|l+i+c+k+|e+a+t+)m+y+(d+|c+|p+|a+s|b+a+l+)', 'b+l+o+w+m+e+$', 'a+s{2,}h+o+l+e+', 'd+u+m+b+a+s{2,}', 'w+a+n+k+e+r+',
  'k+i+l{2,}y+o+u+r+s+e+l+f+', 's+u+i+c+i+d+e+', 'p+e+n+d+e+j+', 'm+i+e+r+d+a+', 'm+a+r+i+c+o+n+', 'c+h+i+n+g+a+', 'c+a+b+r+o+n+'
]) AS p
ON CONFLICT DO NOTHING;

INSERT INTO public.wall_name_blocks (pattern, scope)
SELECT p, 'word' FROM unnest(ARRAY[
  'a+s{2,}(e+s+)?', 'a+r+s+e+', 'd+i+c+k+s*', 'c+o+c+k+s*', 't+i+t+(s+|t+i+e+s+|t+y+)', 'b+o{2,}b+(s+|i+e+s+)?', 'c+u+m+(s+|m+i+n+g+)?',
  'a+n+a+l+', 'a+n+u+s+', 'c+l+i+t+s*', 's+e+m+e+n+', 'm+i+l+f+s*', 't+w+a+t+s*', 'w+a+n+k+', 'p+r+i+c+k+s*', 'p+i+s{2,}(e+d+)?', 'h+o+e+s*',
  'n+i+g+s*', 'n+i+g+(e+r+|a+)s*', 'n+e+g+r+o+s*', 'f+a+g+s*', 'k+i+k+e+s*', 's+p+i+c+s*', 'c+h+i+n+k+s*', 'g+o{2,}k+s*', 'c+o{2,}n+s*', 'p+a+k+i+s*',
  'b+e+a+n+e+r+s*', 'k+k+k+', 'n+a+z+i+s*', 'r+a+p+(e+|e+s+|e+r+|i+n+g+|i+s+t+)', 'p+e+d+o+s*', 's+e+x+', 'k+y+s+',
  'f+c+k+', 'f+u+k+', 'f+u+q+', 'f+u+c+', 's+t+f+u+', 'g+t+f+o+', 's+h+t+', 'b+t+c+h+', 'p+u+t+[ao]+', 'v+e+r+g+a+', 'c+u+l+o+', 'j+o+t+o+'
]) AS p
ON CONFLICT DO NOTHING;

INSERT INTO public.wall_name_blocks (pattern, scope)
SELECT p, 'whole' FROM unnest(ARRAY['d+y+k+e+s*', 'h+o+m+o+', 't+i+t+']) AS p
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public._wall_name_blocked(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  WITH plain AS (
    SELECT translate(lower(p_name), 'àáâãäåçèéêëìíîïðñòóôõöøùúûüýþ', 'aaaaaaceeeeiiiidnoooooouuuuyp') AS s
  ),
  -- Digits read as letters (1 can be an i or an l), and digits simply left out.
  spelled AS (
    SELECT translate(s, '013456789', 'oieasgtbg') AS s FROM plain
    UNION SELECT translate(s, '013456789', 'oleasgtbg') FROM plain
    UNION SELECT regexp_replace(s, '[0-9]+', '', 'g') FROM plain
  ),
  forms AS (
    SELECT regexp_replace(s, '[^a-z]+', '', 'g') AS joined,
           ' ' || btrim(regexp_replace(replace(s, '''', ''), '[^a-z]+', ' ', 'g')) || ' ' AS words
    FROM spelled
  )
  SELECT EXISTS (
    SELECT 1 FROM forms f, public.wall_name_blocks b
    WHERE f.joined <> '' AND CASE b.scope
      WHEN 'any' THEN f.joined ~ b.pattern
      WHEN 'word' THEN f.words ~ (' (' || b.pattern || ') ') OR f.joined ~ ('^(' || b.pattern || ')$')
      ELSE f.joined ~ ('^(' || b.pattern || ')$')
    END
  );
$$;
REVOKE ALL ON FUNCTION public._wall_name_blocked(text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reading the wall
-- ---------------------------------------------------------------------------

/* No. 1 reached $1B first. Counted over the same players the wall shows. */
CREATE OR REPLACE FUNCTION public._wall_place(p_uid uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT (
    SELECT count(*)::integer
    FROM public.wall_of_fame w JOIN public.profiles p ON p.user_id = w.user_id
    WHERE (w.inducted_at, w.user_id) <= (me.inducted_at, me.user_id)
  )
  FROM public.wall_of_fame me JOIN public.profiles mp ON mp.user_id = me.user_id
  WHERE me.user_id = p_uid;
$$;
REVOKE ALL ON FUNCTION public._wall_place(uuid) FROM PUBLIC, anon, authenticated;

/*
 * One page: { members, total, entries: [{ n, user, at, name, num, team }] }.
 * members is everyone inducted; total is how many match the search (or members without one).
 * name / num / team are null until the player makes a jersey.
 */
CREATE OR REPLACE FUNCTION public.get_wall_jerseys(
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 60,
  p_sort text DEFAULT 'oldest',
  p_query text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_limit integer := greatest(1, least(coalesce(p_limit, 60), 100));
  v_newest boolean := coalesce(p_sort, 'oldest') = 'newest';
  v_q text := nullif(lower(btrim(left(coalesce(p_query, ''), 40))), '');
  v_members integer;
  v_total integer;
  v_rows jsonb;
BEGIN
  SELECT count(*)::integer INTO v_members
  FROM public.wall_of_fame w JOIN public.profiles p ON p.user_id = w.user_id;

  IF v_q IS NULL THEN
    v_total := v_members;
    IF v_newest THEN
      SELECT jsonb_agg(jsonb_build_object('n', v_members - v_offset - s.i + 1, 'user', s.username, 'at', s.inducted_at,
                                          'name', s.name, 'num', s.number, 'team', s.team) ORDER BY s.i)
      INTO v_rows
      FROM (
        SELECT row_number() OVER (ORDER BY x.inducted_at DESC, x.user_id DESC)::integer AS i, x.username, x.inducted_at, j.name, j.number, j.team
        FROM (
          SELECT w.user_id, w.inducted_at, p.username
          FROM public.wall_of_fame w JOIN public.profiles p ON p.user_id = w.user_id
          ORDER BY w.inducted_at DESC, w.user_id DESC OFFSET v_offset LIMIT v_limit
        ) x LEFT JOIN public.wall_jerseys j ON j.user_id = x.user_id
      ) s;
    ELSE
      SELECT jsonb_agg(jsonb_build_object('n', v_offset + s.i, 'user', s.username, 'at', s.inducted_at,
                                          'name', s.name, 'num', s.number, 'team', s.team) ORDER BY s.i)
      INTO v_rows
      FROM (
        SELECT row_number() OVER (ORDER BY x.inducted_at, x.user_id)::integer AS i, x.username, x.inducted_at, j.name, j.number, j.team
        FROM (
          SELECT w.user_id, w.inducted_at, p.username
          FROM public.wall_of_fame w JOIN public.profiles p ON p.user_id = w.user_id
          ORDER BY w.inducted_at, w.user_id OFFSET v_offset LIMIT v_limit
        ) x LEFT JOIN public.wall_jerseys j ON j.user_id = x.user_id
      ) s;
    END IF;
  ELSE
    WITH ranked AS (
      SELECT row_number() OVER (ORDER BY w.inducted_at, w.user_id)::integer AS n,
             p.username, p.username_normalized AS un, w.inducted_at, j.name, lower(j.name) AS jn, j.number, j.team
      FROM public.wall_of_fame w
      JOIN public.profiles p ON p.user_id = w.user_id
      LEFT JOIN public.wall_jerseys j ON j.user_id = w.user_id
    ),
    hits AS (
      -- Exact names first, then names that start with it, then the rest.
      SELECT r.*, CASE
        WHEN r.un = v_q OR r.jn = v_q THEN 0
        WHEN starts_with(r.un, v_q) OR starts_with(coalesce(r.jn, ''), v_q) THEN 1
        ELSE 2 END AS near
      FROM ranked r
      WHERE strpos(r.un, v_q) > 0 OR strpos(coalesce(r.jn, ''), v_q) > 0
    ),
    page AS (
      SELECT row_number() OVER (ORDER BY near, CASE WHEN v_newest THEN -n ELSE n END) AS i, h.*
      FROM hits h
      ORDER BY i OFFSET v_offset LIMIT v_limit
    )
    SELECT (SELECT count(*)::integer FROM hits),
           (SELECT jsonb_agg(jsonb_build_object('n', n, 'user', username, 'at', inducted_at,
                                                'name', name, 'num', number, 'team', team) ORDER BY i) FROM page)
    INTO v_total, v_rows;
  END IF;

  RETURN jsonb_build_object('members', v_members, 'total', v_total, 'entries', coalesce(v_rows, '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.get_wall_jerseys(integer, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_wall_jerseys(integer, integer, text, text) TO anon, authenticated;

/* One member's Classic record, counted the way their own profile counts it. */
CREATE OR REPLACE FUNCTION public.get_wall_member(p_username text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'n', public._wall_place(w.user_id), 'user', p.username, 'at', w.inducted_at,
    'name', j.name, 'num', j.number, 'team', j.team,
    'games', s.games, 'wins', s.wins, 'best', s.best
  )
  FROM public.wall_of_fame w
  JOIN public.profiles p ON p.user_id = w.user_id
  LEFT JOIN public.wall_jerseys j ON j.user_id = w.user_id
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS games,
           count(*) FILTER (WHERE r.verified_value >= 1000000000)::integer AS wins,
           coalesce(max(r.verified_value), 0) AS best
    FROM public.user_leaderboard_runs r WHERE r.user_id = w.user_id
  ) s
  WHERE p.username_normalized = lower(btrim(p_username));
$$;
REVOKE ALL ON FUNCTION public.get_wall_member(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_wall_member(text) TO anon, authenticated;

/* The caller's own place, or {} before they reach $1B. */
CREATE OR REPLACE FUNCTION public.get_my_wall_jersey()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT coalesce((
    SELECT jsonb_build_object('n', public._wall_place(w.user_id), 'user', p.username, 'at', w.inducted_at,
                              'name', j.name, 'num', j.number, 'team', j.team)
    FROM public.wall_of_fame w
    JOIN public.profiles p ON p.user_id = w.user_id
    LEFT JOIN public.wall_jerseys j ON j.user_id = w.user_id
    WHERE w.user_id = auth.uid()
  ), '{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.get_my_wall_jersey() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_wall_jersey() TO authenticated;

-- ---------------------------------------------------------------------------
-- Saving a jersey: the caller's own, once they are inducted.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.save_my_wall_jersey(p_name text, p_number text, p_team text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_name text := upper(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')));
BEGIN
  IF v_uid IS NULL OR coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'permanent_account_required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.wall_of_fame WHERE user_id = v_uid FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_inducted' USING ERRCODE = 'P0001';
  END IF;
  IF v_name !~ '^[A-ZÀ-ÖØ-Þ0-9][A-ZÀ-ÖØ-Þ0-9 .''-]{0,11}$' THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_number, '') !~ '^(00|[0-9]|[1-9][0-9])$' THEN
    RAISE EXCEPTION 'invalid_number' USING ERRCODE = '22023';
  END IF;
  IF public._wall_name_blocked(v_name) THEN
    RAISE EXCEPTION 'name_blocked' USING ERRCODE = '22023';
  END IF;

  BEGIN
    INSERT INTO public.wall_jerseys (user_id, name, number, team)
    VALUES (v_uid, v_name, p_number, coalesce(p_team, ''))
    ON CONFLICT (user_id) DO UPDATE
      SET name = excluded.name, number = excluded.number, team = excluded.team, updated_at = now();
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'invalid_team' USING ERRCODE = '22023';
  END;
  RETURN public.get_my_wall_jersey();
END;
$$;
REVOKE ALL ON FUNCTION public.save_my_wall_jersey(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_my_wall_jersey(text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
