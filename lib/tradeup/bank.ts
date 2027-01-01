/**
 * In-game Bank. Game cash only — not real money.
 *
 * Achievement / challenge Cash rewards are retired. Guest display uses the on-device
 * ledger only (trivia, rank rewards). Signed-in players use the server ledger.
 */

import { getBillionRuns } from './billionRuns';
import { ACHIEVEMENT_UNLOCKED_EVENT } from './challenges';
import {
  bankDiag,
  trackOptimisticBankCredit,
  type BankOptimisticSource,
} from './bankOptimistic';
import { getActiveXpOwner } from './xp/storage';

/** Internal payout bands (historical). Achievement Cash is retired — always $0. */
export type RewardTier = 'rookie' | 'pro' | 'allstar' | 'mvp' | 'legend';

export const TIER_CASH: Record<RewardTier, number> = {
  rookie: 50_000,
  pro: 100_000,
  allstar: 150_000,
  mvp: 250_000,
  legend: 1_000_000,
};

export const BANK_SEEN_STORAGE_KEY = 'oneb_bank_paid_seen_v1';

/** Retired — challenges/achievements no longer pay Bank cash (always 0). */
export function challengeReward(_id: string): number {
  return 0;
}

/** Whole-dollar cash label with commas, e.g. $25,000. */
export function formatCash(value: number): string {
  const n = Math.max(0, Math.round(value));
  return `$${n.toLocaleString('en-US')}`;
}

/**
 * On-device Cash movements (Rollover, rank rewards, trivia). The
 * cash_table_* kinds are history from the retired guest wagers. Signed-in players'
 * authoritative balance is the server ledger.
 *
 * Ledgers are keyed by XP owner (`guest` or permanent user id) so signing out of a
 * registered account cannot inherit or leave Bank money on another account's slot.
 */
export const LOCAL_LEDGER_STORAGE_KEY = 'oneb_bank_ledger_v1';
/** Per-account Bank ledger map (active owner is `getActiveXpOwner()`). */
export const LOCAL_LEDGER_BY_USER_KEY = 'oneb_bank_ledger_by_user_v1';

export interface LocalLedgerEntry {
  ref: string;
  amount: number;
  kind:
    | 'classic_run_bonus'
    | 'run_bonus'
    | 'rank_reward'
    | 'cash_table_wager'
    | 'cash_table_payout'
    | 'cash_table_refund'
    /** Guest/local trivia run bonuses. Cloud sync needs a later SQL migration. */
    | 'trivia_bonus'
    /** Guest/local Classic post-win bonus shot. Permanent accounts use the server ledger. */
    | 'classic_shot_bonus'
    /** Guest level-reward Bank money (signed-in players are paid by the server). */
    | 'level_reward';
  at: number;
}

const GUEST_OWNER = 'guest';

function sanitizeEntries(raw: unknown): LocalLedgerEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (e): e is LocalLedgerEntry =>
      Boolean(e) && typeof (e as LocalLedgerEntry).ref === 'string' && Number.isFinite((e as LocalLedgerEntry).amount),
  );
}

function readLedgerMap(): Record<string, LocalLedgerEntry[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_LEDGER_BY_USER_KEY) ?? 'null') as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, LocalLedgerEntry[]> = {};
      for (const [owner, entries] of Object.entries(raw as Record<string, unknown>)) {
        if (!owner) continue;
        out[owner] = sanitizeEntries(entries).slice(-200);
      }
      return out;
    }
  } catch {
    /* fall through to migrate */
  }

  // One-time: park the legacy device-wide ledger under the guest bucket only.
  // Permanent balances live on the server; we never invent or wipe guest money here.
  let legacy: LocalLedgerEntry[] = [];
  try {
    legacy = sanitizeEntries(JSON.parse(localStorage.getItem(LOCAL_LEDGER_STORAGE_KEY) ?? '[]'));
  } catch {
    legacy = [];
  }
  const map: Record<string, LocalLedgerEntry[]> = legacy.length ? { [GUEST_OWNER]: legacy.slice(-200) } : {};
  writeLedgerMap(map);
  return map;
}

function writeLedgerMap(map: Record<string, LocalLedgerEntry[]>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_LEDGER_BY_USER_KEY, JSON.stringify(map));
    // Keep the legacy key mirrored to the guest bucket for older readers / wipe lists.
    localStorage.setItem(LOCAL_LEDGER_STORAGE_KEY, JSON.stringify(map[GUEST_OWNER] ?? []));
  } catch {
    /* quota / private mode */
  }
}

function activeBankOwner(): string {
  if (typeof window === 'undefined') return GUEST_OWNER;
  try {
    return getActiveXpOwner() || GUEST_OWNER;
  } catch {
    return GUEST_OWNER;
  }
}

function readLocalLedger(owner = activeBankOwner()): LocalLedgerEntry[] {
  const map = readLedgerMap();
  return map[owner] ?? [];
}

