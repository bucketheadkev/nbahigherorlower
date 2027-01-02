-- Swap exclusive avatar unlocks. Artwork ids stay the same.
-- Black & Gold (bank750) becomes the Rivals exclusive.
-- Red Diamond (red-diamond) becomes the $750M Bank milestone.
-- Existing grants are preserved. Legacy $750M owners keep bank750 and are not also granted red-diamond.
-- Rivals odds (bps) stay unchanged. Safe to re-run.

BEGIN;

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
    -- Players who already earned Black & Gold from the old $750M gift keep it.
    IF EXISTS (
      SELECT 1 FROM public.avatar_grants
      WHERE user_id = p_uid AND avatar = 'bank750' AND source_ref LIKE 'bank:%'
    ) THEN
      NULL;
    ELSE
      INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
      VALUES (p_uid, 'red-diamond', 'bank:750') ON CONFLICT DO NOTHING;
    END IF;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._avatar_sync_bank(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._avatar_bank_icon(p_uid uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT CASE
    WHEN greatest(coalesce(a.peak_balance, 0), coalesce(a.balance, 0)) >= 750000000
      AND public._avatar_owned(p_uid, 'red-diamond') THEN 'red-diamond'
    WHEN greatest(coalesce(a.peak_balance, 0), coalesce(a.balance, 0)) >= 750000000
      AND public._avatar_owned(p_uid, 'bank750') THEN 'bank750'
    WHEN greatest(coalesce(a.peak_balance, 0), coalesce(a.balance, 0)) >= 500000000 THEN 'bank500'
    WHEN greatest(coalesce(a.peak_balance, 0), coalesce(a.balance, 0)) >= 250000000 THEN 'bank250'
    ELSE NULL
  END
  FROM public.bank_accounts a
  WHERE a.user_id = p_uid;
$$;
REVOKE ALL ON FUNCTION public._avatar_bank_icon(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._avatar_public_icon(p_uid uuid, p_icon text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT CASE
    WHEN p_icon IN ('red-diamond', 'bank750') AND public._avatar_owned(p_uid, p_icon) THEN p_icon
    ELSE coalesce(public._avatar_bank_icon(p_uid), 'chrome')
  END;
$$;
REVOKE ALL ON FUNCTION public._avatar_public_icon(uuid, text) FROM PUBLIC, anon, authenticated;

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
      -- Top 3 only. Same odds. A player who already owns the prize cannot win it again.
      IF r.final_rank <= 3 AND v_prize ? 'avatar'
         AND coalesce((v_prize#>>'{avatar,bps}')::integer, 0) > 0
         AND (v_prize#>>'{avatar,id}') IN ('bank750', 'red-diamond')
         AND NOT public._avatar_owned(r.user_id, v_prize#>>'{avatar,id}') THEN
        v_avatar_roll := public._rivals_roll();
        IF v_avatar_roll < (v_prize#>>'{avatar,bps}')::integer THEN v_avatar := v_prize#>>'{avatar,id}'; END IF;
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
    IF r.avatar_reward IN ('bank750', 'red-diamond') THEN
      INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
      VALUES (p_user, r.avatar_reward, v_ref) ON CONFLICT DO NOTHING;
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

UPDATE public.rivals_config
SET config = jsonb_set(
  config,
  '{rewards}',
  (
    SELECT jsonb_agg(
      CASE
        WHEN elem ? 'avatar' THEN jsonb_set(elem, '{avatar,id}', '"bank750"'::jsonb)
        ELSE elem
      END
      ORDER BY ord
    )
    FROM jsonb_array_elements(config->'rewards') WITH ORDINALITY AS t(elem, ord)
  )
)
WHERE config ? 'rewards';

UPDATE public.rivals_days d
SET config = jsonb_set(
  d.config,
  '{rewards}',
  (
    SELECT jsonb_agg(
      CASE
        WHEN elem ? 'avatar' THEN jsonb_set(elem, '{avatar,id}', '"bank750"'::jsonb)
        ELSE elem
      END
      ORDER BY ord
    )
    FROM jsonb_array_elements(d.config->'rewards') WITH ORDINALITY AS t(elem, ord)
  )
)
WHERE d.settled_at IS NULL
  AND d.config ? 'rewards';

-- New $750M peaks receive Red Diamond. Existing bank:750 Black & Gold grants stay.
INSERT INTO public.avatar_grants (user_id, avatar, source_ref)
SELECT a.user_id, 'red-diamond', 'bank:750'
FROM public.bank_accounts a
WHERE public.bank_peak(a.user_id) >= 750000000
  AND NOT EXISTS (
    SELECT 1 FROM public.avatar_grants g
    WHERE g.user_id = a.user_id AND g.avatar = 'bank750' AND g.source_ref LIKE 'bank:%'
  )
ON CONFLICT DO NOTHING;

-- Public usernames use the same objectionable-name filter as Wall of Fame jerseys.
CREATE OR REPLACE FUNCTION public._profiles_username_allowed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF public._wall_name_blocked(NEW.username) THEN
    RAISE EXCEPTION 'username_blocked' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_username_allowed ON public.profiles;
CREATE TRIGGER profiles_username_allowed
BEFORE INSERT OR UPDATE OF username ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public._profiles_username_allowed();

NOTIFY pgrst, 'reload schema';

COMMIT;
