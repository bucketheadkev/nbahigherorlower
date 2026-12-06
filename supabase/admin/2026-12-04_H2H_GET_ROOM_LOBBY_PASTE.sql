-- PRODUCTION / STAGING PASTE (manual approval for production)
-- Authoritative lobby snapshot for private 1v1 waiting rooms.
-- Bypasses table RLS so both devices always see host + guest + ready flags.
-- Idempotent. Does not change economy / XP / Classic.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_room_lobby(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := get_room_lobby.room_id;
  r public.rooms%ROWTYPE;
  players jsonb;
BEGIN
  IF NOT public.is_room_member(p_room) THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO r FROM public.rooms rr WHERE rr.id = p_room;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', pk.id,
        'room_id', pk.room_id,
        'user_id', pk.user_id,
        'display_name', pk.display_name,
        'player_number', pk.player_number,
        'is_ready', pk.is_ready,
        'joined_at', pk.joined_at,
        'match_progress', pk.match_progress
      )
      ORDER BY pk.player_number
    ),
    '[]'::jsonb
  )
  INTO players
  FROM public.room_players pk
  WHERE pk.room_id = p_room;

  RETURN jsonb_build_object(
    'room', jsonb_build_object(
      'id', r.id,
      'room_code', r.room_code,
      'host_user_id', r.host_user_id,
      'status', r.status,
      'created_at', r.created_at,
      'expires_at', r.expires_at,
      'started_at', r.started_at,
      'game_mode', r.game_mode,
      'entry_fee', coalesce(r.entry_fee, 0),
      'turn_seconds', coalesce(r.turn_seconds, 0),
      'spin_seconds', coalesce(r.spin_seconds, 0),
      'match_kind', coalesce(r.match_kind, 'legacy')
    ),
    'players', players,
    'server_now', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_lobby(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_room_lobby(uuid) TO authenticated;

COMMIT;