function writeLocalLedger(entries: LocalLedgerEntry[], owner = activeBankOwner()): void {
  const map = readLedgerMap();
  map[owner] = entries.slice(-200);
  writeLedgerMap(map);
}

/** Appends once per (kind, ref) for the active account. Bank Money is credit-only. */
export function appendLocalLedger(entry: Omit<LocalLedgerEntry, 'at'>): boolean {
  if (typeof window === 'undefined') return false;
  const amount = Math.round(entry.amount);
  if (!(amount > 0)) return false;
  const owner = activeBankOwner();
  const entries = readLocalLedger(owner);
  if (entries.some((e) => e.ref === entry.ref && e.kind === entry.kind)) return false;
  writeLocalLedger([...entries, { ...entry, amount, at: Date.now() }], owner);
  return true;
}

export function getLocalLedgerRefs(kind: LocalLedgerEntry['kind']): Set<string> {
  return new Set(readLocalLedger().filter((e) => e.kind === kind).map((e) => e.ref));
}

export function getLocalLedgerTotal(): number {
  // Bank Money never decreases — ignore any legacy debit rows if they exist.
  return readLocalLedger().reduce((sum, e) => sum + Math.max(0, Math.round(e.amount)), 0);
}

/** Sum of one local-ledger kind (e.g. trivia_bonus while server post is in flight). */
export function getLocalLedgerTotalByKind(kind: LocalLedgerEntry['kind']): number {
  return readLocalLedger()
    .filter((e) => e.kind === kind)
    .reduce((sum, e) => sum + Math.max(0, Math.round(e.amount)), 0);
}

/** Drop a ledger row once the server has the same credit (avoids double-count). */
export function removeLocalLedgerEntry(kind: LocalLedgerEntry['kind'], ref: string): boolean {
  if (typeof window === 'undefined' || !ref) return false;
  const owner = activeBankOwner();
  const entries = readLocalLedger(owner);
  const next = entries.filter((e) => !(e.kind === kind && e.ref === ref));
  if (next.length === entries.length) return false;
  writeLocalLedger(next, owner);
  return true;
}

/**
 * Device-only Cash still owed on top of the server ledger (trivia waiting to sync).
 * Cleared per-ref after `post_my_trivia_bonus` succeeds.
 */
export function getPermanentDeviceBankCredit(): number {
  return getLocalLedgerTotalByKind('trivia_bonus');
}

export function getBankBalance(): number {
  // Achievements no longer contribute; guest Cash is ledger-only.
  return Math.max(0, getLocalLedgerTotal());
}

function readSeen(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(BANK_SEEN_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0));
  } catch {
    return new Set();
  }
}

/** Retired — no achievement Cash celebrations. */
export function getUncelebratedPayouts(): string[] {
  return [];
}

export function markPayoutsCelebrated(ids: string[]): void {
  if (typeof window === 'undefined' || ids.length === 0) return;
  const seen = readSeen();
  for (const id of ids) seen.add(id);
  try {
    localStorage.setItem(BANK_SEEN_STORAGE_KEY, JSON.stringify([...seen]));
  } catch {
    /* private mode */
  }
}

/**
 * Dev-only `?bankPreview=<dollars>`: shows that balance everywhere for design review.
 * Never written to the ledger, never sent to the server, ignored in production.
 */
export function readBankPreview(): number | null {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return null;
  try {
    const raw = new URLSearchParams(window.location.search).get('bankPreview');
    const value = raw == null ? NaN : Number(raw.replace(/[$,_]/g, ''));
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  } catch {
    return null;
  }
}

/**
 * Dev-only `?bankGain=<dollars>`: Home plays that amount going into the Bank once per load.
 * Display only: the balance it lands on is the real one.
 */
