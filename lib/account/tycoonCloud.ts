/**
 * Franchise Tycoon — server RPCs
 * Phase 1: purchase / upgrade (`20261212_1_franchise_tycoon.sql`)
 * Phase 2: passive collect + Classic bonuses (`20261212_2_franchise_tycoon_earnings.sql`)
 *
 * No UI. Prices, rates, and balances are server-authoritative.
 * Production keeps passive_enabled / classic_bonus_enabled OFF until explicitly activated.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';

export interface TycoonLevelRow {
  level: number;
  code: string;
  title: string;
  cost: number;
  passivePerHour: number;
  classicBonus: number;
}

export interface TycoonUpgradeStepRow {
  level: number;
  cost: number;
  incomeAddDaily: number;
}

export interface TycoonCategoryState {
  code: TycoonCategoryCode | string;
  title: string;
  blurb: string;
  level: number;
  maxLevel: number;
  completed: boolean;
  nextLevel: number | null;
  nextCost: number | null;
  canAfford: boolean;
}

export interface TycoonOwned {
  /** Arena stage 1–10. Distinct from account XP. */
  level: number;
  arenaName: string;
  upgradesPurchased: number;
  upgradeLevels: Record<string, number>;
  displayName: string;
  primaryColor: string;
  secondaryColor: string;
  /** Authoritative daily passive income. Not shown in the Franchise UI. */
  passivePerDay: number;
  /** Legacy alias of the daily rate for older callers. */
  passivePerHour: number;
  classicBonus: number;
  incomeAccrued: number;
  incomeCarryUnits: number;
  /** Daily rate for the open accrual segment. */
  incomeRateSnapshot: number;
  incomeAccrualStartedAt: string | null;
  incomeLastSettledAt: string | null;
  classicBonusDay: string | null;
  classicBonusUsed: number;
  purchasedAt: string | null;
  upgradedAt: string | null;
}

export interface TycoonEarnings {
  collectible: number;
  dailyIncome: number;
  hourlyIncome: number;
  capRemainingMs: number;
  capHours: number;
  capped: boolean;
  passiveEnabled: boolean;
}

export interface TycoonClassicRevenue {
  bonusPerRun: number;
  dailyCap: number;
  usedToday: number;
  remainingToday: number;
  enabled: boolean;
  pacificDay: string | null;
}

export interface TycoonNext {
  level: number;
  code: string;
  title: string;
  cost: number;
  passivePerHour: number;
  classicBonus: number;
  canAfford: boolean;
  isAcquire: boolean;
}

export interface TycoonSnapshot {
  serverTime: string;
  pacificDay: string | null;
  settings: {
    passiveEnabled: boolean;
    passiveCapHours: number;
    passiveActivatedAt: string | null;
    classicBonusEnabled: boolean;
    classicBonusDailyCap: number;
    classicBonusActivatedAt: string | null;
      acquirePeakRequired: number;
      acquireCost: number;
    };
    levels: TycoonLevelRow[];
    upgradeSteps: TycoonUpgradeStepRow[];
    categories: TycoonCategoryState[];
    bank: { balance: number; peak: number };
    eligible: boolean;
    owned: TycoonOwned | null;
  earnings: TycoonEarnings | null;
  classicRevenue: TycoonClassicRevenue | null;
  next: TycoonNext | null;
  phase: {
    earningsActive: boolean;
    passiveEnabled: boolean;
    classicBonusEnabled: boolean;
    note: string;
  };
}

export type TycoonFailure =
  | 'permanent_account_required'
  | 'not_eligible'
  | 'already_owned'
  | 'not_owned'
  | 'level_skip'
  | 'invalid_level'
  | 'invalid_name'
  | 'invalid_color'
  | 'invalid_request_id'
  | 'insufficient_funds'
  | 'passive_disabled'
  | 'network'
  | 'unknown';

export type TycoonResult =
  | { ok: true; state: TycoonSnapshot }
  | { ok: false; code: TycoonFailure; message: string };

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function mapLevel(row: Record<string, unknown>): TycoonLevelRow {
  return {
    level: Math.floor(num(row.level)),
    code: String(row.code ?? ''),
    title: String(row.title ?? ''),
    cost: num(row.cost),
    passivePerHour: num(row.passive_per_hour),
    classicBonus: num(row.classic_bonus),
  };
}

