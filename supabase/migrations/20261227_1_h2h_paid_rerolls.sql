-- Server-side charges for paid Team and Era rerolls in public and private 1v1.
-- Free rerolls and ad rerolls do not call this function.
-- Apply before shipping the client that calls h2h_buy_reroll. Safe to re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS public.h2h_reroll_purchases (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  match_key text NOT NULL,
  scope text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('team', 'era')),
  status text NOT NULL CHECK (status IN ('charged', 'rejected')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id)
);

CREATE INDEX IF NOT EXISTS h2h_reroll_purchases_scope_idx
  ON public.h2h_reroll_purchases (user_id, scope)
  WHERE status = 'charged';

ALTER TABLE public.h2h_reroll_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.h2h_reroll_purchases FROM PUBLIC, anon, authenticated;

-- Legacy rooms rematch without changing h2h_matches.match_seq.
CREATE TABLE IF NOT EXISTS public.h2h_legacy_reroll_rounds (
  room_id uuid PRIMARY KEY REFERENCES public.rooms (id) ON DELETE CASCADE,
  round integer NOT NULL DEFAULT 0
);
ALTER TABLE public.h2h_legacy_reroll_rounds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.h2h_legacy_reroll_rounds FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._h2h_legacy_reroll_round()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  INSERT INTO public.h2h_legacy_reroll_rounds AS l (room_id, round)
  VALUES (NEW.room_id, 1)
  ON CONFLICT (room_id) DO UPDATE SET round = l.round + 1;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS h2h_legacy_reroll_round_trg ON public.h2h_matches;
CREATE TRIGGER h2h_legacy_reroll_round_trg
  AFTER UPDATE OF phase ON public.h2h_matches
  FOR EACH ROW
  WHEN (OLD.phase = 'finished' AND NEW.phase = 'selecting' AND NEW.match_seq = OLD.match_seq)
  EXECUTE FUNCTION public._h2h_legacy_reroll_round();

