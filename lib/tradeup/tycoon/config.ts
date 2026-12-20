/**
 * Franchise Tycoon economy — single client mirror of the server tables.
 * Prices, daily income, and arena thresholds are display-only; the database is authoritative.
 * Do not duplicate these numbers elsewhere.
 */

export const TYCOON_ACQUIRE_COST = 25_000_000;
/** @deprecated Peak is no longer required. Kept so older callers compile against the new entry price. */
export const TYCOON_ACQUIRE_PEAK_REQUIRED = TYCOON_ACQUIRE_COST;
export const TYCOON_BASE_DAILY_INCOME = 5_000_000;
export const TYCOON_PASSIVE_CAP_HOURS = 24;
export const TYCOON_MS_PER_DAY = 86_400_000;
export const TYCOON_CLASSIC_BONUS_DAILY_CAP = 5;
export const TYCOON_CATEGORY_MAX_LEVEL = 10;
export const TYCOON_ARENA_MAX_LEVEL = 10;
/** Arena stage count. Distinct from the player's account XP level. */
export const TYCOON_MAX_LEVEL = TYCOON_ARENA_MAX_LEVEL;
export const TYCOON_TOTAL_UPGRADES = 100;
export const TYCOON_MAX_CATEGORY_SPEND = 2_425_000_000;
export const TYCOON_MAX_UPGRADE_SPEND = 24_250_000_000;
export const TYCOON_MAX_TOTAL_INVESTMENT = 24_275_000_000;
export const TYCOON_MAX_DAILY_INCOME = 320_000_000;

export type TycoonCategoryCode =
  | 'arena_capacity'
  | 'ticket_sales'
  | 'concessions'
  | 'merchandise'
  | 'broadcasting'
  | 'sponsorships'
  | 'luxury_suites'
  | 'parking'
  | 'entertainment'
  | 'global_expansion';

export interface TycoonUpgradeStep {
  level: number;
  cost: number;
  /** Permanent additive daily income granted by this step. */
  incomeAddDaily: number;
}

export interface TycoonCategoryDef {
  code: TycoonCategoryCode;
  title: string;
  blurb: string;
}

export interface TycoonArenaStage {
  level: number;
  name: string;
  /** Total purchased upgrades required to enter this stage. */
  upgradesRequired: number;
  classicBonus: number;
}

/** Shared ladder applied independently to every category. */
export const TYCOON_UPGRADE_STEPS: readonly TycoonUpgradeStep[] = [
  { level: 1, cost: 30_000_000, incomeAddDaily: 1_500_000 },
  { level: 2, cost: 40_000_000, incomeAddDaily: 1_750_000 },
  { level: 3, cost: 55_000_000, incomeAddDaily: 2_000_000 },
  { level: 4, cost: 75_000_000, incomeAddDaily: 2_250_000 },
  { level: 5, cost: 100_000_000, incomeAddDaily: 2_500_000 },
  { level: 6, cost: 150_000_000, incomeAddDaily: 3_000_000 },
  { level: 7, cost: 225_000_000, incomeAddDaily: 3_500_000 },
  { level: 8, cost: 350_000_000, incomeAddDaily: 4_000_000 },
  { level: 9, cost: 550_000_000, incomeAddDaily: 5_000_000 },
  { level: 10, cost: 850_000_000, incomeAddDaily: 6_000_000 },
] as const;

export const TYCOON_CATEGORIES: readonly TycoonCategoryDef[] = [
  { code: 'arena_capacity', title: 'Training Facility', blurb: 'Build the practice campus that fuels every roster.' },
  { code: 'ticket_sales', title: 'Box Office', blurb: 'Own the front door and pack every tip-off.' },
  { code: 'concessions', title: 'Food Court', blurb: 'Turn every sold-out night into a richer take.' },
  { code: 'merchandise', title: 'Team Store', blurb: 'Make the franchise wearable after the final buzzer.' },
  { code: 'broadcasting', title: 'Media Center', blurb: 'Broadcast the brand from a dedicated media campus.' },
  { code: 'sponsorships', title: 'Advertising', blurb: 'Light the plaza with partners who pay to stand with the club.' },
  { code: 'luxury_suites', title: 'Luxury Hotel', blurb: 'Put VIP guests next door for the highest-value nights.' },
  { code: 'parking', title: 'Parking', blurb: 'Capture the arrival and departure of every crowd.' },
  { code: 'entertainment', title: 'Entertainment Center', blurb: 'Keep fans on campus before and after tip-off.' },
  { code: 'global_expansion', title: 'Team Headquarters', blurb: 'Run the franchise from a landmark headquarters.' },
] as const;

/**
 * Arena stages evolve from total upgrades. Classic bonuses stay on the previous
 * franchise ladder where a stage still lines up, then hold at the prior maximum.
 */
