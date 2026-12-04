'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchRoomLobby,
  setPlayerReady as setPlayerReadyRpc,
  startRoom as startRoomRpc,
} from '@/lib/multiplayer/rooms';
import type { RoomLobbySnapshot, RoomPlayerRow } from '@/lib/multiplayer/types';
import { MultiplayerApiError } from '@/lib/multiplayer/types';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  removeSafeRealtimeChannel,
  subscribeSafeRealtimeChannel,
} from '@/lib/supabase/safeRealtimeChannel';
import { h2hDebug } from '@/lib/multiplayer/h2hDebug';

interface UseRoomLobbyOptions {
  roomId: string;
  enabled?: boolean;
}

interface UseRoomLobbyResult {
  snapshot: RoomLobbySnapshot | null;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  setReady: (ready: boolean) => Promise<{ started: boolean }>;
  readyBusy: boolean;
  startGame: () => Promise<void>;
  startBusy: boolean;
}

/**
 * Reconciliation poll. Keep this snappy so a successful join paints on the host
 * even when Realtime delivery is delayed; Ready RPC + postgres_changes are primary.
 */
const LOBBY_RECONCILE_MS = 500;

/**
 * Loads lobby state and subscribes to rooms + room_players for one room.
 * Realtime is primary; short reconcile + focus/online cover missed events.
 */
export function useRoomLobby({
  roomId,
  enabled = true,
}: UseRoomLobbyOptions): UseRoomLobbyResult {
  const [snapshot, setSnapshot] = useState<RoomLobbySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [readyBusy, setReadyBusy] = useState(false);
  const [startBusy, setStartBusy] = useState(false);
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  const statusRef = useRef<string | null>(null);
  const inflightRef = useRef<Promise<void> | null>(null);
  const queuedRef = useRef(false);

  const refetch = useCallback(async () => {
    if (!enabled || !roomId) return;
    if (inflightRef.current) {
      queuedRef.current = true;
      return inflightRef.current;
    }

    const run = (async () => {
      try {
        // Hard timeout so a hung RPC can never freeze the 500ms reconcile loop.
        const next = await Promise.race([
          fetchRoomLobby(roomId),
          new Promise<never>((_, reject) => {
            window.setTimeout(() => reject(new Error('LOBBY_FETCH_TIMEOUT')), 4000);
          }),
        ]);
        if (roomIdRef.current !== roomId) return;
        const prevStatus = statusRef.current;
        statusRef.current = next.room.status;
        if (prevStatus !== next.room.status) {
          h2hDebug('lobby.status', {
            roomId,
            from: prevStatus,
            to: next.room.status,
            ready: next.players.map((p) => ({ n: p.player_number, ready: p.is_ready })),
          });
        }
        setSnapshot(next);
        setError(null);
      } catch (err) {
        if (roomIdRef.current !== roomId) return;
        const message =
          err instanceof MultiplayerApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Could not load lobby.';
        // Timeouts are soft — keep last good snapshot and try again next poll.
        if (!String(message).includes('LOBBY_FETCH_TIMEOUT')) {
          setError(message);
        }
      } finally {
        if (roomIdRef.current === roomId) setLoading(false);
        inflightRef.current = null;
        if (queuedRef.current) {
          queuedRef.current = false;
          void refetch();
        }
      }
    })();

    inflightRef.current = run;
    return run;
  }, [enabled, roomId]);

  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    if (!enabled || !roomId) return;

    setLoading(true);
    void refetchRef.current();

    const supabase = getSupabaseBrowserClient();
    const channel = subscribeSafeRealtimeChannel(
      supabase,
      `mp_room:${roomId}`,
      [
        {
          event: '*',
          schema: 'public',
          table: 'room_players',
          filter: `room_id=eq.${roomId}`,
          handler: () => {
            h2hDebug('lobby.realtime', { table: 'room_players', roomId });
            void refetchRef.current();
          },
        },
        {
          event: '*',
          schema: 'public',
          table: 'rooms',
          filter: `id=eq.${roomId}`,
          handler: () => {
            h2hDebug('lobby.realtime', { table: 'rooms', roomId });
            void refetchRef.current();
          },
        },
      ],
      () => {
        h2hDebug('lobby.subscribed', { roomId });
        void refetchRef.current();
      },
    );

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        h2hDebug('lobby.reconcile', { reason: 'visible', roomId });
        void refetchRef.current();
      }
    };
    const onOnline = () => {
      h2hDebug('lobby.reconcile', { reason: 'online', roomId });
      void refetchRef.current();
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onVisible);
    const poll = window.setInterval(() => {
      void refetchRef.current();
    }, LOBBY_RECONCILE_MS);

    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onVisible);
      removeSafeRealtimeChannel(supabase, channel);
    };
  }, [enabled, roomId]);

  const setReady = useCallback(
    async (ready: boolean) => {
      if (readyBusy || startBusy) return { started: false };
      setReadyBusy(true);
      setError(null);
      try {
        const result = await setPlayerReadyRpc(roomId, ready);
        h2hDebug('lobby.readyWritten', { roomId, ready, started: result.started });
        await refetch();
        if (result.started) {
          h2hDebug('lobby.matchStarted', { roomId, via: 'readyRpc' });
        }
        return { started: result.started };
      } catch (err) {
        const upper = String(
          err instanceof Error ? err.message : err ?? '',
        ).toUpperCase();
        if (upper.includes('ROOM_STARTED') || upper.includes('ALREADY')) {
          h2hDebug('lobby.setReady.alreadyStarted', { roomId });
          await refetch();
          return { started: true };
        }
        const message =
          err instanceof MultiplayerApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Could not update ready status.';
        setError(message);
        throw err;
      } finally {
        setReadyBusy(false);
      }
    },
    [readyBusy, refetch, roomId, startBusy],
  );

  const startGame = useCallback(async () => {
    if (startBusy || readyBusy) return;
    setStartBusy(true);
    setError(null);
    try {
      h2hDebug('lobby.startGame', { roomId });
      await startRoomRpc(roomId);
      await refetch();
      h2hDebug('lobby.matchStarted', { roomId, via: 'startRoom' });
    } catch (err) {
      const upper = String(err instanceof Error ? err.message : err ?? '').toUpperCase();
      if (upper.includes('ROOM_STARTED') || upper.includes('ALREADY')) {
        h2hDebug('lobby.startGame.alreadyStarted', { roomId });
        await refetch();
        return;
      }
      const message =
        err instanceof MultiplayerApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not start the match.';
      setError(message);
      throw err;
    } finally {
      setStartBusy(false);
    }
  }, [readyBusy, refetch, roomId, startBusy]);

  return {
    snapshot,
    loading,
    error,
    refetch,
    setReady,
    readyBusy,
    startGame,
    startBusy,
  };
}

export function slotFor(
  players: RoomPlayerRow[],
  number: 1 | 2,
): RoomPlayerRow | null {
  const hit = players.find((p) => Number(p.player_number) === number) ?? null;
  if (hit) return hit;
  // Two members but seat numbers collapsed (string "2" → 1): fall back to join order.
  if (players.length >= 2) {
    const sorted = [...players].sort((a, b) =>
      String(a.joined_at).localeCompare(String(b.joined_at)),
    );
    return sorted[number - 1] ?? null;
  }
  return null;
}
