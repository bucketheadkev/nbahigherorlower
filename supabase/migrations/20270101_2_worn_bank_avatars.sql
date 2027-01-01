-- Leaderboard and other public marks follow the Bank peak shown on the Bank board.
-- Blue from $250M, Green from $500M, Black & Gold from $750M.
-- Red Diamond stays when that player has it equipped.
-- Does not change saved profile icons, grants, or Rivals odds. Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public._avatar_bank_icon(p_uid uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT CASE
    WHEN greatest(coalesce(a.peak_balance, 0), coalesce(a.balance, 0)) >= 750000000 THEN 'bank750'
    WHEN greatest(coalesce(a.peak_balance, 0), coalesce(a.balance, 0)) >= 500000000 THEN 'bank500'
    WHEN greatest(coalesce(a.peak_balance, 0), coalesce(a.balance, 0)) >= 250000000 THEN 'bank250'
    ELSE NULL
  END
  FROM public.bank_accounts a
  WHERE a.user_id = p_uid;
$$;
REVOKE ALL ON FUNCTION public._avatar_bank_icon(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._avatar_public_icon(p_uid uuid, p_icon text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT CASE
    WHEN p_icon = 'red-diamond' AND public._avatar_owned(p_uid, 'red-diamond') THEN 'red-diamond'
    ELSE coalesce(public._avatar_bank_icon(p_uid), 'chrome')
  END;
$$;
REVOKE ALL ON FUNCTION public._avatar_public_icon(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_profile_icons(p_usernames text[])
RETURNS TABLE (username text, icon text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT p.username, public._avatar_public_icon(p.user_id, s.profile_icon)
  FROM public.profiles p
  LEFT JOIN public.progression_state s ON s.user_id = p.user_id
  WHERE p.username_normalized = ANY (
    SELECT lower(u) FROM unnest(coalesce(p_usernames, ARRAY[]::text[])) AS u LIMIT 200
  )
  AND public._avatar_public_icon(p.user_id, s.profile_icon) IN ('bank250', 'bank500', 'bank750', 'red-diamond');
$$;

CREATE OR REPLACE FUNCTION public.get_profile_icons_by_user(p_ids uuid[])
RETURNS TABLE (user_id uuid, icon text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT p.user_id, public._avatar_public_icon(p.user_id, s.profile_icon)
  FROM public.profiles p
  LEFT JOIN public.progression_state s ON s.user_id = p.user_id
  WHERE p.user_id = ANY ((coalesce(p_ids, ARRAY[]::uuid[]))[1:20])
    AND public._avatar_public_icon(p.user_id, s.profile_icon) IN ('bank250', 'bank500', 'bank750', 'red-diamond');
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
