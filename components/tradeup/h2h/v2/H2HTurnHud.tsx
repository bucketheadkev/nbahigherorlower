'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { playH2HTickSound } from '@/lib/tradeup/gameAudio';

/** Seconds past an opponent's deadline before their turn can be claimed as a forfeit. */
export const H2H_OVERDUE_CLAIM_MS = 15_500;
const MAX_HOLD_MS = 7000;

interface H2HTurnHudProps {
  myTurn: boolean;
  phase: 'spin' | 'pick' | null;
  /** Local-clock deadline (ms). */
  deadline: number | null;
  /** Changes every new turn / phase so expiry fires once per clock. */
  turnKey: string;
  totalMs: number;
  opponentName: string;
  opponentIsAI: boolean;
  done: boolean;
  /** My reels / reroll / seat slam are animating: the clock holds and cannot expire. */
  paused?: boolean;
  onExpire: (phase: 'spin' | 'pick') => void;
  onOpponentOverdue?: () => void;
}

/**
 * Turn clock pill in the top bar. Owns its own 200 ms clock so the draft never re-renders.
 * The opponent's live state lives in the opponent panel, not here.
 */
export function H2HTurnHud({
  myTurn,
  phase,
  deadline,
  turnKey,
  totalMs,
  opponentName,
  opponentIsAI,
  done,
  paused = false,
  onExpire,
  onOpponentOverdue,
}: H2HTurnHudProps) {
  const [now, setNow] = useState(() => Date.now());
  const expiredKey = useRef('');
  const overdueAt = useRef(0);
  const lastTick = useRef(-1);
  const heldRemaining = useRef<number | null>(null);
  const heldSince = useRef<number | null>(null);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const onOverdueRef = useRef(onOpponentOverdue);
  onOverdueRef.current = onOpponentOverdue;

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);

  const live = deadline == null ? null : deadline - now;
  const wantsHold = paused && myTurn;
  if (wantsHold && heldSince.current == null) heldSince.current = now;
  if (!wantsHold) heldSince.current = null;
  // Never hold longer than any animation runs, so a stuck flag cannot freeze a turn.
  const holding = wantsHold && now - (heldSince.current ?? now) < MAX_HOLD_MS;
  if (holding && heldRemaining.current == null) heldRemaining.current = live;
  if (!holding) heldRemaining.current = null;
  const remaining = holding ? heldRemaining.current : live;
  // A reroll top-up moves the deadline; the new clock must be able to expire again.
  const expiryKey = `${turnKey}:${deadline ?? '-'}`;

  useEffect(() => {
    if (done || live == null || !phase || holding) return;
    if (myTurn) {
      const secs = Math.ceil(live / 1000);
      if (secs >= 1 && secs <= 5 && secs !== lastTick.current) {
        lastTick.current = secs;
        playH2HTickSound(secs <= 3);
      } else if (secs > 5) {
        lastTick.current = -1;
      }
      if (live <= 0 && expiredKey.current !== expiryKey) {
        expiredKey.current = expiryKey;
        onExpireRef.current(phase);
      }
    } else if (live <= -H2H_OVERDUE_CLAIM_MS && Date.now() - overdueAt.current > 3000) {
      overdueAt.current = Date.now();
      onOverdueRef.current?.();
    }
  }, [done, expiryKey, holding, live, myTurn, phase]);

  if (done || !phase) return null;

  const secs = remaining == null ? 0 : Math.max(0, Math.ceil(remaining / 1000));
  const frac = remaining == null ? 0 : Math.max(0, Math.min(1, remaining / Math.max(1, totalMs)));
  const urgent = secs <= 5 && !holding;
  const label = myTurn
    ? holding
      ? 'Locked in'
      : phase === 'spin'
        ? 'Your spin'
        : 'Your pick'
    : phase === 'spin'
      ? 'Spinning'
      : 'Picking';

  return (
    <div
      className={`h2h-turn-pill${myTurn ? ' is-mine' : ' is-theirs'}${urgent ? ' is-urgent' : ''}${
        holding ? ' is-held' : ''
      }`}
      style={{ '--turn-frac': frac } as CSSProperties}
      role="timer"
      aria-live="off"
      aria-label={`${myTurn ? 'Your turn' : `${opponentName}'s turn`}, ${secs} seconds`}
    >
      <span className="h2h-turn-pill__ring" aria-hidden>
        <svg viewBox="0 0 36 36">
          <circle className="h2h-turn-pill__track" cx="18" cy="18" r="15.5" />
          <circle className="h2h-turn-pill__arc" cx="18" cy="18" r="15.5" pathLength="100" />
        </svg>
        <b>{secs}</b>
      </span>
      <span className="h2h-turn-pill__copy">
        <em>{myTurn ? 'YOUR TURN' : opponentIsAI ? 'AI TURN' : 'THEIR TURN'}</em>
        <strong>{label}</strong>
      </span>
    </div>
  );
}
