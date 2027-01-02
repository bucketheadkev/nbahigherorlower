/**
 * Level rewards and Bank milestones.
 * Profile icon ids remain only so stored historical data can still be read.
 * Active rewards no longer issue or display profile icons.
 * Server copy (authoritative for signed-in players):
 * supabase/migrations/20261228_3_reduce_level_rewards.sql — keep both in sync.
 */

export type ProfileIconId =
  | 'chrome'
  | 'gold'
  | 'emerald'
  | 'inferno'
  | 'diamond'
  | 'crown'
  | 'bank250'
  | 'bank500'
  | 'bank750'
  | 'red-diamond';

export interface ProfileIconDef {
  id: ProfileIconId;
  name: string;
  /** Level that unlocks it (0 = default). */
  level: number;
  /** Accent for glows / rings around the emblem. */
  accent: string;
}

export const PROFILE_ICONS: readonly ProfileIconDef[] = [
  { id: 'chrome', name: 'Classic', level: 0, accent: '#9fb8e0' },
  { id: 'gold', name: 'Golden Basketball', level: 10, accent: '#f5b83a' },
  { id: 'emerald', name: 'Emerald Basketball', level: 20, accent: '#29e490' },
  { id: 'inferno', name: 'Inferno Basketball', level: 30, accent: '#ff6a2a' },
  { id: 'diamond', name: 'Diamond Basketball', level: 40, accent: '#8fd0ff' },
  { id: 'crown', name: "Billionaire's Crown", level: 50, accent: '#ffd76a' },
  { id: 'bank250', name: 'Blue', level: 0, accent: '#2f6dff' },
  { id: 'bank500', name: 'Green', level: 0, accent: '#29e490' },
  { id: 'bank750', name: 'Black & Gold', level: 0, accent: '#f5b83a' },
  { id: 'red-diamond', name: 'Red Diamond', level: 0, accent: '#ff4d6a' },
];

export type ExclusiveAvatarId = 'bank250' | 'bank500' | 'bank750' | 'red-diamond';

export interface ExclusiveAvatar {
  id: ExclusiveAvatarId;
  name: string;
  /** Shown when the avatar is still locked. */
  unlock: string;
  src: string;
  large: string;
}

/** The four exclusive marks, in unlock order. Classic stays the default silhouette. */
export const EXCLUSIVE_AVATARS: readonly ExclusiveAvatar[] = [
  { id: 'bank250', name: 'Blue', unlock: 'Reach $250M Bank Money', src: '/images/avatars/bank250.webp', large: '/images/avatars/bank250-lg.webp' },
  { id: 'bank500', name: 'Green', unlock: 'Reach $500M Bank Money', src: '/images/avatars/bank500.webp', large: '/images/avatars/bank500-lg.webp' },
  { id: 'bank750', name: 'Black & Gold', unlock: 'Top 3 finish in Rivals', src: '/images/avatars/bank750.webp', large: '/images/avatars/bank750-lg.webp' },
  { id: 'red-diamond', name: 'Red Diamond', unlock: 'Reach $750M Bank Money', src: '/images/avatars/red-diamond.webp', large: '/images/avatars/red-diamond-lg.webp' },
];

export function exclusiveAvatar(id: string | null | undefined): ExclusiveAvatar | null {
  return EXCLUSIVE_AVATARS.find((a) => a.id === id) ?? null;
}

/** Avatar granted by a Bank gift. $1B is Wall of Fame, not an avatar. */
export function bankAvatarForStep(step: number | undefined): ExclusiveAvatar | null {
  if (step === 1) return EXCLUSIVE_AVATARS[0];
  if (step === 2) return EXCLUSIVE_AVATARS[1];
  if (step === 3) return exclusiveAvatar('red-diamond');
  return null;
}

