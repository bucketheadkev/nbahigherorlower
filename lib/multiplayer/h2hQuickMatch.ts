/**
 * Client API for public 1v1 (CPU rivals): 100 to enter, 200 to the winner, a tie returns the entry.
 * The server owns every coin move. These constants are the price on screen; a running match shows
 * the price the server returned for it.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { ensureAnonymousSession } from '@/lib/supabase/auth';
import { claimWelcomeCoins, syncCloudCoinsIntoLocal } from '@/lib/tradeup/xp/cloudCoins';
import { cancelCoinSpend, type CoinSpend } from '@/lib/tradeup/xp/storage';
import { finishServerCoinSpend, reserveServerCoinSpend } from '@/lib/tradeup/xp/serverSpend';
import { waitForH2HRerollCharges } from '@/lib/multiplayer/h2hRerollCoins';

export const H2H_QUICK_ENTRY_FEE = 100;
export const H2H_QUICK_WIN_PAYOUT = 200;

export type H2HQuickOutcome = 'win' | 'loss' | 'tie';

export interface H2HQuickStartResult {
  ok: boolean;
  match_id: string;
  resumed: boolean;
  entry_fee: number;
  pot: number;
  balance?: number;
  /** The rival stored with the match. A resumed match keeps the one it was opened with. */
  ai_name?: string;
  ai_level?: number;
  ai_personality?: string;
}

export interface H2HQuickSettleResult {
  ok: boolean;
  already?: boolean;
  status: string;
  outcome?: string;
  my_total?: number;
  ai_total?: number;
  entry_fee?: number;
  pot?: number;
  paid?: number;
  balance?: number;
  /** Surplus over $1B credited to Bank. */
  bank_paid?: number;
  bank_balance?: number;
}

export interface H2HQuickRecord {
  wins: number;
  losses: number;
  ties: number;
}

/** The server answered and said no. Anything else (offline, timeout, expired sign-in) is worth asking again. */
class QuickMatchRefusal extends Error {}

function rpcError(err: { message?: string; code?: string } | null): Error {
  const msg = err?.message ?? 'Quick Match request failed';
  if (/INSUFFICIENT_COINS/i.test(msg)) return new Error('INSUFFICIENT_COINS');
  if (/MATCH_INVALID/i.test(msg)) return new QuickMatchRefusal('MATCH_INVALID');
  // The 100-coin start isn't on this server yet. Never fall back to a price the player wasn't shown.
  if (err?.code === 'PGRST202' || err?.code === '42883') return new Error('UNAVAILABLE');
  return err?.code === 'P0001' ? new QuickMatchRefusal(msg) : new Error(msg);
}

interface H2HQuickStartOptions {
  aiName: string;
  aiLevel: number;
  aiPersonality: string;
}

let starting: Promise<H2HQuickStartResult> | null = null;
let preparedEntry: { spend: CoinSpend | null; timer: ReturnType<typeof setTimeout> } | null = null;

/** Show the entry fee as spent on the tap, before the lobby transition finishes. */
export function prepareQuickEntry(): void {
  if (starting || preparedEntry) return;
  if (readActiveQuickMatch()) return;
  const spend = reserveServerCoinSpend(H2H_QUICK_ENTRY_FEE, 'h2h_quick_entry');
  const timer = setTimeout(() => {
    if (preparedEntry?.timer === timer) {
      preparedEntry = null;
      cancelCoinSpend(spend);
    }
  }, 3000);
  preparedEntry = { spend, timer };
}

/**
 * Enter a match. The server hands back an open match instead of charging twice, so every match the
 * player has already left must be closed there first; otherwise that dead match is what comes back.
 */
