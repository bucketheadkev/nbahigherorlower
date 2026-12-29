'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  resolveAccountAuthState,
  type AccountAuthState,
} from '@/lib/account/accountAuth';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { syncCloudCoinsIntoLocal } from '@/lib/tradeup/xp/cloudCoins';
import { flushPendingTriviaBonuses } from '@/lib/tradeup/trivia/bankTrivia';

/**
 * App-wide account state: guest / anonymous / permanent / needs_username / loading.
 * Anonymous Supabase JWTs are NOT treated as permanent 1B Run accounts.
 *
 * Important: never call getSession() synchronously inside onAuthStateChange —
 * Supabase's auth lock can reject with a bare Event ([object Event] in Next overlay).
 */
export function useAccountAuth(): {
  state: AccountAuthState;
  refresh: () => Promise<void>;
  setState: (next: AccountAuthState) => void;
} {
  const [state, setState] = useState<AccountAuthState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const next = await resolveAccountAuthState();
      if (next.status === 'unavailable') return;
      setState(next);
    } catch (err) {
      console.warn('[account] refresh failed', err);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let debounceId: number | null = null;
    let retryId: number | null = null;
    let retries = 0;

    const apply = () => {
      void (async () => {
        try {
          const next = await resolveAccountAuthState();
          if (cancelled) return;
          if (next.status === 'unavailable') {
            if (retries < 3) {
              retries += 1;
              retryId = window.setTimeout(() => {
                retryId = null;
                if (!cancelled) apply();
              }, 700);
            }
            return;
          }
          retries = 0;
          setState(next);
        } catch (err) {
          console.warn('[account] resolve failed', err);
        }
      })();
    };

    apply();

    const supabase = getSupabaseBrowserClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      // Defer out of the auth callback lock before any getSession() work.
      if (debounceId != null) window.clearTimeout(debounceId);
      debounceId = window.setTimeout(() => {
        debounceId = null;
        if (!cancelled) apply();
      }, 0);
    });

    return () => {
      cancelled = true;
      if (debounceId != null) window.clearTimeout(debounceId);
      if (retryId != null) window.clearTimeout(retryId);
      subscription.unsubscribe();
    };
  }, []);

  // Resume paid 1v1 reroll charges saved before a refresh or a lost connection.
  useEffect(() => {
    if (state.status === 'loading') return;
    try {
      if (!localStorage.getItem('oneb_h2h_pending_rerolls_v1')) return;
    } catch {
      return;
    }
    void import('@/lib/multiplayer/h2hRerollCoins')
      .then((m) => m.flushPendingH2HRerolls())
      .catch(() => undefined);
  }, [state.status]);

  // Permanent accounts: sync coins + flush device trivia bank credits on login / focus.
  useEffect(() => {
    if (state.status !== 'permanent') return;
    const syncAll = () => {
      void syncCloudCoinsIntoLocal();
      void flushPendingTriviaBonuses();
    };
    syncAll();
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncAll();
    };
    const onFocus = () => syncAll();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [state.status]);

  return { state, refresh, setState };
}
