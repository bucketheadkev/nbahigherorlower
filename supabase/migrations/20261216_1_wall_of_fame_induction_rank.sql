-- Wall of Fame ranking by first $1B induction (not signing order).
-- Apply manually in the SQL Editor when a backend ranking change is approved.
-- Does not insert, reset, or rewrite induction rows. Numbers stay derived from
-- inducted_at + user_id so simultaneous qualifications cannot share a rank.

CREATE OR REPLACE FUNCTION public.wall_of_fame_number(p_uid uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT (
    SELECT count(*)::integer FROM public.wall_of_fame w
    WHERE (w.inducted_at, w.user_id) <= (me.inducted_at, me.user_id)
  )
  FROM public.wall_of_fame me
  WHERE me.user_id = p_uid;
$$;

REVOKE ALL ON FUNCTION public.wall_of_fame_number(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_wall_of_fame_page(p_offset integer DEFAULT 0, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  WITH ranked AS (
    SELECT row_number() OVER (ORDER BY w.inducted_at, w.user_id)::integer AS number,
           coalesce(w.display_name, '') AS signature,
           p.username,
           w.inducted_at,
           w.signed_at
    FROM public.wall_of_fame w
    INNER JOIN public.profiles p ON p.user_id = w.user_id
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM ranked),
    'entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'number', s.number,
        'signature', s.signature,
        'username', s.username,
        'inducted_at', s.inducted_at,
        'signed_at', s.signed_at
      ) ORDER BY s.number)
      FROM (
        SELECT * FROM ranked ORDER BY number
        OFFSET greatest(coalesce(p_offset, 0), 0)
        LIMIT greatest(1, least(coalesce(p_limit, 100), 100))
      ) s
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_wall_of_fame_page(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_wall_of_fame_page(integer, integer) TO anon, authenticated;
