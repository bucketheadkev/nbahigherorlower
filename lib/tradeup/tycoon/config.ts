/**
 * Franchise Tycoon — client mirror of server `tycoon_levels` / settings.
 * Prices and rates are display-only; the database is authoritative.
 * Phase 1: purchase + upgrades.
 * Phase 2: passive income + Classic completion bonuses (server flags; OFF in production).
 */

export const TYCOON_ACQUIRE_PEAK_REQUIRED = 1_000_000_000;
export const TYCOON_PASSIVE_CAP_HOURS = 24;
export const TYCOON_CLASSIC_BONUS_DAILY_CAP = 5;
export const TYCOON_MAX_LEVEL = 7;

export type TycoonLevelCode =
  | 'acquisition'
  | 'concessions'
  | 'suites'
  | 'seating'
  | 'broadcast'
  | 'district'
  | 'arena';

export interface TycoonLevelDef {
  level: number;
  code: TycoonLevelCode;
  title: string;
  /** Bank Cash cost (bigint-safe number for UI). */
  cost: number;
  /** Passive Bank Cash per hour at this level (replaces prior rate; does not stack). */
  passivePerHour: number;
  /** Classic completion bonus at this level (Phase 2). */
  classicBonus: number;
}

/** Initial economy ladder — must match supabase/migrations/20261212_1_franchise_tycoon.sql. */
export const TYCOON_LEVELS: readonly TycoonLevelDef[] = [
  {
    level: 1,
    code: 'acquisition',
    title: 'Franchise Acquisition',
    cost: 1_000_000_000,
    passivePerHour: 100_000,
    classicBonus: 1_000_000,
  },
  {
    level: 2,
    code: 'concessions',
    title: 'Premium Concessions',
    cost: 100_000_000,
    passivePerHour: 150_000,
    classicBonus: 2_000_000,
  },
  {
    level: 3,
    code: 'suites',
    title: 'Luxury Suites',
    cost: 250_000_000,
    passivePerHour: 250_000,
    classicBonus: 3_000_000,
  },
  {
    level: 4,
    code: 'seating',
    title: 'Seating Expansion',
    cost: 500_000_000,
    passivePerHour: 400_000,
    classicBonus: 5_000_000,
  },
  {
    level: 5,
    code: 'broadcast',
    title: 'National Broadcasting Deal',
    cost: 1_000_000_000,
    passivePerHour: 650_000,
    classicBonus: 8_000_000,
  },
  {
    level: 6,
    code: 'district',
    title: 'Entertainment District',
    cost: 2_000_000_000,
    passivePerHour: 1_000_000,
    classicBonus: 12_000_000,
  },
  {
    level: 7,
    code: 'arena',
    title: 'World-Class Arena Complex',
    cost: 5_000_000_000,
    passivePerHour: 1_500_000,
    classicBonus: 20_000_000,
  },
] as const;

export function tycoonLevelDef(level: number): TycoonLevelDef | null {
  const n = Math.floor(level);
  return TYCOON_LEVELS.find((l) => l.level === n) ?? null;
}

export function nextTycoonLevel(current: number | null): TycoonLevelDef | null {
  if (current == null) return tycoonLevelDef(1);
  if (current >= TYCOON_MAX_LEVEL) return null;
  return tycoonLevelDef(current + 1);
}
