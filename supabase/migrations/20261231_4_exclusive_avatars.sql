-- Exclusive profile avatars. Bank milestones grant them from lifetime peak, including players who
-- already passed $250M / $500M / $750M. The Red Diamond is stored the same way and is only granted
-- by a server-verified Rivals claim. Drop odds stay unset (no avatar roll) until they are chosen.
-- Safe to re-run.

BEGIN;

ALTER TABLE public.progression_state DROP CONSTRAINT IF EXISTS progression_state_profile_icon_check;
ALTER TABLE public.progression_state
  ADD CONSTRAINT progression_state_profile_icon_check
  CHECK (profile_icon IN (
    'chrome', 'gold', 'emerald', 'inferno', 'diamond', 'crown',
    'bank250', 'bank500', 'bank750', 'red-diamond'
  ));

CREATE TABLE IF NOT EXISTS public.avatar_grants (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  avatar text NOT NULL,
  source_ref text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, avatar)
);
ALTER TABLE public.avatar_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avatar_grants FROM PUBLIC, anon, authenticated;

ALTER TABLE public.rivals_results ADD COLUMN IF NOT EXISTS avatar_reward text;

-- Grants every Bank avatar this peak has reached. Never removes one.
CREATE OR REPLACE FUNCTION public._avatar_sync_bank(p_uid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_peak bigint := public.bank_peak(p_uid);
BEGIN
  IF v_peak >= 250000000 THEN
    INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
    VALUES (p_uid, 'bank250', 'bank:250') ON CONFLICT DO NOTHING;
  END IF;
  IF v_peak >= 500000000 THEN
    INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
    VALUES (p_uid, 'bank500', 'bank:500') ON CONFLICT DO NOTHING;
  END IF;
  IF v_peak >= 750000000 THEN
    INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
    VALUES (p_uid, 'bank750', 'bank:750') ON CONFLICT DO NOTHING;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._avatar_sync_bank(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._avatar_owned(p_uid uuid, p_avatar text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT p_avatar = 'chrome' OR EXISTS (
    SELECT 1 FROM public.avatar_grants WHERE user_id = p_uid AND avatar = p_avatar
  );
$$;
REVOKE ALL ON FUNCTION public._avatar_owned(uuid, text) FROM PUBLIC, anon, authenticated;

-- Same snapshot the client already reads, with exclusive avatars added to the unlocked list.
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
  v_steps integer := least(4, floor(v_peak::numeric / 250000000)::integer);
  v_claimed text[];
  v_claimable text[];
  v_icons text[];
  v_icon text;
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
    FROM generate_series(
      coalesce(v_state.bank_ms_baseline, 0) + 1,
      greatest(v_steps, 0)
    ) AS n
    WHERE n <= 4
  ) c
  WHERE NOT (c.k = ANY (v_claimed))
  LIMIT 200;

  SELECT ARRAY['chrome'] || coalesce(array_agg(icon ORDER BY claimed_at), ARRAY[]::text[])
    INTO v_icons FROM public.progression_claims WHERE user_id = p_uid AND icon IS NOT NULL;
  SELECT coalesce(v_icons, ARRAY['chrome']) || coalesce(array_agg(avatar ORDER BY granted_at), ARRAY[]::text[])
    INTO v_icons FROM public.avatar_grants WHERE user_id = p_uid;

  v_icon := coalesce(v_state.profile_icon, 'chrome');
  IF NOT public._avatar_owned(p_uid, v_icon) AND v_icon NOT IN ('gold', 'emerald', 'inferno', 'diamond', 'crown') THEN
    v_icon := 'chrome';
  END IF;
  -- Retired basketball icons stay in history. The live mark is the silhouette or an exclusive avatar.
  IF v_icon IN ('gold', 'emerald', 'inferno', 'diamond', 'crown') THEN
    v_icon := 'chrome';
  END IF;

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
    'profile_icon', v_icon
  );
END;
$$;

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
  PERFORM public._avatar_sync_bank(v_uid);
  RETURN public._progression_snapshot(v_uid);
END;
$$;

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
    PERFORM public._avatar_sync_bank(v_uid);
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
    IF v_n < 1 OR v_n > 4 THEN
      RAISE EXCEPTION 'invalid_reward' USING ERRCODE = '22023';
    END IF;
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
    PERFORM public._avatar_sync_bank(v_uid);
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

  PERFORM public._avatar_sync_bank(v_uid);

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
  PERFORM public._avatar_sync_bank(v_uid);
  IF v_icon NOT IN ('chrome', 'bank250', 'bank500', 'bank750', 'red-diamond') THEN
    RAISE EXCEPTION 'invalid_icon' USING ERRCODE = '22023';
  END IF;
  IF NOT public._avatar_owned(v_uid, v_icon) THEN
    RAISE EXCEPTION 'icon_locked' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.progression_state (user_id, profile_icon) VALUES (v_uid, v_icon)
  ON CONFLICT (user_id) DO UPDATE SET profile_icon = EXCLUDED.profile_icon, updated_at = now();
  RETURN v_icon;
END;
$$;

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
  AND s.profile_icon IN ('bank250', 'bank500', 'bank750', 'red-diamond')
  AND public._avatar_owned(p.user_id, s.profile_icon);
$$;

CREATE OR REPLACE FUNCTION public.get_profile_icons_by_user(p_ids uuid[])
RETURNS TABLE (user_id uuid, icon text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT s.user_id, s.profile_icon
  FROM public.progression_state s
  WHERE s.user_id = ANY ((coalesce(p_ids, ARRAY[]::uuid[]))[1:20])
    AND s.profile_icon IN ('bank250', 'bank500', 'bank750', 'red-diamond')
    AND public._avatar_owned(s.user_id, s.profile_icon);
$$;

REVOKE ALL ON FUNCTION public.get_profile_icons(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_profile_icons(text[]) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_profile_icons_by_user(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_profile_icons_by_user(uuid[]) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.set_my_profile_icon(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_my_profile_icon(text) TO authenticated;
REVOKE ALL ON FUNCTION public.get_my_progression() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_progression() TO authenticated;
REVOKE ALL ON FUNCTION public.claim_progression_reward(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_progression_reward(text) TO authenticated;

-- Rivals: an avatar prize is stored at settlement and granted only when the player claims it.
-- No reward row names an avatar yet, so today's odds are unchanged.
CREATE OR REPLACE FUNCTION public._rivals_settle_group(p_group bigint, p_at timestamp with time zone)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET row_security TO 'off'
AS $function$
DECLARE
  g rivals_groups%ROWTYPE;
  d rivals_days%ROWTYPE;
  r record;
  v_podium jsonb;
  v_prize jsonb;
  v_bank bigint;
  v_xp integer;
  v_coins bigint;
  v_roll integer;
  v_spot numeric;
  v_coin_roll integer;
  v_avatar text;
  v_avatar_roll integer;
BEGIN
  SELECT * INTO g FROM rivals_groups WHERE id = p_group FOR NO KEY UPDATE;
  IF g.id IS NULL OR g.settled_at IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO d FROM rivals_days WHERE day = g.day;
  IF p_at < d.ends_at + make_interval(secs => (d.config->>'settle_grace_seconds')::integer) THEN RETURN false; END IF;

  UPDATE rivals_entries e
  SET final_rank = s.rank, final_earned = s.earned, final_reached_at = s.reached_at, name = s.name
  FROM public._rivals_standings(g.id, d.ends_at) s
  WHERE e.group_id = g.id AND e.seat = s.seat;

  SELECT jsonb_agg(jsonb_build_object('name', name, 'earned', final_earned, 'me', false, 'seat', seat) ORDER BY final_rank)
  INTO v_podium FROM rivals_entries WHERE group_id = g.id AND final_rank <= 3;

  FOR r IN SELECT * FROM rivals_entries WHERE group_id = g.id AND user_id IS NOT NULL ORDER BY user_id LOOP
    v_bank := 0; v_xp := 0; v_coins := 0; v_roll := NULL; v_spot := NULL; v_coin_roll := NULL; v_prize := NULL;
    v_avatar := NULL; v_avatar_roll := NULL;
    IF r.final_earned > 0 THEN
      SELECT value INTO v_prize FROM jsonb_array_elements(d.config->'rewards')
      WHERE r.final_rank BETWEEN (value->>'from')::integer AND (value->>'to')::integer;
    END IF;
    IF v_prize IS NOT NULL THEN
      v_roll := public._rivals_roll();
      v_spot := public._rivals_spot();
      v_bank := coalesce(public._rivals_prize(v_prize->'bank', v_roll, v_spot), 0);
      v_xp := coalesce((v_prize->>'xp')::integer, 0);
      IF v_prize ? 'coins' THEN
        v_coin_roll := public._rivals_roll();
        IF v_coin_roll < (v_prize#>>'{coins,bps}')::integer THEN v_coins := (v_prize#>>'{coins,amount}')::bigint; END IF;
      END IF;
      -- Top 3 only, and only once odds are set. A player who already owns it cannot win it again.
      IF r.final_rank <= 3 AND v_prize ? 'avatar'
         AND coalesce((v_prize#>>'{avatar,bps}')::integer, 0) > 0
         AND (v_prize#>>'{avatar,id}') = 'red-diamond'
         AND NOT public._avatar_owned(r.user_id, 'red-diamond') THEN
        v_avatar_roll := public._rivals_roll();
        IF v_avatar_roll < (v_prize#>>'{avatar,bps}')::integer THEN v_avatar := 'red-diamond'; END IF;
      END IF;
    END IF;

    INSERT INTO rivals_results (user_id, day, rank, group_size, earned, bank_reward, xp_reward, coin_reward, avatar_reward, rolls, podium, claimed_at)
    VALUES (r.user_id, g.day, r.final_rank, (d.config->>'group_size')::integer, r.final_earned, v_bank, v_xp, v_coins, v_avatar,
      jsonb_strip_nulls(jsonb_build_object('bank', v_roll, 'spot', v_spot, 'coins', v_coin_roll, 'avatar', v_avatar_roll)),
      (SELECT jsonb_agg((p - 'seat') || jsonb_build_object('me', (p->>'seat')::integer = r.seat) ORDER BY o)
       FROM jsonb_array_elements(v_podium) WITH ORDINALITY AS x(p, o)),
      CASE WHEN v_bank > 0 OR v_xp > 0 OR v_coins > 0 OR v_avatar IS NOT NULL THEN NULL ELSE p_at END)
    ON CONFLICT (user_id, day) DO NOTHING;
  END LOOP;

  UPDATE rivals_entries SET ticks = NULL, gains = NULL WHERE group_id = g.id;
  UPDATE rivals_groups SET settled_at = p_at WHERE id = g.id;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public._rivals_claim(p_user uuid, p_day date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET row_security TO 'off'
AS $function$
DECLARE
  r rivals_results%ROWTYPE;
  v_ref text := 'rivals:' || p_day::text;
  v_paid boolean := false;
BEGIN
  PERFORM public._user_xact_lock(p_user);
  SELECT * INTO r FROM rivals_results WHERE user_id = p_user AND day = p_day FOR UPDATE;
  IF r.user_id IS NULL OR (r.bank_reward = 0 AND r.xp_reward = 0 AND r.coin_reward = 0 AND r.avatar_reward IS NULL) THEN
    RAISE EXCEPTION 'nothing_to_claim' USING ERRCODE = 'P0001';
  END IF;

  IF r.claimed_at IS NULL THEN
    IF r.bank_reward > 0 THEN
      PERFORM public.bank_post(p_user, r.bank_reward, 'rivals_reward', v_ref,
        jsonb_build_object('day', r.day, 'rank', r.rank, 'earned', r.earned, 'rolls', r.rolls));
    END IF;
    IF r.coin_reward > 0 THEN
      PERFORM public.coin_post(p_user, r.coin_reward, 'rivals_reward', v_ref,
        jsonb_build_object('day', r.day, 'rank', r.rank, 'rolls', r.rolls));
    END IF;
    IF r.xp_reward > 0 THEN PERFORM public._xp_grant(p_user, r.xp_reward, 'rivals_reward', v_ref); END IF;
    IF r.avatar_reward = 'red-diamond' THEN
      INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
      VALUES (p_user, 'red-diamond', v_ref) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE rivals_results SET claimed_at = now(), seen_at = coalesce(seen_at, now()) WHERE user_id = p_user AND day = p_day;
    v_paid := true;
  END IF;

  RETURN jsonb_build_object(
    'day', r.day, 'rank', r.rank, 'paid_now', v_paid,
    'bank', r.bank_reward, 'xp', r.xp_reward, 'coins', r.coin_reward, 'avatar', r.avatar_reward,
    'bank_balance', coalesce((SELECT balance FROM bank_accounts WHERE user_id = p_user), 0),
    'coin_balance', coalesce((SELECT balance FROM coin_accounts WHERE user_id = p_user), 0),
    'xp_total', public.xp_total_for(p_user)
  );
END;
$function$;

-- Backfill every account whose lifetime peak already cleared a Bank milestone.
INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
SELECT a.user_id, v.avatar, v.source_ref
FROM public.bank_accounts a
CROSS JOIN (VALUES
  ('bank250', 'bank:250', 250000000::bigint),
  ('bank500', 'bank:500', 500000000::bigint),
  ('bank750', 'bank:750', 750000000::bigint)
) AS v(avatar, source_ref, need)
WHERE public.bank_peak(a.user_id) >= v.need
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
