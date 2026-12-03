'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { playH2HRevealSound } from '@/lib/tradeup/gameAudio';
import { hapticMedium } from '@/lib/tradeup/haptics';
import { POSITION_LABELS } from '@/lib/tradeup/startingLineup';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';

const SHOW_MS = 2600;

interface RevealItem {
  key: string;
  position: H2HPosition;
  selection: H2HPickSelection;
}

interface H2HRevealCardProps {
  picks: Array<{ position: H2HPosition; selection: H2HPickSelection }>;
  opponentName: string;
  opponentIsAI: boolean;
  reduceMotion: boolean;
}

/**
 * Broadcast-style "pick is in" card each time the opponent seats a player. Picks already on the
 * board when the match screen mounts are not replayed.
 */
export function H2HRevealCard({ picks, opponentName, opponentIsAI, reduceMotion }: H2HRevealCardProps) {
  const seen = useRef<Set<string>>(new Set(picks.map((p) => `${p.position}:${p.selection.playerId}`)));
  const queue = useRef<RevealItem[]>([]);
  const [current, setCurrent] = useState<RevealItem | null>(null);

  useEffect(() => {
    for (const p of picks) {
      const key = `${p.position}:${p.selection.playerId}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      queue.current.push({ key, position: p.position, selection: p.selection });
    }
    if (!current && queue.current.length) setCurrent(queue.current.shift()!);
  }, [current, picks]);

  useEffect(() => {
    if (!current) return;
    playH2HRevealSound();
    hapticMedium();
    const t = window.setTimeout(() => setCurrent(null), reduceMotion ? 1600 : SHOW_MS);
    return () => window.clearTimeout(t);
  }, [current, reduceMotion]);

  if (!current || typeof document === 'undefined') return null;
  const colors = getTeamColors(current.selection.teamId);
  const ink = contrastOnPrimary(colors.primary);
  const parts = current.selection.name.trim().split(/\s+/);
  const first = parts.length > 1 ? parts[0] : '';
  const last = parts.length > 1 ? parts.slice(1).join(' ') : parts[0];

  return createPortal(
    <div
      key={current.key}
      className={`h2h-reveal${reduceMotion ? ' is-still' : ''}`}
      style={{ '--rv-team': colors.primary, '--rv-accent': colors.accent, '--rv-ink': ink } as CSSProperties}
      role="status"
      aria-live="polite"
    >
      <span className="h2h-reveal__beam" aria-hidden />
      <div className="h2h-reveal__card">
        <span className="h2h-reveal__shine" aria-hidden />
        <p className="h2h-reveal__kicker">
          {opponentIsAI ? <i className="h2h-ai-badge">AI</i> : null}
          {opponentName} drafts
        </p>
        <div className="h2h-reveal__row">
          <span className="h2h-reveal__pos">{current.position}</span>
          <span className="h2h-reveal__name">
            {first ? <small>{first}</small> : null}
            <strong>{last}</strong>
          </span>
        </div>
        <p className="h2h-reveal__meta">
          {current.selection.teamName} · {current.selection.era} · {POSITION_LABELS[current.position]}
        </p>
      </div>
    </div>,
    document.body,
  );
}
