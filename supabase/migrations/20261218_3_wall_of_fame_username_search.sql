-- Wall of Fame username search (partial, case-insensitive).
-- Staging-first. Does not alter induction order or claimed rewards.
-- Keep client sync with lib/account/wallOfFameCloud.ts searchWallOfFame().

CREATE OR REPLACE FUNCTION public.search_wall_of_fame(
  p_query text,
  p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  WITH q AS (
    SELECT nullif(btrim(coalesce(p_query, '')), '') AS needle
  ),
  ranked AS (
    SELECT row_number() OVER (ORDER BY w.inducted_at, w.user_id)::integer AS number,
           coalesce(w.display_name, '') AS signature,
           p.username,
           w.inducted_at,
           w.signed_at
    FROM public.wall_of_fame w
    INNER JOIN public.profiles p ON p.user_id = w.user_id
  )
  SELECT jsonb_build_object(
    'query', coalesce((SELECT needle FROM q), ''),
    'total', (
      SELECT count(*)::integer FROM ranked r, q
      WHERE q.needle IS NOT NULL
        AND length(q.needle) >= 1
        AND r.username ILIKE '%' || q.needle || '%'
    ),
    'entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'number', s.number,
        'signature', s.signature,
        'username', s.username,
        'inducted_at', s.inducted_at,
        'signed_at', s.signed_at
      ) ORDER BY s.number)
      FROM (
        SELECT r.*
        FROM ranked r, q
        WHERE q.needle IS NOT NULL
          AND length(q.needle) >= 1
          AND r.username ILIKE '%' || q.needle || '%'
        ORDER BY r.number
        LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
      ) s
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.search_wall_of_fame(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_wall_of_fame(text, integer) TO anon, authenticated;

COMMENT ON FUNCTION public.search_wall_of_fame(text, integer) IS
  'Partial case-insensitive Wall of Fame username search. Returns induction ranks for navigation.';
