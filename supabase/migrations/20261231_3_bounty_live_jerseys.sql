-- Bounty: a live competition shows who is in the featured lineup, so the screen can hang their jerseys.
-- Only the seat, player, team and era are sent. What each player is worth stays hidden until it ends,
-- and 'pro_lineup' is still missing while live, so released apps behave exactly as before.
-- Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public._btp_competition_json(c public.btp_competitions, p_uid uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'status', c.status, 'pro', public._btp_name(c.pro_user_id, c.pro_label),
    'is_mine', p_uid IS NOT NULL AND c.pro_user_id = p_uid,
    'target', c.target, 'prize', c.prize, 'defense_prize', c.defense_prize, 'attempts', c.attempts,
    'starts_at', c.starts_at, 'ends_at', c.ends_at, 'settled_at', c.settled_at
  ) || CASE WHEN c.status = 'live' THEN jsonb_build_object(
    'jerseys', (
      SELECT jsonb_agg(jsonb_build_object('slot', s ->> 'slot', 'player_id', s ->> 'player_id', 'team', s ->> 'team', 'era', s ->> 'era'))
      FROM jsonb_array_elements(c.lineup) s)
  ) ELSE jsonb_build_object(
    'pro_lineup', c.lineup,
    'winner', CASE WHEN c.status = 'won' THEN jsonb_build_object(
      'name', public._btp_name(c.winner_user_id, c.winner_label),
      'is_me', p_uid IS NOT NULL AND c.winner_user_id = p_uid,
      'total', c.winner_total, 'lineup', c.winner_lineup) END
  ) END;
$$;

COMMIT;
