'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchH2HV2State, type H2HV2State } from '@/lib/multiplayer/h2hV2';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  removeSafeRealtimeChannel,
  subscribeSafeRealtimeChannel,
} from '@/lib/supabase/safeRealtimeChannel';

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

  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    void refetchRef.current();
    const supabase = getSupabaseBrowserClient();
    const channel = subscribeSafeRealtimeChannel(
      supabase,
      `h2h_v2:${roomId}`,
      [
        {
          event: '*',
          schema: 'public',
          table: 'h2h_matches',
          filter: `room_id=eq.${roomId}`,
          handler: () => void refetchRef.current(),
        },
        {
          event: '*',
          schema: 'public',
          table: 'room_players',
          filter: `room_id=eq.${roomId}`,
          handler: () => void refetchRef.current(),
        },
      ],
    );
    const poll = window.setInterval(() => void refetchRef.current(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refetchRef.current();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      removeSafeRealtimeChannel(supabase, channel);
    };
  }, [roomId]);

  return { state, error, refetch };
}
