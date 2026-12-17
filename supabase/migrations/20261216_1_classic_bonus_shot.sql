-- Classic post-win Half-Court bonus shot (staging).
-- Replaces automatic post-$1B trivia payouts. Standalone / daily trivia unchanged.
-- One attempt per verified Classic session. Overlap scoring (needle vs green zone).
-- Safe to re-run.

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
    SELECT unnest(ARRAY['classic_shot_bonus'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.bank_ledger DROP CONSTRAINT IF EXISTS bank_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

CREATE TABLE IF NOT EXISTS public.classic_bonus_shots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.classic_run_sessions (id) ON DELETE CASCADE,
  leaderboard_run_id uuid,
  difficulty text NOT NULL DEFAULT 'easy' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  charge_ms integer NOT NULL,
  period_ms integer NOT NULL DEFAULT 1450,
  target_half_width numeric(6,4) NOT NULL DEFAULT 0.02,
  phase_rad numeric NOT NULL,
  track_width_px numeric,
  prize_amount bigint NOT NULL,
  rollover_amount bigint NOT NULL DEFAULT 0,
  verified_value bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'resolved', 'skipped')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  armed_at timestamptz,
  hold_ms integer,
  result text CHECK (result IS NULL OR result IN ('make', 'miss')),
  bank_posted boolean NOT NULL DEFAULT false,
  bank_source_ref text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (user_id, session_id)
);

CREATE INDEX IF NOT EXISTS classic_bonus_shots_user_idx ON public.classic_bonus_shots (user_id, issued_at DESC);

ALTER TABLE public.classic_bonus_shots ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public._classic_bonus_charge_ms(p_difficulty text)
RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE lower(coalesce(p_difficulty, 'easy'))
    WHEN 'medium' THEN round(1100 / 3.0)::integer
    WHEN 'hard' THEN round(1100 / 4.5)::integer
    ELSE 1100
  END;
$$;

CREATE OR REPLACE FUNCTION public._classic_bonus_prize(p_difficulty text)
RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE lower(coalesce(p_difficulty, 'easy'))
    WHEN 'medium' THEN 25000000
    WHEN 'hard' THEN 50000000
    ELSE 10000000
  END;
$$;

CREATE OR REPLACE FUNCTION public._classic_bonus_overlaps(
  p_hold_ms integer,
  p_charge_ms integer,
  p_phase_rad numeric,
  p_half_width numeric,
  p_track_width_px numeric
)
RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  power numeric;
  center numeric;
  w numeric;
  needle_half numeric;
BEGIN
  IF p_hold_ms IS NULL OR p_hold_ms < 0 THEN
    RETURN false;
  END IF;
  power := public._halfcourt_power(p_hold_ms, p_charge_ms);
  center := public._halfcourt_target_center(0, 1450, p_phase_rad);
  w := greatest(160::numeric, least(640::numeric, coalesce(p_track_width_px, 320)));
  needle_half := 3::numeric / w;
  RETURN (power - needle_half) <= (center + p_half_width)
     AND (power + needle_half) >= (center - p_half_width);
END;
$$;

CREATE OR REPLACE FUNCTION public._classic_bonus_session_payload(s public.classic_bonus_shots)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'id', s.id,
    'armed', s.armed_at IS NOT NULL,
    'armed_at', s.armed_at,
    'charge_ms', s.charge_ms,
    'period_ms', s.period_ms,
    'target_half_width', s.target_half_width,
    'phase_rad', s.phase_rad,
    'prize_amount', s.prize_amount,
    'issued_at', s.issued_at,
    'expires_at', s.expires_at,
    'seed', 0
  );
$$;

CREATE OR REPLACE FUNCTION public._classic_bonus_state_payload(s public.classic_bonus_shots)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'ok', true,
    'eligible', true,
    'skipped', s.status = 'skipped',
    'resolved', s.status = 'resolved',
    'difficulty', s.difficulty,
    'rollover_amount', s.rollover_amount,
    'verified_value', s.verified_value,
    'prize_amount', s.prize_amount,
    'prize_awarded', CASE WHEN s.result = 'make' THEN s.prize_amount ELSE 0 END,
    'result', s.result,
    'session_id', s.session_id,
    'session', public._classic_bonus_session_payload(s)
  );
$$;

CREATE OR REPLACE FUNCTION public._classic_bonus_require_run(p_uid uuid, p_session_id uuid)
RETURNS public.classic_run_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.classic_run_sessions%ROWTYPE;
  v_run_id uuid;
  v_run_value bigint;