-- Legacy drafts read the current round once, so a delayed charge stays with that round.
CREATE OR REPLACE FUNCTION public.h2h_legacy_reroll_match(p_room_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  m public.h2h_matches%ROWTYPE;
  legacy_round integer;
BEGIN
  SELECT * INTO m FROM public.h2h_matches h WHERE h.room_id = p_room_id;
  IF NOT FOUND OR (uid IS DISTINCT FROM m.p1_user_id AND uid IS DISTINCT FROM m.p2_user_id) THEN
    RAISE EXCEPTION 'MATCH_INVALID' USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce((SELECT l.round FROM public.h2h_legacy_reroll_rounds l WHERE l.room_id = p_room_id), 0)
    INTO legacy_round;
  RETURN format('legacy:%s:%s:%s', m.room_id, m.match_seq, legacy_round);
END;
$$;

CREATE OR REPLACE FUNCTION public.h2h_buy_reroll(
  p_match text,
  p_kind text,
  p_request_id uuid,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._mp_require_auth();
  previous public.h2h_reroll_purchases%ROWTYPE;
  parts text[];
  mid uuid;
  seq integer;
  legacy_round integer;
  current_legacy integer;
  v_scope text;
  refusal text;
  used integer;
  q public.h2h_quick_matches%ROWTYPE;
  m public.h2h_matches%ROWTYPE;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF p_user_id IS DISTINCT FROM uid THEN
    -- Do not charge a different account that signed in on this device.
    RETURN jsonb_build_object('ok', false, 'error', 'ACCOUNT_MISMATCH');
  END IF;
  IF p_request_id IS NULL OR p_match IS NULL OR length(p_match) > 120
     OR p_kind IS NULL OR p_kind NOT IN ('team', 'era') THEN
    RETURN jsonb_build_object(
      'ok', false, 'error', 'INVALID_REQUEST',
      'balance', public._h2h_v2_coin_balance(uid)
    );
  END IF;

  PERFORM public._user_xact_lock(uid);

  SELECT * INTO previous
  FROM public.h2h_reroll_purchases p
  WHERE p.user_id = uid AND p.request_id = p_request_id;

  IF FOUND THEN
    IF previous.match_key <> p_match OR previous.kind <> p_kind THEN
      RETURN jsonb_build_object('ok', false, 'error', 'REQUEST_CONFLICT');
    END IF;
    SELECT count(*) INTO used FROM public.h2h_reroll_purchases p
      WHERE p.user_id = uid AND p.scope = previous.scope AND p.status = 'charged';
    RETURN jsonb_build_object(
      'ok', previous.status = 'charged',
      'charged', false,
      'duplicate', true,
      'error', previous.error,
      'paid_rerolls', used,
      'balance', public._h2h_v2_coin_balance(uid)
    );
  END IF;

  -- A reroll is applied on the device immediately. A charge that arrives after the
  -- player finished or left is still recorded, so leaving cannot undo the purchase.
  IF p_match LIKE 'quick:%' THEN
    IF substr(p_match, 7) ~ uuid_re THEN
      mid := substr(p_match, 7)::uuid;
      SELECT * INTO q FROM public.h2h_quick_matches h WHERE h.id = mid;
      IF FOUND AND q.user_id = uid THEN
        v_scope := 'quick:' || mid::text;
      END IF;
    END IF;
  ELSIF p_match LIKE 'legacy:%' THEN
    parts := string_to_array(p_match, ':');
    IF array_length(parts, 1) = 4 AND parts[2] ~ uuid_re
       AND parts[3] ~ '^[0-9]{1,9}$' AND parts[4] ~ '^[0-9]{1,9}$' THEN
      mid := parts[2]::uuid;
      seq := parts[3]::integer;
      legacy_round := parts[4]::integer;
      SELECT * INTO m FROM public.h2h_matches h WHERE h.room_id = mid;
      SELECT coalesce((SELECT l.round FROM public.h2h_legacy_reroll_rounds l WHERE l.room_id = mid), 0)
        INTO current_legacy;
      IF m.room_id IS NOT NULL
         AND (uid = m.p1_user_id OR uid = m.p2_user_id)
         AND seq <= m.match_seq AND legacy_round <= current_legacy THEN
        v_scope := format('room:%s:%s:%s', mid, seq, legacy_round);
      END IF;
    END IF;
  ELSIF p_match LIKE 'ai:%' THEN
    -- Local practice matches have no server row; the player still pays their own coins.
    IF substr(p_match, 4) ~ '^[a-zA-Z0-9_-]{8,80}$' THEN
      v_scope := p_match;
    END IF;
  ELSE
    parts := string_to_array(p_match, ':');
    IF array_length(parts, 1) = 2 AND parts[1] ~ uuid_re AND parts[2] ~ '^[0-9]{1,9}$' THEN
      mid := parts[1]::uuid;
      seq := parts[2]::integer;
      SELECT * INTO m FROM public.h2h_matches h WHERE h.room_id = mid;
      SELECT coalesce((SELECT l.round FROM public.h2h_legacy_reroll_rounds l WHERE l.room_id = mid), 0)
        INTO current_legacy;
      IF m.room_id IS NOT NULL
         AND (uid = m.p1_user_id OR uid = m.p2_user_id)
         AND seq <= m.match_seq THEN
        v_scope := format('room:%s:%s:%s', mid, seq, current_legacy);
      END IF;
    END IF;
  END IF;

  IF v_scope IS NULL THEN
    refusal := 'MATCH_INVALID';
    v_scope := p_match;
  ELSE
    SELECT count(*) INTO used FROM public.h2h_reroll_purchases p
      WHERE p.user_id = uid AND p.scope = v_scope AND p.status = 'charged';
    IF used >= 4 THEN
      refusal := 'REROLL_LIMIT';
    ELSE
      BEGIN
        PERFORM public.coin_post(
          uid, -100, 'spend', 'h2h_reroll:' || p_request_id::text,
          jsonb_build_object('reason', 'h2h_reroll', 'match', p_match, 'axis', p_kind)
        );
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM = 'insufficient_coins' THEN
          refusal := 'INSUFFICIENT_COINS';
        ELSE
          RAISE;
        END IF;
      END;
    END IF;
  END IF;

  INSERT INTO public.h2h_reroll_purchases (user_id, request_id, match_key, scope, kind, status, error)
  VALUES (
    uid, p_request_id, p_match, v_scope, p_kind,
    CASE WHEN refusal IS NULL THEN 'charged' ELSE 'rejected' END,
    refusal
  );

  SELECT count(*) INTO used FROM public.h2h_reroll_purchases p
    WHERE p.user_id = uid AND p.scope = v_scope AND p.status = 'charged';

  RETURN jsonb_build_object(
    'ok', refusal IS NULL,
    'charged', refusal IS NULL,
    'duplicate', false,
    'error', refusal,
    'paid_rerolls', used,
    'balance', public._h2h_v2_coin_balance(uid)
  );
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_legacy_reroll_round() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.h2h_legacy_reroll_match(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.h2h_buy_reroll(text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_legacy_reroll_match(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.h2h_buy_reroll(text, text, uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
