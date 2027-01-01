-- Signed-in Classic repositioning. A move or seat trade updates picks atomically.
-- It does not consume a pick, spin, perk, or coins, and it leaves the open board alone.
-- Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public.classic_move_commit(
  p_session uuid,
  p_from_slot text,
  p_to_slot text,
  p_action_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.classic_run_sessions%ROWTYPE;
  v_from text := upper(trim(coalesce(p_from_slot, '')));
  v_to text := upper(trim(coalesce(p_to_slot, '')));
  v_action text := trim(coalesce(p_action_id, ''));
  v_prev jsonb;
  v_mover jsonb;
  v_other jsonb;
  v_item jsonb;
  v_new jsonb := '[]'::jsonb;
  v_xray boolean;
  v_mover_value bigint;
  v_other_value bigint;
BEGIN
  IF length(v_action) < 8 OR length(v_action) > 80 THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;

  s := public._classic_session_get(p_session, false);

  SELECT result INTO v_prev
  FROM public.classic_run_actions
  WHERE session_id = s.id AND action_id = v_action;
  IF v_prev IS NOT NULL THEN
    RETURN v_prev;
  END IF;

  IF v_from NOT IN ('PG', 'SG', 'SF', 'PF', 'C')
     OR v_to NOT IN ('PG', 'SG', 'SF', 'PF', 'C')
     OR v_from = v_to THEN
    RAISE EXCEPTION 'invalid_move' USING ERRCODE = '22023';
  END IF;

  SELECT p INTO v_mover
  FROM jsonb_array_elements(s.picks) p
  WHERE p ->> 'slot' = v_from;
  IF v_mover IS NULL THEN
    RAISE EXCEPTION 'slot_empty' USING ERRCODE = 'P0001';
  END IF;

  SELECT p INTO v_other
  FROM jsonb_array_elements(s.picks) p
  WHERE p ->> 'slot' = v_to;

  IF NOT EXISTS (
    SELECT 1
    FROM public.franchise_player_pool pool
    WHERE pool.player_id = v_mover ->> 'player_id'
      AND v_to = ANY (pool.eligible)
  ) THEN
    RAISE EXCEPTION 'invalid_move' USING ERRCODE = 'P0001';
  END IF;

  IF v_other IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.franchise_player_pool pool
    WHERE pool.player_id = v_other ->> 'player_id'
      AND v_from = ANY (pool.eligible)
  ) THEN
    RAISE EXCEPTION 'invalid_move' USING ERRCODE = 'P0001';
  END IF;

  -- Keep the value recorded when the player was drafted. Eligible seats share that value,
  -- and a reposition must not change it.
  v_mover_value := coalesce((v_mover ->> 'value')::bigint, public.classic_seat_value(v_mover ->> 'player_id', v_to));
  IF v_mover_value IS NULL THEN
    RAISE EXCEPTION 'unknown_player' USING ERRCODE = 'P0001';
  END IF;
  IF v_other IS NOT NULL THEN
    v_other_value := coalesce((v_other ->> 'value')::bigint, public.classic_seat_value(v_other ->> 'player_id', v_from));
    IF v_other_value IS NULL THEN
      RAISE EXCEPTION 'unknown_player' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(s.picks)
  LOOP
    IF (v_item ->> 'slot') = v_from THEN
      v_new := v_new || jsonb_build_array(
        (v_item - 'slot' - 'value') || jsonb_build_object('slot', v_to, 'value', v_mover_value)
      );
    ELSIF v_other IS NOT NULL AND (v_item ->> 'slot') = v_to THEN
      v_new := v_new || jsonb_build_array(
        (v_item - 'slot' - 'value') || jsonb_build_object('slot', v_from, 'value', v_other_value)
      );
    ELSE
      v_new := v_new || jsonb_build_array(v_item);
    END IF;
  END LOOP;

  IF (
    SELECT count(*) FROM jsonb_array_elements(v_new) p
  ) <> jsonb_array_length(s.picks)
     OR (
       SELECT count(DISTINCT p ->> 'slot') FROM jsonb_array_elements(v_new) p
     ) <> jsonb_array_length(v_new)
     OR (
       SELECT count(DISTINCT p ->> 'player_id') FROM jsonb_array_elements(v_new) p
     ) <> jsonb_array_length(v_new) THEN
    RAISE EXCEPTION 'invalid_move' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.classic_run_sessions
  SET picks = v_new
  WHERE id = s.id
  RETURNING * INTO s;

  v_xray := coalesce((s.perks ->> 'xray')::boolean, false);
  v_prev := jsonb_build_object(
    'session_id', s.id,
    'picks', public._classic_public_picks(s.picks, v_xray),
    'spin_team', CASE WHEN s.spin_team IS NULL THEN NULL ELSE upper(s.spin_team) END,
    'spin_era', s.spin_era,
    'boosts_used', s.boosts_used
  );

  INSERT INTO public.classic_run_actions (session_id, action_id, kind, result)
  VALUES (s.id, v_action, 'move', v_prev);

  RETURN v_prev;
END;
$$;

REVOKE ALL ON FUNCTION public.classic_move_commit(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classic_move_commit(uuid, text, text, text) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