BEGIN
  SELECT * INTO s FROM public.classic_run_sessions
  WHERE id = p_session_id AND user_id = p_uid FOR UPDATE;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'run_session_required' USING ERRCODE = 'P0001';
  END IF;

  v_run_id := s.leaderboard_run_id;
  v_run_value := coalesce(s.verified_value, 0);

  IF v_run_id IS NULL OR v_run_value < 1000000000 THEN
    SELECT r.id, r.verified_value INTO v_run_id, v_run_value
    FROM public.user_leaderboard_runs r
    WHERE r.user_id = p_uid
      AND r.client_run_id = s.id::text
      AND r.verified_value >= 1000000000
    ORDER BY r.achieved_at DESC
    LIMIT 1;
    IF v_run_id IS NOT NULL THEN
      UPDATE public.classic_run_sessions
      SET status = 'completed',
          completed_at = coalesce(completed_at, now()),
          verified_value = greatest(coalesce(verified_value, 0), v_run_value),
          leaderboard_run_id = coalesce(leaderboard_run_id, v_run_id)
      WHERE id = s.id;
      SELECT * INTO s FROM public.classic_run_sessions WHERE id = p_session_id;
      v_run_value := coalesce(s.verified_value, v_run_value);
    END IF;
  END IF;

  IF coalesce(s.leaderboard_run_id, v_run_id) IS NULL OR coalesce(v_run_value, 0) < 1000000000 THEN
    RAISE EXCEPTION 'run_not_eligible' USING ERRCODE = 'P0001';
  END IF;
  RETURN s;
END;
$$;

CREATE OR REPLACE FUNCTION public.classic_bonus_shot_state(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._require_permanent_uid();
  run public.classic_run_sessions%ROWTYPE;
  shot public.classic_bonus_shots%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(uid);
  run := public._classic_bonus_require_run(uid, p_session_id);
  SELECT * INTO shot FROM public.classic_bonus_shots
  WHERE user_id = uid AND session_id = run.id;
  IF shot.id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'eligible', true,
      'skipped', false,
      'resolved', false,
      'difficulty', 'easy',
      'rollover_amount',     greatest(0, coalesce(run.verified_value, 0) - 1000000000),
      'verified_value', coalesce(run.verified_value, 0),
      'session_id', run.id,
      'session', NULL
    );
  END IF;
  RETURN public._classic_bonus_state_payload(shot);
END;
$$;