export function h2hQuickStart(opts: H2HQuickStartOptions): Promise<H2HQuickStartResult> {
  if (starting) return starting;
  const before = leaving;
  let spend: CoinSpend | null;
  if (preparedEntry) {
    clearTimeout(preparedEntry.timer);
    spend = preparedEntry.spend;
    preparedEntry = null;
  } else {
    spend = readActiveQuickMatch()
      ? null
      : reserveServerCoinSpend(H2H_QUICK_ENTRY_FEE, 'h2h_quick_entry');
  }
  const entry = spend;
  const run = (async () => {
    try {
      await before;
      await flushQuickCloses();
      const res = await requestStart(opts);
      if (typeof res.balance === 'number') {
        finishServerCoinSpend(entry, { status: 'charged', balance: res.balance }, { absolute: true });
      } else {
        finishServerCoinSpend(entry, { status: res.resumed ? 'free' : 'charged' }, { absolute: true });
      }
      return res;
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      const refused =
        err instanceof QuickMatchRefusal ||
        message === 'INSUFFICIENT_COINS' ||
        message === 'UNAVAILABLE';
      finishServerCoinSpend(entry, { status: refused ? 'failed' : 'unknown' }, { absolute: true });
      throw err;
    }
  })();
  starting = run;
  const done = () => {
    if (starting === run) starting = null;
  };
  run.then(done, done);
  return run;
}

/**
 * Cancelled before the server answered: whatever that request opens is refunded when it lands.
 * `savedId` is the match being rejoined, refunded even if the request fails. False when nothing was in flight.
 */
export function cancelQuickStart(savedId: string | null): boolean {
  const run = starting;
  if (!run) return false;
  starting = null;
  clearActiveQuickMatch();
  leaving = run.then(
    (res) => closeQuickMatch(res.match_id, 'refund'),
    () => (savedId ? closeQuickMatch(savedId, 'refund') : undefined),
  );
  return true;
}

async function requestStart(opts: H2HQuickStartOptions): Promise<H2HQuickStartResult> {
  await ensureAnonymousSession();
  // Welcome must land on the server before the entry is charged.
  await claimWelcomeCoins();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('h2h_quick_start', {
    stake: H2H_QUICK_ENTRY_FEE,
    ai_name: opts.aiName,
    ai_level: opts.aiLevel,
    ai_personality: opts.aiPersonality,
  });
  if (error) throw rpcError(error);
  const row = data as H2HQuickStartResult;
  if (!row?.match_id) throw new Error('Quick Match start failed');
  return row;
}

export async function h2hQuickSettle(
  matchId: string,
  outcome: H2HQuickOutcome,
  myTotal: number,
  aiTotal: number,
): Promise<H2HQuickSettleResult> {
  await waitForH2HRerollCharges();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('h2h_quick_settle', {
    match_id: matchId,
    outcome,
    my_total: Math.round(myTotal),
    ai_total: Math.round(aiTotal),
  });
  if (error) throw rpcError(error);
  return data as H2HQuickSettleResult;
}

export async function h2hQuickAbandon(matchId: string): Promise<void> {
  await waitForH2HRerollCharges();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('h2h_quick_abandon', { match_id: matchId });
  if (error) throw rpcError(error);
}

export interface H2HQuickRefundResult {
  status: string;
  /** Coins returned by this call. 0 when the match was already finished or refunded. */
  refunded?: number;
  balance?: number;
}

export async function h2hQuickTechRefund(matchId: string): Promise<H2HQuickRefundResult> {
  await waitForH2HRerollCharges();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('h2h_quick_tech_refund', { match_id: matchId });
  if (error) throw rpcError(error);
  return data as H2HQuickRefundResult;
}

export async function h2hQuickFetchRecord(): Promise<H2HQuickRecord> {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('h2h_quick_record');
  if (error) throw rpcError(error);
  const row = (data ?? {}) as Partial<H2HQuickRecord>;
  return {
    wins: Number(row.wins) || 0,
    losses: Number(row.losses) || 0,
    ties: Number(row.ties) || 0,
  };
}

const STREAK_KEY = 'h2h:quick:streak:v1';

export interface H2HQuickStreak {
  current: number;
  best: number;
}

export function readH2HQuickStreak(): H2HQuickStreak {
  if (typeof window === 'undefined') return { current: 0, best: 0 };
  try {
    const raw = localStorage.getItem(STREAK_KEY);
    if (!raw) return { current: 0, best: 0 };
    const j = JSON.parse(raw) as Partial<H2HQuickStreak>;
    return {
      current: Math.max(0, Number(j.current) || 0),
      best: Math.max(0, Number(j.best) || 0),
    };
  } catch {
    return { current: 0, best: 0 };
  }
}

