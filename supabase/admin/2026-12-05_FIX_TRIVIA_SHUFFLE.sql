-- Fix trivia answer validation: keep choice order stable before Fisher–Yates.
-- Without ORDER BY ordinality, array_agg can scramble the authored choices so
-- correct_index no longer matches the text the player sees.
-- Paste into the production Supabase SQL editor (rqogjyjfatnyuoorvyix).

CREATE OR REPLACE FUNCTION public._trivia_shuffle_choices(p_choices jsonb, p_correct smallint)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE
SET search_path = public
AS $$
DECLARE
  v_items text[];
  v_order int[] := ARRAY[0,1,2,3];
  v_i int;
  v_j int;
  v_tmp int;
  v_out jsonb := '[]'::jsonb;
  v_new_correct smallint;
BEGIN
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_choices) <> 4 THEN
    RAISE EXCEPTION 'invalid_choices' USING ERRCODE = '22023';
  END IF;
  IF p_correct IS NULL OR p_correct < 0 OR p_correct > 3 THEN
    RAISE EXCEPTION 'invalid_correct_index' USING ERRCODE = '22023';
  END IF;

  -- Preserve authored order, then shuffle indices. Never rely on unordered array_agg.
  SELECT array_agg(value #>> '{}' ORDER BY ordinality)
  INTO v_items
  FROM jsonb_array_elements(p_choices) WITH ORDINALITY AS t(value, ordinality);

  IF v_items IS NULL OR array_length(v_items, 1) <> 4 THEN
    RAISE EXCEPTION 'invalid_choices' USING ERRCODE = '22023';
  END IF;

  FOR v_i IN REVERSE 3..1 LOOP
    v_j := floor(random() * (v_i + 1))::int;
    v_tmp := v_order[v_i + 1];
    v_order[v_i + 1] := v_order[v_j + 1];
    v_order[v_j + 1] := v_tmp;
  END LOOP;

  v_new_correct := NULL;
  FOR v_i IN 0..3 LOOP
    v_out := v_out || jsonb_build_array(v_items[v_order[v_i + 1] + 1]);
    IF v_order[v_i + 1] = p_correct THEN
      v_new_correct := v_i;
    END IF;
  END LOOP;

  IF v_new_correct IS NULL THEN
    RAISE EXCEPTION 'correct_index_lost' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('choices', v_out, 'correct_index', v_new_correct);
END;
$$;

REVOKE ALL ON FUNCTION public._trivia_shuffle_choices(jsonb, smallint) FROM PUBLIC, anon, authenticated;
