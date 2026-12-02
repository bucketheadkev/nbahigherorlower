'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { playH2HTickSound } from '@/lib/tradeup/gameAudio';
import { getTeamColors } from '@/lib/tradeup/teamColors';

/** Seconds past an opponent's deadline before their turn can be claimed as a forfeit. */
export const H2H_OVERDUE_CLAIM_MS = 15_500;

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
  opponentSpin: { teamId: string; teamName: string; era: string } | null;
  done: boolean;
  onExpire: (phase: 'spin' | 'pick') => void;
  onOpponentOverdue?: () => void;
}

/**
 * Turn chrome for timed 1V1: a clock pill in the top bar and, on the opponent's turn, an
 * "on the clock" plate where SPIN sits. Owns its own 200 ms clock so the draft never re-renders.
 */
export function H2HTurnHud({
  myTurn,
  phase,
  deadline,
  turnKey,
  totalMs,
  opponentName,
  opponentIsAI,
  opponentSpin,
  done,
  onExpire,
  onOpponentOverdue,
}: H2HTurnHudProps) {
  const [now, setNow] = useState(() => Date.now());
  const expiredKey = useRef('');
  const overdueAt = useRef(0);
  const lastTick = useRef(-1);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const onOverdueRef = useRef(onOpponentOverdue);
  onOverdueRef.current = onOpponentOverdue;

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);

  const remaining = deadline == null ? null : deadline - now;

  useEffect(() => {
    if (done || remaining == null || !phase) return;
    if (myTurn) {
      const secs = Math.ceil(remaining / 1000);
      if (secs >= 1 && secs <= 5 && secs !== lastTick.current) {
        lastTick.current = secs;
        playH2HTickSound(secs <= 3);
      } else if (secs > 5) {
        lastTick.current = -1;
      }
      if (remaining <= 0 && expiredKey.current !== turnKey) {
        expiredKey.current = turnKey;
        onExpireRef.current(phase);
      }
    } else if (remaining <= -H2H_OVERDUE_CLAIM_MS && Date.now() - overdueAt.current > 3000) {
      overdueAt.current = Date.now();
      onOverdueRef.current?.();
    }
  }, [done, myTurn, phase, remaining, turnKey]);

  if (done || !phase) return null;

  const secs = remaining == null ? 0 : Math.max(0, Math.ceil(remaining / 1000));
  const frac = remaining == null ? 0 : Math.max(0, Math.min(1, remaining / Math.max(1, totalMs)));
  const urgent = secs <= 5;
  const stalled = !myTurn && remaining != null && remaining < -2500;
  const label = myTurn
    ? phase === 'spin'
      ? 'Your spin'
      : 'Your pick'
    : phase === 'spin'
      ? 'Spinning'
      : 'Picking';
  const spinColor = opponentSpin?.teamId ? getTeamColors(opponentSpin.teamId).primary : null;

  return (
    <>
      <div
        className={`h2h-turn-pill${myTurn ? ' is-mine' : ' is-theirs'}${urgent ? ' is-urgent' : ''}`}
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

      {!myTurn ? (
        <div
          className={`h2h-onclock${stalled ? ' is-stalled' : ''}`}
          style={spinColor ? ({ '--onclock-team': spinColor } as CSSProperties) : undefined}
          role="status"
        >
          <span className="h2h-onclock__sweep" aria-hidden />
          <span className="h2h-onclock__name">
            {opponentIsAI ? <i className="h2h-ai-badge">AI</i> : null}
            {opponentName}
          </span>
          <span className="h2h-onclock__state">
            {stalled
              ? 'Reconnecting…'
              : phase === 'pick' && opponentSpin?.teamName
                ? `Drafting from ${opponentSpin.teamName} · ${opponentSpin.era}`
                : 'is on the clock'}
          </span>
        </div>
      ) : null}
    </>
  );
}