function mapOwned(row: Record<string, unknown> | null): TycoonOwned | null {
  if (!row || typeof row !== 'object') return null;
  const levelsRaw =
    row.upgrade_levels && typeof row.upgrade_levels === 'object'
      ? (row.upgrade_levels as Record<string, unknown>)
      : {};
  const upgradeLevels: Record<string, number> = {};
  for (const [key, value] of Object.entries(levelsRaw)) {
    upgradeLevels[key] = Math.max(0, Math.floor(num(value)));
  }
  const daily = num(row.passive_per_day, num(row.passive_per_hour));
  return {
    level: Math.floor(num(row.level)),
    arenaName: String(row.arena_name ?? ''),
    upgradesPurchased: Math.floor(num(row.upgrades_purchased)),
    upgradeLevels,
    displayName: String(row.display_name ?? ''),
    primaryColor: String(row.primary_color ?? '#0B1F3A'),
    secondaryColor: String(row.secondary_color ?? '#F26A2C'),
    passivePerDay: daily,
    passivePerHour: daily,
    classicBonus: num(row.classic_bonus),
    incomeAccrued: num(row.income_accrued),
    incomeCarryUnits: num(row.income_carry_units),
    incomeRateSnapshot: num(row.income_rate_snapshot),
    incomeAccrualStartedAt: str(row.income_accrual_started_at),
    incomeLastSettledAt: str(row.income_last_settled_at),
    classicBonusDay: str(row.classic_bonus_day),
    classicBonusUsed: Math.floor(num(row.classic_bonus_used)),
    purchasedAt: str(row.purchased_at),
    upgradedAt: str(row.upgraded_at),
  };
}

function mapEarnings(row: Record<string, unknown> | null): TycoonEarnings | null {
  if (!row || typeof row !== 'object') return null;
  return {
    collectible: num(row.collectible),
    dailyIncome: num(row.daily_income),
    hourlyIncome: num(row.hourly_income),
    capRemainingMs: Math.floor(num(row.cap_remaining_ms)),
    capHours: Math.floor(num(row.cap_hours, 24)),
    capped: Boolean(row.capped),
    passiveEnabled: Boolean(row.passive_enabled),
  };
}

function mapClassic(row: Record<string, unknown> | null): TycoonClassicRevenue | null {
  if (!row || typeof row !== 'object') return null;
  return {
    bonusPerRun: num(row.bonus_per_run),
    dailyCap: Math.floor(num(row.daily_cap, 5)),
    usedToday: Math.floor(num(row.used_today)),
    remainingToday: Math.floor(num(row.remaining_today)),
    enabled: Boolean(row.enabled),
    pacificDay: str(row.pacific_day),
  };
}

function mapNext(row: Record<string, unknown> | null): TycoonNext | null {
  if (!row || typeof row !== 'object') return null;
  return {
    level: Math.floor(num(row.level)),
    code: String(row.code ?? ''),
    title: String(row.title ?? ''),
    cost: num(row.cost),
    passivePerHour: num(row.passive_per_hour),
    classicBonus: num(row.classic_bonus),
    canAfford: Boolean(row.can_afford),
    isAcquire: Boolean(row.is_acquire),
  };
}

