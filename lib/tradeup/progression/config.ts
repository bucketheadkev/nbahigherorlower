/**
 * Level rewards and Bank milestones.
 * Profile icon ids remain only so stored historical data can still be read.
 * Active rewards no longer issue or display profile icons.
 * Server copy (authoritative for signed-in players):
 * supabase/migrations/20261218_2_level_bank_coin_rebalance.sql — keep both in sync.
 */

export type ProfileIconId = 'chrome' | 'gold' | 'emerald' | 'inferno' | 'diamond' | 'crown';

export interface ProfileIconDef {
  id: ProfileIconId;
  name: string;
  /** Level that unlocks it (0 = default). */
  level: number;
  /** Accent for glows / rings around the emblem. */
  accent: string;
}

export const PROFILE_ICONS: readonly ProfileIconDef[] = [
  { id: 'chrome', name: 'Chrome Basketball', level: 0, accent: '#9fb8e0' },
  { id: 'gold', name: 'Golden Basketball', level: 10, accent: '#f5b83a' },
  { id: 'emerald', name: 'Emerald Basketball', level: 20, accent: '#29e490' },
  { id: 'inferno', name: 'Inferno Basketball', level: 30, accent: '#ff6a2a' },
  { id: 'diamond', name: 'Diamond Basketball', level: 40, accent: '#8fd0ff' },
  { id: 'crown', name: "Billionaire's Crown", level: 50, accent: '#ffd76a' },
];

export const DEFAULT_PROFILE_ICON: ProfileIconId = 'chrome';

export function isProfileIconId(value: unknown): value is ProfileIconId {
  return typeof value === 'string' && PROFILE_ICONS.some((i) => i.id === value);
}

export function profileIconDef(id: ProfileIconId | null | undefined): ProfileIconDef {
  return PROFILE_ICONS.find((i) => i.id === id) ?? PROFILE_ICONS[0];
}

export function profileIconSrc(id: ProfileIconId | null | undefined, large = false): string {
  const def = profileIconDef(id);
  return `/images/profile-icons/${def.id}${large ? '-lg' : ''}.webp`;
}

export interface LevelRewardDef {
  level: number;
  coins: number;
  bank: number;
  icon: ProfileIconId | null;
}

/** Former icon-unlock levels stay major celebrations without granting an icon. */
const MAJOR_LEVELS = new Set([10, 20, 30, 40, 50]);

/** Coin steps total 1,550. Bank money steps unchanged. Keep in sync with progression_level_reward SQL. */
export const LEVEL_REWARDS: readonly LevelRewardDef[] = [
  { level: 3, coins: 100, bank: 0, icon: null },
  { level: 5, coins: 0, bank: 5_000_000, icon: null },
  { level: 7, coins: 150, bank: 0, icon: null },
  { level: 10, coins: 100, bank: 0, icon: null },
  { level: 15, coins: 0, bank: 10_000_000, icon: null },
  { level: 20, coins: 200, bank: 0, icon: null },
  { level: 25, coins: 100, bank: 0, icon: null },
  { level: 30, coins: 0, bank: 15_000_000, icon: null },
  { level: 35, coins: 200, bank: 0, icon: null },
  { level: 40, coins: 300, bank: 0, icon: null },
  { level: 45, coins: 0, bank: 20_000_000, icon: null },
  { level: 50, coins: 400, bank: 0, icon: null },
];

/**
 * Bank milestones are lifetime, one-time per account:
 * bank:1..4 → $250M / $500M / $750M / $1B peak. Extra billions never re-arm them.
 */
export const BANK_MILESTONE_STEP = 250_000_000;
export const BANK_MILESTONE_MAX_INDEX = 4;
export const BANK_CYCLE = BANK_MILESTONE_STEP * BANK_MILESTONE_MAX_INDEX;
/** $250M / $500M / $750M / $1B — keep in sync with progression_bank_step_coins SQL. Total 1,250. */
export const BANK_STEP_COINS = [100, 250, 400, 500] as const;

