-- =============================================================================
-- STAGING FIRST — Daily Coach Pacific midnight + Classic progress fix
-- Production: do NOT apply until approved.
-- Same body as migrations/20261130_2_daily_pacific_classic_progress.sql
-- =============================================================================

-- Daily Coach's Clipboard: Pacific midnight + verified Classic progress.
--
-- Root causes:
-- 1) Day boundary used UTC midnight (~4–5pm Pacific), so the clipboard reset early.
-- 2) Classic challenge counted coin_ledger run_award only. Legacy
--    submit_classic_leaderboard_lineup (and cap-skipped awards) insert
--    user_leaderboard_runs without run_award → "Finish a Classic Run" stayed 0.
--
-- Fix: America/Los_Angeles calendar day (DST-safe) for all daily engagement day
-- helpers, and count verified Classic runs for the classic challenge.
-- Idempotent. Does not touch XP/coins/bank balances or lifetime stats.

CREATE OR REPLACE FUNCTION public._daily_utc_today()
RETURNS date
LANGUAGE sql
STABLE
AS $$
  -- Name kept for callers; value is the Pacific calendar date.
  SELECT (timezone('America/Los_Angeles', now()))::date;
$$;

CREATE OR REPLACE FUNCTION public._utc_day_start(p_day date)
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$
  -- Instant of 00:00 America/Los_Angeles on p_day (handles PST/PDT).
  SELECT (p_day::timestamp AT TIME ZONE 'America/Los_Angeles');
$$;

CREATE OR REPLACE FUNCTION public._daily_classic_progress(p_uid uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  -- Verified Classic completions for today's Pacific day (leaderboard runs).
  SELECT count(*)::integer
  FROM public.user_leaderboard_runs r
  WHERE r.user_id = p_uid
    AND r.achieved_at >= public._utc_day_start(public._daily_utc_today());
$$;

REVOKE ALL ON FUNCTION public._daily_classic_progress(uuid) FROM PUBLIC, anon, authenticated;

-- claimed must be boolean false (not JSON null) when the key is absent.
CREATE OR REPLACE FUNCTION public._daily_state_json(p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public SET row_security = off
AS $$
DECLARE
  d public.daily_engagement%ROWTYPE;
  v_cfg public.game_feature_config%ROWTYPE;
  v_today date := public._daily_utc_today();
  v_login_ready boolean;
  v_streak integer;
  v_next_day integer;
  v_kind text;
  v_progress integer;
  v_goal integer;
  v_list jsonb := '[]'::jsonb;
  a public.daily_trivia_attempts%ROWTYPE;
BEGIN
  d := public._daily_ensure(p_uid);
  v_cfg := public._game_feature_config();
  v_login_ready := d.last_login_claim_date IS DISTINCT FROM v_today;
  v_streak := CASE
    WHEN d.last_login_claim_date IS NULL THEN 0
    WHEN d.last_login_claim_date >= v_today - 1 THEN d.streak_day
    ELSE 0
  END;
  v_next_day := CASE
    WHEN NOT v_login_ready THEN greatest(1, d.streak_day)
    WHEN d.last_login_claim_date = v_today - 1 THEN (d.streak_day % 7) + 1
    ELSE 1
  END;

  FOREACH v_kind IN ARRAY ARRAY['classic', 'trivia_clear', 'trivia_correct'] LOOP
    v_goal := greatest(1, public._cfg_int(v_cfg.daily, ARRAY['challenges', v_kind, 'goal'], 1));
    v_progress := CASE v_kind
      WHEN 'classic' THEN public._daily_classic_progress(p_uid)
      WHEN 'trivia_clear' THEN d.trivia_clear_progress
      ELSE d.trivia_correct_progress
    END;
    v_list := v_list || jsonb_build_array(jsonb_build_object(
      'kind', v_kind,
      'goal', v_goal,
      'progress', least(v_goal, v_progress),
      'claimed', coalesce((d.claimed ->> v_kind) = v_today::text, false),
      'coins', public._cfg_int(v_cfg.daily, ARRAY['challenges', v_kind, 'coins'], 0),
      'xp', public._cfg_int(v_cfg.daily, ARRAY['challenges', v_kind, 'xp'], 0)
    ));
  END LOOP;

  SELECT * INTO a FROM public.daily_trivia_attempts
  WHERE user_id = p_uid AND question_date = v_today;
  IF a.user_id IS NOT NULL AND a.status = 'open' AND now() > a.expires_at + interval '2 seconds' THEN
    UPDATE public.daily_trivia_attempts
    SET status = 'expired', correct = false, answered_at = now()
    WHERE user_id = p_uid AND question_date = v_today
    RETURNING * INTO a;
  END IF;

  RETURN jsonb_build_object(
    'utc_today', v_today,
    'server_now', now(),
    'resets_at', public._utc_day_start(v_today + 1),
    'streak_day', v_streak,
    'login', jsonb_build_object(
      'claimable', v_login_ready,
      'next_day', v_next_day,
      'coins', public._cfg_int(v_cfg.daily, ARRAY['login_coins', (v_next_day - 1)::text], 25),
      'xp', public._cfg_int(v_cfg.daily, ARRAY['login_xp', (v_next_day - 1)::text], 10),
      'rewards_coins', v_cfg.daily -> 'login_coins',
      'rewards_xp', v_cfg.daily -> 'login_xp',
      'login_total', d.login_total
    ),
    'challenges', v_list,
    'daily_trivia', jsonb_build_object(
      'status', coalesce(a.status, 'unissued'),
      'coins', public._cfg_int(v_cfg.daily, ARRAY['daily_trivia_coins'], 100),
      'xp', public._cfg_int(v_cfg.daily, ARRAY['daily_trivia_xp'], 30),
      'seconds', public._cfg_int(v_cfg.daily, ARRAY['daily_trivia_seconds'], 30)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public._daily_state_json(uuid) FROM PUBLIC, anon, authenticated;
