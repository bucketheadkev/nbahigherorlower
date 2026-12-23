/**
 * Client API for public 1v1 (CPU rivals): 100 to enter, 200 to the winner, a tie returns the entry.
 * The server owns every coin move. These constants are the price on screen; a running match shows
 * the price the server returned for it.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { ensureAnonymousSession } from '@/lib/supabase/auth';
import { claimWelcomeCoins, syncCloudCoinsIntoLocal } from '@/lib/tradeup/xp/cloudCoins';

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

function rpcError(err: { message?: string; code?: string } | null): Error {
  const msg = err?.message ?? 'Quick Match request failed';
  if (/INSUFFICIENT_COINS/i.test(msg)) return new Error('INSUFFICIENT_COINS');
  if (/MATCH_INVALID/i.test(msg)) return new Error('MATCH_INVALID');
  // The 100-coin start isn't on this server yet. Never fall back to a price the player wasn't shown.
  if (err?.code === 'PGRST202' || err?.code === '42883') return new Error('UNAVAILABLE');
  return new Error(msg);
}

export async function h2hQuickStart(opts: {
  aiName: string;
  aiLevel: number;
  aiPersonality: string;
}): Promise<H2HQuickStartResult> {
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