CREATE OR REPLACE FUNCTION public.classic_bonus_shot_begin(p_session_id uuid, p_difficulty text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._require_permanent_uid();
  run public.classic_run_sessions%ROWTYPE;
  shot public.classic_bonus_shots%ROWTYPE;
  diff text := lower(trim(coalesce(p_difficulty, 'easy')));
  phase numeric;
BEGIN
  PERFORM public._user_xact_lock(uid);
  IF diff NOT IN ('easy', 'medium', 'hard') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_difficulty');
  END IF;
  run := public._classic_bonus_require_run(uid, p_session_id);

  SELECT * INTO shot FROM public.classic_bonus_shots
  WHERE user_id = uid AND session_id = run.id FOR UPDATE;

  IF shot.id IS NOT NULL THEN
    IF shot.status IN ('resolved', 'skipped') THEN
      RETURN public._classic_bonus_state_payload(shot);
    END IF;
    IF shot.armed_at IS NOT NULL THEN
      RETURN public._classic_bonus_state_payload(shot);
    END IF;
    UPDATE public.classic_bonus_shots
    SET difficulty = diff,
        charge_ms = public._classic_bonus_charge_ms(diff),
        prize_amount = public._classic_bonus_prize(diff)
    WHERE id = shot.id
    RETURNING * INTO shot;
    RETURN public._classic_bonus_state_payload(shot);
  END IF;

  phase := random() * 2 * pi();
  INSERT INTO public.classic_bonus_shots (
    user_id, session_id, leaderboard_run_id, difficulty, charge_ms, period_ms,
    target_half_width, phase_rad, prize_amount, rollover_amount, verified_value,
    status, expires_at
  ) VALUES (
    uid, run.id, run.leaderboard_run_id, diff,
    public._classic_bonus_charge_ms(diff), 1450, 0.02, phase,
    public._classic_bonus_prize(diff),
    greatest(0, coalesce(run.verified_value, 0) - 1000000000),
    coalesce(run.verified_value, 0),
    'issued', now() + interval '180 seconds'
  ) RETURNING * INTO shot;

  RETURN public._classic_bonus_state_payload(shot);
END;
$$;

CREATE OR REPLACE FUNCTION public.classic_bonus_shot_arm(p_shot_id uuid, p_track_width_px integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._require_permanent_uid();
  shot public.classic_bonus_shots%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(uid);
  SELECT * INTO shot FROM public.classic_bonus_shots
  WHERE id = p_shot_id AND user_id = uid FOR UPDATE;
  IF shot.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;
  IF shot.status IS DISTINCT FROM 'issued' THEN
    RETURN public._classic_bonus_state_payload(shot);
  END IF;
  IF shot.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_expired');
  END IF;
  UPDATE public.classic_bonus_shots
  SET armed_at = coalesce(armed_at, clock_timestamp()),
      track_width_px = coalesce(
        track_width_px,
        greatest(160, least(640, coalesce(p_track_width_px, 320)))
      ),
      expires_at = greatest(expires_at, now() + interval '180 seconds')
  WHERE id = shot.id
  RETURNING * INTO shot;
  RETURN public._classic_bonus_state_payload(shot) || jsonb_build_object(
    'armed_at', shot.armed_at,
    'server_now', clock_timestamp()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.classic_bonus_shot_resolve(
  p_shot_id uuid,
  p_hold_ms integer,
  p_track_width_px integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._require_permanent_uid();
  shot public.classic_bonus_shots%ROWTYPE;
  elapsed_ms integer;
  hold integer;
  skew integer;
  is_make boolean;
  bank_ref text;
  posted boolean := false;
  track numeric;
  disarm_count integer;
  force_miss boolean := false;
BEGIN
  IF p_shot_id IS NULL OR p_hold_ms IS NULL OR p_hold_ms < 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_args');
  END IF;
  PERFORM public._user_xact_lock(uid);
  SELECT * INTO shot FROM public.classic_bonus_shots
  WHERE id = p_shot_id AND user_id = uid FOR UPDATE;
  IF shot.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;

  IF shot.status = 'resolved' THEN
    RETURN public._classic_bonus_state_payload(shot) || jsonb_build_object(
      'duplicate', true,
      'make', shot.result = 'make',
      'hold_ms', shot.hold_ms
    );
  END IF;
  IF shot.status = 'skipped' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_closed');
  END IF;
  IF shot.armed_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_armed');
  END IF;
  IF p_hold_ms > 120000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'timing_mismatch', 'retryable', false);
  END IF;

  elapsed_ms := greatest(0, floor(extract(epoch from (clock_timestamp() - shot.armed_at)) * 1000)::integer);
  skew := p_hold_ms - elapsed_ms;
  disarm_count := coalesce((shot.metadata->>'disarm_count')::integer, 0);

  IF skew > 600 OR skew < -200 THEN
    IF skew > 0 AND skew <= 2000
       AND coalesce((shot.metadata->>'pending_hold_ms')::integer, -1) = p_hold_ms
       AND coalesce((shot.metadata->>'pending_hold_grace')::boolean, false)
    THEN
      UPDATE public.classic_bonus_shots
      SET metadata = metadata || jsonb_build_object('pending_hold_grace', false, 'grace_accepted', true)
      WHERE id = shot.id;
    ELSIF skew > 0 AND skew <= 2000 THEN
      UPDATE public.classic_bonus_shots
      SET metadata = metadata || jsonb_build_object(
        'pending_hold_ms', p_hold_ms, 'pending_hold_grace', true
      )
      WHERE id = shot.id;
      RETURN jsonb_build_object(
        'ok', false, 'error', 'timing_mismatch',
        'elapsed_ms', elapsed_ms, 'hold_ms', p_hold_ms, 'skew_ms', skew, 'retryable', true
      );
    ELSIF skew < 0 AND disarm_count < 2 THEN
      UPDATE public.classic_bonus_shots
      SET armed_at = NULL,
          metadata = metadata || jsonb_build_object(
            'disarm_count', disarm_count + 1, 'pending_hold_grace', false
          )
      WHERE id = shot.id;
      RETURN jsonb_build_object(
        'ok', false, 'error', 'timing_mismatch',
        'elapsed_ms', elapsed_ms, 'hold_ms', p_hold_ms, 'skew_ms', skew,
        'retryable', true, 'disarmed', true, 'disarm_count', disarm_count + 1
      );
    ELSIF skew < 0 THEN
      force_miss := true;
    ELSE
      RETURN jsonb_build_object(
        'ok', false, 'error', 'timing_mismatch',
        'elapsed_ms', elapsed_ms, 'hold_ms', p_hold_ms, 'skew_ms', skew, 'retryable', false
      );
    END IF;
  END IF;

  hold := greatest(0, p_hold_ms);
  track := greatest(160, least(640, coalesce(shot.track_width_px, p_track_width_px, 320)));
  IF force_miss OR hold < 40 THEN
    is_make := false;
  ELSE
    is_make := public._classic_bonus_overlaps(
      hold, shot.charge_ms, shot.phase_rad, shot.target_half_width, track
    );
  END IF;

  bank_ref := format('classic_shot:%s', shot.session_id::text);
  IF is_make THEN
    posted := public.bank_post(
      uid, shot.prize_amount, 'classic_shot_bonus', bank_ref,
      jsonb_build_object('session_id', shot.session_id, 'shot_id', shot.id, 'difficulty', shot.difficulty)
    );
    IF NOT posted THEN
      SELECT EXISTS (
        SELECT 1 FROM public.bank_ledger
        WHERE user_id = uid
          AND kind = 'classic_shot_bonus'
          AND source_ref = bank_ref
      ) INTO posted;
    END IF;
  END IF;

  UPDATE public.classic_bonus_shots
  SET status = 'resolved',
      hold_ms = hold,
      result = CASE WHEN is_make THEN 'make' ELSE 'miss' END,
      bank_posted = CASE WHEN is_make AND posted THEN true ELSE false END,
      bank_source_ref = CASE WHEN is_make THEN bank_ref ELSE NULL END,
      track_width_px = track,
      metadata = metadata || jsonb_build_object(
        'elapsed_ms', elapsed_ms, 'client_hold_ms', p_hold_ms, 'skew_ms', skew,
        'power', public._halfcourt_power(hold, shot.charge_ms),
        'force_miss', force_miss
      )
  WHERE id = shot.id
  RETURNING * INTO shot;

  RETURN public._classic_bonus_state_payload(shot) || jsonb_build_object(
    'duplicate', false,
    'make', is_make,
    'hold_ms', hold,
    'elapsed_ms', elapsed_ms,
    'skew_ms', skew
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.classic_bonus_shot_skip(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := public._require_permanent_uid();
  run public.classic_run_sessions%ROWTYPE;
  shot public.classic_bonus_shots%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(uid);
  run := public._classic_bonus_require_run(uid, p_session_id);
  SELECT * INTO shot FROM public.classic_bonus_shots
  WHERE user_id = uid AND session_id = run.id FOR UPDATE;
  IF shot.id IS NULL THEN
    INSERT INTO public.classic_bonus_shots (
      user_id, session_id, leaderboard_run_id, difficulty, charge_ms, prize_amount,
      rollover_amount, verified_value, status, expires_at, phase_rad
    ) VALUES (
      uid, run.id, run.leaderboard_run_id, 'easy', 1100, 10000000,
      greatest(0, coalesce(run.verified_value, 0) - 1000000000),
      coalesce(run.verified_value, 0), 'skipped', now() + interval '180 seconds', 0
    ) RETURNING * INTO shot;
    RETURN public._classic_bonus_state_payload(shot);
  END IF;
  IF shot.status = 'resolved' THEN
    RETURN public._classic_bonus_state_payload(shot);
  END IF;
  IF shot.armed_at IS NOT NULL AND shot.status = 'issued' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_armed');
  END IF;
  UPDATE public.classic_bonus_shots SET status = 'skipped' WHERE id = shot.id RETURNING * INTO shot;
  RETURN public._classic_bonus_state_payload(shot);
END;
$$;

-- Stop new automatic Classic trivia issues so old clients cannot stack trivia + shot.
CREATE OR REPLACE FUNCTION public.trivia_issue(p_session_id uuid, p_difficulty text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
BEGIN
  RAISE EXCEPTION 'replaced_by_bonus_shot' USING ERRCODE = 'P0001';
END;
$$;

CREATE OR REPLACE FUNCTION public.trivia_answer(p_challenge_id uuid, p_choice_index integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._require_permanent_uid();
  c public.trivia_challenges%ROWTYPE;
BEGIN
  PERFORM public._user_xact_lock(v_uid);
  SELECT * INTO c FROM public.trivia_challenges
  WHERE id = p_challenge_id AND user_id = v_uid FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'challenge_not_found' USING ERRCODE = 'P0001'; END IF;
  IF c.status IS DISTINCT FROM 'open' OR c.answered_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_answered', 'correct', c.correct, 'paid', 0);
  END IF;
  UPDATE public.trivia_challenges
  SET answered_at = now(), choice_index = p_choice_index, correct = false, status = 'incorrect'
  WHERE id = c.id;
  RETURN jsonb_build_object('ok', false, 'reason', 'replaced_by_bonus_shot', 'correct', false, 'paid', 0);
END;
$$;

REVOKE ALL ON FUNCTION public.classic_bonus_shot_state(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.classic_bonus_shot_begin(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.classic_bonus_shot_arm(uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.classic_bonus_shot_resolve(uuid, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.classic_bonus_shot_skip(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classic_bonus_shot_state(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.classic_bonus_shot_begin(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.classic_bonus_shot_arm(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.classic_bonus_shot_resolve(uuid, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.classic_bonus_shot_skip(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public._classic_bonus_charge_ms(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._classic_bonus_prize(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._classic_bonus_overlaps(integer, integer, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._classic_bonus_require_run(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._classic_bonus_session_payload(public.classic_bonus_shots) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._classic_bonus_state_payload(public.classic_bonus_shots) FROM PUBLIC, anon, authenticated;