export function mapTycoonState(raw: unknown): TycoonSnapshot {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const settings = (o.settings && typeof o.settings === 'object' ? o.settings : {}) as Record<
    string,
    unknown
  >;
  const bank = (o.bank && typeof o.bank === 'object' ? o.bank : {}) as Record<string, unknown>;
  const phase = (o.phase && typeof o.phase === 'object' ? o.phase : {}) as Record<string, unknown>;
  const levelsRaw = Array.isArray(o.levels) ? o.levels : [];
  const stepsRaw = Array.isArray(o.upgrade_steps) ? o.upgrade_steps : [];
  const categoriesRaw = Array.isArray(o.categories) ? o.categories : [];
  return {
    serverTime: str(o.server_time) ?? new Date().toISOString(),
    pacificDay: str(o.pacific_day),
    settings: {
      passiveEnabled: Boolean(settings.passive_enabled),
      passiveCapHours: Math.floor(num(settings.passive_cap_hours, 24)),
      passiveActivatedAt: str(settings.passive_activated_at),
      classicBonusEnabled: Boolean(settings.classic_bonus_enabled),
      classicBonusDailyCap: Math.floor(num(settings.classic_bonus_daily_cap, 5)),
      classicBonusActivatedAt: str(settings.classic_bonus_activated_at),
      acquirePeakRequired: num(settings.acquire_cost ?? settings.acquire_peak_required, 25_000_000),
      acquireCost: num(settings.acquire_cost ?? settings.acquire_peak_required, 25_000_000),
    },
    levels: levelsRaw
      .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
      .map(mapLevel),
    upgradeSteps: stepsRaw
      .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
      .map((row) => ({
        level: Math.floor(num(row.level)),
        cost: num(row.cost),
        incomeAddDaily: num(row.income_add_daily),
      })),
    categories: categoriesRaw
      .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
      .map((row) => ({
        code: String(row.code ?? ''),
        title: String(row.title ?? ''),
        blurb: String(row.blurb ?? ''),
        level: Math.floor(num(row.level)),
        maxLevel: Math.floor(num(row.max_level, 10)),
        completed: Boolean(row.completed),
        nextLevel: row.next_level == null ? null : Math.floor(num(row.next_level)),
        nextCost: row.next_cost == null ? null : num(row.next_cost),
        canAfford: Boolean(row.can_afford),
      })),
    bank: {
      balance: num(bank.balance),
      peak: num(bank.peak),
    },
    eligible: Boolean(o.eligible),
    owned: mapOwned(
      o.owned && typeof o.owned === 'object' ? (o.owned as Record<string, unknown>) : null,
    ),
    earnings: mapEarnings(
      o.earnings && typeof o.earnings === 'object' ? (o.earnings as Record<string, unknown>) : null,
    ),
    classicRevenue: mapClassic(
      o.classic_revenue && typeof o.classic_revenue === 'object'
        ? (o.classic_revenue as Record<string, unknown>)
        : null,
    ),
    next: mapNext(o.next && typeof o.next === 'object' ? (o.next as Record<string, unknown>) : null),
    phase: {
      earningsActive: Boolean(phase.earnings_active),
      passiveEnabled: Boolean(phase.passive_enabled ?? settings.passive_enabled),
      classicBonusEnabled: Boolean(
        phase.classic_bonus_enabled ?? settings.classic_bonus_enabled,
      ),
      note: String(phase.note ?? ''),
    },
  };
}

