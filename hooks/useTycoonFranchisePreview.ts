'use client';

/**
 * Local-only Franchise fixtures for visual QA (`?franchisePreview=<kind>`).
 * Never reads or writes Supabase; never available in production builds.
 * Simulated values — not backend verification.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TycoonSnapshot } from '@/lib/account/tycoonCloud';
import { tycoonArenaImageForLevel } from '@/lib/tradeup/tycoon/assets';
import {
  TYCOON_CLASSIC_BONUS_DAILY_CAP,
  TYCOON_LEVELS,
  TYCOON_MAX_LEVEL,
  TYCOON_PASSIVE_CAP_HOURS,
  tycoonLevelDef,
} from '@/lib/tradeup/tycoon/config';
import { isFranchiseTycoonUiEnabled } from '@/lib/tradeup/tycoon/featureFlag';
import { estimateLiveTycoonEarnings } from '@/lib/tradeup/tycoon/liveEarnings';
import type { TycoonBusyAction, TycoonFranchiseModel } from './useTycoonFranchise';

export const TYCOON_PREVIEW_KINDS = [
  'locked',
  'ready',
  'l1',
  'l2',
  'l3',
  'l5',
  'l6',
  'l7',
  'capped',
  'paused',
  'loading',
  'error',
] as const;

export type TycoonPreviewKind = (typeof TYCOON_PREVIEW_KINDS)[number];

const HOUR = 3_600_000;

export function readTycoonPreviewKind(): TycoonPreviewKind | null {
  // Fail closed in any production / release / Capacitor export build.
  if (process.env.NODE_ENV === 'production') return null;
  if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return null;
  if (typeof window === 'undefined' || !isFranchiseTycoonUiEnabled()) return null;
  try {
    const raw = new URLSearchParams(window.location.search).get('franchisePreview');
    return (TYCOON_PREVIEW_KINDS as readonly string[]).includes(raw ?? '')
      ? (raw as TycoonPreviewKind)
      : null;
  } catch {
    return null;
  }
}

function nextFor(level: number | null, balance: number) {
  const def = tycoonLevelDef(level == null ? 1 : level + 1);
  if (!def) return null;
  return {
    level: def.level,
    code: def.code,
    title: def.title,
    cost: def.cost,
    passivePerHour: def.passivePerHour,
    classicBonus: def.classicBonus,
    canAfford: balance >= def.cost,
    isAcquire: def.level === 1,
  };
}

interface FixtureInput {
  level: number | null;
  balance: number;
  peak?: number;
  /** Hours since the accrual window opened. */
  hoursIn?: number;
  passive?: boolean;
  runsUsed?: number;
  name?: string;
}

