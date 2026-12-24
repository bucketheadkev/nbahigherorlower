'use client';

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { playH2HTickSound } from '@/lib/tradeup/gameAudio';

/** Seconds past an opponent's deadline before their round can be claimed as a forfeit. */
export const H2H_OVERDUE_CLAIM_MS = 15_500;
const MAX_HOLD_MS = 7000;

interface H2HTurnHudProps {
  myTurn: boolean;
  phase: 'spin' | 'pick' | null;
  /** Local-clock deadline (ms). */
  deadline: number | null;
  /** Changes every new round / phase so expiry fires once per clock. */
  turnKey: string;
  totalMs: number;
  opponentName: string;
  opponentIsAI: boolean;
  done: boolean;
  /** My reels / reroll / seat slam are animating: the clock holds and cannot expire. */
  paused?: boolean;
  draftRound?: number;
  roundQuota?: number;
  roundLocks?: number;
  waitingForOpponent?: boolean;
  freePace?: boolean;
  mySeat?: number;
  opponentReady?: boolean;
  opponentDrafting?: boolean;
  onExpire: (phase: 'spin' | 'pick') => void;
  onOpponentOverdue?: () => void;
}

/**
 * Round status + clock. Owns its own 200 ms clock so the draft never re-renders.
 * Opponent live state stays in the opponent panel.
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
  draftRound = 1,
  roundQuota = 1,
  roundLocks = 0,
  waitingForOpponent = false,
  freePace = false,
  mySeat = 0,
  opponentReady = false,
  opponentDrafting = false,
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
  const holding = wantsHold && now - (heldSince.current ?? now) < MAX_HOLD_MS;
  if (holding && heldRemaining.current == null) heldRemaining.current = live;
  if (!holding) heldRemaining.current = null;
  const remaining = holding ? heldRemaining.current : live;
  const expiryKey = `${turnKey}:${deadline ?? '-'}`;

  useEffect(() => {
    if (done || live == null || holding) return;
    if (myTurn && phase) {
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
    } else if (
      !myTurn &&
      opponentDrafting &&
      live <= -H2H_OVERDUE_CLAIM_MS &&
      Date.now() - overdueAt.current > 3000
    ) {
      overdueAt.current = Date.now();
      onOverdueRef.current?.();
    }
  }, [done, expiryKey, holding, live, myTurn, opponentDrafting, phase]);

  if (done) return null;

  const secs = remaining == null ? 0 : Math.max(0, Math.ceil(remaining / 1000));
  const frac = remaining == null ? 0 : Math.max(0, Math.min(1, remaining / Math.max(1, totalMs)));
  const urgent = myTurn && secs <= 5 && !holding && phase != null;
  const seat = Math.max(1, Math.min(5, mySeat + 1));
  const roundLabel = freePace ? `Player ${seat} of 5` : `Round ${Math.max(1, Math.min(5, draftRound))} of 5`;

  let status: string;
  if (waitingForOpponent) {
    status = 'Waiting for opponent';
  } else if (myTurn && holding) {
    status = 'Locked in';
  } else if (myTurn && phase === 'spin') {
    status = freePace ? 'Spin and pick' : 'Your spin';
  } else if (myTurn && phase === 'pick') {
    status =
      roundQuota > 1
        ? `${Math.min(roundLocks, roundQuota)} of ${roundQuota} players drafted`
        : 'Your pick';
  } else if (opponentReady) {
    status = 'Opponent Ready ✓';
  } else if (opponentDrafting) {
    status = 'Opponent Drafting…';
  } else {
    status = `${opponentName} drafting…`;
  }

  const showTimer = myTurn && phase != null && !waitingForOpponent;

  return (
    <div
      className={`h2h-turn-pill${myTurn && !waitingForOpponent ? ' is-mine' : ' is-theirs'}${
        urgent ? ' is-urgent' : ''
      }${holding ? ' is-held' : ''}${waitingForOpponent ? ' is-waiting' : ''}`}
      style={{ '--turn-frac': showTimer ? frac : 1 } as CSSProperties}
      role="status"
      aria-live="polite"
      aria-label={`${roundLabel}. ${status}${showTimer ? `, ${secs} seconds` : ''}`}
    >
      {showTimer ? (
        <span className="h2h-turn-pill__ring" aria-hidden>
          <svg viewBox="0 0 36 36">
            <circle className="h2h-turn-pill__track" cx="18" cy="18" r="15.5" />
            <circle className="h2h-turn-pill__arc" cx="18" cy="18" r="15.5" pathLength="100" />
          </svg>
          <b>{secs}</b>
        </span>
      ) : (
        <span className="h2h-turn-pill__badge" aria-hidden>
          {waitingForOpponent ? '…' : opponentReady ? '✓' : freePace ? seat : draftRound}
        </span>
      )}
      <span className="h2h-turn-pill__copy">
        <em>{roundLabel}</em>
        <strong className={waitingForOpponent ? 'h2h-turn-pill__wait' : undefined}>{status}</strong>
      </span>
    </div>
  );
}
