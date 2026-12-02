'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { getTeamColors } from '@/lib/tradeup/teamColors';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import { ArenaJersey } from '../../draft/ArenaJersey';

const SLOTS: H2HPosition[] = ['PF', 'C', 'SG', 'SF', 'PG'];
const LAND_MS = 900;

interface H2HOpponentCourtProps {
  picks: Array<{ position: H2HPosition; selection: H2HPickSelection }>;
  opponentName: string;
}

/** The opponent's five on the far half of the full court, mirrored across half court. */
export function H2HOpponentCourt({ picks, opponentName }: H2HOpponentCourtProps) {
  const bySlot = new Map(picks.map((p) => [p.position, p.selection]));
  const seen = useRef<Set<string>>(new Set(picks.map((p) => `${p.position}:${p.selection.playerId}`)));
  const [landing, setLanding] = useState<ReadonlySet<H2HPosition>>(() => new Set());

  useEffect(() => {
    const fresh: H2HPosition[] = [];
    for (const p of picks) {
      const key = `${p.position}:${p.selection.playerId}`;
      if (!seen.current.has(key)) {
        seen.current.add(key);
        fresh.push(p.position);
      }
    }
    if (!fresh.length) return;
    setLanding((prev) => new Set([...prev, ...fresh]));
    const t = window.setTimeout(() => {
      setLanding((prev) => {
        const next = new Set(prev);
        fresh.forEach((pos) => next.delete(pos));
        return next;
      });
    }, LAND_MS);
    return () => window.clearTimeout(t);
  }, [picks]);

  return (
    <div className="h2h-opp-court" aria-label={`${opponentName}'s five`}>
      <span className="h2h-opp-court__tag" aria-hidden>
        {opponentName}
      </span>
      {SLOTS.map((slot) => {
        const sel = bySlot.get(slot) ?? null;
        const colors = sel ? getTeamColors(sel.teamId) : null;
        const isLanding = landing.has(slot);
        return (
          <div
            key={slot}
            className={`h2h-opp-seat h2h-opp-seat--${slot.toLowerCase()}${sel ? ' is-filled' : ''}${
              isLanding ? ' is-landing' : ''
            }`}
            style={colors ? ({ '--opp-team': colors.primary } as CSSProperties) : undefined}
            aria-label={sel ? `${slot}: ${sel.name}` : `${slot}: open`}
          >
            <span className="h2h-opp-seat__spot" aria-hidden />
            <ArenaJersey
              position={slot}
              playerName={sel?.name ?? null}
              colors={colors ? { primary: colors.primary, accent: colors.accent } : null}
              landing={isLanding}
            />
            <span className={`h2h-opp-seat__label${sel ? '' : ' is-empty'}`}>{slot}</span>
          </div>
        );
      })}
    </div>
  );
}
