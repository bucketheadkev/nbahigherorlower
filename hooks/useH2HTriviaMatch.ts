'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ensureH2HTriviaMatch,
  fetchH2HTriviaState,
  forfeitH2HTrivia,
  requestH2HTriviaRematch,
  submitH2HTriviaAnswer,
  type H2HTriviaState,
} from '@/lib/multiplayer/h2hTrivia';
import { h2hDebug } from '@/lib/multiplayer/h2hDebug';
import { MultiplayerApiError } from '@/lib/multiplayer/types';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  removeSafeRealtimeChannel,
  subscribeSafeRealtimeChannel,
} from '@/lib/supabase/safeRealtimeChannel';

const RECONCILE_MS = 900;

interface UseH2HTriviaMatchOptions {
  roomId: string;
  userId: string;
}

export function useH2HTriviaMatch({ roomId, userId }: UseH2HTriviaMatchOptions) {
  const [state, setState] = useState<H2HTriviaState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answerBusy, setAnswerBusy] = useState(false);
  const [rematchBusy, setRematchBusy] = useState(false);
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  const inflightRef = useRef<Promise<void> | null>(null);
  const queuedRef = useRef(false);
  const ensuredRef = useRef(false);

  const apply = useCallback((next: H2HTriviaState) => {
    if (roomIdRef.current !== roomId) return;
    setState(next);
    setError(null);
    setLoading(false);
  }, [roomId]);

  const refetch = useCallback(async () => {
    if (!roomId) return;
    if (inflightRef.current) {
      queuedRef.current = true;
      return inflightRef.current;
    }

    const run = (async () => {
      try {
        let next = await fetchH2HTriviaState(roomId);
        apply(next);
      } catch (err) {
        const code = err instanceof MultiplayerApiError ? err.code : '';
        if (code === 'MATCH_NOT_READY' && !ensuredRef.current) {
          ensuredRef.current = true;
          try {
            await ensureH2HTriviaMatch(roomId);
            const next = await fetchH2HTriviaState(roomId);
            apply(next);
            return;
          } catch (inner) {
            const message =
              inner instanceof Error ? inner.message : 'Could not start Trivia match.';
            setError(message);
            setLoading(false);
            return;
          }
        }
        const message = err instanceof Error ? err.message : 'Could not sync Trivia.';
        setError(message);
        setLoading(false);
      } finally {
        inflightRef.current = null;
        if (queuedRef.current) {
          queuedRef.current = false;
          void refetch();
        }
      }
    })();

    inflightRef.current = run;
    return run;
  }, [apply, roomId]);

  useEffect(() => {
    ensuredRef.current = false;
    setLoading(true);
    void refetch();
  }, [refetch]);

  useEffect(() => {
    if (!roomId) return;
    const supabase = getSupabaseBrowserClient();
    const channel = subscribeSafeRealtimeChannel(
      supabase,
      `h2h-trivia:${roomId}`,
      [
        {
          event: '*',
          schema: 'public',
          table: 'h2h_trivia_matches',
          filter: `room_id=eq.${roomId}`,
          handler: () => {
            h2hDebug('trivia.realtime', { roomId });
            void refetch();
          },
        },
        {
          event: '*',
          schema: 'public',
          table: 'rooms',
          filter: `id=eq.${roomId}`,
          handler: () => void refetch(),
        },
        {
          event: '*',
          schema: 'public',
          table: 'room_players',
          filter: `room_id=eq.${roomId}`,
          handler: () => void refetch(),
        },
      ],
      () => {
        h2hDebug('trivia.subscribed', { roomId, userId });
      },
    );

    const timer = window.setInterval(() => {
      void refetch();
    }, RECONCILE_MS);

    return () => {
      window.clearInterval(timer);
      removeSafeRealtimeChannel(supabase, channel);
    };
  }, [refetch, roomId, userId]);

  const answer = useCallback(
    async (choiceIndex: number) => {
      if (!state || state.phase !== 'question' || state.my_answered || answerBusy) return;
      setAnswerBusy(true);
      try {
        const next = await submitH2HTriviaAnswer(roomId, state.current_q, choiceIndex);
        apply(next);
      } catch (err) {
        const code = err instanceof MultiplayerApiError ? err.code : '';
        if (code === 'TURN_EXPIRED' || code === 'STALE_QUESTION' || code === 'WRONG_PHASE') {
          void refetch();
          return;
        }
        setError(err instanceof Error ? err.message : 'Answer failed to sync.');
      } finally {
        setAnswerBusy(false);
      }
    },
    [answerBusy, apply, refetch, roomId, state],
  );

  const rematch = useCallback(async () => {
    if (rematchBusy) return;
    setRematchBusy(true);
    try {
      const result = await requestH2HTriviaRematch(roomId);
      if (result.state) apply(result.state);
      else void refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rematch failed.');
    } finally {
      setRematchBusy(false);
    }
  }, [apply, refetch, rematchBusy, roomId]);

  const forfeit = useCallback(async () => {
    try {
      const next = await forfeitH2HTrivia(roomId);
      apply(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not leave match.');
      throw err;
    }
  }, [apply, roomId]);

  return {
    state,
    loading,
    error,
    answerBusy,
    rematchBusy,
    refetch,
    answer,
    rematch,
    forfeit,
  };
}
