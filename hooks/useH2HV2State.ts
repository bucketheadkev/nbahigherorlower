'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchH2HV2State, type H2HV2State } from '@/lib/multiplayer/h2hV2';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

/** Realtime is primary; this poll keeps the turn clock honest if a socket drops. */
const POLL_MS = 1000;

export function useH2HV2State(roomId: string) {
  const [state, setState] = useState<H2HV2State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inflight = useRef(false);
  const queued = useRef(false);
  const roomRef = useRef(roomId);
  roomRef.current = roomId;

  const refetch = useCallback(async () => {
    if (inflight.current) {
      queued.current = true;
      return;
    }
    inflight.current = true;
    try {
      const next = await fetchH2HV2State(roomId);
      if (roomRef.current === roomId) {
        setState(next);
        setError(null);
      }
    } catch (err) {
      if (roomRef.current === roomId) {
        setError(err instanceof Error ? err.message : 'Connection lost.');
      }
    } finally {
      inflight.current = false;
      if (queued.current) {
        queued.current = false;
        void refetch();
      }
    }
  }, [roomId]);

  useEffect(() => {
    void refetch();
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(`h2h_v2:${roomId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'h2h_matches', filter: `room_id=eq.${roomId}` },
        () => void refetch(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_players', filter: `room_id=eq.${roomId}` },
        () => void refetch(),
      )
      .subscribe();
    const poll = window.setInterval(() => void refetch(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refetch();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [refetch, roomId]);

  return { state, error, refetch };
}