function mapError(err: unknown): { code: TycoonFailure; message: string } {
  const message =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : err instanceof Error
        ? err.message
        : 'Something went wrong.';
  const lower = message.toLowerCase();
  if (lower.includes('permanent_account_required')) {
    return { code: 'permanent_account_required', message: 'Sign in to own a Franchise Tycoon.' };
  }
  if (lower.includes('not_eligible')) {
    return { code: 'not_eligible', message: 'You need $25M available in your Bank.' };
  }
  if (lower.includes('already_owned')) {
    return { code: 'already_owned', message: 'You already own a Franchise Tycoon.' };
  }
  if (lower.includes('not_owned')) {
    return { code: 'not_owned', message: 'Purchase a franchise first.' };
  }
  if (lower.includes('level_skip')) {
    return { code: 'level_skip', message: 'Upgrades must be bought in order.' };
  }
  if (lower.includes('invalid_level')) {
    return { code: 'invalid_level', message: 'That upgrade level is invalid.' };
  }
  if (lower.includes('invalid_name')) {
    return { code: 'invalid_name', message: 'Use 2–32 letters, numbers, spaces, or . _ -' };
  }
  if (lower.includes('invalid_color')) {
    return { code: 'invalid_color', message: 'Colors must be #RRGGBB hex.' };
  }
  if (lower.includes('invalid_request_id')) {
    return { code: 'invalid_request_id', message: 'Missing purchase request id.' };
  }
  if (lower.includes('insufficient_funds')) {
    return { code: 'insufficient_funds', message: 'Not enough Bank Cash.' };
  }
  if (lower.includes('passive_disabled')) {
    return { code: 'passive_disabled', message: 'Passive earnings are not enabled yet.' };
  }
  return { code: 'unknown', message };
}

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `tyc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function fetchTycoonState(): Promise<TycoonResult> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('tycoon_get_state');
    if (error) return { ok: false, ...mapError(error) };
    return { ok: true, state: mapTycoonState(data) };
  } catch (err) {
    return { ok: false, code: 'network', message: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function purchaseTycoon(input?: {
  requestId?: string;
  displayName?: string;
  primaryColor?: string;
  secondaryColor?: string;
}): Promise<TycoonResult> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('tycoon_purchase', {
      p_request_id: input?.requestId ?? newRequestId(),
      p_display_name: input?.displayName ?? 'My Franchise',
      p_primary_color: input?.primaryColor ?? '#0B1F3A',
      p_secondary_color: input?.secondaryColor ?? '#F26A2C',
    });
    if (error) return { ok: false, ...mapError(error) };
    return { ok: true, state: mapTycoonState(data) };
  } catch (err) {
    return { ok: false, code: 'network', message: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function upgradeTycoon(
  category: string,
  toLevel: number,
  requestId?: string,
): Promise<TycoonResult> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('tycoon_upgrade', {
      p_request_id: requestId ?? newRequestId(),
      p_category: category,
      p_to_level: Math.floor(toLevel),
    });
    if (error) return { ok: false, ...mapError(error) };
    return { ok: true, state: mapTycoonState(data) };
  } catch (err) {
    return { ok: false, code: 'network', message: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function collectTycoonEarnings(requestId?: string): Promise<TycoonResult> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('tycoon_collect_earnings', {
      p_request_id: requestId ?? newRequestId(),
    });
    if (error) return { ok: false, ...mapError(error) };
    return { ok: true, state: mapTycoonState(data) };
  } catch (err) {
    return { ok: false, code: 'network', message: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function setTycoonIdentity(input: {
  displayName: string;
  primaryColor?: string | null;
  secondaryColor?: string | null;
}): Promise<TycoonResult> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('tycoon_set_identity', {
      p_display_name: input.displayName,
      p_primary_color: input.primaryColor ?? null,
      p_secondary_color: input.secondaryColor ?? null,
    });
    if (error) return { ok: false, ...mapError(error) };
    return { ok: true, state: mapTycoonState(data) };
  } catch (err) {
    return { ok: false, code: 'network', message: err instanceof Error ? err.message : 'Network error.' };
  }
}

/** Future UI — typed field accessors (server snapshot only). */
export function tycoonCurrentLevel(state: TycoonSnapshot): number | null {
  return state.owned?.level ?? null;
}

export function tycoonDailyIncome(state: TycoonSnapshot): number {
  return state.earnings?.dailyIncome ?? state.owned?.passivePerDay ?? 0;
}

/** @deprecated Franchise UI must not display a rate. */
export function tycoonHourlyIncome(state: TycoonSnapshot): number {
  return tycoonDailyIncome(state);
}

export function tycoonCollectibleEarnings(state: TycoonSnapshot): number {
  return state.earnings?.collectible ?? 0;
}

export function tycoonCapRemainingMs(state: TycoonSnapshot): number {
  return state.earnings?.capRemainingMs ?? 0;
}

export function tycoonClassicCompletionBonus(state: TycoonSnapshot): number {
  return state.classicRevenue?.bonusPerRun ?? state.owned?.classicBonus ?? 0;
}

export function tycoonClassicRunsRemainingToday(state: TycoonSnapshot): number {
  return state.classicRevenue?.remainingToday ?? 0;
}

export function tycoonNextUpgradeCost(state: TycoonSnapshot): number | null {
  if (!state.next || state.next.isAcquire) return null;
  return state.next.cost;
}

export function tycoonNextUpgradeRates(state: TycoonSnapshot): {
  passivePerHour: number;
  classicBonus: number;
} | null {
  if (!state.next || state.next.isAcquire) return null;
  return {
    passivePerHour: state.next.passivePerHour,
    classicBonus: state.next.classicBonus,
  };
}