export const TYCOON_ARENA_STAGES: readonly TycoonArenaStage[] = [
  { level: 1, name: 'Community Arena', upgradesRequired: 0, classicBonus: 1_000_000 },
  { level: 2, name: 'Local Arena', upgradesRequired: 5, classicBonus: 2_000_000 },
  { level: 3, name: 'City Arena', upgradesRequired: 10, classicBonus: 3_000_000 },
  { level: 4, name: 'Regional Arena', upgradesRequired: 20, classicBonus: 5_000_000 },
  { level: 5, name: 'Metropolitan Arena', upgradesRequired: 30, classicBonus: 8_000_000 },
  { level: 6, name: 'Professional Arena', upgradesRequired: 40, classicBonus: 12_000_000 },
  { level: 7, name: 'All-Star Arena', upgradesRequired: 50, classicBonus: 16_000_000 },
  { level: 8, name: 'Championship Arena', upgradesRequired: 65, classicBonus: 18_000_000 },
  { level: 9, name: 'World-Class Arena', upgradesRequired: 80, classicBonus: 20_000_000 },
  { level: 10, name: 'Billionaire Arena', upgradesRequired: 100, classicBonus: 20_000_000 },
] as const;

/** @deprecated Sequential ladder replaced by categories. Arena stages are the remaining level list. */
export type TycoonLevelCode = TycoonCategoryCode | 'acquisition';

export interface TycoonLevelDef {
  level: number;
  code: string;
  title: string;
  cost: number;
  passivePerHour: number;
  classicBonus: number;
}

export const TYCOON_LEVELS: readonly TycoonLevelDef[] = TYCOON_ARENA_STAGES.map((stage) => ({
  level: stage.level,
  code: `arena_${stage.level}`,
  title: stage.name,
  cost: stage.level === 1 ? TYCOON_ACQUIRE_COST : 0,
  passivePerHour: 0,
  classicBonus: stage.classicBonus,
}));

export function tycoonUpgradeStep(level: number): TycoonUpgradeStep | null {
  const n = Math.floor(level);
  return TYCOON_UPGRADE_STEPS.find((step) => step.level === n) ?? null;
}

export function tycoonCategoryDef(code: string): TycoonCategoryDef | null {
  return TYCOON_CATEGORIES.find((category) => category.code === code) ?? null;
}

export function tycoonArenaStage(level: number): TycoonArenaStage | null {
  const n = Math.floor(level);
  return TYCOON_ARENA_STAGES.find((stage) => stage.level === n) ?? null;
}

export function tycoonLevelDef(level: number): TycoonLevelDef | null {
  const n = Math.floor(level);
  return TYCOON_LEVELS.find((row) => row.level === n) ?? null;
}

export function categoryIncomeDaily(level: number): number {
  const n = Math.max(0, Math.min(TYCOON_CATEGORY_MAX_LEVEL, Math.floor(level)));
  let sum = 0;
  for (const step of TYCOON_UPGRADE_STEPS) {
    if (step.level <= n) sum += step.incomeAddDaily;
  }
  return sum;
}

export function tycoonDailyIncome(levels: Partial<Record<TycoonCategoryCode, number>> | null | undefined): number {
  let daily = TYCOON_BASE_DAILY_INCOME;
  for (const category of TYCOON_CATEGORIES) {
    daily += categoryIncomeDaily(levels?.[category.code] ?? 0);
  }
  return daily;
}

export function tycoonUpgradesPurchased(levels: Partial<Record<TycoonCategoryCode, number>> | null | undefined): number {
  let total = 0;
  for (const category of TYCOON_CATEGORIES) {
    total += Math.max(0, Math.min(TYCOON_CATEGORY_MAX_LEVEL, Math.floor(levels?.[category.code] ?? 0)));
  }
  return total;
}

export function tycoonArenaLevelForUpgrades(upgrades: number): number {
  const n = Math.max(0, Math.floor(upgrades));
  let level = 1;
  for (const stage of TYCOON_ARENA_STAGES) {
    if (n >= stage.upgradesRequired) level = stage.level;
  }
  return level;
}

export interface TycoonArenaProgress {
  level: number;
  name: string;
  upgrades: number;
  from: number;
  nextLevel: number | null;
  nextName: string | null;
  nextThreshold: number | null;
  remaining: number;
  /** 0–1 fill between the current stage start and the next threshold. */
  progress: number;
  maxed: boolean;
}

export function tycoonArenaProgress(upgrades: number): TycoonArenaProgress {
  const total = Math.max(0, Math.floor(upgrades));
  const level = tycoonArenaLevelForUpgrades(total);
  const stage = tycoonArenaStage(level)!;
  const next = tycoonArenaStage(level + 1);
  if (!next) {
    return {
      level,
      name: stage.name,
      upgrades: total,
      from: stage.upgradesRequired,
      nextLevel: null,
      nextName: null,
      nextThreshold: null,
      remaining: 0,
      progress: 1,
      maxed: true,
    };
  }
  const span = next.upgradesRequired - stage.upgradesRequired;
  const gained = Math.max(0, total - stage.upgradesRequired);
  return {
    level,
    name: stage.name,
    upgrades: total,
    from: stage.upgradesRequired,
    nextLevel: next.level,
    nextName: next.name,
    nextThreshold: next.upgradesRequired,
    remaining: Math.max(0, next.upgradesRequired - total),
    progress: span > 0 ? Math.min(1, gained / span) : 1,
    maxed: false,
  };
}

export function tycoonCategorySpend(): number {
  return TYCOON_UPGRADE_STEPS.reduce((sum, step) => sum + step.cost, 0);
}

export function emptyUpgradeLevels(): Record<TycoonCategoryCode, number> {
  return {
    arena_capacity: 0,
    ticket_sales: 0,
    concessions: 0,
    merchandise: 0,
    broadcasting: 0,
    sponsorships: 0,
    luxury_suites: 0,
    parking: 0,
    entertainment: 0,
    global_expansion: 0,
  };
}
