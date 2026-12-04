-- PRODUCTION / STAGING PASTE (manual approval required)
-- Restores lobby auto-start when both players Ready Up.
-- Safe / idempotent. Does not change economy, XP, or Classic.
--
-- Symptom: private 1v1 lobbies require host start_room; Ready alone never
-- flips rooms.status to playing on installs that still have the Phase-1
-- set_player_ready (no _mp_try_start_h2h_if_ready).
--
-- After paste: both Ready → match starts (same behavior as staging).

BEGIN;

CREATE OR REPLACE FUNCTION public._mp_try_start_h2h_if_ready(p_room_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  target public.rooms%ROWTYPE;
  player_count integer;
  ready_count integer;
BEGIN
  SELECT * INTO target FROM public.rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF NOT FOUND OR target.status IS DISTINCT FROM 'waiting' THEN
    RETURN false;
  END IF;

  IF target.expires_at <= now() THEN
    UPDATE public.rooms r SET status = 'abandoned' WHERE r.id = target.id AND r.status = 'waiting';
    RETURN false;
  END IF;

  SELECT count(*)::integer, count(*) FILTER (WHERE rp.is_ready)::integer
  INTO player_count, ready_count
  FROM public.room_players rp
  WHERE rp.room_id = target.id;

  IF player_count <> 2 OR ready_count <> 2 THEN
    RETURN false;
  END IF;

  UPDATE public.rooms r
  SET status = 'playing', started_at = coalesce(r.started_at, now())
  WHERE r.id = target.id
  RETURNING * INTO target;

  PERFORM public.init_h2h_match(target.id);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public._mp_try_start_h2h_if_ready(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._mp_try_start_h2h_if_ready(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_player_ready(room_id uuid, ready boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room_id uuid := set_player_ready.room_id;
  target public.rooms%ROWTYPE;
  me public.room_players%ROWTYPE;
  started boolean;
BEGIN
  SELECT * INTO target
  FROM public.rooms r
  WHERE r.id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;

  IF target.expires_at <= now() THEN
    UPDATE public.rooms r SET status = 'abandoned' WHERE r.id = target.id AND r.status = 'waiting';
    RAISE EXCEPTION 'ROOM_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  IF target.status <> 'waiting' THEN
    RAISE EXCEPTION 'ROOM_STARTED' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO me
  FROM public.room_players rp
  WHERE rp.room_id = target.id AND rp.user_id = uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.room_players
  SET is_ready = coalesce(ready, false)
  WHERE id = me.id
  RETURNING * INTO me;

  started := public._mp_try_start_h2h_if_ready(target.id);

  RETURN jsonb_build_object(
    'room_id', target.id,
    'player_id', me.id,
    'player_number', me.player_number,
    'is_ready', me.is_ready,
    'started', started
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_player_ready(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_player_ready(uuid, boolean) TO authenticated;

COMMIT;