export type RewardKey = `level:${number}` | `bank:${number}`;

export interface RewardDef {
  key: RewardKey;
  kind: 'level' | 'bank';
  /** Level for level rewards; global step index (1-based) for bank milestones. */
  index: number;
  coins: number;
  bank: number;
  icon: ProfileIconId | null;
  /** Bank only: always 1 for the lifetime track (bank:1..4). */
  cycle?: number;
  /** Bank only: step 1–4 ($250M / $500M / $750M / $1B). */
  step?: number;
  /** Bank only: the peak Bank this milestone needs. */
  threshold?: number;
  /** Crown-tier moments: icons and the $1B step. */
  major: boolean;
}

export function levelRewardDef(level: number): RewardDef | null {
  const hit = LEVEL_REWARDS.find((r) => r.level === level);
  if (!hit) return null;
  return {
    key: `level:${hit.level}`,
    kind: 'level',
    index: hit.level,
    coins: hit.coins,
    bank: hit.bank,
    icon: null,
    major: MAJOR_LEVELS.has(hit.level),
  };
}

export function bankMilestoneDef(index: number): RewardDef | null {
  const n = Math.floor(index);
  if (!(n >= 1) || n > BANK_MILESTONE_MAX_INDEX) return null;
  const step = n;
  return {
    key: `bank:${n}`,
    kind: 'bank',
    index: n,
    coins: BANK_STEP_COINS[step - 1],
    bank: 0,
    icon: null,
    cycle: 1,
    step,
    threshold: n * BANK_MILESTONE_STEP,
    major: step === BANK_MILESTONE_MAX_INDEX,
  };
}

export function rewardDefForKey(key: string): RewardDef | null {
  const m = /^(level|bank):(\d{1,6})$/.exec(key);
  if (!m) return null;
  return m[1] === 'level' ? levelRewardDef(Number(m[2])) : bankMilestoneDef(Number(m[2]));
}

/** Reward ordering for reveals: level rewards by level, then bank steps in order. */
export function compareRewardKeys(a: string, b: string): number {
  const ra = rewardDefForKey(a);
  const rb = rewardDefForKey(b);
  if (!ra || !rb) return 0;
  if (ra.kind !== rb.kind) return ra.kind === 'level' ? -1 : 1;
  return ra.index - rb.index;
}

/** Bank steps reached by this peak (capped at the lifetime bank:1..4 track). */
export function bankStepsForPeak(peak: number): number {
  return Math.min(
    BANK_MILESTONE_MAX_INDEX,
    Math.max(0, Math.floor(Math.max(0, peak) / BANK_MILESTONE_STEP)),
  );
}

/**
 * Guest / launch baseline: once peak has cleared the $1B lifetime track, treat all
 * four milestones as already past (never unlock bank:5+).
 */
export function completedCycleSteps(peak: number): number {
  return Math.min(
    BANK_MILESTONE_MAX_INDEX,
    Math.floor(Math.max(0, peak) / BANK_CYCLE) * BANK_MILESTONE_MAX_INDEX,
  );
}

/** Short money label for absolute cash: $250M, $1B, $1.25B. */
export function formatMilestoneCash(value: number): string {
  if (value >= 1_000_000_000) {
    const b = value / 1_000_000_000;
    return `$${Number.isInteger(b) ? b : b.toFixed(2).replace(/0$/, '')}B`;
  }
  return `$${Math.round(value / 1_000_000)}M`;
}

/**
 * Player-facing Bank milestone label: $250M / $500M / $750M / $1B (lifetime track).
 */
export function formatBankStepLabel(def: Pick<RewardDef, 'step' | 'threshold'> | null | undefined): string {
  const step = def?.step;
  if (step === 1) return '$250M';
  if (step === 2) return '$500M';
  if (step === 3) return '$750M';
  if (step === 4) return '$1B';
  return formatMilestoneCash(def?.threshold ?? 0);
}