function buildSnapshot(input: FixtureInput, nowMs: number): TycoonSnapshot {
  const { level, balance } = input;
  const peak = Math.max(balance, input.peak ?? balance);
  const passive = input.passive ?? true;
  const def = level == null ? null : tycoonLevelDef(level);
  const startedMs = nowMs - (input.hoursIn ?? 0) * HOUR;
  const iso = new Date(nowMs).toISOString();
  const used = input.runsUsed ?? 0;
  return {
    serverTime: iso,
    pacificDay: iso.slice(0, 10),
    settings: {
      passiveEnabled: passive,
      passiveCapHours: TYCOON_PASSIVE_CAP_HOURS,
      passiveActivatedAt: iso,
      classicBonusEnabled: true,
      classicBonusDailyCap: TYCOON_CLASSIC_BONUS_DAILY_CAP,
      classicBonusActivatedAt: iso,
      acquirePeakRequired: TYCOON_LEVELS[0].cost,
    },
    levels: TYCOON_LEVELS.map((l) => ({ ...l })),
    bank: { balance, peak },
    eligible: peak >= TYCOON_LEVELS[0].cost,
    owned: def
      ? {
          level: def.level,
          displayName: input.name ?? 'Harbor City Kings',
          primaryColor: '#0B1F3A',
          secondaryColor: '#F26A2C',
          passivePerHour: def.passivePerHour,
          classicBonus: def.classicBonus,
          incomeAccrued: 0,
          incomeCarryUnits: 0,
          incomeRateSnapshot: def.passivePerHour,
          incomeAccrualStartedAt: new Date(startedMs).toISOString(),
          incomeLastSettledAt: new Date(startedMs).toISOString(),
          classicBonusDay: iso.slice(0, 10),
          classicBonusUsed: used,
          purchasedAt: new Date(startedMs).toISOString(),
          upgradedAt: null,
        }
      : null,
    earnings: def
      ? {
          collectible: 0,
          hourlyIncome: def.passivePerHour,
          capRemainingMs: Math.max(0, (TYCOON_PASSIVE_CAP_HOURS - (input.hoursIn ?? 0)) * HOUR),
          capHours: TYCOON_PASSIVE_CAP_HOURS,
          capped: (input.hoursIn ?? 0) >= TYCOON_PASSIVE_CAP_HOURS,
          passiveEnabled: passive,
        }
      : null,
    classicRevenue: def
      ? {
          bonusPerRun: def.classicBonus,
          dailyCap: TYCOON_CLASSIC_BONUS_DAILY_CAP,
          usedToday: used,
          remainingToday: Math.max(0, TYCOON_CLASSIC_BONUS_DAILY_CAP - used),
          enabled: true,
          pacificDay: iso.slice(0, 10),
        }
      : null,
    next: nextFor(level, balance),
    phase: {
      earningsActive: passive,
      passiveEnabled: passive,
      classicBonusEnabled: true,
      note: 'Local preview fixture',
    },
  };
}

function fixtureFor(kind: TycoonPreviewKind): FixtureInput {
  switch (kind) {
    case 'locked':
      return { level: null, balance: 412_500_000, peak: 640_000_000 };
    case 'ready':
      return { level: null, balance: 1_240_000_000 };
    case 'l1':
      return { level: 1, balance: 62_000_000, hoursIn: 2.4, runsUsed: 1 };
    case 'l2':
      return { level: 2, balance: 310_000_000, hoursIn: 4, runsUsed: 0 };
    case 'l3':
      return { level: 3, balance: 780_000_000, hoursIn: 7.5, runsUsed: 3 };
    case 'l5':
      return { level: 5, balance: 2_300_000_000, hoursIn: 9, runsUsed: 4 };
    case 'l6':
      return { level: 6, balance: 1_600_000_000, hoursIn: 11, runsUsed: 2 };
    case 'l7':
      return { level: 7, balance: 4_250_000_000, hoursIn: 5, runsUsed: 0 };
    case 'capped':
      return { level: 4, balance: 1_350_000_000, hoursIn: 26, runsUsed: 5 };
    case 'paused':
      return { level: 2, balance: 140_000_000, hoursIn: 3, passive: false };
    case 'loading':
    case 'error':
      return { level: 2, balance: 140_000_000, hoursIn: 3 };
  }
}

