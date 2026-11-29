-- Community Voting — weekly results review (read-only). Paste into the Supabase SQL editor.
-- Card identity is the Classic hist_* id: hist_<era>_<TEAM>_<name_slug>.
-- Change :week below (any date inside the week works; weeks start Monday 00:00 UTC).

-- 1) Weeks on record
SELECT week_start,
       count(*)                          AS cards_voted,
       sum(raise_count + lower_count)    AS votes,
       sum(raise_count)                  AS raises,
       sum(lower_count)                  AS lowers
FROM public.community_vote_tallies
GROUP BY week_start
ORDER BY week_start DESC;

-- 2) One week, most-voted first (defaults to the current week)
WITH params AS (
  SELECT public._community_vote_week_start(now()) AS week   -- e.g. replace with: '2026-11-30'::date
)
SELECT t.week_start,
       t.player_id,
       split_part(t.player_id, '_', 2)                                        AS era,
       split_part(t.player_id, '_', 3)                                        AS team,
       t.raise_count,
       t.lower_count,
       t.raise_count + t.lower_count                                          AS total,
       round(100.0 * t.raise_count / nullif(t.raise_count + t.lower_count, 0), 1) AS raise_pct,
       round(100.0 * t.lower_count / nullif(t.raise_count + t.lower_count, 0), 1) AS lower_pct,
       CASE WHEN t.raise_count > t.lower_count THEN 'RAISE'
            WHEN t.lower_count > t.raise_count THEN 'LOWER'
            ELSE 'SPLIT' END                                                  AS leans,
       t.value_at_first_vote
FROM public.community_vote_tallies t, params p
WHERE t.week_start = public._community_vote_week_start(p.week::timestamptz)
ORDER BY total DESC, t.player_id;

-- 3) Tally integrity check (should return 0 rows while all voter accounts still exist)
SELECT t.week_start, t.player_id, t.raise_count, t.lower_count, v.raises, v.lowers
FROM public.community_vote_tallies t
LEFT JOIN (
  SELECT week_start, player_id,
         count(*) FILTER (WHERE direction = 1)  AS raises,
         count(*) FILTER (WHERE direction = -1) AS lowers
  FROM public.community_votes
  GROUP BY week_start, player_id
) v USING (week_start, player_id)
WHERE t.raise_count <> coalesce(v.raises, 0) OR t.lower_count <> coalesce(v.lowers, 0);
