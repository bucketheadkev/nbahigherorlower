-- Admin (2026-12-05): empty the public Wall of Fame (removes Kev Bucket, Easy Pickens and
-- every other signature). Paste into the Supabase SQL Editor (production) and run once.
--
-- Deletes induction + signature rows only. Bank balances, coins and runs are untouched.
-- A player whose Bank is still >= $1B is re-inducted (unsigned) the next time their
-- balance changes, and can then sign again.

-- 1) Preview what will be removed.
SELECT w.user_id, p.username, w.display_name AS signature, w.inducted_at, w.signed_at
FROM public.wall_of_fame w
LEFT JOIN public.profiles p ON p.user_id = w.user_id
ORDER BY w.signed_at NULLS LAST, w.inducted_at;

-- 2) Clear.
DELETE FROM public.wall_of_fame;

-- 3) Verify — expect total = 0 and no entries.
SELECT public.get_wall_of_fame_page(0, 5) AS wall_page;
