-- Level progression + Bank milestone rewards + profile icons (permanent accounts).
--
-- XP
--   xp_grant_ledger (20261129_1) already holds Trivia Run / Daily XP. This adds server XP for
--   verified Classic runs (user_leaderboard_runs) and finished private 1V1 v2 matches, using the
--   same formulas as lib/tradeup/xp (no rate changes), and backfills history. Level = XP curve
--   in lib/tradeup/xp/config.ts (100 * 1.18^(level-1) per level).
--
-- Rewards (lib/tradeup/progression/config.ts mirrors this catalog)
--   level:N   one time per account. Coins → coin_ledger 'level_reward'; Bank → bank_ledger
--             'level_reward'; icons are recorded on the claim row.
--   bank:N    N-th $250M step of the player's peak Bank (bank_peak), so spending never re-arms
--             a milestone. Steps repeat each $1B cycle: 200 / 400 / 600 / 1,000 coins.
--             Wall of Fame induction stays the existing bank_accounts trigger.
--   Players who already finished whole $1B cycles before launch start from their current cycle
--   (progression_state.bank_ms_baseline); earlier cycles are not paid retroactively.
--
-- Every claim locks the player's progression row, re-checks eligibility server-side, and is
-- idempotent on (user_id, reward_key) plus the coin / bank ledger unique source refs.
-- Safe to re-run.

-- ── Ledger kinds ─────────────────────────────────────────────────────────────
-- Merge from (1) existing ledger rows, (2) constraint text (quoted IN or ANY),
-- (3) required kinds. Never rebuild from constraint-only regex — ANY('{a,b}')
-- has no per-kind quotes and would wipe spend/welcome on re-run.
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'coin_ledger_kind_check';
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
    SELECT unnest(ARRAY[
      'admin_adjustment', 'iap_grant', 'iap_refund', 'welcome', 'run_award', 'spend',
      'trivia_run', 'daily_login', 'daily_challenge', 'daily_trivia',
      'level_reward', 'bank_milestone', 'h2h_entry', 'h2h_payout', 'h2h_refund'
    ])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;
  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );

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
    SELECT unnest(ARRAY['level_reward', 'bank_milestone', 'admin_adjustment'])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;
  ALTER TABLE public.bank_ledger DROP CONSTRAINT IF EXISTS bank_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;

-- ── XP math (mirrors lib/tradeup/xp/config.ts) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.xp_classic_run_for(p_value bigint)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (
    50
    + CASE WHEN coalesce(p_value, 0) <= 0 THEN 0
        ELSE floor(least(1::numeric, p_value::numeric / 1000000000) * 100 + 0.5)::integer END
    + CASE WHEN coalesce(p_value, 0) >= 1000000000 THEN 100 ELSE 0 END
  )::integer;
$$;

CREATE OR REPLACE FUNCTION public.xp_level_for(p_total bigint)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_level integer := 1;
  v_rem bigint := greatest(0, coalesce(p_total, 0));
  v_need bigint;
BEGIN
  LOOP
    v_need := floor(100 * power(1.18::float8, v_level - 1) + 0.5)::bigint;
    EXIT WHEN v_rem < v_need OR v_level >= 10000;
    v_rem := v_rem - v_need;
    v_level := v_level + 1;
  END LOOP;
  RETURN v_level;
END;
$$;

