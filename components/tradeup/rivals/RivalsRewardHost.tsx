'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { applyAuthoritativeServerBankBalance } from '@/hooks/useBankBalance';
import { ackRivals, useRivals, type RivalsResult } from '@/lib/rivals/store';
import { holdInterruptions, INTERRUPTIONS_CHANGED_EVENT, interruptionsHeld } from '@/lib/tradeup/interruptions';
import { deferCoinSync } from '@/lib/tradeup/xp/storage';
import { RivalsReveal } from './RivalsReveal';

/** A beat longer than the level-up host, so a level-up goes first and this follows it. */
const SETTLE_MS = 900;

interface Run {
  queue: RivalsResult[];
  index: number;
  bank: number;
  coins: number;
}

/** Unseen finishes, oldest first: every prize, plus the latest day even without one. */
function unseen(results: RivalsResult[]): RivalsResult[] {
  return results.filter((r, i) => !r.seen && r.earned > 0 && (r.bank > 0 || r.coins > 0 || i === 0)).reverse();
}

/**
 * Shows how a finished race went the next time the player is on a calm screen. The prize is
 * already in the account by then; this only tells the story.
 */
export function RivalsRewardHost({ enabled, onOpenRivals }: { enabled: boolean; onOpenRivals: () => void }) {
  const { state: account } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.user.id : null;
  const { state } = useRivals(accountId);
  const [run, setRun] = useState<Run | null>(null);
  const release = useRef<(() => void) | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const open = useCallback(() => {
    const s = stateRef.current;
    if (release.current || !s || !enabledRef.current || interruptionsHeld()) return;
    const queue = unseen(s.results);
    if (queue.length === 0) return;
    release.current = holdInterruptions();
    setRun({ queue, index: 0, bank: s.bank_balance, coins: s.coin_balance });
  }, []);

  const waiting = state ? unseen(state.results).length : 0;
  useEffect(() => {
    if (!enabled || waiting === 0) return;
    let id = 0;
    const schedule = () => {
      window.clearTimeout(id);
      id = window.setTimeout(open, SETTLE_MS);
    };
    schedule();
    window.addEventListener(INTERRUPTIONS_CHANGED_EVENT, schedule);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener(INTERRUPTIONS_CHANGED_EVENT, schedule);
    };
  }, [enabled, waiting, open]);

  useEffect(() => () => release.current?.(), []);

  if (!run) return null;
  const result = run.queue[run.index]!;
  const later = run.queue.slice(run.index + 1);
  const sum = (key: 'bank' | 'coins') => later.reduce((t, r) => t + r[key], 0);

  const finish = (goTo: boolean) => {
    if (later.length > 0 && !goTo) {
      setRun({ ...run, index: run.index + 1 });
      return;
    }
    release.current?.();
    release.current = null;
    setRun(null);
    if (goTo) onOpenRivals();
  };

  return createPortal(
    <RivalsReveal
      key={result.day}
      result={result}
      position={run.index + 1}
      total={run.queue.length}
      bankAfter={run.bank - sum('bank')}
      coinsAfter={run.coins - sum('coins')}
      onSeen={() => {
        ackRivals(result.day);
        if (result.bank > 0) applyAuthoritativeServerBankBalance(run.bank);
        if (result.coins > 0) deferCoinSync(true);
      }}
      onDone={() => finish(false)}
      onOpenRivals={() => finish(true)}
    />,
    document.body,
  );
}
