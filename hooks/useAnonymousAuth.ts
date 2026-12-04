'use client';

import { useEffect, useState } from 'react';
import { ensureAnonymousSession, type AuthReadyState } from '@/lib/supabase/auth';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

/**
 * Ensures a Supabase session for 1V1 and keeps `user.id` aligned with the live JWT.
 * Without onAuthStateChange, a later permanent sign-in leaves the lobby matching the
 * stale id — Ready stays hidden and opponent seats never resolve as "you".
 */
export function useAnonymousAuth(): AuthReadyState {
  const [state, setState] = useState<AuthReadyState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    const supabase = getSupabaseBrowserClient();

    void (async () => {
      try {
        const session = await ensureAnonymousSession();
        if (cancelled) return;
        setState({ status: 'ready', session, user: session.user });
      } catch (error) {
        if (cancelled) return;
        const message =
          error instanceof Error
            ? error.message
            : 'Could not sign in. Check your connection and try again.';
        setState({ status: 'error', message });
      }
    })();

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (cancelled) return;
      if (session?.user) {
        setState({ status: 'ready', session, user: session.user });
      }
    });

    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, []);

  return state;
}