/** Claimed $750M gifts stay Black & Gold for players who earned that mark before the swap. */
export function displayedBankAvatarForStep(
  step: number | undefined,
  owned?: readonly string[],
  claimed = false,
): ExclusiveAvatar | null {
  if (
    step === 3 &&
    claimed &&
    owned?.includes('bank750') &&
    !owned.includes('red-diamond')
  ) {
    return exclusiveAvatar('bank750');
  }
  return bankAvatarForStep(step);
}

const BANK_AVATAR_IDS: readonly ExclusiveAvatarId[] = ['bank250', 'bank500', 'red-diamond'];

/** Bank avatars this lifetime peak has reached: Blue, then Green, then Red Diamond. */
export function bankAvatarsForPeak(peak: number, owned?: readonly string[]): ExclusiveAvatarId[] {
  const steps = Math.min(3, Math.max(0, Math.floor(Math.max(0, peak) / BANK_MILESTONE_STEP)));
  const next = BANK_AVATAR_IDS.slice(0, steps);
  if (steps >= 3 && owned?.includes('bank750') && !owned.includes('red-diamond')) {
    return ['bank250', 'bank500', 'bank750'];
  }
  return next;
}

/** Highest Bank avatar this peak has reached, or null below $250M. */
export function highestBankAvatar(peak: number, owned?: readonly string[]): ExclusiveAvatarId | null {
  const earned = bankAvatarsForPeak(peak, owned);
  return earned.length ? earned[earned.length - 1] : null;
}

/**
 * Live profile picture. Exclusive marks stay when the player owns them and has them equipped.
 * Otherwise the mark is the highest Bank avatar this peak has reached: Blue, Green, then Red.
 * Players who already earned the Black & Gold $750M mark keep it.
 */
export function wornProfileIcon(
  equipped: ProfileIconId | null | undefined,
  unlocked: readonly ProfileIconId[],
  peak: number,
): ProfileIconId {
  const owned = new Set(unlocked);
  if (equipped === 'red-diamond' && owned.has('red-diamond')) return 'red-diamond';
  if (equipped === 'bank750' && owned.has('bank750')) return 'bank750';
  const earned = bankAvatarsForPeak(peak, unlocked).filter((id) => owned.has(id));
  return earned.length ? earned[earned.length - 1] : DEFAULT_PROFILE_ICON;
}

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

/** Coin steps total 460. Bank Money steps stay $1M / $2M / $3M / $5M. Keep in sync with progression_level_reward SQL. */
export const LEVEL_REWARDS: readonly LevelRewardDef[] = [
  { level: 3, coins: 5, bank: 0, icon: null },
  { level: 5, coins: 0, bank: 1_000_000, icon: null },
  { level: 7, coins: 10, bank: 0, icon: null },
  { level: 10, coins: 10, bank: 0, icon: null },
  { level: 15, coins: 0, bank: 2_000_000, icon: null },
  { level: 20, coins: 10, bank: 0, icon: null },
  { level: 25, coins: 5, bank: 0, icon: null },
  { level: 30, coins: 0, bank: 3_000_000, icon: null },
  { level: 35, coins: 10, bank: 0, icon: null },
  { level: 40, coins: 10, bank: 0, icon: null },
  { level: 45, coins: 0, bank: 5_000_000, icon: null },
  { level: 50, coins: 400, bank: 0, icon: null },
];

/**
 * Bank milestones are lifetime, one-time per account:
 * bank:1..4 → $250M / $500M / $750M / $1B peak. Extra billions never re-arm them.
 */
export const BANK_MILESTONE_STEP = 250_000_000;
export const BANK_MILESTONE_MAX_INDEX = 4;
export const BANK_CYCLE = BANK_MILESTONE_STEP * BANK_MILESTONE_MAX_INDEX;
/** $250M / $500M / $750M / $1B — keep in sync with progression_bank_step_coins SQL. Total 210. */
export const BANK_STEP_COINS = [15, 40, 65, 90] as const;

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
    icon: bankAvatarForStep(step)?.id ?? null,
    cycle: 1,
    step,
    threshold: n * BANK_MILESTONE_STEP,
    major: step === BANK_MILESTONE_MAX_INDEX || step <= 3,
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
