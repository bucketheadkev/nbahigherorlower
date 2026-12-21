-- 1V1 simultaneous drafting: both players act in shared rounds (1–5).
-- Each player spins/picks independently; the round advances when both are ready.
-- Double Draft sets that player's round quota to 2. Replaces alternating turn_player gating.
-- Only applies to rooms with turn_seconds > 0 (friend/ranked v2).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Columns (per-player round state)
-- ---------------------------------------------------------------------------

ALTER TABLE public.h2h_matches
  ADD COLUMN IF NOT EXISTS draft_round integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS p1_phase text,
  ADD COLUMN IF NOT EXISTS p2_phase text,
  ADD COLUMN IF NOT EXISTS p1_spin jsonb,
  ADD COLUMN IF NOT EXISTS p2_spin jsonb,
  ADD COLUMN IF NOT EXISTS p1_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS p2_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS p1_rerolls integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS p2_rerolls integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS p1_quota integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS p2_quota integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS p1_round_locks integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS p2_round_locks integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE public.h2h_matches
    DROP CONSTRAINT IF EXISTS h2h_matches_p1_phase_check;
  ALTER TABLE public.h2h_matches
    ADD CONSTRAINT h2h_matches_p1_phase_check
    CHECK (p1_phase IS NULL OR p1_phase IN ('spin', 'pick', 'ready', 'done'));
  ALTER TABLE public.h2h_matches
    DROP CONSTRAINT IF EXISTS h2h_matches_p2_phase_check;
  ALTER TABLE public.h2h_matches
    ADD CONSTRAINT h2h_matches_p2_phase_check
    CHECK (p2_phase IS NULL OR p2_phase IN ('spin', 'pick', 'ready', 'done'));
  ALTER TABLE public.h2h_matches
    DROP CONSTRAINT IF EXISTS h2h_matches_quota_check;
  ALTER TABLE public.h2h_matches
    ADD CONSTRAINT h2h_matches_quota_check
    CHECK (p1_quota BETWEEN 1 AND 2 AND p2_quota BETWEEN 1 AND 2);
END $$;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._h2h_v2_player_pick_count(p_room uuid, p_num integer)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT count(*)::integer FROM public.h2h_picks pk
  WHERE pk.room_id = p_room AND pk.player_number = p_num;
$$;

CREATE OR REPLACE FUNCTION public._h2h_v2_open_seats(p_room uuid, p_num integer)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT greatest(0, 5 - public._h2h_v2_player_pick_count(p_room, p_num));
$$;

