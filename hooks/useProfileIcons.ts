'use client';

import { useEffect, useMemo, useState } from 'react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isProfileIconId, type ProfileIconId } from '@/lib/tradeup/progression/config';

const TTL_MS = 5 * 60_000;
/** username (lowercase) → equipped icon; absent means Chrome. */
const cache = new Map<string, { icon: ProfileIconId | null; at: number }>();
let rpcMissing = false;

async function load(names: string[]): Promise<void> {
  const now = Date.now();
  const stale = names.filter((n) => {
    const hit = cache.get(n);
    return !hit || now - hit.at > TTL_MS;
  });
  if (stale.length === 0 || rpcMissing) return;
  for (const n of stale) cache.set(n, { icon: cache.get(n)?.icon ?? null, at: now });
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('get_profile_icons', { p_usernames: stale.slice(0, 200) });
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') rpcMissing = true;
      return;
    }
    for (const row of (data ?? []) as Array<{ username?: unknown; icon?: unknown }>) {
      if (typeof row.username !== 'string') continue;
      cache.set(row.username.toLowerCase(), { icon: isProfileIconId(row.icon) ? row.icon : null, at: now });
    }
  } catch {
    /* offline: everyone shows Chrome */
  }
}

/** Equipped profile icons for public names (leaderboards). Batched and cached. */
export function useProfileIcons(usernames: readonly string[]): (username: string) => ProfileIconId | null {
  const key = useMemo(
    () => [...new Set(usernames.map((u) => u.trim().toLowerCase()).filter(Boolean))].sort().join('|'),
    [usernames],
  );
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!key) return;
    let live = true;
    void load(key.split('|')).then(() => {
      if (live) setVersion((v) => v + 1);
    });
    return () => {
      live = false;
    };
  }, [key]);

  return (username: string) => cache.get(username.trim().toLowerCase())?.icon ?? null;
}