CREATE OR REPLACE FUNCTION public.xp_total_for(p_uid uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT coalesce(sum(xp), 0)::bigint FROM public.xp_grant_ledger WHERE user_id = p_uid;
$$;

REVOKE ALL ON FUNCTION public.xp_total_for(uuid) FROM PUBLIC, anon, authenticated;

-- ── Server XP: verified Classic runs ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._xp_on_classic_run()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  PERFORM public._xp_grant(
    NEW.user_id,
    public.xp_classic_run_for(NEW.verified_value),
    'classic_run',
    'classic:' || NEW.id::text
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._xp_on_classic_run() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS xp_on_classic_run_trg ON public.user_leaderboard_runs;
CREATE TRIGGER xp_on_classic_run_trg
  AFTER INSERT ON public.user_leaderboard_runs
  FOR EACH ROW EXECUTE FUNCTION public._xp_on_classic_run();

-- ── Server XP: finished private 1V1 (v2 turn rooms) ──────────────────────────
-- Winner 150, loss / tie 50 (lib/tradeup/xp/award.ts). A player who forfeits earns nothing.
CREATE OR REPLACE FUNCTION public._xp_on_h2h_finish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_ref text;
BEGIN
  IF NEW.phase IS DISTINCT FROM 'finished' OR OLD.phase IS NOT DISTINCT FROM 'finished' THEN
    RETURN NEW;
  END IF;
  IF NEW.winner_player IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = NEW.room_id AND coalesce(r.turn_seconds, 0) > 0) THEN
    RETURN NEW;
  END IF;
  v_ref := format('h2h:%s:m%s', NEW.room_id, NEW.match_seq);
  IF NEW.forfeit_player IS DISTINCT FROM 1 THEN
    PERFORM public._xp_grant(NEW.p1_user_id, CASE WHEN NEW.winner_player = 1 THEN 150 ELSE 50 END, 'h2h_match', v_ref);
  END IF;
  IF NEW.forfeit_player IS DISTINCT FROM 2 THEN
    PERFORM public._xp_grant(NEW.p2_user_id, CASE WHEN NEW.winner_player = 2 THEN 150 ELSE 50 END, 'h2h_match', v_ref);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._xp_on_h2h_finish() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS xp_on_h2h_finish_trg ON public.h2h_matches;
CREATE TRIGGER xp_on_h2h_finish_trg
  AFTER UPDATE ON public.h2h_matches
  FOR EACH ROW EXECUTE FUNCTION public._xp_on_h2h_finish();

-- Backfill history (idempotent on the same refs).
INSERT INTO public.xp_grant_ledger (user_id, source_ref, kind, xp, created_at)
SELECT r.user_id, 'classic:' || r.id::text, 'classic_run', public.xp_classic_run_for(r.verified_value), r.achieved_at
FROM public.user_leaderboard_runs r
ON CONFLICT (user_id, source_ref) DO NOTHING;

INSERT INTO public.xp_grant_ledger (user_id, source_ref, kind, xp, created_at)
SELECT x.uid, format('h2h:%s:m%s', m.room_id, m.match_seq), 'h2h_match', x.xp, m.updated_at
FROM public.h2h_matches m
JOIN public.rooms r ON r.id = m.room_id AND coalesce(r.turn_seconds, 0) > 0
CROSS JOIN LATERAL (
  VALUES
    (m.p1_user_id, CASE WHEN m.winner_player = 1 THEN 150 ELSE 50 END, 1),
    (m.p2_user_id, CASE WHEN m.winner_player = 2 THEN 150 ELSE 50 END, 2)
) AS x(uid, xp, num)
WHERE m.phase = 'finished'
  AND m.winner_player IS NOT NULL
  AND m.forfeit_player IS DISTINCT FROM x.num
ON CONFLICT (user_id, source_ref) DO NOTHING;

-- ── Reward catalog ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.progression_level_reward(p_level integer)
RETURNS TABLE (coins bigint, bank bigint, icon text)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT c.coins, c.bank, c.icon
  FROM (VALUES
    (3, 100::bigint, 0::bigint, NULL::text),
    (5, 0, 5000000, NULL),
    (7, 150, 0, NULL),
    (10, 250, 0, 'gold'),
    (15, 0, 10000000, NULL),
    (20, 300, 0, 'emerald'),
    (25, 400, 0, NULL),
    (30, 0, 15000000, 'inferno'),
    (35, 500, 0, NULL),
    (40, 500, 0, 'diamond'),
    (45, 0, 20000000, NULL),
    (50, 1000, 0, 'crown')
  ) AS c(level, coins, bank, icon)
  WHERE c.level = p_level;
$$;

CREATE OR REPLACE FUNCTION public.progression_bank_step_coins(p_index integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE ((greatest(1, p_index) - 1) % 4) + 1
    WHEN 1 THEN 200 WHEN 2 THEN 400 WHEN 3 THEN 600 ELSE 1000 END::bigint;
$$;

-- ── Per-account state + claims ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.progression_state (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  profile_icon text NOT NULL DEFAULT 'chrome'
    CHECK (profile_icon IN ('chrome', 'gold', 'emerald', 'inferno', 'diamond', 'crown')),
  bank_ms_baseline integer NOT NULL DEFAULT 0 CHECK (bank_ms_baseline >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.progression_claims (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  reward_key text NOT NULL CHECK (reward_key ~ '^(level|bank):[0-9]{1,6}$'),
  coins bigint NOT NULL DEFAULT 0,
  bank bigint NOT NULL DEFAULT 0,
  icon text,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, reward_key)
);

ALTER TABLE public.progression_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.progression_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.progression_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.progression_claims FROM PUBLIC, anon, authenticated;

-- Existing Banks start from their current $1B cycle.
INSERT INTO public.progression_state (user_id, bank_ms_baseline)
SELECT a.user_id, (floor(public.bank_peak(a.user_id)::numeric / 1000000000) * 4)::integer
FROM public.bank_accounts a
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public._progression_require_user()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'permanent_account_required' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public._progression_require_user() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._progression_snapshot(p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_state public.progression_state%ROWTYPE;
  v_total bigint := public.xp_total_for(p_uid);
  v_level integer := public.xp_level_for(v_total);
  v_peak bigint := public.bank_peak(p_uid);
  v_balance bigint := coalesce((SELECT balance FROM public.bank_accounts WHERE user_id = p_uid), 0);
  v_coins bigint := coalesce((SELECT balance FROM public.coin_accounts WHERE user_id = p_uid), 0);
  v_steps integer := floor(v_peak::numeric / 250000000)::integer;
  v_claimed text[];
  v_claimable text[];
  v_icons text[];
BEGIN
  SELECT * INTO v_state FROM public.progression_state WHERE user_id = p_uid;
  SELECT coalesce(array_agg(reward_key ORDER BY claimed_at, reward_key), ARRAY[]::text[])
    INTO v_claimed FROM public.progression_claims WHERE user_id = p_uid;

  SELECT coalesce(array_agg(k ORDER BY ord), ARRAY[]::text[]) INTO v_claimable
  FROM (
    SELECT 'level:' || l AS k, l AS ord
    FROM unnest(ARRAY[3, 5, 7, 10, 15, 20, 25, 30, 35, 40, 45, 50]) AS l
    WHERE l <= v_level
    UNION ALL
    SELECT 'bank:' || n, 100000 + n
    FROM generate_series(coalesce(v_state.bank_ms_baseline, 0) + 1, greatest(v_steps, 0)) AS n
  ) c
  WHERE NOT (c.k = ANY (v_claimed))
  LIMIT 200;

  SELECT ARRAY['chrome'] || coalesce(array_agg(icon ORDER BY claimed_at), ARRAY[]::text[])
    INTO v_icons FROM public.progression_claims WHERE user_id = p_uid AND icon IS NOT NULL;

  RETURN jsonb_build_object(
    'total_xp', v_total,
    'level', v_level,
    'bank_balance', v_balance,
    'bank_peak', v_peak,
    'bank_baseline', coalesce(v_state.bank_ms_baseline, 0),
    'coin_balance', v_coins,
    'claimed', to_jsonb(v_claimed),
    'claimable', to_jsonb(v_claimable),
    'unlocked_icons', to_jsonb(v_icons),
    'profile_icon', coalesce(v_state.profile_icon, 'chrome')
  );
END;
$$;

REVOKE ALL ON FUNCTION public._progression_snapshot(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_progression()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._progression_require_user();
BEGIN
  INSERT INTO public.progression_state (user_id) VALUES (v_uid) ON CONFLICT (user_id) DO NOTHING;
  RETURN public._progression_snapshot(v_uid);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_progression() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_progression() TO authenticated;

-- Claim one reward. Re-checks eligibility under a row lock; replays return already=true.
CREATE OR REPLACE FUNCTION public.claim_progression_reward(p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._progression_require_user();
  v_state public.progression_state%ROWTYPE;
  v_key text := lower(trim(coalesce(p_key, '')));
  v_m text[];
  v_n integer;
  v_coins bigint := 0;
  v_bank bigint := 0;
  v_icon text;
  v_rows integer;
  v_cycle integer;
  v_step integer;
BEGIN
  INSERT INTO public.progression_state (user_id) VALUES (v_uid) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_state FROM public.progression_state WHERE user_id = v_uid FOR UPDATE;

  v_m := regexp_match(v_key, '^(level|bank):([0-9]{1,6})$');
  IF v_m IS NULL THEN
    RAISE EXCEPTION 'invalid_reward' USING ERRCODE = '22023';
  END IF;
  v_n := v_m[2]::integer;

  IF EXISTS (SELECT 1 FROM public.progression_claims WHERE user_id = v_uid AND reward_key = v_key) THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'key', v_key)
      || jsonb_build_object('state', public._progression_snapshot(v_uid));
  END IF;

  IF v_m[1] = 'level' THEN
    SELECT r.coins, r.bank, r.icon INTO v_coins, v_bank, v_icon FROM public.progression_level_reward(v_n) r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_reward' USING ERRCODE = '22023';
    END IF;
    IF public.xp_level_for(public.xp_total_for(v_uid)) < v_n THEN
      RAISE EXCEPTION 'reward_locked' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF v_n <= v_state.bank_ms_baseline OR public.bank_peak(v_uid) < v_n::bigint * 250000000 THEN
      RAISE EXCEPTION 'reward_locked' USING ERRCODE = 'P0001';
    END IF;
    v_coins := public.progression_bank_step_coins(v_n);
  END IF;

  INSERT INTO public.progression_claims (user_id, reward_key, coins, bank, icon)
  VALUES (v_uid, v_key, v_coins, v_bank, v_icon)
  ON CONFLICT (user_id, reward_key) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'key', v_key)
      || jsonb_build_object('state', public._progression_snapshot(v_uid));
  END IF;

  IF v_coins > 0 THEN
    PERFORM public.coin_post(v_uid, v_coins,
      CASE WHEN v_m[1] = 'level' THEN 'level_reward' ELSE 'bank_milestone' END,
      v_key, jsonb_build_object('reward', v_key));
  END IF;
  IF v_bank > 0 THEN
    PERFORM public.bank_post(v_uid, v_bank, 'level_reward', v_key, jsonb_build_object('reward', v_key));
  END IF;

  v_cycle := CASE WHEN v_m[1] = 'bank' THEN ((v_n - 1) / 4) + 1 ELSE NULL END;
  v_step := CASE WHEN v_m[1] = 'bank' THEN ((v_n - 1) % 4) + 1 ELSE NULL END;

  RETURN jsonb_build_object(
    'ok', true,
    'already', false,
    'key', v_key,
    'coins', v_coins,
    'bank', v_bank,
    'icon', v_icon,
    'cycle', v_cycle,
    'step', v_step,
    'wall_of_fame', coalesce(v_step = 4 AND EXISTS (SELECT 1 FROM public.wall_of_fame WHERE user_id = v_uid), false),
    'state', public._progression_snapshot(v_uid)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_progression_reward(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_progression_reward(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_my_profile_icon(p_icon text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := public._progression_require_user();
  v_icon text := lower(trim(coalesce(p_icon, '')));
BEGIN
  IF v_icon NOT IN ('chrome', 'gold', 'emerald', 'inferno', 'diamond', 'crown') THEN
    RAISE EXCEPTION 'invalid_icon' USING ERRCODE = '22023';
  END IF;
  IF v_icon <> 'chrome' AND NOT EXISTS (
    SELECT 1 FROM public.progression_claims WHERE user_id = v_uid AND icon = v_icon
  ) THEN
    RAISE EXCEPTION 'icon_locked' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.progression_state (user_id, profile_icon) VALUES (v_uid, v_icon)
  ON CONFLICT (user_id) DO UPDATE SET profile_icon = EXCLUDED.profile_icon, updated_at = now();
  RETURN v_icon;
END;
$$;

REVOKE ALL ON FUNCTION public.set_my_profile_icon(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_my_profile_icon(text) TO authenticated;

-- Public: selected icons for usernames shown on boards (icon id only).
CREATE OR REPLACE FUNCTION public.get_profile_icons(p_usernames text[])
RETURNS TABLE (username text, icon text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT p.username, s.profile_icon
  FROM public.profiles p
  JOIN public.progression_state s ON s.user_id = p.user_id
  WHERE p.username_normalized = ANY (
    SELECT lower(u) FROM unnest(coalesce(p_usernames, ARRAY[]::text[])) AS u LIMIT 200
  )
  AND s.profile_icon <> 'chrome';
$$;

REVOKE ALL ON FUNCTION public.get_profile_icons(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_profile_icons(text[]) TO anon, authenticated;