-- Advance the shared draft round when both players are ready (or finished).
CREATE OR REPLACE FUNCTION public._h2h_v2_maybe_advance_round(p_room uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r public.rooms%ROWTYPE;
  m public.h2h_matches%ROWTYPE;
  c1 integer;
  c2 integer;
  ready1 boolean;
  ready2 boolean;
  open1 integer;
  open2 integer;
BEGIN
  SELECT * INTO r FROM public.rooms WHERE id = p_room;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RETURN;
  END IF;

  SELECT * INTO m FROM public.h2h_matches WHERE room_id = p_room FOR UPDATE;
  IF NOT FOUND OR m.phase IS DISTINCT FROM 'selecting' THEN
    RETURN;
  END IF;

  c1 := public._h2h_v2_player_pick_count(p_room, 1);
  c2 := public._h2h_v2_player_pick_count(p_room, 2);
  open1 := greatest(0, 5 - c1);
  open2 := greatest(0, 5 - c2);

  -- Lineup complete players are always ready for subsequent rounds.
  ready1 := (c1 >= 5) OR (m.p1_phase = 'ready') OR (m.p1_round_locks >= m.p1_quota AND m.p1_phase IN ('pick', 'ready'));
  ready2 := (c2 >= 5) OR (m.p2_phase = 'ready') OR (m.p2_round_locks >= m.p2_quota AND m.p2_phase IN ('pick', 'ready'));

  IF c1 >= 5 AND c2 >= 5 THEN
    -- lock_h2h_pick finish path owns phase=finished; just stamp done phases.
    UPDATE public.h2h_matches
    SET p1_phase = 'done', p2_phase = 'done',
        turn_phase = 'done', turn_deadline = NULL, updated_at = now()
    WHERE room_id = p_room AND phase = 'selecting';
    RETURN;
  END IF;

  IF NOT (ready1 AND ready2) THEN
    RETURN;
  END IF;

  -- Both ready: start the next shared round (unless someone still needs seats).
  IF open1 = 0 AND open2 = 0 THEN
    RETURN;
  END IF;

  UPDATE public.h2h_matches mm
  SET
    draft_round = least(5, coalesce(mm.draft_round, 1) + 1),
    turn_seq = mm.turn_seq + 1,
    p1_phase = CASE WHEN c1 >= 5 THEN 'ready' ELSE 'spin' END,
    p2_phase = CASE WHEN c2 >= 5 THEN 'ready' ELSE 'spin' END,
    p1_spin = CASE WHEN c1 >= 5 THEN mm.p1_spin ELSE NULL END,
    p2_spin = CASE WHEN c2 >= 5 THEN mm.p2_spin ELSE NULL END,
    p1_deadline = CASE
      WHEN c1 >= 5 THEN NULL
      ELSE now() + make_interval(secs => r.spin_seconds)
    END,
    p2_deadline = CASE
      WHEN c2 >= 5 THEN NULL
      ELSE now() + make_interval(secs => r.spin_seconds)
    END,
    p1_rerolls = 0,
    p2_rerolls = 0,
    p1_quota = 1,
    p2_quota = 1,
    p1_round_locks = 0,
    p2_round_locks = 0,
    -- Legacy mirrors (HUD / reclaim compatibility)
    turn_player = NULL,
    turn_phase = 'spin',
    turn_spin = NULL,
    turn_rerolls = 0,
    turn_deadline = now() + make_interval(secs => r.spin_seconds),
    updated_at = now()
  WHERE mm.room_id = p_room AND mm.phase = 'selecting';
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Match begin / rematch: init simultaneous fields
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._h2h_v2_match_biu()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r public.rooms%ROWTYPE;
  ref_base text;
  p1_sum bigint;
  p2_sum bigint;
  winner_uid uuid;
  spin_deadline timestamptz;
BEGIN
  SELECT * INTO r FROM public.rooms WHERE id = NEW.room_id;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  -- Begin: first insert, or a rematch reset (finished -> selecting).
  IF TG_OP = 'INSERT' OR (OLD.phase = 'finished' AND NEW.phase = 'selecting') THEN
    IF (SELECT count(*) FROM public.room_players rp
        WHERE rp.room_id = NEW.room_id AND rp.user_id IN (NEW.p1_user_id, NEW.p2_user_id)) < 2 THEN
      RAISE EXCEPTION 'OPPONENT_LEFT' USING ERRCODE = 'P0001';
    END IF;
    NEW.match_seq := CASE WHEN TG_OP = 'UPDATE' THEN coalesce(OLD.match_seq, 0) ELSE 0 END + 1;
    spin_deadline := now() + make_interval(secs => r.spin_seconds + 6);
    NEW.draft_round := 1;
    NEW.p1_phase := 'spin';
    NEW.p2_phase := 'spin';
    NEW.p1_spin := NULL;
    NEW.p2_spin := NULL;
    NEW.p1_deadline := spin_deadline;
    NEW.p2_deadline := spin_deadline;
    NEW.p1_rerolls := 0;
    NEW.p2_rerolls := 0;
    NEW.p1_quota := 1;
    NEW.p2_quota := 1;
    NEW.p1_round_locks := 0;
    NEW.p2_round_locks := 0;
    -- Legacy mirrors kept for reclaim / older clients
    NEW.turn_player := NULL;
    NEW.turn_phase := 'spin';
    NEW.turn_deadline := spin_deadline;
    NEW.turn_spin := NULL;
    NEW.turn_seq := 0;
    NEW.turn_rerolls := 0;
    NEW.forfeit_player := NULL;
    NEW.winner_player := NULL;
    NEW.settled_at := NULL;
    IF r.entry_fee > 0 THEN
      ref_base := format('h2h:%s:%s', NEW.room_id, NEW.match_seq);
      PERFORM public.coin_post(NEW.p1_user_id, -r.entry_fee, 'h2h_entry', ref_base || ':entry',
        jsonb_build_object('room_id', NEW.room_id, 'match_seq', NEW.match_seq, 'kind', r.match_kind));
      PERFORM public.coin_post(NEW.p2_user_id, -r.entry_fee, 'h2h_entry', ref_base || ':entry',
        jsonb_build_object('room_id', NEW.room_id, 'match_seq', NEW.match_seq, 'kind', r.match_kind));
      NEW.pot_status := 'held';
      NEW.pot_amount := r.entry_fee * 2;
    ELSE
      NEW.pot_status := 'none';
      NEW.pot_amount := 0;
    END IF;
    RETURN NEW;
  END IF;

  -- Settle: entering finished.
  IF TG_OP = 'UPDATE' AND NEW.phase = 'finished' AND OLD.phase IS DISTINCT FROM 'finished' THEN
    IF NEW.winner_player IS NULL THEN
      IF NEW.forfeit_player IN (1, 2) THEN
        NEW.winner_player := 3 - NEW.forfeit_player;
      ELSE
        SELECT
          coalesce(sum(pk.raw_value) FILTER (WHERE pk.player_number = 1), 0),
          coalesce(sum(pk.raw_value) FILTER (WHERE pk.player_number = 2), 0)
        INTO p1_sum, p2_sum
        FROM public.h2h_picks pk
        WHERE pk.room_id = NEW.room_id;
        NEW.winner_player := CASE WHEN p1_sum > p2_sum THEN 1 WHEN p2_sum > p1_sum THEN 2 ELSE 0 END;
      END IF;
    END IF;
    NEW.turn_phase := 'done';
    NEW.turn_deadline := NULL;
    NEW.p1_phase := 'done';
    NEW.p2_phase := 'done';
    NEW.p1_deadline := NULL;
    NEW.p2_deadline := NULL;

    IF NEW.pot_status = 'held' AND NEW.pot_amount > 0 THEN
      ref_base := format('h2h:%s:%s', NEW.room_id, NEW.match_seq);
      IF NEW.winner_player IN (1, 2) THEN
        winner_uid := CASE WHEN NEW.winner_player = 1 THEN NEW.p1_user_id ELSE NEW.p2_user_id END;
        PERFORM public.coin_post(winner_uid, NEW.pot_amount, 'h2h_payout', ref_base || ':payout',
          jsonb_build_object('room_id', NEW.room_id, 'match_seq', NEW.match_seq));
        NEW.pot_status := 'paid';
      ELSE
        PERFORM public.coin_post(NEW.p1_user_id, NEW.pot_amount / 2, 'h2h_refund', ref_base || ':refund',
          jsonb_build_object('room_id', NEW.room_id, 'match_seq', NEW.match_seq));
        PERFORM public.coin_post(NEW.p2_user_id, NEW.pot_amount / 2, 'h2h_refund', ref_base || ':refund',
          jsonb_build_object('room_id', NEW.room_id, 'match_seq', NEW.match_seq));
        NEW.pot_status := 'refunded';
      END IF;
      NEW.settled_at := now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Pick triggers — simultaneous (no turn_player gate)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._h2h_v2_pick_biu()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r public.rooms%ROWTYPE;
  m public.h2h_matches%ROWTYPE;
  pid text;
  v bigint;
  spin jsonb;
  spin_era text;
  my_phase text;
  my_quota integer;
  my_locks integer;
  my_deadline timestamptz;
  mine integer;
BEGIN
  SELECT * INTO r FROM public.rooms WHERE id = NEW.room_id;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  pid := coalesce(NEW.selection->>'playerId', '');
  v := public._h2h_v2_seat_value(pid, NEW.player_position);
  IF v IS NULL THEN
    RAISE EXCEPTION 'UNKNOWN_PLAYER' USING ERRCODE = 'P0001';
  END IF;
  NEW.raw_value := v;
  NEW.selection := jsonb_set(NEW.selection, '{dollarValue}', to_jsonb(v), true);
  -- Strip client swap marker after BIU reads it in AI (kept through INSERT).

  IF EXISTS (
    SELECT 1 FROM public.h2h_picks pk
    WHERE pk.room_id = NEW.room_id
      AND pk.user_id = NEW.user_id
      AND pk.id IS DISTINCT FROM NEW.id
      AND pk.selection->>'playerId' = pid
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_PLAYER' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT * INTO m FROM public.h2h_matches WHERE room_id = NEW.room_id FOR UPDATE;
    IF NOT FOUND OR m.phase IS DISTINCT FROM 'selecting' THEN
      RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
    END IF;

    IF NEW.player_number = 1 THEN
      my_phase := m.p1_phase; spin := m.p1_spin; my_quota := m.p1_quota;
      my_locks := m.p1_round_locks; my_deadline := m.p1_deadline;
    ELSE
      my_phase := m.p2_phase; spin := m.p2_spin; my_quota := m.p2_quota;
      my_locks := m.p2_round_locks; my_deadline := m.p2_deadline;
    END IF;

    -- Back-compat: older in-flight matches before this migration.
    IF my_phase IS NULL THEN
      my_phase := m.turn_phase;
      spin := m.turn_spin;
      my_quota := 1;
      my_locks := 0;
      my_deadline := m.turn_deadline;
      IF m.turn_player IS DISTINCT FROM NEW.player_number THEN
        RAISE EXCEPTION 'NOT_YOUR_TURN' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    IF my_phase IS DISTINCT FROM 'pick' THEN
      RAISE EXCEPTION 'NOT_YOUR_TURN' USING ERRCODE = 'P0001';
    END IF;
    IF my_locks >= greatest(1, coalesce(my_quota, 1)) THEN
      RAISE EXCEPTION 'ROUND_COMPLETE' USING ERRCODE = 'P0001';
    END IF;
    IF my_deadline IS NOT NULL AND now() > my_deadline + interval '10 seconds' THEN
      RAISE EXCEPTION 'TURN_EXPIRED' USING ERRCODE = 'P0001';
    END IF;

    mine := public._h2h_v2_player_pick_count(NEW.room_id, NEW.player_number);
    IF mine >= 5 THEN
      RAISE EXCEPTION 'LINEUP_FULL' USING ERRCODE = 'P0001';
    END IF;

    spin_era := spin->>'era';
    IF spin_era IS NOT NULL AND pid LIKE 'hist\_%' AND split_part(pid, '_', 2) IS DISTINCT FROM spin_era THEN
      RAISE EXCEPTION 'PICK_NOT_FROM_SPIN' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public._h2h_v2_pick_ai()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r public.rooms%ROWTYPE;
  m public.h2h_matches%ROWTYPE;
  mine integer;
  theirs integer;
  quota integer;
  locks integer;
  done_round boolean;
BEGIN
  SELECT * INTO r FROM public.rooms WHERE id = NEW.room_id;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  SELECT * INTO m FROM public.h2h_matches WHERE room_id = NEW.room_id FOR UPDATE;
  IF NOT FOUND OR m.phase IS DISTINCT FROM 'selecting' THEN
    RETURN NULL;
  END IF;

  -- Skip round accounting when simultaneous columns were never initialized (shouldn't happen).
  IF m.p1_phase IS NULL AND m.p2_phase IS NULL THEN
    -- Legacy alternating handoff for in-flight matches mid-migration.
    SELECT
      count(*) FILTER (WHERE pk.player_number = NEW.player_number),
      count(*) FILTER (WHERE pk.player_number <> NEW.player_number)
    INTO mine, theirs
    FROM public.h2h_picks pk
    WHERE pk.room_id = NEW.room_id;
    IF mine >= 5 AND theirs >= 5 THEN
      RETURN NULL;
    END IF;
    UPDATE public.h2h_matches mm
    SET
      turn_player = CASE WHEN theirs < 5 THEN 3 - NEW.player_number ELSE NEW.player_number END,
      turn_phase = 'spin',
      turn_deadline = now() + make_interval(secs => r.spin_seconds),
      turn_spin = NULL,
      turn_seq = mm.turn_seq + 1,
      turn_rerolls = 0,
      updated_at = now()
    WHERE mm.room_id = NEW.room_id AND mm.phase = 'selecting';
    RETURN NULL;
  END IF;

  -- Player Swap (clear+lock) must not consume this round's seat quota.
  IF coalesce((NEW.selection->>'h2h_swap')::boolean, false) THEN
    UPDATE public.h2h_picks
    SET selection = selection - 'h2h_swap'
    WHERE id = NEW.id;
    RETURN NULL;
  END IF;

  IF NEW.player_number = 1 THEN
    locks := m.p1_round_locks + 1;
    quota := greatest(1, m.p1_quota);
    UPDATE public.h2h_matches
    SET p1_round_locks = locks, updated_at = now()
    WHERE room_id = NEW.room_id;
  ELSE
    locks := m.p2_round_locks + 1;
    quota := greatest(1, m.p2_quota);
    UPDATE public.h2h_matches
    SET p2_round_locks = locks, updated_at = now()
    WHERE room_id = NEW.room_id;
  END IF;

  mine := public._h2h_v2_player_pick_count(NEW.room_id, NEW.player_number);
  done_round := locks >= quota OR mine >= 5;

  IF done_round THEN
    IF NEW.player_number = 1 THEN
      UPDATE public.h2h_matches
      SET p1_phase = 'ready', p1_spin = NULL, updated_at = now()
      WHERE room_id = NEW.room_id;
    ELSE
      UPDATE public.h2h_matches
      SET p2_phase = 'ready', p2_spin = NULL, updated_at = now()
      WHERE room_id = NEW.room_id;
    END IF;
  END IF;

  PERFORM public._h2h_v2_maybe_advance_round(NEW.room_id);
  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Spin / double-draft / timeout / state RPCs
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.h2h_v2_spun(room_id uuid, spin jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := h2h_v2_spun.room_id;
  r public.rooms%ROWTYPE;
  m public.h2h_matches%ROWTYPE;
  me public.room_players%ROWTYPE;
  clean jsonb;
  my_phase text;
  my_rerolls integer;
BEGIN
  SELECT * INTO r FROM public.rooms rr WHERE rr.id = p_room;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO me FROM public.room_players rp WHERE rp.room_id = p_room AND rp.user_id = uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO m FROM public.h2h_matches mm WHERE mm.room_id = p_room FOR UPDATE;
  IF NOT FOUND OR m.phase IS DISTINCT FROM 'selecting' THEN
    RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
  END IF;

  clean := jsonb_build_object(
    'teamId', left(coalesce(spin->>'teamId', ''), 12),
    'teamName', left(coalesce(spin->>'teamName', ''), 48),
    'era', left(coalesce(spin->>'era', ''), 8)
  );

  IF me.player_number = 1 THEN
    my_phase := coalesce(m.p1_phase, m.turn_phase);
    my_rerolls := coalesce(m.p1_rerolls, m.turn_rerolls);
  ELSE
    my_phase := coalesce(m.p2_phase, m.turn_phase);
    my_rerolls := coalesce(m.p2_rerolls, m.turn_rerolls);
  END IF;

  -- Legacy in-flight alternating match (no per-player phases yet).
  IF m.p1_phase IS NULL AND m.p2_phase IS NULL THEN
    IF m.turn_player IS DISTINCT FROM me.player_number THEN
      RAISE EXCEPTION 'NOT_YOUR_TURN' USING ERRCODE = 'P0001';
    END IF;
    IF m.turn_phase = 'spin' THEN
      UPDATE public.h2h_matches mm
      SET turn_phase = 'pick', turn_spin = clean,
          turn_deadline = now() + make_interval(secs => r.turn_seconds), updated_at = now()
      WHERE mm.room_id = p_room;
    ELSIF m.turn_phase = 'pick' THEN
      IF m.turn_rerolls >= 4 THEN
        RAISE EXCEPTION 'REROLL_LIMIT' USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.h2h_matches mm
      SET turn_spin = clean, turn_rerolls = mm.turn_rerolls + 1,
          turn_deadline = greatest(mm.turn_deadline, now() + interval '10 seconds'), updated_at = now()
      WHERE mm.room_id = p_room;
    ELSE
      RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF public._h2h_v2_player_pick_count(p_room, me.player_number) >= 5 THEN
    RAISE EXCEPTION 'LINEUP_FULL' USING ERRCODE = 'P0001';
  END IF;

  IF my_phase = 'spin' THEN
    IF me.player_number = 1 THEN
      UPDATE public.h2h_matches mm
      SET p1_phase = 'pick', p1_spin = clean,
          p1_deadline = now() + make_interval(secs => r.turn_seconds),
          turn_phase = 'pick', turn_spin = clean,
          turn_deadline = now() + make_interval(secs => r.turn_seconds),
          updated_at = now()
      WHERE mm.room_id = p_room;
    ELSE
      UPDATE public.h2h_matches mm
      SET p2_phase = 'pick', p2_spin = clean,
          p2_deadline = now() + make_interval(secs => r.turn_seconds),
          turn_phase = 'pick', turn_spin = clean,
          turn_deadline = now() + make_interval(secs => r.turn_seconds),
          updated_at = now()
      WHERE mm.room_id = p_room;
    END IF;
  ELSIF my_phase = 'pick' THEN
    IF my_rerolls >= 4 THEN
      RAISE EXCEPTION 'REROLL_LIMIT' USING ERRCODE = 'P0001';
    END IF;
    IF me.player_number = 1 THEN
      UPDATE public.h2h_matches mm
      SET p1_spin = clean, p1_rerolls = mm.p1_rerolls + 1,
          p1_deadline = greatest(mm.p1_deadline, now() + interval '10 seconds'),
          turn_spin = clean, turn_rerolls = mm.p1_rerolls + 1,
          turn_deadline = greatest(mm.p1_deadline, now() + interval '10 seconds'),
          updated_at = now()
      WHERE mm.room_id = p_room;
    ELSE
      UPDATE public.h2h_matches mm
      SET p2_spin = clean, p2_rerolls = mm.p2_rerolls + 1,
          p2_deadline = greatest(mm.p2_deadline, now() + interval '10 seconds'),
          turn_spin = clean, turn_rerolls = mm.p2_rerolls + 1,
          turn_deadline = greatest(mm.p2_deadline, now() + interval '10 seconds'),
          updated_at = now()
      WHERE mm.room_id = p_room;
    END IF;
  ELSE
    RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Activate Double Draft for this round (quota=2). Idempotent; never double-charges server-side.
CREATE OR REPLACE FUNCTION public.h2h_v2_set_double_draft(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := h2h_v2_set_double_draft.room_id;
  r public.rooms%ROWTYPE;
  m public.h2h_matches%ROWTYPE;
  me public.room_players%ROWTYPE;
  open_seats integer;
  my_phase text;
  my_quota integer;
  my_locks integer;
BEGIN
  SELECT * INTO r FROM public.rooms rr WHERE rr.id = p_room;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO me FROM public.room_players rp WHERE rp.room_id = p_room AND rp.user_id = uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO m FROM public.h2h_matches mm WHERE mm.room_id = p_room FOR UPDATE;
  IF NOT FOUND OR m.phase IS DISTINCT FROM 'selecting' THEN
    RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
  END IF;

  open_seats := public._h2h_v2_open_seats(p_room, me.player_number);
  IF open_seats < 2 THEN
    RAISE EXCEPTION 'DOUBLE_DRAFT_BLOCKED' USING ERRCODE = 'P0001';
  END IF;

  IF me.player_number = 1 THEN
    my_phase := coalesce(m.p1_phase, 'spin');
    my_quota := m.p1_quota;
    my_locks := m.p1_round_locks;
  ELSE
    my_phase := coalesce(m.p2_phase, 'spin');
    my_quota := m.p2_quota;
    my_locks := m.p2_round_locks;
  END IF;

  IF my_phase NOT IN ('spin', 'pick') THEN
    RAISE EXCEPTION 'WRONG_PHASE' USING ERRCODE = 'P0001';
  END IF;
  IF my_locks > 0 THEN
    RAISE EXCEPTION 'DOUBLE_DRAFT_TOO_LATE' USING ERRCODE = 'P0001';
  END IF;
  IF my_quota >= 2 THEN
    RETURN jsonb_build_object('ok', true, 'quota', 2, 'already', true);
  END IF;

  IF me.player_number = 1 THEN
    UPDATE public.h2h_matches SET p1_quota = 2, updated_at = now() WHERE room_id = p_room;
  ELSE
    UPDATE public.h2h_matches SET p2_quota = 2, updated_at = now() WHERE room_id = p_room;
  END IF;

  RETURN jsonb_build_object('ok', true, 'quota', 2, 'already', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.h2h_v2_claim_timeout(room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  p_room uuid := h2h_v2_claim_timeout.room_id;
  m public.h2h_matches%ROWTYPE;
  me_num smallint;
  late_player smallint;
  d1 timestamptz;
  d2 timestamptz;
BEGIN
  IF NOT public.is_room_member(p_room) THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO m FROM public.h2h_matches mm WHERE mm.room_id = p_room FOR UPDATE;
  IF NOT FOUND OR m.phase IS DISTINCT FROM 'selecting' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_active');
  END IF;

  SELECT rp.player_number INTO me_num
  FROM public.room_players rp WHERE rp.room_id = p_room AND rp.user_id = uid;

  d1 := coalesce(m.p1_deadline, m.turn_deadline);
  d2 := coalesce(m.p2_deadline, m.turn_deadline);

  -- Prefer forfeiting the opponent who is overdue while still drafting.
  late_player := NULL;
  IF m.p1_phase IS NOT NULL THEN
    IF me_num = 2
       AND m.p1_phase IN ('spin', 'pick')
       AND d1 IS NOT NULL
       AND now() >= d1 + interval '15 seconds'
       AND public._h2h_v2_player_pick_count(p_room, 1) < 5 THEN
      late_player := 1;
    ELSIF me_num = 1
       AND m.p2_phase IN ('spin', 'pick')
       AND d2 IS NOT NULL
       AND now() >= d2 + interval '15 seconds'
       AND public._h2h_v2_player_pick_count(p_room, 2) < 5 THEN
      late_player := 2;
    END IF;
  ELSE
    -- Legacy alternating timeout
    IF m.turn_deadline IS NULL OR now() < m.turn_deadline + interval '15 seconds' THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'not_expired');
    END IF;
    late_player := m.turn_player;
  END IF;

  IF late_player IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_expired');
  END IF;

  UPDATE public.h2h_matches mm
  SET forfeit_player = late_player, phase = 'finished', updated_at = now()
  WHERE mm.room_id = p_room;
  UPDATE public.rooms rr SET status = 'finished' WHERE rr.id = p_room AND rr.status = 'playing';

  RETURN jsonb_build_object('ok', true, 'forfeit_player', late_player);
END;
$$;

CREATE OR REPLACE FUNCTION public.h2h_v2_state(room_id uuid)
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
  p_room uuid := h2h_v2_state.room_id;
  r public.rooms%ROWTYPE;
  m public.h2h_matches%ROWTYPE;
  me_num smallint;
  opp_num smallint;
  opp_picks jsonb;
  players jsonb;
  my_phase text;
  opp_phase text;
  my_spin jsonb;
  opp_spin jsonb;
  my_deadline timestamptz;
  my_rerolls integer;
  my_quota integer;
  my_locks integer;
  opp_quota integer;
  opp_locks integer;
BEGIN
  SELECT * INTO r FROM public.rooms rr WHERE rr.id = p_room;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE = 'P0001';
  END IF;
  SELECT rp.player_number INTO me_num FROM public.room_players rp WHERE rp.room_id = p_room AND rp.user_id = uid;
  IF me_num IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.h2h_matches mm WHERE mm.room_id = p_room AND (mm.p1_user_id = uid OR mm.p2_user_id = uid)
  ) THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO m FROM public.h2h_matches mm WHERE mm.room_id = p_room;
  IF me_num IS NULL AND FOUND THEN
    me_num := CASE WHEN m.p1_user_id = uid THEN 1 ELSE 2 END;
  END IF;
  opp_num := 3 - me_num;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id', rp.user_id, 'display_name', rp.display_name, 'player_number', rp.player_number
    ) ORDER BY rp.player_number), '[]'::jsonb)
  INTO players
  FROM public.room_players rp WHERE rp.room_id = p_room;

  IF coalesce(r.turn_seconds, 0) > 0 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'position', pk.player_position, 'selection', pk.selection, 'raw_value', pk.raw_value,
        'locked_at', pk.locked_at
      ) ORDER BY pk.locked_at), '[]'::jsonb)
    INTO opp_picks
    FROM public.h2h_picks pk
    WHERE pk.room_id = p_room AND pk.player_number IS DISTINCT FROM me_num;
  ELSE
    opp_picks := '[]'::jsonb;
  END IF;

  IF me_num = 1 THEN
    my_phase := coalesce(m.p1_phase, m.turn_phase);
    opp_phase := coalesce(m.p2_phase, CASE WHEN m.turn_player = 2 THEN m.turn_phase ELSE 'ready' END);
    my_spin := coalesce(m.p1_spin, CASE WHEN m.turn_player = 1 THEN m.turn_spin ELSE NULL END);
    opp_spin := coalesce(m.p2_spin, CASE WHEN m.turn_player = 2 THEN m.turn_spin ELSE NULL END);
    my_deadline := coalesce(m.p1_deadline, m.turn_deadline);
    my_rerolls := coalesce(m.p1_rerolls, m.turn_rerolls);
    my_quota := coalesce(m.p1_quota, 1);
    my_locks := coalesce(m.p1_round_locks, 0);
    opp_quota := coalesce(m.p2_quota, 1);
    opp_locks := coalesce(m.p2_round_locks, 0);
  ELSE
    my_phase := coalesce(m.p2_phase, m.turn_phase);
    opp_phase := coalesce(m.p1_phase, CASE WHEN m.turn_player = 1 THEN m.turn_phase ELSE 'ready' END);
    my_spin := coalesce(m.p2_spin, CASE WHEN m.turn_player = 2 THEN m.turn_spin ELSE NULL END);
    opp_spin := coalesce(m.p1_spin, CASE WHEN m.turn_player = 1 THEN m.turn_spin ELSE NULL END);
    my_deadline := coalesce(m.p2_deadline, m.turn_deadline);
    my_rerolls := coalesce(m.p2_rerolls, m.turn_rerolls);
    my_quota := coalesce(m.p2_quota, 1);
    my_locks := coalesce(m.p2_round_locks, 0);
    opp_quota := coalesce(m.p1_quota, 1);
    opp_locks := coalesce(m.p1_round_locks, 0);
  END IF;

  RETURN jsonb_build_object(
    'room_id', r.id,
    'room_code', r.room_code,
    'room_status', r.status,
    'match_kind', r.match_kind,
    'entry_fee', r.entry_fee,
    'turn_seconds', r.turn_seconds,
    'spin_seconds', r.spin_seconds,
    'host_user_id', r.host_user_id,
    'players', players,
    'my_player_number', me_num,
    'has_match', m.room_id IS NOT NULL,
    'phase', m.phase,
    'match_seq', m.match_seq,
    'draft_round', coalesce(m.draft_round, greatest(1, m.turn_seq + 1)),
    'simultaneous', (m.p1_phase IS NOT NULL OR m.p2_phase IS NOT NULL),
    'my_phase', my_phase,
    'opponent_phase', opp_phase,
    'my_spin', my_spin,
    'opponent_spin', opp_spin,
    'my_deadline', my_deadline,
    'my_rerolls', my_rerolls,
    'my_quota', my_quota,
    'my_round_locks', my_locks,
    'opponent_quota', opp_quota,
    'opponent_round_locks', opp_locks,
    -- Legacy mirrors
    'turn_player', m.turn_player,
    'turn_phase', my_phase,
    'turn_deadline', my_deadline,
    'turn_spin', my_spin,
    'turn_seq', m.turn_seq,
    'forfeit_player', m.forfeit_player,
    'winner_player', m.winner_player,
    'pot_status', m.pot_status,
    'pot_amount', m.pot_amount,
    'opponent_picks', opp_picks,
    'server_now', now()
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public._h2h_v2_player_pick_count(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_open_seats(uuid, integer) FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public._h2h_v2_player_pick_count(uuid, smallint);
DROP FUNCTION IF EXISTS public._h2h_v2_open_seats(uuid, smallint);
REVOKE ALL ON FUNCTION public._h2h_v2_maybe_advance_round(uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.h2h_v2_set_double_draft(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.h2h_v2_set_double_draft(uuid) TO authenticated;

GRANT EXECUTE ON FUNCTION public.h2h_v2_spun(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_claim_timeout(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_state(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
