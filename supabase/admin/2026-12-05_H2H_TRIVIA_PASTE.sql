-- Private 1v1 Trivia — server-authoritative questions, answers, timers, scores, XP.
-- Safe / idempotent. No coin wagers. Classic 1v1 unchanged except game_mode allow-list.
-- Requires public.trivia_questions + public._trivia_shuffle_choices + public._xp_grant.

BEGIN;

-- ── Allow trivia on rooms / matches ──────────────────────────────────────────
ALTER TABLE public.rooms DROP CONSTRAINT IF EXISTS rooms_game_mode_chk;
ALTER TABLE public.rooms
  ADD CONSTRAINT rooms_game_mode_chk CHECK (
    game_mode IN ('classic', 'trivia', 'bounty', 'tradeUp', 'knockout')
  );

ALTER TABLE public.h2h_matches DROP CONSTRAINT IF EXISTS h2h_matches_game_mode_chk;
ALTER TABLE public.h2h_matches
  ADD CONSTRAINT h2h_matches_game_mode_chk CHECK (
    game_mode IN ('classic', 'trivia', 'bounty', 'tradeUp', 'knockout')
  );

CREATE OR REPLACE FUNCTION public.create_room(display_name text, game_mode text DEFAULT 'classic')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  name text := public._mp_normalize_display_name(display_name);
  mode text := coalesce(nullif(btrim(create_room.game_mode), ''), 'classic');
  new_code text;
  new_room public.rooms%ROWTYPE;
  new_player public.room_players%ROWTYPE;
