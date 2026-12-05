'use client';

import { useEffect, useState } from 'react';
import { H2HV2UnavailableError, probeH2HV2State } from '@/lib/multiplayer/h2hV2';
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
    let timer = 0;
    setKind('probing');

    const probe = async (attempt: number): Promise<void> => {
      try {
        const state = await probeH2HV2State(roomId);
        if (!alive) return;
        // null = server has no v2 RPC; turn_seconds 0 = legacy room. Never treat transport noise as legacy.
        setKind(state && state.turn_seconds > 0 ? 'v2' : 'legacy');
      } catch (err) {
        if (!alive) return;
        // Explicit "v2 missing" from deeper call sites — same as a null probe.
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
  }, [roomId]);

  if (kind === 'probing') {
    return <H2HLoadingScreen status="Entering the arena…" onBack={onLeft} />;
  }
  if (kind === 'v2') {
    return <H2HV2Match roomId={roomId} userId={userId} onLeft={onLeft} onFindAnother={onFindAnother} />;
  }
  return <H2HMatchScreen roomId={roomId} userId={userId} onLeft={onLeft} />;
}
