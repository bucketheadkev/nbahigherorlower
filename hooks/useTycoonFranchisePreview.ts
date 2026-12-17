'use client';

/**
 * Local-only Franchise fixtures for visual QA (`?franchisePreview=<kind>`).
 * Never reads or writes Supabase; never available in production builds.
 * Simulated values — not backend verification.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TycoonCategoryState, TycoonSnapshot } from '@/lib/account/tycoonCloud';
import { tycoonArenaImageForLevel } from '@/lib/tradeup/tycoon/assets';
import {
  TYCOON_ACQUIRE_COST,
  TYCOON_ARENA_STAGES,
  TYCOON_CATEGORIES,
  TYCOON_CATEGORY_MAX_LEVEL,
  TYCOON_CLASSIC_BONUS_DAILY_CAP,
  TYCOON_PASSIVE_CAP_HOURS,
  TYCOON_UPGRADE_STEPS,
  emptyUpgradeLevels,
  tycoonArenaProgress,
  tycoonArenaStage,
  tycoonDailyIncome,
  tycoonUpgradeStep,
  tycoonUpgradesPurchased,
  type TycoonCategoryCode,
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
  'l10',
  'capped',
  'paused',
  'loading',
  'error',
] as const;

export type TycoonPreviewKind = (typeof TYCOON_PREVIEW_KINDS)[number];

const HOUR = 3_600_000;

export function readTycoonPreviewKind(): TycoonPreviewKind | null {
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

function levelsForUpgrades(total: number): Record<TycoonCategoryCode, number> {
  const levels = emptyUpgradeLevels();
  let left = Math.max(0, Math.floor(total));
  for (const category of TYCOON_CATEGORIES) {
    if (left <= 0) break;
    const take = Math.min(TYCOON_CATEGORY_MAX_LEVEL, left);
    levels[category.code] = take;
    left -= take;
  }
  return levels;
}

function fixtureUpgrades(kindLevel: number | null): number {
  if (kindLevel == null) return 0;
  if (kindLevel <= 1) return 0;
  if (kindLevel === 2) return 7;
  if (kindLevel === 3) return 12;
  if (kindLevel === 4) return 22;
  if (kindLevel === 5) return 33;
  if (kindLevel === 6) return 44;
  if (kindLevel === 7) return 77;
  if (kindLevel >= 10) return 100;
  return 0;
}

function categoriesFrom(
  levels: Record<TycoonCategoryCode, number>,
  balance: number,
): TycoonCategoryState[] {
  return TYCOON_CATEGORIES.map((category) => {
    const level = levels[category.code] ?? 0;
    const next = level >= TYCOON_CATEGORY_MAX_LEVEL ? null : tycoonUpgradeStep(level + 1);
    return {
      code: category.code,
      title: category.title,
      blurb: category.blurb,
      level,
      maxLevel: TYCOON_CATEGORY_MAX_LEVEL,
      completed: level >= TYCOON_CATEGORY_MAX_LEVEL,
      nextLevel: next?.level ?? null,
      nextCost: next?.cost ?? null,
      canAfford: Boolean(next && balance >= next.cost),
    };
  });
}

interface FixtureInput {
  owned: boolean;
  upgrades: number;
  balance: number;
  peak?: number;
  hoursIn?: number;
  passive?: boolean;
  runsUsed?: number;
  name?: string;
}

function fixtureFor(kind: TycoonPreviewKind): FixtureInput {
  switch (kind) {
    case 'locked':
      return { owned: false, upgrades: 0, balance: 12_400_000, peak: 18_000_000 };
    case 'ready':
      return { owned: false, upgrades: 0, balance: 86_000_000, peak: 86_000_000 };
    case 'l1':
      return { owned: true, upgrades: 0, balance: 62_000_000, hoursIn: 2.4, runsUsed: 1 };
    case 'l2':
      return { owned: true, upgrades: fixtureUpgrades(2), balance: 90_000_000, hoursIn: 4 };
    case 'l3':
      return { owned: true, upgrades: fixtureUpgrades(3), balance: 140_000_000, hoursIn: 7.5, runsUsed: 3 };
    case 'l5':
      return { owned: true, upgrades: fixtureUpgrades(5), balance: 420_000_000, hoursIn: 9, runsUsed: 4 };
    case 'l6':
      return { owned: true, upgrades: fixtureUpgrades(6), balance: 510_000_000, hoursIn: 11, runsUsed: 2 };
    case 'l7':
      return { owned: true, upgrades: 77, balance: 680_000_000, hoursIn: 5 };
    case 'l10':
      return { owned: true, upgrades: 100, balance: 1_250_000_000, hoursIn: 6 };
    case 'capped':
      return { owned: true, upgrades: 22, balance: 210_000_000, hoursIn: 26, runsUsed: 5 };
    case 'paused':
      return { owned: true, upgrades: 7, balance: 140_000_000, hoursIn: 3, passive: false };
    case 'loading':
    case 'error':
      return { owned: true, upgrades: 7, balance: 140_000_000, hoursIn: 3 };
  }
}

function buildSnapshot(input: FixtureInput, nowMs: number): TycoonSnapshot {
  const levels = input.owned ? levelsForUpgrades(input.upgrades) : emptyUpgradeLevels();
  const upgrades = input.owned ? tycoonUpgradesPurchased(levels) : 0;
  const progress = tycoonArenaProgress(upgrades);
  const stage = tycoonArenaStage(progress.level)!;
  const daily = tycoonDailyIncome(levels);
  const peak = Math.max(input.balance, input.peak ?? input.balance);
  const passive = input.passive ?? true;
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
      acquirePeakRequired: TYCOON_ACQUIRE_COST,
      acquireCost: TYCOON_ACQUIRE_COST,
    },
    levels: TYCOON_ARENA_STAGES.map((row) => ({
      level: row.level,
      code: `arena_${row.level}`,
      title: row.name,
      cost: row.level === 1 ? TYCOON_ACQUIRE_COST : 0,
      passivePerHour: 0,
      classicBonus: row.classicBonus,
    })),
    upgradeSteps: TYCOON_UPGRADE_STEPS.map((step) => ({ ...step })),
    categories: input.owned ? categoriesFrom(levels, input.balance) : [],
    bank: { balance: input.balance, peak },
    eligible: input.balance >= TYCOON_ACQUIRE_COST,
    owned: input.owned
      ? {
          level: progress.level,
          arenaName: stage.name,
          upgradesPurchased: upgrades,
          upgradeLevels: levels,
          displayName: input.name ?? 'Harbor City Kings',
          primaryColor: '#0B1F3A',
          secondaryColor: '#F26A2C',
          passivePerDay: daily,
          passivePerHour: daily,
          classicBonus: stage.classicBonus,
          incomeAccrued: 0,
          incomeCarryUnits: 0,
          incomeRateSnapshot: daily,
          incomeAccrualStartedAt: new Date(startedMs).toISOString(),
          incomeLastSettledAt: new Date(startedMs).toISOString(),
          classicBonusDay: iso.slice(0, 10),
          classicBonusUsed: used,
          purchasedAt: new Date(startedMs).toISOString(),
          upgradedAt: null,
        }
      : null,
    earnings: input.owned
      ? {
          collectible: 0,
          dailyIncome: daily,
          hourlyIncome: 0,
          capRemainingMs: Math.max(0, (TYCOON_PASSIVE_CAP_HOURS - (input.hoursIn ?? 0)) * HOUR),
          capHours: TYCOON_PASSIVE_CAP_HOURS,
          capped: (input.hoursIn ?? 0) >= TYCOON_PASSIVE_CAP_HOURS,
          passiveEnabled: passive,
        }
      : null,
    classicRevenue: input.owned
      ? {
          bonusPerRun: stage.classicBonus,
          dailyCap: TYCOON_CLASSIC_BONUS_DAILY_CAP,
          usedToday: used,
          remainingToday: Math.max(0, TYCOON_CLASSIC_BONUS_DAILY_CAP - used),
          enabled: true,
          pacificDay: iso.slice(0, 10),
        }
      : null,
    next: input.owned
      ? null
      : {
          level: 1,
          code: 'acquisition',
          title: 'Community Arena',
          cost: TYCOON_ACQUIRE_COST,
          passivePerHour: 0,
          classicBonus: 1_000_000,
          canAfford: input.balance >= TYCOON_ACQUIRE_COST,
          isAcquire: true,
        },
    phase: {
      earningsActive: passive,
      passiveEnabled: passive,
      classicBonusEnabled: true,
      note: 'Local preview fixture',
    },
  };
}

function snapshotFromOwned(
  previous: TycoonSnapshot,
  levels: Record<string, number>,
  balance: number,
  now: number,
  carried?: number,
): TycoonSnapshot {
  const typed = { ...emptyUpgradeLevels(), ...levels } as Record<TycoonCategoryCode, number>;
  const next = buildSnapshot(
    {
      owned: true,
      upgrades: tycoonUpgradesPurchased(typed),
      balance,
      peak: Math.max(previous.bank.peak, balance),
      runsUsed: previous.classicRevenue?.usedToday ?? 0,
      name: previous.owned?.displayName,
      passive: previous.settings.passiveEnabled,
    },
    now,
  );
  if (next.owned && previous.owned) {
    next.owned.upgradeLevels = typed;
    next.owned.primaryColor = previous.owned.primaryColor;
    next.owned.secondaryColor = previous.owned.secondaryColor;
    next.owned.classicBonus = Math.max(previous.owned.classicBonus, next.owned.classicBonus);
    next.categories = categoriesFrom(typed, balance);
    if (carried != null) {
      next.owned.incomeAccrued = carried;
      next.owned.incomeAccrualStartedAt = previous.owned.incomeAccrualStartedAt;
      next.owned.incomeLastSettledAt = new Date(now).toISOString();
      next.owned.incomeCarryUnits = 0;
      if (next.earnings) next.earnings.capRemainingMs = previous.earnings?.capRemainingMs ?? 0;
    }
  }
  return next;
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
        if (s.owned || s.bank.balance < TYCOON_ACQUIRE_COST) return null;
        const next = buildSnapshot(
          {
            owned: true,
            upgrades: 0,
            balance: s.bank.balance - TYCOON_ACQUIRE_COST,
            peak: s.bank.peak,
            name: input?.displayName,
            passive: s.settings.passiveEnabled,
          },
          now,
        );
        if (next.owned) {
          next.owned.primaryColor = input?.primaryColor ?? next.owned.primaryColor;
          next.owned.secondaryColor = input?.secondaryColor ?? next.owned.secondaryColor;
        }
        return next;
      }),
    upgrade: (category, toLevel) =>
      simulate('upgrade', (s, now) => {
        if (!s.owned) return null;
        const current = Math.floor(s.owned.upgradeLevels[category] ?? 0);
        const step = tycoonUpgradeStep(toLevel);
        if (!step || toLevel !== current + 1) return null;
        if (s.bank.balance < step.cost) return null;
        const carried = estimateLiveTycoonEarnings(s, now).collectible;
        const levels = { ...s.owned.upgradeLevels, [category]: toLevel };
        return snapshotFromOwned(s, levels, s.bank.balance - step.cost, now, carried);
      }),
    collect: () =>
      simulate('collect', (s, now) => {
        const amount = estimateLiveTycoonEarnings(s, now).collectible;
        if (!s.owned || amount <= 0) return null;
        return snapshotFromOwned(s, s.owned.upgradeLevels, s.bank.balance + amount, now);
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