BEGIN
  IF mode NOT IN ('classic', 'trivia', 'bounty', 'tradeUp', 'knockout') THEN
    RAISE EXCEPTION 'INVALID_GAME_MODE' USING ERRCODE = 'P0001';
  END IF;

  new_code := public._mp_generate_room_code();

  INSERT INTO public.rooms (room_code, host_user_id, status, expires_at, game_mode)
  VALUES (new_code, uid, 'waiting', now() + interval '1 hour', mode)
  RETURNING * INTO new_room;

  INSERT INTO public.room_players (
    room_id, user_id, display_name, player_number, is_ready
  )
  VALUES (new_room.id, uid, name, 1, false)
  RETURNING * INTO new_player;

  RETURN jsonb_build_object(
    'room_id', new_room.id,
    'room_code', new_room.room_code,
    'host_user_id', new_room.host_user_id,
    'status', new_room.status,
    'expires_at', new_room.expires_at,
    'game_mode', new_room.game_mode,
    'player_id', new_player.id,
    'player_number', new_player.player_number,
    'display_name', new_player.display_name
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_room_game_mode(room_id uuid, game_mode text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room_id uuid := set_room_game_mode.room_id;
  mode text := coalesce(nullif(btrim(set_room_game_mode.game_mode), ''), 'classic');
  target public.rooms%ROWTYPE;
BEGIN
  IF mode NOT IN ('classic', 'trivia', 'bounty', 'tradeUp', 'knockout') THEN
    RAISE EXCEPTION 'INVALID_GAME_MODE' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO target FROM public.rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;
  IF target.host_user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'NOT_HOST' USING ERRCODE = 'P0001';
  END IF;
  IF target.status IS DISTINCT FROM 'waiting' THEN
    RAISE EXCEPTION 'ROOM_STARTED' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.rooms r
  SET game_mode = mode
  WHERE r.id = target.id
  RETURNING * INTO target;

  RETURN jsonb_build_object('ok', true, 'room_id', target.id, 'game_mode', target.game_mode);
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_room(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_room_game_mode(uuid, text) TO authenticated;

-- ── Trivia match table ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.h2h_trivia_matches (
  room_id uuid PRIMARY KEY REFERENCES public.rooms (id) ON DELETE CASCADE,
  match_seq integer NOT NULL DEFAULT 1,
  p1_user_id uuid NOT NULL,
  p2_user_id uuid NOT NULL,
  question_count smallint NOT NULL DEFAULT 10,
  -- Private deck: [{id,prompt,choices,correct_index}, ...] — never select * to clients.
  deck jsonb NOT NULL,
  current_q smallint NOT NULL DEFAULT 0,
  phase text NOT NULL DEFAULT 'question'
    CHECK (phase IN ('question', 'reveal', 'finished')),
  question_started_at timestamptz,
  question_deadline timestamptz,
  reveal_until timestamptz,
  -- qIndex -> {choice, ms, at}
  p1_answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  p2_answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  p1_score smallint NOT NULL DEFAULT 0,
  p2_score smallint NOT NULL DEFAULT 0,
  p1_correct_ms integer NOT NULL DEFAULT 0,
  p2_correct_ms integer NOT NULL DEFAULT 0,
  winner_player smallint, -- 0 tie, 1/2 win, null while playing
  forfeit_player smallint,
  p1_rematch boolean NOT NULL DEFAULT false,
  p2_rematch boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT h2h_trivia_current_q_chk CHECK (current_q >= 0 AND current_q < 32),
  CONSTRAINT h2h_trivia_winner_chk CHECK (winner_player IS NULL OR winner_player IN (0, 1, 2)),
  CONSTRAINT h2h_trivia_forfeit_chk CHECK (forfeit_player IS NULL OR forfeit_player IN (1, 2))
);

ALTER TABLE public.h2h_trivia_matches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.h2h_trivia_matches FROM PUBLIC, anon, authenticated;
-- Realtime needs SELECT for members; never expose deck (clients use RPCs only).
GRANT SELECT (room_id, match_seq, p1_user_id, p2_user_id, question_count, current_q, phase,
  question_started_at, question_deadline, reveal_until, p1_score, p2_score,
  p1_correct_ms, p2_correct_ms, winner_player, forfeit_player, p1_rematch, p2_rematch,
  created_at, updated_at) ON public.h2h_trivia_matches TO authenticated;

DROP POLICY IF EXISTS h2h_trivia_matches_select_member ON public.h2h_trivia_matches;
CREATE POLICY h2h_trivia_matches_select_member ON public.h2h_trivia_matches
  FOR SELECT TO authenticated
  USING (
    auth.uid() = p1_user_id OR auth.uid() = p2_user_id
    OR EXISTS (
      SELECT 1 FROM public.room_players rp
      WHERE rp.room_id = h2h_trivia_matches.room_id AND rp.user_id = auth.uid()
    )
  );

CREATE INDEX IF NOT EXISTS h2h_trivia_matches_players_idx
  ON public.h2h_trivia_matches (p1_user_id, p2_user_id);

-- ── Helpers ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._h2h_trivia_build_deck(p_count integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_out jsonb := '[]'::jsonb;
  r record;
  v_shuffled jsonb;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT q.id, q.prompt, q.choices, q.correct_index
    FROM public.trivia_questions q
    ORDER BY random()
    LIMIT greatest(1, least(coalesce(p_count, 10), 20))
  LOOP
    v_shuffled := public._trivia_shuffle_choices(r.choices, r.correct_index);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', r.id,
      'prompt', r.prompt,
      'choices', v_shuffled -> 'choices',
      'correct_index', (v_shuffled ->> 'correct_index')::smallint
    ));
    n := n + 1;
  END LOOP;
  IF n < 1 THEN
    RAISE EXCEPTION 'NO_TRIVIA_QUESTIONS' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_trivia_build_deck(integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._h2h_trivia_public_state(
  m public.h2h_trivia_matches,
  me_num smallint,
  players jsonb,
  room_status text,
  room_code text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  q jsonb;
  q_idx integer := coalesce(m.current_q, 0);
  my_ans jsonb;
  opp_ans jsonb;
  my_answered boolean;
  opp_answered boolean;
  reveal boolean := m.phase IN ('reveal', 'finished');
  correct_idx integer;
BEGIN
  q := m.deck -> q_idx;
  my_ans := CASE WHEN me_num = 1 THEN m.p1_answers ELSE m.p2_answers END;
  opp_ans := CASE WHEN me_num = 1 THEN m.p2_answers ELSE m.p1_answers END;
  my_answered := (my_ans ? q_idx::text);
  opp_answered := (opp_ans ? q_idx::text);
  correct_idx := CASE WHEN reveal THEN (q ->> 'correct_index')::integer ELSE NULL END;

  RETURN jsonb_build_object(
    'room_id', m.room_id,
    'room_code', room_code,
    'room_status', room_status,
    'game_mode', 'trivia',
    'match_seq', m.match_seq,
    'phase', m.phase,
    'question_count', m.question_count,
    'current_q', m.current_q,
    'question_started_at', m.question_started_at,
    'question_deadline', m.question_deadline,
    'reveal_until', m.reveal_until,
    'server_now', now(),
    'my_player_number', me_num,
    'players', players,
    'p1_score', m.p1_score,
    'p2_score', m.p2_score,
    'p1_correct_ms', m.p1_correct_ms,
    'p2_correct_ms', m.p2_correct_ms,
    'winner_player', m.winner_player,
    'forfeit_player', m.forfeit_player,
    'p1_rematch', m.p1_rematch,
    'p2_rematch', m.p2_rematch,
    'my_answered', my_answered,
    'opponent_answered', opp_answered,
    'my_choice', CASE WHEN my_answered THEN (my_ans -> q_idx::text ->> 'choice')::integer ELSE NULL END,
    'my_correct', CASE
      WHEN reveal AND my_answered THEN (my_ans -> q_idx::text ->> 'choice')::integer = correct_idx
      ELSE NULL
    END,
    'question', CASE WHEN q IS NULL THEN NULL ELSE jsonb_build_object(
      'id', q ->> 'id',
      'prompt', q ->> 'prompt',
      'choices', q -> 'choices',
      'correct_index', correct_idx,
      'index', q_idx
    ) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_trivia_public_state(public.h2h_trivia_matches, smallint, jsonb, text, text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._h2h_trivia_finish(m public.h2h_trivia_matches)
RETURNS public.h2h_trivia_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  w smallint;
  v_ref text;
BEGIN
  IF m.forfeit_player = 1 THEN
    w := 2;
  ELSIF m.forfeit_player = 2 THEN
    w := 1;
  ELSIF m.p1_score > m.p2_score THEN
    w := 1;
  ELSIF m.p2_score > m.p1_score THEN
    w := 2;
  ELSIF m.p1_correct_ms < m.p2_correct_ms THEN
    w := 1;
  ELSIF m.p2_correct_ms < m.p1_correct_ms THEN
    w := 2;
  ELSE
    w := 0;
  END IF;

  UPDATE public.h2h_trivia_matches t
  SET phase = 'finished',
      winner_player = w,
      updated_at = now()
  WHERE t.room_id = m.room_id
  RETURNING * INTO m;

  UPDATE public.rooms r
  SET status = 'finished'
  WHERE r.id = m.room_id AND r.status = 'playing';

  -- Same XP as Classic 1v1: win 150, loss/tie 50. Idempotent via xp_grant_ledger.
  v_ref := format('h2h_trivia:%s:m%s', m.room_id, m.match_seq);
  IF m.forfeit_player IS DISTINCT FROM 1 THEN
    PERFORM public._xp_grant(
      m.p1_user_id,
      CASE WHEN w = 1 THEN 150 ELSE 50 END,
      'h2h_match',
      v_ref
    );
  END IF;
  IF m.forfeit_player IS DISTINCT FROM 2 THEN
    PERFORM public._xp_grant(
      m.p2_user_id,
      CASE WHEN w = 2 THEN 150 ELSE 50 END,
      'h2h_match',
      v_ref
    );
  END IF;

  RETURN m;
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_trivia_finish(public.h2h_trivia_matches) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._h2h_trivia_enter_reveal(m public.h2h_trivia_matches)
RETURNS public.h2h_trivia_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  q_idx text := m.current_q::text;
  q jsonb := m.deck -> m.current_q;
  correct_idx integer := (q ->> 'correct_index')::integer;
  a1 jsonb := m.p1_answers -> q_idx;
  a2 jsonb := m.p2_answers -> q_idx;
  c1 boolean := a1 IS NOT NULL AND (a1 ->> 'choice')::integer = correct_idx;
  c2 boolean := a2 IS NOT NULL AND (a2 ->> 'choice')::integer = correct_idx;
  ms1 integer := coalesce((a1 ->> 'ms')::integer, 15000);
  ms2 integer := coalesce((a2 ->> 'ms')::integer, 15000);
BEGIN
  UPDATE public.h2h_trivia_matches t
  SET phase = 'reveal',
      reveal_until = now() + interval '2.2 seconds',
      p1_score = t.p1_score + CASE WHEN c1 THEN 1 ELSE 0 END,
      p2_score = t.p2_score + CASE WHEN c2 THEN 1 ELSE 0 END,
      p1_correct_ms = t.p1_correct_ms + CASE WHEN c1 THEN ms1 ELSE 0 END,
      p2_correct_ms = t.p2_correct_ms + CASE WHEN c2 THEN ms2 ELSE 0 END,
      updated_at = now()
  WHERE t.room_id = m.room_id
  RETURNING * INTO m;
  RETURN m;
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_trivia_enter_reveal(public.h2h_trivia_matches)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._h2h_trivia_advance(m public.h2h_trivia_matches)
RETURNS public.h2h_trivia_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  next_q integer;
BEGIN
  next_q := m.current_q + 1;
  IF next_q >= m.question_count THEN
    RETURN public._h2h_trivia_finish(m);
  END IF;

  UPDATE public.h2h_trivia_matches t
  SET current_q = next_q,
      phase = 'question',
      question_started_at = now(),
      question_deadline = now() + interval '15 seconds',
      reveal_until = NULL,
      updated_at = now()
  WHERE t.room_id = m.room_id
  RETURNING * INTO m;
  RETURN m;
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_trivia_advance(public.h2h_trivia_matches)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._h2h_trivia_tick_locked(m public.h2h_trivia_matches)
RETURNS public.h2h_trivia_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF m.phase = 'question'
     AND m.question_deadline IS NOT NULL
     AND now() >= m.question_deadline THEN
    m := public._h2h_trivia_enter_reveal(m);
  END IF;

  IF m.phase = 'reveal'
     AND m.reveal_until IS NOT NULL
     AND now() >= m.reveal_until THEN
    m := public._h2h_trivia_advance(m);
  END IF;

  RETURN m;
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_trivia_tick_locked(public.h2h_trivia_matches)
  FROM PUBLIC, anon, authenticated;

-- ── Init / rematch ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.init_h2h_trivia_match(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := init_h2h_trivia_match.room_id;
  target public.rooms%ROWTYPE;
  p1 uuid;
  p2 uuid;
  deck jsonb;
  seq integer := 1;
  existing public.h2h_trivia_matches%ROWTYPE;
BEGIN
  SELECT * INTO target FROM public.rooms r WHERE r.id = p_room FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001'; END IF;
  IF coalesce(target.game_mode, 'classic') IS DISTINCT FROM 'trivia' THEN
    RAISE EXCEPTION 'NOT_TRIVIA_MODE' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.room_players rp WHERE rp.room_id = p_room AND rp.user_id = uid
  ) THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;

  SELECT rp.user_id INTO p1 FROM public.room_players rp
  WHERE rp.room_id = p_room AND rp.player_number = 1;
  SELECT rp.user_id INTO p2 FROM public.room_players rp
  WHERE rp.room_id = p_room AND rp.player_number = 2;
  IF p1 IS NULL OR p2 IS NULL THEN
    RAISE EXCEPTION 'NEED_TWO_PLAYERS' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing FROM public.h2h_trivia_matches t WHERE t.room_id = p_room FOR UPDATE;
  IF FOUND AND existing.phase IS DISTINCT FROM 'finished' THEN
    RETURN jsonb_build_object('ok', true, 'room_id', p_room, 'match_seq', existing.match_seq, 'rematched', false);
  END IF;
  IF FOUND THEN
    seq := existing.match_seq + 1;
  END IF;

  deck := public._h2h_trivia_build_deck(10);

  INSERT INTO public.h2h_trivia_matches AS t (
    room_id, match_seq, p1_user_id, p2_user_id, question_count, deck,
    current_q, phase, question_started_at, question_deadline,
    p1_answers, p2_answers, p1_score, p2_score, p1_correct_ms, p2_correct_ms,
    winner_player, forfeit_player, p1_rematch, p2_rematch, updated_at
  ) VALUES (
    p_room, seq, p1, p2, jsonb_array_length(deck), deck,
    0, 'question', now(), now() + interval '15 seconds',
    '{}'::jsonb, '{}'::jsonb, 0, 0, 0, 0,
    NULL, NULL, false, false, now()
  )
  ON CONFLICT (room_id) DO UPDATE SET
    match_seq = EXCLUDED.match_seq,
    p1_user_id = EXCLUDED.p1_user_id,
    p2_user_id = EXCLUDED.p2_user_id,
    question_count = EXCLUDED.question_count,
    deck = EXCLUDED.deck,
    current_q = 0,
    phase = 'question',
    question_started_at = EXCLUDED.question_started_at,
    question_deadline = EXCLUDED.question_deadline,
    reveal_until = NULL,
    p1_answers = '{}'::jsonb,
    p2_answers = '{}'::jsonb,
    p1_score = 0,
    p2_score = 0,
    p1_correct_ms = 0,
    p2_correct_ms = 0,
    winner_player = NULL,
    forfeit_player = NULL,
    p1_rematch = false,
    p2_rematch = false,
    updated_at = now();

  UPDATE public.rooms r
  SET status = 'playing', started_at = coalesce(r.started_at, now())
  WHERE r.id = p_room AND r.status IN ('waiting', 'finished', 'playing');

  UPDATE public.room_players rp SET is_ready = false WHERE rp.room_id = p_room;

  RETURN jsonb_build_object('ok', true, 'room_id', p_room, 'match_seq', seq, 'rematched', seq > 1);
END;
$$;

REVOKE ALL ON FUNCTION public.init_h2h_trivia_match(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.init_h2h_trivia_match(uuid) TO authenticated;

-- Branch auto-start / start_room so Trivia never builds a draft match.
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

  IF coalesce(target.game_mode, 'classic') = 'trivia' THEN
    PERFORM public.init_h2h_trivia_match(target.id);
  ELSE
    PERFORM public.init_h2h_match(target.id);
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public._mp_try_start_h2h_if_ready(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._mp_try_start_h2h_if_ready(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.start_room(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room_id uuid := start_room.room_id;
  target public.rooms%ROWTYPE;
  player_count integer;
  ready_count integer;
BEGIN
  IF p_room_id IS NULL THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO target FROM public.rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001'; END IF;
  IF target.host_user_id IS DISTINCT FROM uid THEN
    RAISE EXCEPTION 'NOT_HOST' USING ERRCODE = 'P0001';
  END IF;
  IF target.expires_at <= now() THEN
    UPDATE public.rooms r SET status = 'abandoned' WHERE r.id = target.id AND r.status = 'waiting';
    RAISE EXCEPTION 'ROOM_EXPIRED' USING ERRCODE = 'P0001';
  END IF;
  IF target.status = 'playing' THEN
    RAISE EXCEPTION 'ROOM_STARTED' USING ERRCODE = 'P0001';
  END IF;
  IF target.status = 'finished' THEN
    RAISE EXCEPTION 'ROOM_FINISHED' USING ERRCODE = 'P0001';
  END IF;
  IF target.status = 'abandoned' THEN
    RAISE EXCEPTION 'ROOM_ABANDONED' USING ERRCODE = 'P0001';
  END IF;
  IF target.status IS DISTINCT FROM 'waiting' THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*)::integer, count(*) FILTER (WHERE rp.is_ready)::integer
  INTO player_count, ready_count
  FROM public.room_players rp
  WHERE rp.room_id = target.id;

  IF player_count <> 2 THEN RAISE EXCEPTION 'NEED_TWO_PLAYERS' USING ERRCODE = 'P0001'; END IF;
  IF ready_count <> 2 THEN RAISE EXCEPTION 'PLAYERS_NOT_READY' USING ERRCODE = 'P0001'; END IF;

  UPDATE public.rooms r
  SET status = 'playing', started_at = coalesce(r.started_at, now())
  WHERE r.id = target.id
  RETURNING * INTO target;

  IF coalesce(target.game_mode, 'classic') = 'trivia' THEN
    PERFORM public.init_h2h_trivia_match(target.id);
  ELSE
    PERFORM public.init_h2h_match(target.id);
  END IF;

  RETURN jsonb_build_object(
    'room_id', target.id,
    'room_code', target.room_code,
    'host_user_id', target.host_user_id,
    'status', target.status,
    'expires_at', target.expires_at,
    'started_at', target.started_at,
    'game_mode', target.game_mode
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.start_room(uuid) TO authenticated;

-- ── Client RPCs ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.h2h_trivia_state(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := h2h_trivia_state.room_id;
  r public.rooms%ROWTYPE;
  m public.h2h_trivia_matches%ROWTYPE;
  me_num smallint;
  players jsonb;
  started_ms bigint;
BEGIN
  started_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;

  SELECT * INTO r FROM public.rooms rr WHERE rr.id = p_room;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001'; END IF;
  IF coalesce(r.game_mode, 'classic') IS DISTINCT FROM 'trivia' THEN
    RAISE EXCEPTION 'NOT_TRIVIA_MODE' USING ERRCODE = 'P0001';
  END IF;

  SELECT rp.player_number INTO me_num
  FROM public.room_players rp WHERE rp.room_id = p_room AND rp.user_id = uid;
  IF me_num IS NULL THEN
    SELECT CASE WHEN t.p1_user_id = uid THEN 1 WHEN t.p2_user_id = uid THEN 2 ELSE NULL END
    INTO me_num FROM public.h2h_trivia_matches t WHERE t.room_id = p_room;
  END IF;
  IF me_num IS NULL THEN RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001'; END IF;

  SELECT * INTO m FROM public.h2h_trivia_matches t WHERE t.room_id = p_room FOR UPDATE;
  IF NOT FOUND THEN
    IF r.status = 'playing' THEN
      PERFORM public.init_h2h_trivia_match(p_room);
      SELECT * INTO m FROM public.h2h_trivia_matches t WHERE t.room_id = p_room FOR UPDATE;
    ELSE
      RAISE EXCEPTION 'MATCH_NOT_READY' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  m := public._h2h_trivia_tick_locked(m);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id', rp.user_id,
      'display_name', rp.display_name,
      'player_number', rp.player_number
    ) ORDER BY rp.player_number), '[]'::jsonb)
  INTO players
  FROM public.room_players rp WHERE rp.room_id = p_room;

  RETURN public._h2h_trivia_public_state(m, me_num, players, r.status, r.room_code)
    || jsonb_build_object('clock_offset_ms', 0, '_client_started_ms', started_ms);
END;
$$;

REVOKE ALL ON FUNCTION public.h2h_trivia_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.h2h_trivia_state(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.h2h_trivia_answer(room_id uuid, q_index integer, choice_index integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := h2h_trivia_answer.room_id;
  m public.h2h_trivia_matches%ROWTYPE;
  r public.rooms%ROWTYPE;
  me_num smallint;
  q_key text;
  ms integer;
  answers jsonb;
  players jsonb;
BEGIN
  IF q_index IS NULL OR q_index < 0 OR choice_index IS NULL OR choice_index < 0 OR choice_index > 3 THEN
    RAISE EXCEPTION 'INVALID_ANSWER' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO r FROM public.rooms rr WHERE rr.id = p_room FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001'; END IF;

  SELECT * INTO m FROM public.h2h_trivia_matches t WHERE t.room_id = p_room FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MATCH_NOT_READY' USING ERRCODE = 'P0001'; END IF;

  me_num := CASE WHEN m.p1_user_id = uid THEN 1 WHEN m.p2_user_id = uid THEN 2 ELSE NULL END;
  IF me_num IS NULL THEN RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001'; END IF;

  m := public._h2h_trivia_tick_locked(m);
  IF m.phase IS DISTINCT FROM 'question' THEN
    RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
  END IF;
  IF q_index IS DISTINCT FROM m.current_q THEN
    RAISE EXCEPTION 'STALE_QUESTION' USING ERRCODE = 'P0001';
  END IF;
  IF m.question_deadline IS NOT NULL AND now() > m.question_deadline THEN
    m := public._h2h_trivia_enter_reveal(m);
    RAISE EXCEPTION 'TURN_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  q_key := m.current_q::text;
  answers := CASE WHEN me_num = 1 THEN m.p1_answers ELSE m.p2_answers END;
  IF answers ? q_key THEN
    -- Idempotent duplicate submit — return current state.
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'user_id', rp.user_id, 'display_name', rp.display_name, 'player_number', rp.player_number
      ) ORDER BY rp.player_number), '[]'::jsonb)
    INTO players FROM public.room_players rp WHERE rp.room_id = p_room;
    RETURN public._h2h_trivia_public_state(m, me_num, players, r.status, r.room_code);
  END IF;

  ms := greatest(0, least(15000,
    (extract(epoch from (now() - coalesce(m.question_started_at, now()))) * 1000)::integer
  ));

  answers := answers || jsonb_build_object(q_key, jsonb_build_object(
    'choice', choice_index,
    'ms', ms,
    'at', now()
  ));

  IF me_num = 1 THEN
    UPDATE public.h2h_trivia_matches t
    SET p1_answers = answers, updated_at = now()
    WHERE t.room_id = p_room
    RETURNING * INTO m;
  ELSE
    UPDATE public.h2h_trivia_matches t
    SET p2_answers = answers, updated_at = now()
    WHERE t.room_id = p_room
    RETURNING * INTO m;
  END IF;

  IF (m.p1_answers ? q_key) AND (m.p2_answers ? q_key) THEN
    m := public._h2h_trivia_enter_reveal(m);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id', rp.user_id, 'display_name', rp.display_name, 'player_number', rp.player_number
    ) ORDER BY rp.player_number), '[]'::jsonb)
  INTO players FROM public.room_players rp WHERE rp.room_id = p_room;

  RETURN public._h2h_trivia_public_state(m, me_num, players, r.status, r.room_code);
END;
$$;

REVOKE ALL ON FUNCTION public.h2h_trivia_answer(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.h2h_trivia_answer(uuid, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.h2h_trivia_rematch(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := h2h_trivia_rematch.room_id;
  m public.h2h_trivia_matches%ROWTYPE;
  me_num smallint;
  both_ready boolean;
BEGIN
  SELECT * INTO m FROM public.h2h_trivia_matches t WHERE t.room_id = p_room FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MATCH_NOT_READY' USING ERRCODE = 'P0001'; END IF;
  IF m.phase IS DISTINCT FROM 'finished' THEN
    RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
  END IF;

  me_num := CASE WHEN m.p1_user_id = uid THEN 1 WHEN m.p2_user_id = uid THEN 2 ELSE NULL END;
  IF me_num IS NULL THEN RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001'; END IF;

  IF me_num = 1 THEN
    UPDATE public.h2h_trivia_matches t SET p1_rematch = true, updated_at = now()
    WHERE t.room_id = p_room RETURNING * INTO m;
  ELSE
    UPDATE public.h2h_trivia_matches t SET p2_rematch = true, updated_at = now()
    WHERE t.room_id = p_room RETURNING * INTO m;
  END IF;

  both_ready := m.p1_rematch AND m.p2_rematch;
  IF both_ready THEN
    RETURN public.init_h2h_trivia_match(p_room);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'room_id', p_room,
    'p1_rematch', m.p1_rematch,
    'p2_rematch', m.p2_rematch,
    'started', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.h2h_trivia_rematch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.h2h_trivia_rematch(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.h2h_trivia_forfeit(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := h2h_trivia_forfeit.room_id;
  m public.h2h_trivia_matches%ROWTYPE;
  me_num smallint;
  players jsonb;
  r public.rooms%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.rooms rr WHERE rr.id = p_room FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001'; END IF;

  SELECT * INTO m FROM public.h2h_trivia_matches t WHERE t.room_id = p_room FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MATCH_NOT_READY' USING ERRCODE = 'P0001'; END IF;
  IF m.phase = 'finished' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'user_id', rp.user_id, 'display_name', rp.display_name, 'player_number', rp.player_number
      ) ORDER BY rp.player_number), '[]'::jsonb)
    INTO players FROM public.room_players rp WHERE rp.room_id = p_room;
    me_num := CASE WHEN m.p1_user_id = uid THEN 1 ELSE 2 END;
    RETURN public._h2h_trivia_public_state(m, me_num, players, r.status, r.room_code);
  END IF;

  me_num := CASE WHEN m.p1_user_id = uid THEN 1 WHEN m.p2_user_id = uid THEN 2 ELSE NULL END;
  IF me_num IS NULL THEN RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001'; END IF;

  UPDATE public.h2h_trivia_matches t
  SET forfeit_player = me_num, updated_at = now()
  WHERE t.room_id = p_room
  RETURNING * INTO m;

  m := public._h2h_trivia_finish(m);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id', rp.user_id, 'display_name', rp.display_name, 'player_number', rp.player_number
    ) ORDER BY rp.player_number), '[]'::jsonb)
  INTO players FROM public.room_players rp WHERE rp.room_id = p_room;

  RETURN public._h2h_trivia_public_state(m, me_num, players, 'finished', r.room_code);
END;
$$;

REVOKE ALL ON FUNCTION public.h2h_trivia_forfeit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.h2h_trivia_forfeit(uuid) TO authenticated;

COMMIT;
