/**
 * Cross-user leaderboard freshness: Realtime + focus/visibility refetch hooks.
 * Wins board reads derive from user_leaderboard_runs; Bank from bank_accounts.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';

export const LEADERBOARD_INVALIDATED_EVENT = 'oneb:leaderboard-invalidated';

export function invalidateLeaderboard(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(LEADERBOARD_INVALIDATED_EVENT));
  } catch {
    /* ignore */
  }
}

/**
 * Subscribe to staging/production Realtime publications for board source tables.
 * Returns an unsubscribe function. Safe no-op when Realtime is unavailable.
 */
export function subscribeLeaderboardRealtime(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  let timer = 0;
  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      try {
        onChange();
      } catch {
        /* ignore */
      }
    }, 400);
  };

  const onInvalidate = () => schedule();
  const onVis = () => {
    if (document.visibilityState === 'visible') schedule();
  };
  const onFocus = () => schedule();

  window.addEventListener(LEADERBOARD_INVALIDATED_EVENT, onInvalidate);
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('focus', onFocus);

  let channel: ReturnType<ReturnType<typeof getSupabaseBrowserClient>['channel']> | null = null;
  try {
    const supabase = getSupabaseBrowserClient();
    // Unique topic every mount — reusing `oneb-leaderboard-live` after subscribe()
    // throws and white-screens the app.
    channel = supabase
      .channel(`oneb-leaderboard-live:${Date.now().toString(36)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_leaderboard_runs' },
        () => schedule(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bank_accounts' },
        () => schedule(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_leaderboard_pb' },
        () => schedule(),
      )
      .subscribe();
  } catch {
    channel = null;
  }

  // Soft poll while the board is mounted so missed Realtime events still heal.
  const poll = window.setInterval(() => schedule(), 45_000);

  return () => {
    window.clearTimeout(timer);
    window.clearInterval(poll);
    window.removeEventListener(LEADERBOARD_INVALIDATED_EVENT, onInvalidate);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('focus', onFocus);
    if (channel) {
      void getSupabaseBrowserClient().removeChannel(channel);
    }
  };
}
