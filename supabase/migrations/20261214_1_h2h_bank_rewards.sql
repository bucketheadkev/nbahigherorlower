-- Private 1v1 Bank rewards: $5M to the winner, free friend matches only.
-- Daily cap: 3 rewarded wins / $15M per permanent account (America/Los_Angeles day).
-- Forfeits, draws, guests, self-matches, and entry-fee rooms never pay Bank.
-- Idempotent via bank_ledger source_ref. Safe to re-run.
-- Staging-first; do not apply to production without explicit ops approval.

-- ── bank_ledger kinds (merge; never collapse) ────────────────────────────────
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'bank_ledger_kind_check';

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.bank_ledger
    UNION
    SELECT m[1] FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m
    UNION
    SELECT unnest(regexp_split_to_array(
      trim(both '{}' from (regexp_match(coalesce(def, ''), '\{([a-z0-9_,]+)\}'))[1]),
      ','
    ))
    WHERE def IS NOT NULL AND def ~ '\{[a-z0-9_,]+\}'
    UNION
    SELECT unnest(ARRAY['h2h_win'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.bank_ledger DROP CONSTRAINT IF EXISTS bank_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

CREATE OR REPLACE FUNCTION public._h2h_bank_pacific_day(p_at timestamptz DEFAULT now())
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (timezone('America/Los_Angeles', p_at))::date;
$$;

REVOKE ALL ON FUNCTION public._h2h_bank_pacific_day(timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._h2h_bank_daily_win_count(p_user uuid, p_day date)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT count(*)::integer
  FROM public.bank_ledger bl
  WHERE bl.user_id = p_user
    AND bl.kind = 'h2h_win'
    AND public._h2h_bank_pacific_day(bl.created_at) = p_day;
$$;

REVOKE ALL ON FUNCTION public._h2h_bank_daily_win_count(uuid, date)
  FROM PUBLIC, anon, authenticated;

/**
 * Attempt a $5M Bank award for a verified private free 1v1 win.
 * Never trusts client winners/amounts — callers pass server match rows only.
 */
CREATE OR REPLACE FUNCTION public._h2h_try_award_bank_win(
  p_p1 uuid,
  p_p2 uuid,
  p_winner_player smallint,
  p_forfeit_player smallint,
  p_mode text,
  p_room_id uuid,
  p_match_seq integer,
  p_entry_fee bigint,
  p_match_kind text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_amount constant bigint := 5000000;
  v_max_wins constant integer := 3;
  v_winner uuid;
  v_ref text;
  v_day date;
  v_used integer := 0;
  v_posted boolean := false;
  v_mode text := lower(trim(coalesce(p_mode, '')));
BEGIN
  IF v_mode NOT IN ('classic', 'trivia') THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'bad_mode',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF p_room_id IS NULL OR p_match_seq IS NULL OR p_match_seq < 1 THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'bad_match',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF p_winner_player IS NULL OR p_winner_player = 0 THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'no_winner',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF p_winner_player NOT IN (1, 2) THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'bad_winner',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  -- Forfeits / disconnects / abandons never pay Bank (even to the non-forfeiting side).
  IF p_forfeit_player IS NOT NULL THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'forfeit',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF coalesce(p_entry_fee, 0) <> 0 THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'not_free',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF coalesce(p_match_kind, '') IS DISTINCT FROM 'friend' THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'not_private',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF p_p1 IS NULL OR p_p2 IS NULL OR p_p1 = p_p2 THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'invalid_players',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id IN (p_p1, p_p2) AND coalesce(u.is_anonymous, false)
  ) THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'guest',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  IF (
    SELECT count(*) FROM auth.users u WHERE u.id IN (p_p1, p_p2)
  ) < 2 THEN
    RETURN jsonb_build_object(
      'awarded', false, 'amount', 0, 'reason', 'missing_user',
      'daily_used', 0, 'daily_max', v_max_wins, 'daily_remaining', v_max_wins
    );
  END IF;

  v_winner := CASE WHEN p_winner_player = 1 THEN p_p1 ELSE p_p2 END;
  v_ref := format('h2h_bank:%s:%s:m%s', v_mode, p_room_id::text, p_match_seq);
  v_day := public._h2h_bank_pacific_day(now());

  -- Serialize per winner so concurrent finishes cannot exceed the daily cap.
  PERFORM pg_advisory_xact_lock(hashtext('h2h_bank:' || v_winner::text));

  v_used := public._h2h_bank_daily_win_count(v_winner, v_day);

  -- Already paid this match (idempotent remount / duplicate trigger).
  IF EXISTS (
    SELECT 1 FROM public.bank_ledger bl
    WHERE bl.user_id = v_winner AND bl.source_ref = v_ref AND bl.kind = 'h2h_win'
  ) THEN
    RETURN jsonb_build_object(
      'awarded', true,
      'amount', v_amount,
      'reason', 'already',
      'source_ref', v_ref,
      'daily_used', v_used,
      'daily_max', v_max_wins,
      'daily_remaining', greatest(0, v_max_wins - v_used),
      'pacific_day', v_day
    );
  END IF;

  IF v_used >= v_max_wins THEN
    RETURN jsonb_build_object(
      'awarded', false,
      'amount', 0,
      'reason', 'daily_cap',
      'source_ref', v_ref,
      'daily_used', v_used,
      'daily_max', v_max_wins,
      'daily_remaining', 0,
      'pacific_day', v_day
    );
  END IF;

  v_posted := public.bank_post(
    v_winner,
    v_amount,
    'h2h_win',
    v_ref,
    jsonb_build_object(
      'mode', v_mode,
      'room_id', p_room_id,
      'match_seq', p_match_seq,
      'winner_player', p_winner_player
    )
  );

  IF v_posted THEN
    v_used := v_used + 1;
    RETURN jsonb_build_object(
      'awarded', true,
      'amount', v_amount,
      'reason', 'paid',
      'source_ref', v_ref,
      'daily_used', v_used,
      'daily_max', v_max_wins,
      'daily_remaining', greatest(0, v_max_wins - v_used),
      'pacific_day', v_day
    );
  END IF;

  -- Race: another worker inserted the same source_ref between our EXISTS and post.
  IF EXISTS (
    SELECT 1 FROM public.bank_ledger bl
    WHERE bl.user_id = v_winner AND bl.source_ref = v_ref AND bl.kind = 'h2h_win'
  ) THEN
    v_used := public._h2h_bank_daily_win_count(v_winner, v_day);
    RETURN jsonb_build_object(
      'awarded', true,
      'amount', v_amount,
      'reason', 'already',
      'source_ref', v_ref,
      'daily_used', v_used,
      'daily_max', v_max_wins,
      'daily_remaining', greatest(0, v_max_wins - v_used),
      'pacific_day', v_day
    );
  END IF;

  RETURN jsonb_build_object(
    'awarded', false,
    'amount', 0,
    'reason', 'post_failed',
    'source_ref', v_ref,
    'daily_used', v_used,
    'daily_max', v_max_wins,
    'daily_remaining', greatest(0, v_max_wins - v_used),
    'pacific_day', v_day
  );
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_try_award_bank_win(
  uuid, uuid, smallint, smallint, text, uuid, integer, bigint, text
) FROM PUBLIC, anon, authenticated;

-- Classic private 1v1 finish → Bank award (alongside existing XP trigger).
CREATE OR REPLACE FUNCTION public._bank_on_h2h_finish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r public.rooms%ROWTYPE;
BEGIN
  IF NEW.phase IS DISTINCT FROM 'finished' OR OLD.phase IS NOT DISTINCT FROM 'finished' THEN
    RETURN NEW;
  END IF;
  IF NEW.winner_player IS NULL THEN
    RETURN NEW;
  END IF;
  -- Same gate as XP: turn-based v2 rooms only.
  SELECT * INTO r FROM public.rooms WHERE id = NEW.room_id;
  IF NOT FOUND OR coalesce(r.turn_seconds, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  PERFORM public._h2h_try_award_bank_win(
    NEW.p1_user_id,
    NEW.p2_user_id,
    NEW.winner_player,
    NEW.forfeit_player,
    'classic',
    NEW.room_id,
    NEW.match_seq,
    coalesce(r.entry_fee, 0),
    coalesce(r.match_kind, 'legacy')
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._bank_on_h2h_finish() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS bank_on_h2h_finish_trg ON public.h2h_matches;
CREATE TRIGGER bank_on_h2h_finish_trg
  AFTER UPDATE ON public.h2h_matches
  FOR EACH ROW EXECUTE FUNCTION public._bank_on_h2h_finish();

-- Trivia finish: inject Bank award into existing finish helper.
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
  v_room public.rooms%ROWTYPE;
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

  UPDATE public.rooms rm
  SET status = 'finished'
  WHERE rm.id = m.room_id AND rm.status = 'playing';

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

  SELECT * INTO v_room FROM public.rooms WHERE id = m.room_id;
  PERFORM public._h2h_try_award_bank_win(
    m.p1_user_id,
    m.p2_user_id,
    w,
    m.forfeit_player,
    'trivia',
    m.room_id,
    m.match_seq,
    coalesce(v_room.entry_fee, 0),
    coalesce(v_room.match_kind, 'legacy')
  );

  RETURN m;
END;
$$;

REVOKE ALL ON FUNCTION public._h2h_trivia_finish(public.h2h_trivia_matches)
  FROM PUBLIC, anon, authenticated;

-- Client: status for a finished match (never awards — server already did on finish).
CREATE OR REPLACE FUNCTION public.get_h2h_bank_reward(
  p_mode text,
  p_room_id uuid,
  p_match_seq integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := auth.uid();
  v_mode text := lower(trim(coalesce(p_mode, '')));
  v_ref text;
  v_day date := public._h2h_bank_pacific_day(now());
  v_used integer := 0;
  v_max constant integer := 3;
  v_amount constant bigint := 5000000;
  v_row public.bank_ledger%ROWTYPE;
BEGIN
  IF uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;
  IF v_mode NOT IN ('classic', 'trivia') OR p_room_id IS NULL OR p_match_seq IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args');
  END IF;

  v_ref := format('h2h_bank:%s:%s:m%s', v_mode, p_room_id::text, p_match_seq);
  v_used := public._h2h_bank_daily_win_count(uid, v_day);

  SELECT * INTO v_row
  FROM public.bank_ledger bl
  WHERE bl.user_id = uid AND bl.source_ref = v_ref AND bl.kind = 'h2h_win'
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'awarded', v_row.id IS NOT NULL,
    'amount', CASE WHEN v_row.id IS NOT NULL THEN v_amount ELSE 0 END,
    'source_ref', v_ref,
    'daily_used', v_used,
    'daily_max', v_max,
    'daily_remaining', greatest(0, v_max - v_used),
    'daily_exhausted', v_used >= v_max,
    'pacific_day', v_day
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_h2h_bank_reward(text, uuid, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_h2h_bank_reward(text, uuid, integer)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_h2h_bank_daily()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := auth.uid();
  v_day date := public._h2h_bank_pacific_day(now());
  v_used integer := 0;
  v_max constant integer := 3;
  v_amount constant bigint := 5000000;
BEGIN
  IF uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;
  v_used := public._h2h_bank_daily_win_count(uid, v_day);
  RETURN jsonb_build_object(
    'ok', true,
    'amount_per_win', v_amount,
    'daily_used', v_used,
    'daily_max', v_max,
    'daily_remaining', greatest(0, v_max - v_used),
    'daily_exhausted', v_used >= v_max,
    'daily_cap_amount', v_amount * v_max,
    'pacific_day', v_day
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_h2h_bank_daily() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_h2h_bank_daily() TO authenticated;

COMMENT ON FUNCTION public._h2h_try_award_bank_win(
  uuid, uuid, smallint, smallint, text, uuid, integer, bigint, text
) IS
  'Private free 1v1 win → $5M Bank (max 3/day Pacific). Forfeits/draws/guests/fees never pay.';
