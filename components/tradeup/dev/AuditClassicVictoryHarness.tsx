'use client';

/**
 * Staging/dev-only Classic $1B+ victory fixture for Leave Anyway QA.
 * Enabled only when NEXT_PUBLIC_AUDIT_CLASSIC_TRIVIA=1 (scripts/dev-staging.mjs).
 * Query: ?auditClassicVictory=1
 * Credits nothing and does not open a real Classic session.
 */

import { useEffect, useState } from 'react';
import type { ValuedPlayer } from '@/lib/tradeup/billionDollar';
import type { Position } from '@/lib/tradeup/types';
import { ClassicRunResults } from '../run/ClassicRunResults';

const ENABLED = process.env.NEXT_PUBLIC_AUDIT_CLASSIC_TRIVIA === '1';

const SLOTS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const VALUES = [210_000_000, 205_000_000, 200_000_000, 200_000_000, 200_000_000];

function fixtureRoster(): Array<ValuedPlayer & { seatedSlot: Position }> {
  return SLOTS.map((slot, i) => ({
    id: `audit-victory-${slot.toLowerCase()}`,
    name: `Fixture ${slot}`,
    teamId: 'BOS',
    primaryPosition: slot,
    position: slot,
    age: 28,
    stats: { ppg: 20, rpg: 5, apg: 5, spg: 1, bpg: 1 },
    tradeValue: 90,
    isStarter: true,
    dollarValue: VALUES[i]!,
    seatedSlot: slot,
  }));
}

export function AuditClassicVictoryHarness() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!ENABLED || process.env.NODE_ENV === 'production') return;
    if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return;
    const flag = new URLSearchParams(window.location.search).get('auditClassicVictory');
    if (flag === '1') setOpen(true);
  }, []);

  if (!ENABLED || !open) return null;

  const close = () => {
    setOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete('auditClassicVictory');
    window.history.replaceState({}, '', url.toString());
  };

  return (
    <ClassicRunResults
      roster={fixtureRoster()}
      reduceMotion
      onTotalSettled={() => undefined}
      onComplete={() => setDone(true)}
      onContinue={() => {
        setDone(true);
      }}
      onExit={close}
      bonusTriviaUnlocked
      triviaWaiting={false}
      coins={50}
      coinsBefore={0}
      bankRollover={15_000_000}
    />
  );
}