export function readBankGainPreview(): number {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return 0;
  const value = Number(new URLSearchParams(window.location.search).get('bankGain') ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** Dev-only `?bankShow=<dollars>`: Home displays this balance instead of the real one. Nothing is saved. */
export function readBankShowPreview(): number | null {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return null;
  const value = Number(new URLSearchParams(window.location.search).get('bankShow') ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

/** Fired whenever the balance may have changed. */
export const BANK_CHANGED_EVENT = ACHIEVEMENT_UNLOCKED_EVENT;

/**
 * Signed-in Bank Money bump before the server ledger catches up.
 * `useBankBalance` registers a handler so credits land even if no React
 * subscriber is mounted yet (queued until bind).
 */
type OptimisticBankHandler = (amount: number) => void;
let optimisticBankHandler: OptimisticBankHandler | null = null;
let pendingOptimisticBank = 0;

/** Register / clear the Bank display optimistic-credit sink (from `useBankBalance`). */
export function bindOptimisticBankCredit(handler: OptimisticBankHandler | null): void {
  optimisticBankHandler = handler;
  if (handler && pendingOptimisticBank > 0) {
    const queued = pendingOptimisticBank;
    pendingOptimisticBank = 0;
    handler(queued);
  }
}

/** Ask the Bank display to credit Cash immediately (signed-in optimistic path). */
export function announceOptimisticBankCredit(amount: number): void {
  if (!(amount > 0)) return;
  // SSR with no handler: no-op. Tests / early credits may bind a handler without `window`.
  if (typeof window === 'undefined' && !optimisticBankHandler) return;
  const n = Math.round(amount);
  if (optimisticBankHandler) {
    optimisticBankHandler(n);
  } else {
    pendingOptimisticBank += n;
  }
}

/** Run refs that already received an in-session optimistic Bank bump (dedupe idempotent replays). */
const optimisticBankRunRefs = new Set<string>();

export type OptimisticBankCreditMeta = {
  source?: BankOptimisticSource;
  verifiedAmount?: number;
  settledAmount?: number;
  submitOutcome?: 'ok' | 'failed' | 'skipped' | 'unknown';
};

/**
 * Optimistic Bank credit once per client run ref. A second "ok" for the same
 * client_run_id (idempotent leaderboard replay) must not raise the floor again —
 * that phantom bump is what later snaps Home back to the real ledger.
 */
export function announceOptimisticBankCreditForRun(
  runRef: string,
  amount: number,
  meta?: OptimisticBankCreditMeta,
): boolean {
  const ref = runRef.trim();
  if (!ref || !(amount > 0)) return false;
  if (optimisticBankRunRefs.has(ref)) {
    bankDiag('optimistic_skip_duplicate', {
      ref,
      amount: Math.round(amount),
      source: meta?.source ?? 'other',
    });
    return false;
  }
  optimisticBankRunRefs.add(ref);
  // Bound memory across a long session.
  if (optimisticBankRunRefs.size > 80) {
    const first = optimisticBankRunRefs.values().next().value;
    if (typeof first === 'string') optimisticBankRunRefs.delete(first);
  }
  trackOptimisticBankCredit({
    ref,
    source: meta?.source ?? 'other',
    amount: Math.round(amount),
    verifiedAmount: meta?.verifiedAmount,
    settledAmount: meta?.settledAmount,
    submitOutcome: meta?.submitOutcome ?? 'ok',
  });
  announceOptimisticBankCredit(amount);
  return true;
}

/** Test helper — clear optimistic run-ref dedupe. */
export function resetOptimisticBankCreditRunsForTests(): void {
  optimisticBankRunRefs.clear();
  pendingOptimisticBank = 0;
}

/** Classic runs over this goal earn their surplus (see surplusSpin). */
export const RUN_BONUS_GOAL = 1_000_000_000;

export function runBonusFor(total: number): number {
  return Math.max(0, Math.round(total) - RUN_BONUS_GOAL);
}

/** Fired with `BankPayoutDetail` for non-achievement Cash that should be celebrated. */
export const BANK_PAYOUT_EVENT = 'oneb:bank-payout';

export interface BankPayoutDetail {
  kind: 'run_bonus';
  /** Unique per payout so repeated events are celebrated once. */
  ref: string;
  amount: number;
  /** Run total that earned a run bonus. */
  runTotal?: number;
}

export function announcePayout(detail: BankPayoutDetail): void {
  if (typeof window === 'undefined' || !(detail.amount > 0)) return;
  window.dispatchEvent(new CustomEvent(BANK_PAYOUT_EVENT, { detail }));
}

const RUN_BONUS_CATCH_UP_KEY = 'oneb_run_bonus_catchup_v1';
/** Bank launch (Oct 17, 2026 00:00 Pacific) — matches the server backfill window. */
const BANK_LAUNCH_AT = Date.UTC(2026, 9, 17, 7, 0, 0);

/**
 * One-time payout for $1B+ runs saved on this device before run bonuses existed.
 * Runs after this point are paid by the game itself, so the flag prevents double pay.
 */
export function catchUpRunBonuses(): number {
  if (typeof window === 'undefined') return 0;
  try {
    if (localStorage.getItem(RUN_BONUS_CATCH_UP_KEY)) return 0;
    localStorage.setItem(RUN_BONUS_CATCH_UP_KEY, String(Date.now()));
  } catch {
    return 0;
  }
  let total = 0;
  for (const run of getBillionRuns()) {
    if (run.completedAt < BANK_LAUNCH_AT) continue;
    const amount = runBonusFor(run.teamValue);
    if (amount > 0 && appendLocalLedger({ ref: run.id, amount, kind: 'classic_run_bonus' })) {
      total += amount;
      announcePayout({ kind: 'run_bonus', ref: run.id, amount, runTotal: run.teamValue });
    }
  }
  if (total > 0) window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
  return total;
}
