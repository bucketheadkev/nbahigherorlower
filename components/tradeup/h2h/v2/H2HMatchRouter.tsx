'use client';

import { useEffect, useState } from 'react';
import { probeH2HV2State } from '@/lib/multiplayer/h2hV2';
import { H2HLoadingScreen } from '../H2HLobbyChrome';
import { H2HMatchScreen } from '../H2HMatchScreen';
import { H2HV2Match } from './H2HV2Match';

interface H2HMatchRouterProps {
  roomId: string;
  userId: string;
  onLeft: () => void;
  onFindAnother?: (entryFee: number) => void;
}

/** Turn-based rooms get the v2 match; legacy rooms (and pre-v2 servers) keep the original screen. */
export function H2HMatchRouter({ roomId, userId, onLeft, onFindAnother }: H2HMatchRouterProps) {
  const [kind, setKind] = useState<'probing' | 'v2' | 'legacy'>('probing');

  useEffect(() => {
    let alive = true;
    setKind('probing');
    const probe = async (attempt: number): Promise<void> => {
      try {
        const state = await probeH2HV2State(roomId);
        if (alive) setKind(state && state.turn_seconds > 0 ? 'v2' : 'legacy');
      } catch {
        if (!alive) return;
        if (attempt < 2) {
          await new Promise((r) => window.setTimeout(r, 700));
          return probe(attempt + 1);
        }
        setKind('legacy');
      }
    };
    void probe(0);
    return () => {
      alive = false;
    };
  }, [roomId]);

  if (kind === 'probing') return <H2HLoadingScreen status="Entering the arena…" />;
  if (kind === 'v2') {
    return <H2HV2Match roomId={roomId} userId={userId} onLeft={onLeft} onFindAnother={onFindAnother} />;
  }
  return <H2HMatchScreen roomId={roomId} userId={userId} onLeft={onLeft} />;
}