export function writeH2HQuickStreak(outcome: H2HQuickOutcome): H2HQuickStreak {
  const prev = readH2HQuickStreak();
  const current = outcome === 'win' ? prev.current + 1 : 0;
  const best = Math.max(prev.best, current);
  const next = { current, best };
  try {
    localStorage.setItem(STREAK_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

const ACTIVE_KEY = 'h2h:quick:active:v1';

export function writeActiveQuickMatch(matchId: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, matchId);
  } catch {
    /* ignore */
  }
}

export function readActiveQuickMatch(): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

const SNAPSHOT_KEY = 'h2h:quick:snapshot:v1';

export interface H2HQuickSnapshot {
  matchId: string;
  opponent: { name: string; level: number; personality: string; skill: number };
  myPicks: unknown[];
  aiPicks: unknown[];
  draftRound: number;
  myPhase: 'spin' | 'pick' | 'ready';
  aiPhase: 'spin' | 'pick' | 'ready';
  myQuota: number;
  aiQuota: number;
  myLocks: number;
  aiLocks: number;
  myDeadline: number;
  myRerolls: number;
  mySpin: { teamId: string; teamName: string; era: string } | null;
  aiSpin: { teamId: string; teamName: string; era: string } | null;
  aiFreeRerolls: number;
  aiPaidRerolls: number;
  aiDdLeft: number;
  introDone: boolean;
  gameplayStarted: boolean;
}

export function writeQuickSnapshot(snapshot: H2HQuickSnapshot): void {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    /* ignore */
  }
}

export function readQuickSnapshot(): H2HQuickSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY) ?? sessionStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const row = JSON.parse(raw) as H2HQuickSnapshot;
    if (!row?.matchId || !row.opponent?.name) return null;
    return row;
  } catch {
    return null;
  }
}

export function clearQuickSnapshot(): void {
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
    sessionStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    /* ignore */
  }
}

export function clearActiveQuickMatch(): void {
  clearQuickSnapshot();
  try {
    localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------- Leaving a match ---------- */

type QuickCloseKind = 'abandon' | 'refund';

const CLOSING_KEY = 'h2h:quick:closing:v1';

/** A cancelled start that is still waiting for its match id. */
let leaving: Promise<void> = Promise.resolve();
let flushing: Promise<void> | null = null;

function readClosing(): Array<{ id: string; how: QuickCloseKind }> {
  try {
    const raw = JSON.parse(localStorage.getItem(CLOSING_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((r) => typeof r?.id === 'string' && (r.how === 'abandon' || r.how === 'refund')) : [];
  } catch {
    return [];
  }
}

function writeClosing(rows: Array<{ id: string; how: QuickCloseKind }>): void {
  try {
    if (rows.length) localStorage.setItem(CLOSING_KEY, JSON.stringify(rows));
    else localStorage.removeItem(CLOSING_KEY);
  } catch {
    /* ignore */
  }
}

/** A left match hasn't reached the server yet, so the balance on this device may be missing its refund. */
export function quickClosePending(): boolean {
  return readClosing().length > 0;
}

/**
 * Leave a match for good. It stops being resumable on this device at once; the server is told in
 * order, and again on the next visit if this request never got there.
 */
export function closeQuickMatch(matchId: string, how: QuickCloseKind): Promise<void> {
  clearActiveQuickMatch();
  writeClosing([...readClosing().filter((r) => r.id !== matchId), { id: matchId, how }]);
  return flushQuickCloses().catch(() => undefined);
}

/** Tell the server about every match left behind. Rejects while one of them can't be delivered. */
export function flushQuickCloses(): Promise<void> {
  flushing ??= (async () => {
    for (let next = readClosing()[0]; next; next = readClosing()[0]) {
      const { id, how } = next;
      try {
        if (how === 'abandon') {
          await h2hQuickAbandon(id);
        } else {
          const res = await h2hQuickTechRefund(id);
          if (typeof res?.balance === 'number') {
            const { setXpCoins } = await import('@/lib/tradeup/xp/storage');
            setXpCoins(res.balance);
          } else {
            await syncCloudCoinsIntoLocal({ absolute: true });
          }
        }
      } catch (err) {
        if (!(err instanceof QuickMatchRefusal)) throw err;
      }
      writeClosing(readClosing().filter((r) => r.id !== id));
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}