export function useTycoonFranchisePreview(
  kind: TycoonPreviewKind | null,
  active: boolean,
): TycoonFranchiseModel | null {
  const [state, setState] = useState<TycoonSnapshot | null>(() =>
    kind && kind !== 'loading' && kind !== 'error' ? buildSnapshot(fixtureFor(kind), Date.now()) : null,
  );
  const [busy, setBusy] = useState<TycoonBusyAction>(null);
  const [error, setError] = useState<TycoonFranchiseModel['error']>(
    kind === 'error' ? { code: 'network', message: 'Simulated network failure.' } : null,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const stateRef = useRef(state);
  const lock = useRef(false);
  const failNext = useRef(
    typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('franchisePreviewFail') === '1',
  );

  useEffect(() => {
    if (!kind || !active) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, kind]);

  const simulate = useCallback(
    async (
      action: Exclude<TycoonBusyAction, null>,
      apply: (s: TycoonSnapshot, now: number) => TycoonSnapshot | null,
    ): Promise<TycoonSnapshot | null> => {
      if (lock.current) return null;
      lock.current = true;
      setBusy(action);
      setError(null);
      await new Promise((r) => window.setTimeout(r, 650));
      lock.current = false;
      setBusy(null);
      if (failNext.current) {
        failNext.current = false;
        setError({ code: 'network', message: 'Simulated network failure.' });
        return null;
      }
      const base = stateRef.current ?? buildSnapshot(fixtureFor('l1'), Date.now());
      const out = apply(base, Date.now());
      if (!out) {
        setError({ code: 'insufficient_funds', message: 'Not enough Bank money.' });
        return null;
      }
      stateRef.current = out;
      setState(out);
      setNowMs(Date.now());
      return out;
    },
    [],
  );

  const rebuild = (s: TycoonSnapshot, level: number | null, balance: number, now: number, name?: string) =>
    buildSnapshot(
      {
        level,
        balance,
        peak: Math.max(s.bank.peak, balance),
        runsUsed: s.classicRevenue?.usedToday ?? 0,
        name: name ?? s.owned?.displayName,
        passive: s.settings.passiveEnabled,
      },
      now,
    );

  const live = estimateLiveTycoonEarnings(state, nowMs);

  if (!kind) return null;

  return {
    enabled: true,
    loading: kind === 'loading',
    busy,
    error,
    state,
    live,
    arenaImage: tycoonArenaImageForLevel(state?.owned?.level ?? null),
    refresh: async () => {
      if (kind === 'error' && !stateRef.current) {
        stateRef.current = buildSnapshot(fixtureFor('l1'), Date.now());
        setState(stateRef.current);
      }
      setError(null);
    },
    purchase: (input) =>
      simulate('purchase', (s, now) => {
        const cost = TYCOON_LEVELS[0].cost;
        if (s.owned || s.bank.balance < cost) return null;
        const next = rebuild(s, 1, s.bank.balance - cost, now, input?.displayName);
        if (next.owned) {
          next.owned.primaryColor = input?.primaryColor ?? next.owned.primaryColor;
          next.owned.secondaryColor = input?.secondaryColor ?? next.owned.secondaryColor;
        }
        return next;
      }),
    upgrade: (toLevel) =>
      simulate('upgrade', (s, now) => {
        const def = tycoonLevelDef(toLevel);
        if (!s.owned || !def || toLevel !== s.owned.level + 1 || toLevel > TYCOON_MAX_LEVEL) return null;
        if (s.bank.balance < def.cost) return null;
        const carried = estimateLiveTycoonEarnings(s, now).collectible;
        const next = rebuild(s, toLevel, s.bank.balance - def.cost, now);
        if (next.owned) {
          next.owned.primaryColor = s.owned.primaryColor;
          next.owned.secondaryColor = s.owned.secondaryColor;
          next.owned.incomeAccrued = carried;
          next.owned.incomeAccrualStartedAt = s.owned.incomeAccrualStartedAt;
          next.earnings!.capRemainingMs = s.earnings?.capRemainingMs ?? 0;
        }
        return next;
      }),
    collect: () =>
      simulate('collect', (s, now) => {
        const amount = estimateLiveTycoonEarnings(s, now).collectible;
        if (!s.owned || amount <= 0) return null;
        const next = rebuild(s, s.owned.level, s.bank.balance + amount, now);
        if (next.owned) {
          next.owned.primaryColor = s.owned.primaryColor;
          next.owned.secondaryColor = s.owned.secondaryColor;
        }
        return next;
      }),
    setIdentity: (input) =>
      simulate('identity', (s) => {
        if (!s.owned) return null;
        return {
          ...s,
          owned: {
            ...s.owned,
            displayName: input.displayName,
            primaryColor: input.primaryColor ?? s.owned.primaryColor,
            secondaryColor: input.secondaryColor ?? s.owned.secondaryColor,
          },
        };
      }),
    clearError: () => setError(null),
  };
}
