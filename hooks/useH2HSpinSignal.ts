'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { H2HOppSpin } from '@/lib/multiplayer/h2hTurnControl';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { removeSafeRealtimeChannel } from '@/lib/supabase/safeRealtimeChannel';
import { listValidSpinPairs, type SpinPair } from '@/lib/tradeup/billionDollar';

/**
 * Friend matches: tells the other phone the moment these reels start turning. The server only hears about a
 * spin once it has landed, so without this their strip could only ever turn afterwards.
 * It is a picture and nothing else: picks and results still come from the server, and a lost message just
 * means the strip shows the landed board.
 */
export function useH2HSpinSignal(roomId: string, me: number) {
  const [oppSpin, setOppSpin] = useState<H2HOppSpin | null>(null);
  const channel = useRef<RealtimeChannel | null>(null);
  const meRef = useRef(me);
  meRef.current = me;

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    let live: RealtimeChannel | null = null;
    // Both players share this topic, so wait a tick: a Strict Mode remount must not join it twice.
    const join = window.setTimeout(() => {
      try {
        live = supabase
          .channel(`h2h_spin:${roomId}`, { config: { broadcast: { self: false } } })
          .on('broadcast', { event: 'spin' }, ({ payload }) => {
            const p = payload as { n?: unknown; id?: unknown; t?: unknown; e?: unknown; rt?: unknown; re?: unknown } | null;
            if (!p || typeof p.id !== 'string' || p.n === meRef.current) return;
            const pair = listValidSpinPairs().find((x) => x.team.id === p.t && x.era === p.e);
            if (!pair || (!p.rt && !p.re)) return;
            setOppSpin({
              id: p.id.slice(0, 40),
              teamId: pair.team.id,
              teamName: pair.team.fullName,
              era: pair.era,
              team: Boolean(p.rt),
              eraReel: Boolean(p.re),
              at: performance.now(),
            });
          });
        live.subscribe();
        channel.current = live;
      } catch (err) {
        console.warn('[realtime] spin signal skipped', err);
      }
    }, 0);
    return () => {
      window.clearTimeout(join);
      channel.current = null;
      removeSafeRealtimeChannel(supabase, live);
    };
  }, [roomId]);

  const announce = useCallback((pair: SpinPair, reels: { team: boolean; era: boolean }) => {
    void channel.current
      ?.send({
        type: 'broadcast',
        event: 'spin',
        payload: {
          n: meRef.current,
          id: `${meRef.current}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          t: pair.team.id,
          e: pair.era,
          rt: reels.team,
          re: reels.era,
        },
      })
      .catch(() => undefined);
  }, []);

  return { oppSpin, announce };
}
