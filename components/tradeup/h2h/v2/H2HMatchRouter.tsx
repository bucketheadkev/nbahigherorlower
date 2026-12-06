'use client';

import { useEffect, useState } from 'react';
import { fetchRoomLobby } from '@/lib/multiplayer/rooms';
import { H2HV2UnavailableError, probeH2HV2State } from '@/lib/multiplayer/h2hV2';
import { H2HLoadingScreen } from '../H2HLobbyChrome';
import { H2HMatchScreen } from '../H2HMatchScreen';
import { H2HTriviaMatch } from '../trivia/H2HTriviaMatch';
import { H2HV2Match } from './H2HV2Match';

interface H2HMatchRouterProps {
  roomId: string;
  userId: string;
  onLeft: () => void;
  onFindAnother?: (entryFee: number) => void;
  /** Hint from lobby create — still rechecked against the room row. */
  preferredMode?: string | null;
}

/** Routes Classic draft (v2/legacy) vs Trivia based on the room's game_mode. */
export function H2HMatchRouter({
  roomId,
  userId,
  onLeft,
  onFindAnother,
  preferredMode = null,
}: H2HMatchRouterProps) {
  const [kind, setKind] = useState<'probing' | 'trivia' | 'v2' | 'legacy'>(() =>
    preferredMode === 'trivia' ? 'trivia' : 'probing',
  );

  useEffect(() => {
    let alive = true;
    let timer = 0;
    if (preferredMode === 'trivia') {
      setKind('trivia');
      return;
    }
    setKind('probing');

    const probe = async (attempt: number): Promise<void> => {
      try {
        const lobby = await fetchRoomLobby(roomId);
        if (!alive) return;
        if (lobby.room.game_mode === 'trivia') {
          setKind('trivia');
          return;
        }
        const state = await probeH2HV2State(roomId);
        if (!alive) return;
        setKind(state && state.turn_seconds > 0 ? 'v2' : 'legacy');
      } catch (err) {
        if (!alive) return;
        if (err instanceof H2HV2UnavailableError) {
          setKind('legacy');
          return;
        }
        const delay = attempt < 3 ? 700 : Math.min(4000, 1200 + attempt * 400);
        timer = window.setTimeout(() => {
          void probe(attempt + 1);
        }, delay);
      }
    };

    void probe(0);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [preferredMode, roomId]);

  if (kind === 'probing') {
    return <H2HLoadingScreen status="Entering the arena…" onBack={onLeft} />;
  }
  if (kind === 'trivia') {
    return <H2HTriviaMatch roomId={roomId} userId={userId} onLeft={onLeft} />;
  }
  if (kind === 'v2') {
    return <H2HV2Match roomId={roomId} userId={userId} onLeft={onLeft} onFindAnother={onFindAnother} />;
  }
  return <H2HMatchScreen roomId={roomId} userId={userId} onLeft={onLeft} />;
}
