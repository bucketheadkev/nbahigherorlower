-- Daily Half-Court Shot (Phase 1 mechanics).
-- Pacific calendar day, server-issued single-use sessions, skill-meter resolve.
-- Staging-first. Safe to re-run. Do not apply to production without ops approval.

-- ── bank_ledger kinds (merge) ───────────────────────────────────────────────
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c WHERE c.conname = 'bank_ledger_kind_check';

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
    SELECT unnest(ARRAY['halfcourt_shot'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.bank_ledger DROP CONSTRAINT IF EXISTS bank_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ── coin_ledger kinds (merge) ───────────────────────────────────────────────
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c WHERE c.conname = 'coin_ledger_kind_check';

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.coin_ledger
    UNION
    SELECT m[1] FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m
    UNION
    SELECT unnest(regexp_split_to_array(
      trim(both '{}' from (regexp_match(coalesce(def, ''), '\{([a-z0-9_,]+)\}'))[1]),
      ','
    ))
    WHERE def IS NOT NULL AND def ~ '\{[a-z0-9_,]+\}'
    UNION
    SELECT unnest(ARRAY['halfcourt_second_chance', 'spend'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ── Config (tunable difficulty) ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.halfcourt_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Hold duration to fill the power meter 0→1.
  charge_ms integer NOT NULL DEFAULT 1100 CHECK (charge_ms BETWEEN 400 AND 4000),
  -- Moving target period (triangle wave).
  period_ms integer NOT NULL DEFAULT 1450 CHECK (period_ms BETWEEN 600 AND 5000),
  -- Half-width of hit zone on [0,1] bar. ~0.055 ≈ 10–15% for practiced releases.
  target_half_width numeric(6,4) NOT NULL DEFAULT 0.055
    CHECK (target_half_width > 0.01 AND target_half_width < 0.25),
  session_ttl_sec integer NOT NULL DEFAULT 90 CHECK (session_ttl_sec BETWEEN 15 AND 300),
  second_chance_coins integer NOT NULL DEFAULT 100 CHECK (second_chance_coins > 0),
  -- Client/server hold_ms vs wall-clock slack.
  resolve_slack_ms integer NOT NULL DEFAULT 250 CHECK (resolve_slack_ms BETWEEN 50 AND 2000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.halfcourt_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON TABLE public.halfcourt_settings FROM PUBLIC, anon, authenticated;

-- ── Per-user daily / streak progress ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.halfcourt_progress (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  -- Consecutive Pacific days with a resolved attempt (make or miss).
  participation_streak integer NOT NULL DEFAULT 0 CHECK (participation_streak >= 0),
  last_participation_day date,
  -- Day counters (Pacific).
  free_used_day date,
  paid_used_day date,
  made_day date,
  last_result text CHECK (last_result IS NULL OR last_result IN ('make', 'miss')),
  last_prize_awarded bigint NOT NULL DEFAULT 0,
  last_session_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.halfcourt_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.halfcourt_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.halfcourt_progress TO authenticated;
DROP POLICY IF EXISTS halfcourt_progress_select_own ON public.halfcourt_progress;
CREATE POLICY halfcourt_progress_select_own ON public.halfcourt_progress
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ── Single-use attempt sessions ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.halfcourt_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  pacific_day date NOT NULL,
  attempt_kind text NOT NULL CHECK (attempt_kind IN ('free', 'coin', 'ad')),
  status text NOT NULL DEFAULT 'issued'
    CHECK (status IN ('issued', 'resolved', 'expired', 'void')),
  -- Deterministic meter params (also mirrored in resolve).
  seed integer NOT NULL,
  charge_ms integer NOT NULL,
  period_ms integer NOT NULL,
  target_half_width numeric(6,4) NOT NULL,
  phase_rad numeric(12,8) NOT NULL,
  prize_amount bigint NOT NULL CHECK (prize_amount > 0),
  participation_streak_at_issue integer NOT NULL DEFAULT 1,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  resolved_at timestamptz,
  hold_ms integer,
  result text CHECK (result IS NULL OR result IN ('make', 'miss')),
  bank_posted boolean NOT NULL DEFAULT false,
  coin_source_ref text,
  bank_source_ref text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS halfcourt_sessions_user_day_idx
  ON public.halfcourt_sessions (user_id, pacific_day, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS halfcourt_sessions_coin_ref_uidx
  ON public.halfcourt_sessions (coin_source_ref) WHERE coin_source_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS halfcourt_sessions_bank_ref_uidx
  ON public.halfcourt_sessions (bank_source_ref) WHERE bank_source_ref IS NOT NULL;

ALTER TABLE public.halfcourt_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.halfcourt_sessions FROM PUBLIC, anon, authenticated;
-- No direct table SELECT of full rows to clients; state via RPC.

-- ── Helpers ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._halfcourt_pacific_day(p_at timestamptz DEFAULT now())
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (timezone('America/Los_Angeles', p_at))::date;
$$;

CREATE OR REPLACE FUNCTION public._halfcourt_day_start(p_day date)
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$
  SELECT (p_day::timestamp AT TIME ZONE 'America/Los_Angeles');
$$;

CREATE OR REPLACE FUNCTION public._halfcourt_day_end(p_day date)
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$
  SELECT ((p_day + 1)::timestamp AT TIME ZONE 'America/Los_Angeles');
$$;

CREATE OR REPLACE FUNCTION public._halfcourt_prize_for_streak(p_streak integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_streak <= 1 THEN 25000000::bigint
    WHEN p_streak = 2 THEN 35000000::bigint
    WHEN p_streak = 3 THEN 45000000::bigint
    WHEN p_streak = 4 THEN 55000000::bigint
    ELSE 65000000::bigint
  END;
$$;

-- Triangle wave on [0,1] with phase in radians mapped onto period.
CREATE OR REPLACE FUNCTION public._halfcourt_target_center(
  p_hold_ms integer,
  p_period_ms integer,
  p_phase_rad numeric
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  u numeric;
  tri numeric;
BEGIN
  IF p_period_ms <= 0 THEN
    RETURN 0.5;
  END IF;
  -- Phase offset as fraction of period.
  u := ((p_hold_ms::numeric / p_period_ms::numeric) + (p_phase_rad / (2 * pi())))::numeric;
  u := u - floor(u);
  -- Triangle 0→1→0
  IF u < 0.5 THEN
    tri := u * 2;
  ELSE
    tri := (1 - u) * 2;
  END IF;
  RETURN greatest(0::numeric, least(1::numeric, tri));
END;
$$;

CREATE OR REPLACE FUNCTION public._halfcourt_is_make(
  p_hold_ms integer,
  p_charge_ms integer,
  p_period_ms integer,
  p_phase_rad numeric,
  p_half_width numeric
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  power numeric;
  center numeric;
BEGIN
  IF p_hold_ms IS NULL OR p_hold_ms < 0 THEN
    RETURN false;
  END IF;
  power := least(1::numeric, greatest(0::numeric, p_hold_ms::numeric / nullif(p_charge_ms, 0)::numeric));
  center := public._halfcourt_target_center(p_hold_ms, p_period_ms, p_phase_rad);
  RETURN abs(power - center) <= p_half_width;
END;
$$;

CREATE OR REPLACE FUNCTION public._halfcourt_require_permanent()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  IF coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'permanent_required' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = uid AND coalesce(u.is_anonymous, false)) THEN
    RAISE EXCEPTION 'permanent_required' USING ERRCODE = 'P0001';
  END IF;
  RETURN uid;
END;
$$;

REVOKE ALL ON FUNCTION public._halfcourt_require_permanent() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._halfcourt_lock_progress(p_uid uuid)
RETURNS public.halfcourt_progress
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  p public.halfcourt_progress%ROWTYPE;
BEGIN
  INSERT INTO public.halfcourt_progress (user_id) VALUES (p_uid)
  ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO p FROM public.halfcourt_progress WHERE user_id = p_uid FOR UPDATE;
  RETURN p;
END;
$$;

REVOKE ALL ON FUNCTION public._halfcourt_lock_progress(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._halfcourt_effective_streak(
  p public.halfcourt_progress,
  p_today date
)
RETURNS integer
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  IF p.last_participation_day IS NULL THEN
    RETURN 0;
  END IF;
  IF p.last_participation_day = p_today THEN
    RETURN greatest(p.participation_streak, 1);
  END IF;
  IF p.last_participation_day = p_today - 1 THEN
    RETURN greatest(p.participation_streak, 1);
  END IF;
  -- Gap → streak broken (next shot starts at 1).
  RETURN 0;
END;
$$;

-- ── Public state ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_state()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  p public.halfcourt_progress%ROWTYPE;
  s public.halfcourt_settings%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
  streak integer;
  next_streak integer;
  free_left boolean;
  paid_left boolean;
  can_second boolean;
  open_session public.halfcourt_sessions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  p := public._halfcourt_lock_progress(uid);
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

  streak := public._halfcourt_effective_streak(p, today);
  -- Prize preview for the next resolved attempt today.
  IF p.last_participation_day = today THEN
    next_streak := greatest(streak, 1);
  ELSIF streak > 0 THEN
    next_streak := streak + 1;
  ELSE
    next_streak := 1;
  END IF;

  free_left := p.free_used_day IS DISTINCT FROM today;
  paid_left := p.paid_used_day IS DISTINCT FROM today;
  can_second := (NOT free_left)
    AND paid_left
    AND coalesce(p.last_result = 'miss', false)
    AND p.made_day IS DISTINCT FROM today;

  SELECT * INTO open_session
  FROM public.halfcourt_sessions hs
  WHERE hs.user_id = uid AND hs.status = 'issued' AND hs.expires_at > now()
  ORDER BY hs.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'pacific_day', today,
    'server_now', now(),
    'resets_at', public._halfcourt_day_end(today),
    'participation_streak', streak,
    'display_streak', CASE
      WHEN p.last_participation_day = today THEN greatest(p.participation_streak, 1)
      ELSE streak
    END,
    'next_prize', public._halfcourt_prize_for_streak(next_streak),
    'prize_ladder', jsonb_build_array(25000000, 35000000, 45000000, 55000000, 65000000),
    'free_attempt_remaining', free_left,
    'second_chance_remaining', can_second,
    'second_chance_coins', s.second_chance_coins,
    'ad_second_chance_available', false,
    'made_today', coalesce(p.made_day = today, false),
    'last_result', p.last_result,
    'last_prize_awarded', p.last_prize_awarded,
    'difficulty', jsonb_build_object(
      'charge_ms', s.charge_ms,
      'period_ms', s.period_ms,
      'target_half_width', s.target_half_width,
      'session_ttl_sec', s.session_ttl_sec
    ),
    'open_session', CASE WHEN open_session.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', open_session.id,
      'attempt_kind', open_session.attempt_kind,
      'issued_at', open_session.issued_at,
      'expires_at', open_session.expires_at,
      'charge_ms', open_session.charge_ms,
      'period_ms', open_session.period_ms,
      'target_half_width', open_session.target_half_width,
      'phase_rad', open_session.phase_rad,
      'prize_amount', open_session.prize_amount,
      'seed', open_session.seed
    ) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_state() TO authenticated;

-- ── Begin attempt ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_begin_attempt(p_kind text DEFAULT 'free')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  kind text := lower(trim(coalesce(p_kind, 'free')));
  p public.halfcourt_progress%ROWTYPE;
  s public.halfcourt_settings%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
  streak integer;
  next_streak integer;
  prize bigint;
  sess public.halfcourt_sessions%ROWTYPE;
  coin_ref text;
  coin_ok boolean;
  phase numeric;
  seed int;
BEGIN
  IF kind NOT IN ('free', 'coin', 'ad') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_kind');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  p := public._halfcourt_lock_progress(uid);
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

  -- Expire stale issued sessions for this user.
  UPDATE public.halfcourt_sessions
  SET status = 'expired', resolved_at = now()
  WHERE user_id = uid AND status = 'issued' AND expires_at <= now();

  -- One open session at a time.
  SELECT * INTO sess FROM public.halfcourt_sessions
  WHERE user_id = uid AND status = 'issued' AND expires_at > now()
  ORDER BY created_at DESC LIMIT 1;
  IF sess.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'reused', true,
      'session', jsonb_build_object(
        'id', sess.id,
        'attempt_kind', sess.attempt_kind,
        'issued_at', sess.issued_at,
        'expires_at', sess.expires_at,
        'charge_ms', sess.charge_ms,
        'period_ms', sess.period_ms,
        'target_half_width', sess.target_half_width,
        'phase_rad', sess.phase_rad,
        'prize_amount', sess.prize_amount,
        'seed', sess.seed
      ),
      'state', public.halfcourt_state()
    );
  END IF;

  streak := public._halfcourt_effective_streak(p, today);
  IF p.last_participation_day = today THEN
    next_streak := greatest(streak, 1);
  ELSIF streak > 0 THEN
    next_streak := streak + 1;
  ELSE
    next_streak := 1;
  END IF;
  prize := public._halfcourt_prize_for_streak(next_streak);

  IF kind = 'free' THEN
    IF p.free_used_day = today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'free_used', 'state', public.halfcourt_state());
    END IF;
  ELSIF kind = 'coin' THEN
    IF p.free_used_day IS DISTINCT FROM today OR p.last_result IS DISTINCT FROM 'miss' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'second_chance_locked', 'state', public.halfcourt_state());
    END IF;
    IF p.paid_used_day = today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'paid_used', 'state', public.halfcourt_state());
    END IF;
    IF p.made_day = today THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_made', 'state', public.halfcourt_state());
    END IF;
    coin_ref := format('halfcourt:coin:%s:%s', uid::text, today::text);
    -- Deduct first; unique source_ref prevents double charge.
    -- Same transaction as session INSERT → never charge without granting an attempt.
    BEGIN
      coin_ok := public.coin_post(
        uid, -s.second_chance_coins, 'halfcourt_second_chance', coin_ref,
        jsonb_build_object('feature', 'halfcourt_second_chance')
      );
    EXCEPTION
      WHEN raise_exception THEN
        IF SQLERRM = 'insufficient_coins' THEN
          RETURN jsonb_build_object('ok', false, 'error', 'insufficient_coins', 'state', public.halfcourt_state());
        END IF;
        RAISE;
    END;
    IF NOT coalesce(coin_ok, false) THEN
      -- Idempotent prior debit without an open session (should be rare).
      RETURN jsonb_build_object('ok', false, 'error', 'paid_used', 'state', public.halfcourt_state());
    END IF;
  ELSIF kind = 'ad' THEN
    -- Real ad receipts not wired — never simulate success.
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'ad_unavailable',
      'state', public.halfcourt_state()
    );
  END IF;

  seed := abs(hashtext(today::text || ':' || uid::text || ':halfcourt'));
  phase := ((seed % 10000)::numeric / 10000.0) * 2 * pi();

  INSERT INTO public.halfcourt_sessions (
    user_id, pacific_day, attempt_kind, status,
    seed, charge_ms, period_ms, target_half_width, phase_rad,
    prize_amount, participation_streak_at_issue,
    issued_at, expires_at, coin_source_ref
  ) VALUES (
    uid, today, kind, 'issued',
    seed, s.charge_ms, s.period_ms, s.target_half_width, phase,
    prize, next_streak,
    now(), now() + make_interval(secs => s.session_ttl_sec), coin_ref
  )
  RETURNING * INTO sess;

  IF kind = 'free' THEN
    UPDATE public.halfcourt_progress
    SET free_used_day = today, updated_at = now()
    WHERE user_id = uid;
  ELSIF kind = 'coin' THEN
    UPDATE public.halfcourt_progress
    SET paid_used_day = today, updated_at = now()
    WHERE user_id = uid;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'reused', false,
    'session', jsonb_build_object(
      'id', sess.id,
      'attempt_kind', sess.attempt_kind,
      'issued_at', sess.issued_at,
      'expires_at', sess.expires_at,
      'charge_ms', sess.charge_ms,
      'period_ms', sess.period_ms,
      'target_half_width', sess.target_half_width,
      'phase_rad', sess.phase_rad,
      'prize_amount', sess.prize_amount,
      'seed', sess.seed
    ),
    'state', public.halfcourt_state()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_begin_attempt(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_begin_attempt(text) TO authenticated;

-- ── Resolve attempt (server computes make/miss) ─────────────────────────────
CREATE OR REPLACE FUNCTION public.halfcourt_resolve_attempt(
  p_session_id uuid,
  p_hold_ms integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._halfcourt_require_permanent();
  s public.halfcourt_settings%ROWTYPE;
  sess public.halfcourt_sessions%ROWTYPE;
  p public.halfcourt_progress%ROWTYPE;
  today date := public._halfcourt_pacific_day(now());
  elapsed_ms integer;
  hold integer;
  is_make boolean;
  new_streak integer;
  bank_ref text;
  posted boolean := false;
BEGIN
  IF p_session_id IS NULL OR p_hold_ms IS NULL OR p_hold_ms < 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('halfcourt:' || uid::text));
  SELECT * INTO s FROM public.halfcourt_settings WHERE id;

  SELECT * INTO sess FROM public.halfcourt_sessions
  WHERE id = p_session_id AND user_id = uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;

  IF sess.status = 'resolved' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'result', sess.result,
      'make', sess.result = 'make',
      'prize_awarded', CASE WHEN sess.bank_posted THEN sess.prize_amount ELSE 0 END,
      'hold_ms', sess.hold_ms,
      'state', public.halfcourt_state()
    );
  END IF;

  IF sess.status IS DISTINCT FROM 'issued' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_closed', 'status', sess.status);
  END IF;

  IF sess.expires_at <= now() THEN
    UPDATE public.halfcourt_sessions SET status = 'expired', resolved_at = now() WHERE id = sess.id;
    RETURN jsonb_build_object('ok', false, 'error', 'session_expired');
  END IF;

  elapsed_ms := greatest(0, floor(extract(epoch from (now() - sess.issued_at)) * 1000)::integer);
  hold := least(p_hold_ms, sess.charge_ms + s.resolve_slack_ms);
  -- hold cannot exceed wall time since issue (plus slack).
  IF hold > elapsed_ms + s.resolve_slack_ms THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'timing_mismatch',
      'elapsed_ms', elapsed_ms,
      'hold_ms', p_hold_ms
    );
  END IF;
  hold := least(hold, elapsed_ms + s.resolve_slack_ms);
  hold := greatest(0, hold);

  is_make := public._halfcourt_is_make(
    hold, sess.charge_ms, sess.period_ms, sess.phase_rad, sess.target_half_width
  );

  p := public._halfcourt_lock_progress(uid);

  -- Participation streak: first resolve today advances; skips reset earlier via effective streak.
  IF p.last_participation_day IS NULL OR p.last_participation_day < today - 1 THEN
    new_streak := 1;
  ELSIF p.last_participation_day = today THEN
    new_streak := greatest(p.participation_streak, 1);
  ELSIF p.last_participation_day = today - 1 THEN
    new_streak := p.participation_streak + 1;
  ELSE
    new_streak := 1;
  END IF;

  bank_ref := format('halfcourt:make:%s:%s', uid::text, today::text);

  IF is_make AND p.made_day IS DISTINCT FROM today THEN
    posted := public.bank_post(
      uid,
      sess.prize_amount,
      'halfcourt_shot',
      bank_ref,
      jsonb_build_object(
        'session_id', sess.id,
        'streak', new_streak,
        'attempt_kind', sess.attempt_kind
      )
    );
  END IF;

  UPDATE public.halfcourt_sessions
  SET status = 'resolved',
      resolved_at = now(),
      hold_ms = hold,
      result = CASE WHEN is_make THEN 'make' ELSE 'miss' END,
      bank_posted = CASE WHEN is_make AND (posted OR p.made_day = today) THEN true ELSE false END,
      bank_source_ref = CASE WHEN is_make THEN bank_ref ELSE NULL END,
      metadata = metadata || jsonb_build_object(
        'elapsed_ms', elapsed_ms,
        'client_hold_ms', p_hold_ms,
        'power', least(1::numeric, hold::numeric / nullif(sess.charge_ms, 0)::numeric),
        'target_center', public._halfcourt_target_center(hold, sess.period_ms, sess.phase_rad)
      )
  WHERE id = sess.id;

  UPDATE public.halfcourt_progress
  SET participation_streak = new_streak,
      last_participation_day = today,
      last_result = CASE WHEN is_make THEN 'make' ELSE 'miss' END,
      last_prize_awarded = CASE WHEN is_make AND posted THEN sess.prize_amount
                               WHEN is_make AND p.made_day = today THEN p.last_prize_awarded
                               ELSE 0 END,
      last_session_id = sess.id,
      made_day = CASE WHEN is_make THEN today ELSE made_day END,
      updated_at = now()
  WHERE user_id = uid;

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'result', CASE WHEN is_make THEN 'make' ELSE 'miss' END,
    'make', is_make,
    'hold_ms', hold,
    'prize_amount', sess.prize_amount,
    'prize_awarded', CASE WHEN is_make AND posted THEN sess.prize_amount ELSE 0 END,
    'participation_streak', new_streak,
    'state', public.halfcourt_state()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) TO authenticated;

COMMENT ON FUNCTION public.halfcourt_begin_attempt(text) IS
  'Issue a single-use Half-Court session (free / coin second chance). Ad path returns ad_unavailable.';
COMMENT ON FUNCTION public.halfcourt_resolve_attempt(uuid, integer) IS
  'Server-authoritative make/miss from hold_ms + session meter params; at most one Bank payout per Pacific day.';
