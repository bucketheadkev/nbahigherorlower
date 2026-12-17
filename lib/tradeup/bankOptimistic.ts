/**
 * Optimistic Bank credits (signed-in display floor) — must match what the server
 * can actually post. Classic rollover pays verified_value − $1B only.
 */

import { rolloverFor } from '@/lib/tradeup/rollover';

/** Matches useBankBalance CHANGE_RECHECK_MS — final entry is the stale-floor drop. */
export const BANK_CHANGE_RECHECK_MS = [0, 1500, 4000, 10_000] as const;

export type BankOptimisticSource =
  | 'classic_rollover'
  | 'tycoon_classic_bonus'
  | 'trivia_bonus'
  | 'classic_shot_bonus'
  | 'level_reward'
  | 'other';

export interface BankOptimisticCredit {
  ref: string;
  source: BankOptimisticSource;
  amount: number;
  at: number;
  /** Server-priced surplus used for classic (authoritative). */
  verifiedAmount?: number;
  /** Client settled surplus — diagnostic only; never credited when higher. */
  settledAmount?: number;
  submitOutcome?: 'ok' | 'failed' | 'skipped' | 'unknown';
}

const pending: BankOptimisticCredit[] = [];

function diagEnabled(): boolean {
  if (typeof window === 'undefined') return process.env.ONEB_BANK_DIAG === '1';
  try {
    if (new URLSearchParams(window.location.search).has('bankDiag')) return true;
    if (window.localStorage.getItem('oneb_bank_diag') === '1') return true;
  } catch {
    /* private mode */
  }
  // Local / preview web builds — never spam Node regression scripts.
  return process.env.NODE_ENV !== 'production';
}

/** Dev / ?bankDiag=1 / localStorage oneb_bank_diag=1 — no PII. */
export function bankDiag(event: string, payload: Record<string, unknown>): void {
  if (!diagEnabled()) return;
  console.info(`[bank-diag] ${event}`, payload);
}

/**
 * Amount allowed for Classic optimistic Bank credit.
 * Server classic_rollover_pay uses verified_value only — never inflate with client settled.
 */
export function classicRolloverOptimisticAmount(verifiedValue: number): number {
  return rolloverFor(verifiedValue);
}

/** Permanent accounts must not invent Bank via the guest local trivia ledger. */
export function allowLocalTriviaBankCredit(permanent: boolean): boolean {
  return !permanent;
}

export function trackOptimisticBankCredit(entry: Omit<BankOptimisticCredit, 'at'>): void {
  const amount = Math.round(entry.amount);
  if (!(amount > 0) || !entry.ref.trim()) return;
  const row: BankOptimisticCredit = { ...entry, amount, at: Date.now() };
  pending.push(row);
  if (pending.length > 40) pending.shift();
  bankDiag('optimistic_credit', {
    ref: row.ref,
    source: row.source,
    amount: row.amount,
    verifiedAmount: row.verifiedAmount ?? null,
    settledAmount: row.settledAmount ?? null,
    submitOutcome: row.submitOutcome ?? null,
    pendingCount: pending.length,
  });
}

export function listOptimisticBankCredits(): readonly BankOptimisticCredit[] {
  return pending;
}

export function clearOptimisticBankCreditsForTests(): void {
  pending.length = 0;
}

/** Pure floor helper used by expiry regressions (mirrors useBankBalance floor rules). */
export function applyOptimisticFloor(floor: number | null, displayBefore: number, bump: number): number {
  return Math.max(floor ?? 0, displayBefore + Math.round(bump));
}

export function reconcileOptimisticFloor(
  floor: number | null,
  serverBalance: number,
  deviceCredit: number,
  opts?: { dropIfStale?: boolean },
): number | null {
  if (floor == null) return null;
  const caughtUp = serverBalance + deviceCredit >= floor;
  if (caughtUp || opts?.dropIfStale) return null;
  return floor;
}

export function displayWithFloor(
  server: number | null,
  deviceCredit: number,
  floor: number | null,
): number | null {
  if (server == null && floor == null) return null;
  const base = Math.max(0, (server ?? 0) + deviceCredit);
  if (floor != null) return Math.max(base, floor);
  return base;
}
