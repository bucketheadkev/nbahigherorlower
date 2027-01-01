-- Bounty submit lists a player's $1B Classic runs, then asks _btp_extract_run whether
-- each one can be replayed. The list used to keep only the 40 highest values. Older
-- finishes can be worth more than $1B while their session pick log stopped early, so
-- those runs filled the list and hid later runs that the server recorded in full.
-- Keep the same replay checks. Show every run that still passes them, plus the
-- highest other $1B runs so the sheet can explain why those cannot be featured.
--
-- Historical short logs are repaired only when a server pick snapshot already holds
-- the same five seats as the verified leaderboard lineup. Missing picks are not invented.

BEGIN;

CREATE OR REPLACE FUNCTION public.btp_my_runs(p_session uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
SET row_security TO 'off'
AS $function$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  v_runs jsonb;
  act public.btp_submissions%ROWTYPE;
BEGIN
  SELECT * INTO act FROM public.btp_submissions q WHERE q.user_id = v_uid AND q.status IN ('pending', 'featured');
  WITH candidates AS (
    SELECT s.id
    FROM public.classic_run_sessions s
    WHERE s.user_id = v_uid
      AND s.status = 'completed'
      AND s.leaderboard_run_id IS NOT NULL
      AND s.verified_value >= 1000000000
  ), checked AS MATERIALIZED (
    SELECT s.id, s.completed_at, s.verified_value, s.picks, public._btp_check(v_uid, s.id) AS r
    FROM candidates c
    JOIN public.classic_run_sessions s ON s.id = c.id
  ), ranked AS (
    SELECT
      k.*,
      row_number() OVER (
        ORDER BY ((k.r ->> 'ok')::boolean) DESC, k.verified_value DESC, k.completed_at DESC
      ) AS rn
    FROM checked k
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'session_id', k.id, 'completed_at', k.completed_at,
    'value', coalesce((k.r ->> 'target')::bigint, k.verified_value),
    'eligible', (k.r ->> 'ok')::boolean, 'reason', k.r ->> 'reason',
    'lineup', coalesce(k.r -> 'lineup', (
      SELECT jsonb_agg(jsonb_build_object('slot', p ->> 'slot', 'player_id', p ->> 'player_id',
                                          'team', lower(p ->> 'team'), 'era', p ->> 'era'))
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(k.picks) = 'array' THEN k.picks ELSE '[]'::jsonb END) p), '[]'::jsonb)
  ) ORDER BY ((k.r ->> 'ok')::boolean) DESC, k.verified_value DESC, k.completed_at DESC), '[]'::jsonb)
  INTO v_runs
  FROM ranked k
  WHERE k.rn <= 40
     OR (k.r ->> 'ok')::boolean
     OR k.id IN (p_session, act.session_id);

  RETURN jsonb_build_object(
    'runs', v_runs, 'pro', public._is_pro(v_uid),
    'active', CASE WHEN act.id IS NOT NULL THEN public._btp_submission_json(act) END);
END;
$function$;

REVOKE ALL ON FUNCTION public.btp_my_runs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.btp_my_runs(uuid) TO authenticated;

-- Restore session picks only from a complete server snapshot that matches the
-- leaderboard seats already verified for that run. Anything shorter stays untouched.
WITH snapshots AS (
  SELECT
    s.id AS session_id,
    s.leaderboard_run_id,
    a.result -> 'picks' AS picks,
    jsonb_array_length(a.result -> 'picks') AS pick_count
  FROM public.classic_run_sessions s
  JOIN public.classic_run_actions a ON a.session_id = s.id AND a.kind = 'pick'
  WHERE s.status = 'completed'
    AND s.leaderboard_run_id IS NOT NULL
    AND s.verified_value IS NOT NULL
    AND (jsonb_typeof(s.picks) IS DISTINCT FROM 'array' OR jsonb_array_length(s.picks) <> 5)
    AND jsonb_typeof(a.result -> 'picks') = 'array'
), fullest AS (
  SELECT DISTINCT ON (session_id)
    session_id, leaderboard_run_id, picks
  FROM snapshots
  WHERE pick_count = 5
  ORDER BY session_id, pick_count DESC
), verified AS (
  SELECT f.session_id, f.picks
  FROM fullest f
  JOIN public.user_leaderboard_runs r ON r.id = f.leaderboard_run_id
  WHERE jsonb_typeof(r.lineup) = 'array'
    AND jsonb_array_length(r.lineup) = 5
    AND (
      SELECT count(*) FROM jsonb_array_elements(f.picks) p
      WHERE coalesce(p ->> 'player_id', '') <> ''
        AND upper(coalesce(p ->> 'slot', '')) IN ('PG', 'SG', 'SF', 'PF', 'C')
        AND coalesce(p ->> 'team', '') <> ''
        AND coalesce(p ->> 'era', '') <> ''
        AND coalesce(p ->> 'spin_seq', '') <> ''
    ) = 5
    AND (
      SELECT count(*) FROM jsonb_array_elements(f.picks) p
      WHERE EXISTS (
        SELECT 1
        FROM jsonb_array_elements(r.lineup) seat
        WHERE seat ->> 'player_id' = p ->> 'player_id'
          AND upper(seat ->> 'slot') = upper(p ->> 'slot')
      )
    ) = 5
    AND (
      SELECT count(DISTINCT p ->> 'player_id') FROM jsonb_array_elements(f.picks) p
    ) = 5
    AND (
      SELECT count(DISTINCT upper(p ->> 'slot')) FROM jsonb_array_elements(f.picks) p
    ) = 5
)
UPDATE public.classic_run_sessions s
SET picks = v.picks
FROM verified v
WHERE s.id = v.session_id
  AND (jsonb_typeof(s.picks) IS DISTINCT FROM 'array' OR jsonb_array_length(s.picks) <> 5);

COMMIT;

NOTIFY pgrst, 'reload schema';
