-- 1V1 v2: real-player matchmaking queue, alternating timed turns, optional coin entry
-- (escrow + winner-takes-pot), forfeits on leave / timeout, and server-priced picks.
--
-- Backward compatible: every rule below only applies to rooms created through the v2 RPCs
-- (rooms.turn_seconds > 0). Legacy rooms from released clients keep the old behaviour.
-- Coins are virtual only; there is no cash-out.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.rooms
  ADD COLUMN IF NOT EXISTS match_kind text NOT NULL DEFAULT 'legacy'
    CHECK (match_kind IN ('legacy', 'friend', 'ranked')),
  ADD COLUMN IF NOT EXISTS entry_fee bigint NOT NULL DEFAULT 0
    CHECK (entry_fee IN (0, 250, 500, 1000)),
  ADD COLUMN IF NOT EXISTS turn_seconds integer NOT NULL DEFAULT 0
    CHECK (turn_seconds BETWEEN 0 AND 120),
  ADD COLUMN IF NOT EXISTS spin_seconds integer NOT NULL DEFAULT 0
    CHECK (spin_seconds BETWEEN 0 AND 60);

ALTER TABLE public.h2h_matches
  ADD COLUMN IF NOT EXISTS match_seq integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS turn_player smallint,
  ADD COLUMN IF NOT EXISTS turn_phase text,
  ADD COLUMN IF NOT EXISTS turn_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS turn_spin jsonb,
  ADD COLUMN IF NOT EXISTS turn_seq integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS turn_rerolls integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS forfeit_player smallint,
  ADD COLUMN IF NOT EXISTS winner_player smallint,
  ADD COLUMN IF NOT EXISTS pot_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS pot_amount bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS settled_at timestamptz;

-- Ledger kinds: keep whatever this project already allows, add the three 1V1 kinds.
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'coin_ledger_kind_check';

  SELECT coalesce(array_agg(DISTINCT m[1]), ARRAY[]::text[]) INTO vals
  FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m;

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM unnest(vals || ARRAY['h2h_entry', 'h2h_payout', 'h2h_refund']) AS v;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ---------------------------------------------------------------------------
-- 2. Matchmaking queue (RPC access only)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.h2h_queue (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  display_name text NOT NULL,
  entry_fee bigint NOT NULL DEFAULT 0 CHECK (entry_fee IN (0, 250, 500, 1000)),
  created_at timestamptz NOT NULL DEFAULT now(),
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  matched_room uuid REFERENCES public.rooms (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS h2h_queue_open_idx
  ON public.h2h_queue (entry_fee, created_at)
  WHERE matched_room IS NULL;

ALTER TABLE public.h2h_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.h2h_queue FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Internal helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._h2h_v2_coin_balance(p_user uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT coalesce((SELECT ca.balance FROM public.coin_accounts ca WHERE ca.user_id = p_user), 0)::bigint;
$$;

CREATE OR REPLACE FUNCTION public._h2h_v2_require_coins(p_user uuid, p_fee bigint)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF coalesce(p_fee, 0) <= 0 THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user AND coalesce(u.is_anonymous, false)) THEN
    RAISE EXCEPTION 'COINS_NEED_ACCOUNT' USING ERRCODE = 'P0001';
  END IF;
  IF public._h2h_v2_coin_balance(p_user) < p_fee THEN
    RAISE EXCEPTION 'insufficient_coins' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public._h2h_v2_seat_value(p_player_id text, p_position text)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE p_position
    WHEN 'PG' THEN v.value_pg
    WHEN 'SG' THEN v.value_sg
    WHEN 'SF' THEN v.value_sf
    WHEN 'PF' THEN v.value_pf
    WHEN 'C' THEN v.value_c
  END
  FROM public.classic_player_seat_values v
  WHERE v.player_id = p_player_id;
$$;

-- ---------------------------------------------------------------------------
-- 4. Match lifecycle trigger: begin (escrow + first turn) and settle (pot)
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
    NEW.turn_player := CASE WHEN NEW.match_seq % 2 = 1 THEN 1 ELSE 2 END;
    NEW.turn_phase := 'spin';
    -- Extra seconds on the opening turn cover the versus intro.
    NEW.turn_deadline := now() + make_interval(secs => r.spin_seconds + 6);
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

DROP TRIGGER IF EXISTS h2h_v2_match_biu ON public.h2h_matches;
CREATE TRIGGER h2h_v2_match_biu
  BEFORE INSERT OR UPDATE ON public.h2h_matches
  FOR EACH ROW EXECUTE FUNCTION public._h2h_v2_match_biu();

-- ---------------------------------------------------------------------------
-- 5. Pick triggers: server price, turn enforcement, turn advance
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
  spin_era text;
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
    IF m.turn_player IS DISTINCT FROM NEW.player_number OR m.turn_phase IS DISTINCT FROM 'pick' THEN
      RAISE EXCEPTION 'NOT_YOUR_TURN' USING ERRCODE = 'P0001';
    END IF;
    IF m.turn_deadline IS NOT NULL AND now() > m.turn_deadline + interval '10 seconds' THEN
      RAISE EXCEPTION 'TURN_EXPIRED' USING ERRCODE = 'P0001';
    END IF;
    -- The pick must come from the decade this player rolled.
    spin_era := m.turn_spin->>'era';
    IF spin_era IS NOT NULL AND pid LIKE 'hist\_%' AND split_part(pid, '_', 2) IS DISTINCT FROM spin_era THEN
      RAISE EXCEPTION 'PICK_NOT_FROM_SPIN' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS h2h_v2_pick_biu ON public.h2h_picks;
CREATE TRIGGER h2h_v2_pick_biu
  BEFORE INSERT OR UPDATE ON public.h2h_picks
  FOR EACH ROW EXECUTE FUNCTION public._h2h_v2_pick_biu();

CREATE OR REPLACE FUNCTION public._h2h_v2_pick_ai()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r public.rooms%ROWTYPE;
  mine integer;
  theirs integer;
  next_player smallint;
BEGIN
  SELECT * INTO r FROM public.rooms WHERE id = NEW.room_id;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  SELECT
    count(*) FILTER (WHERE pk.player_number = NEW.player_number),
    count(*) FILTER (WHERE pk.player_number <> NEW.player_number)
  INTO mine, theirs
  FROM public.h2h_picks pk
  WHERE pk.room_id = NEW.room_id;

  IF mine >= 5 AND theirs >= 5 THEN
    RETURN NULL;
  END IF;

  next_player := CASE WHEN theirs < 5 THEN 3 - NEW.player_number ELSE NEW.player_number END;

  UPDATE public.h2h_matches m
  SET
    turn_player = next_player,
    turn_phase = 'spin',
    turn_deadline = now() + make_interval(secs => r.spin_seconds),
    turn_spin = NULL,
    turn_seq = m.turn_seq + 1,
    turn_rerolls = 0,
    updated_at = now()
  WHERE m.room_id = NEW.room_id AND m.phase = 'selecting';

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS h2h_v2_pick_ai ON public.h2h_picks;
CREATE TRIGGER h2h_v2_pick_ai
  AFTER INSERT ON public.h2h_picks
  FOR EACH ROW EXECUTE FUNCTION public._h2h_v2_pick_ai();

-- ---------------------------------------------------------------------------
-- 6. Room membership triggers: coin gate on join, forfeit on leave
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._h2h_v2_player_bi()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  fee bigint;
BEGIN
  SELECT r.entry_fee INTO fee FROM public.rooms r WHERE r.id = NEW.room_id;
  PERFORM public._h2h_v2_require_coins(NEW.user_id, coalesce(fee, 0));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS h2h_v2_player_bi ON public.room_players;
CREATE TRIGGER h2h_v2_player_bi
  BEFORE INSERT ON public.room_players
  FOR EACH ROW EXECUTE FUNCTION public._h2h_v2_player_bi();

CREATE OR REPLACE FUNCTION public._h2h_v2_player_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r public.rooms%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.rooms WHERE id = OLD.room_id;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  UPDATE public.h2h_matches m
  SET forfeit_player = OLD.player_number, phase = 'finished', updated_at = now()
  WHERE m.room_id = OLD.room_id AND m.phase = 'selecting';

  IF FOUND THEN
    UPDATE public.rooms SET status = 'finished' WHERE id = OLD.room_id AND status = 'playing';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS h2h_v2_player_ad ON public.room_players;
CREATE TRIGGER h2h_v2_player_ad
  AFTER DELETE ON public.room_players
  FOR EACH ROW EXECUTE FUNCTION public._h2h_v2_player_ad();

-- ---------------------------------------------------------------------------
-- 7. Client RPCs
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.h2h_v2_create_room(display_name text, entry_fee bigint DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  fee bigint := coalesce(h2h_v2_create_room.entry_fee, 0);
  created jsonb;
BEGIN
  IF fee NOT IN (0, 250, 500, 1000) THEN
    RAISE EXCEPTION 'INVALID_ENTRY_FEE' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._h2h_v2_require_coins(uid, fee);

  -- Fee is stamped after create_room so the host row passes the join gate first.
  created := public.create_room(h2h_v2_create_room.display_name, 'classic');
  UPDATE public.rooms r
  SET match_kind = 'friend', entry_fee = fee, turn_seconds = 25, spin_seconds = 12
  WHERE r.id = (created->>'room_id')::uuid;

  RETURN created || jsonb_build_object('entry_fee', fee, 'match_kind', 'friend');
END;
$$;

CREATE OR REPLACE FUNCTION public.h2h_v2_find_match(display_name text, entry_fee bigint DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  uid uuid := public._mp_require_auth();
  nm text := public._mp_normalize_display_name(h2h_v2_find_match.display_name);
  fee bigint := coalesce(h2h_v2_find_match.entry_fee, 0);
  q public.h2h_queue%ROWTYPE;
  opp public.h2h_queue%ROWTYPE;
  new_room public.rooms%ROWTYPE;
  waiting integer;
BEGIN
  IF fee NOT IN (0, 250, 500, 1000) THEN
    RAISE EXCEPTION 'INVALID_ENTRY_FEE' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._h2h_v2_require_coins(uid, fee);
  PERFORM pg_advisory_xact_lock(hashtext('h2h_v2_queue'));

  SELECT * INTO q FROM public.h2h_queue hq WHERE hq.user_id = uid;
  IF FOUND AND q.matched_room IS NOT NULL THEN
    DELETE FROM public.h2h_queue hq WHERE hq.user_id = uid;
    SELECT * INTO new_room FROM public.rooms r WHERE r.id = q.matched_room;
    IF FOUND AND new_room.status = 'playing' THEN
      RETURN jsonb_build_object('status', 'matched', 'room_id', new_room.id, 'room_code', new_room.room_code,
        'entry_fee', new_room.entry_fee);
    END IF;
  END IF;

  DELETE FROM public.h2h_queue hq
  WHERE (hq.matched_room IS NULL AND hq.heartbeat_at < now() - interval '12 seconds')
     OR (hq.matched_room IS NOT NULL AND hq.heartbeat_at < now() - interval '5 minutes');

  SELECT * INTO opp
  FROM public.h2h_queue hq
  WHERE hq.user_id <> uid AND hq.matched_room IS NULL AND hq.entry_fee = fee
  ORDER BY hq.created_at
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    BEGIN
      INSERT INTO public.rooms (room_code, host_user_id, status, expires_at, game_mode,
        match_kind, entry_fee, turn_seconds, spin_seconds)
      VALUES (public._mp_generate_room_code(), opp.user_id, 'waiting', now() + interval '1 hour', 'classic',
        'ranked', fee, 25, 12)
      RETURNING * INTO new_room;

      INSERT INTO public.room_players (room_id, user_id, display_name, player_number, is_ready)
      VALUES (new_room.id, opp.user_id, opp.display_name, 1, true),
             (new_room.id, uid, nm, 2, true);

      UPDATE public.rooms r SET status = 'playing', started_at = now() WHERE r.id = new_room.id;
      PERFORM public.init_h2h_match(new_room.id);

      UPDATE public.h2h_queue hq SET matched_room = new_room.id, heartbeat_at = now() WHERE hq.user_id = opp.user_id;
      DELETE FROM public.h2h_queue hq WHERE hq.user_id = uid;

      RETURN jsonb_build_object('status', 'matched', 'room_id', new_room.id, 'room_code', new_room.room_code,
        'entry_fee', fee);
    EXCEPTION WHEN OTHERS THEN
      -- Opponent can no longer cover the entry (or vanished) — drop them and keep searching.
      DELETE FROM public.h2h_queue hq WHERE hq.user_id = opp.user_id;
    END;
  END IF;

  INSERT INTO public.h2h_queue AS hq (user_id, display_name, entry_fee)
  VALUES (uid, nm, fee)
  ON CONFLICT (user_id) DO UPDATE
  SET display_name = EXCLUDED.display_name,
      heartbeat_at = now(),
      matched_room = NULL,
      created_at = CASE WHEN hq.entry_fee IS DISTINCT FROM EXCLUDED.entry_fee OR hq.matched_room IS NOT NULL
        THEN now() ELSE hq.created_at END,
      entry_fee = EXCLUDED.entry_fee;

  SELECT count(*)::integer INTO waiting
  FROM public.h2h_queue hq
  WHERE hq.matched_room IS NULL AND hq.entry_fee = fee;

  SELECT * INTO q FROM public.h2h_queue hq WHERE hq.user_id = uid;
  RETURN jsonb_build_object('status', 'searching', 'since', q.created_at, 'in_queue', waiting,
    'server_now', now());
END;
$$;

CREATE OR REPLACE FUNCTION public.h2h_v2_cancel_queue()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  q public.h2h_queue%ROWTYPE;
  rm public.rooms%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('h2h_v2_queue'));
  DELETE FROM public.h2h_queue hq WHERE hq.user_id = uid RETURNING * INTO q;
  IF FOUND AND q.matched_room IS NOT NULL THEN
    SELECT * INTO rm FROM public.rooms r WHERE r.id = q.matched_room;
    IF FOUND AND rm.status = 'playing' THEN
      RETURN jsonb_build_object('status', 'matched', 'room_id', rm.id, 'room_code', rm.room_code,
        'entry_fee', rm.entry_fee);
    END IF;
  END IF;
  RETURN jsonb_build_object('status', 'cancelled');
END;
$$;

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
  IF m.turn_player IS DISTINCT FROM me.player_number THEN
    RAISE EXCEPTION 'NOT_YOUR_TURN' USING ERRCODE = 'P0001';
  END IF;

  clean := jsonb_build_object(
    'teamId', left(coalesce(spin->>'teamId', ''), 12),
    'teamName', left(coalesce(spin->>'teamName', ''), 48),
    'era', left(coalesce(spin->>'era', ''), 8)
  );

  IF m.turn_phase = 'spin' THEN
    UPDATE public.h2h_matches mm
    SET turn_phase = 'pick', turn_spin = clean,
        turn_deadline = now() + make_interval(secs => r.turn_seconds), updated_at = now()
    WHERE mm.room_id = p_room;
  ELSIF m.turn_phase = 'pick' THEN
    -- Reroll mid-turn: new team/era, a short top-up on the clock, capped per turn.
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
BEGIN
  IF NOT public.is_room_member(p_room) THEN
    RAISE EXCEPTION 'NOT_IN_ROOM' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO m FROM public.h2h_matches mm WHERE mm.room_id = p_room FOR UPDATE;
  IF NOT FOUND OR m.phase IS DISTINCT FROM 'selecting' OR m.turn_deadline IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_active');
  END IF;
  IF now() < m.turn_deadline + interval '15 seconds' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_expired',
      'retry_in_ms', ceil(extract(epoch FROM (m.turn_deadline + interval '15 seconds' - now())) * 1000));
  END IF;

  UPDATE public.h2h_matches mm
  SET forfeit_player = m.turn_player, phase = 'finished', updated_at = now()
  WHERE mm.room_id = p_room;
  UPDATE public.rooms rr SET status = 'finished' WHERE rr.id = p_room AND rr.status = 'playing';

  RETURN jsonb_build_object('ok', true, 'forfeit_player', m.turn_player);
END;
$$;

-- Refund any of the caller's escrowed pots stuck in matches nobody is playing anymore.
CREATE OR REPLACE FUNCTION public.h2h_v2_reclaim()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  n integer := 0;
  rid uuid;
BEGIN
  FOR rid IN
    SELECT m.room_id
    FROM public.h2h_matches m
    JOIN public.rooms r ON r.id = m.room_id
    WHERE (m.p1_user_id = uid OR m.p2_user_id = uid)
      AND m.pot_status = 'held'
      AND m.phase IS DISTINCT FROM 'finished'
      AND (
        r.status IN ('abandoned', 'finished')
        OR r.expires_at < now()
        OR m.turn_deadline < now() - interval '3 minutes'
      )
    FOR UPDATE OF m
  LOOP
    UPDATE public.h2h_matches m SET winner_player = 0, phase = 'finished', updated_at = now()
    WHERE m.room_id = rid;
    UPDATE public.rooms r SET status = 'finished' WHERE r.id = rid AND r.status IN ('playing', 'waiting');
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'refunded', n);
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
  opp_picks jsonb;
  players jsonb;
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

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'user_id', rp.user_id, 'display_name', rp.display_name, 'player_number', rp.player_number
    ) ORDER BY rp.player_number), '[]'::jsonb)
  INTO players
  FROM public.room_players rp WHERE rp.room_id = p_room;

  -- Turn rooms reveal the opponent's picks live; legacy rooms keep them hidden.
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
    'turn_player', m.turn_player,
    'turn_phase', m.turn_phase,
    'turn_deadline', m.turn_deadline,
    'turn_spin', m.turn_spin,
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
-- 8. Grants
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public._h2h_v2_coin_balance(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_require_coins(uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_seat_value(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_match_biu() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_pick_biu() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_pick_ai() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_player_bi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._h2h_v2_player_ad() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.h2h_v2_create_room(text, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_v2_find_match(text, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_v2_cancel_queue() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_v2_spun(uuid, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_v2_claim_timeout(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_v2_reclaim() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.h2h_v2_state(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.h2h_v2_create_room(text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_find_match(text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_cancel_queue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_spun(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_claim_timeout(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_reclaim() TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_v2_state(uuid) TO authenticated;

COMMIT;
