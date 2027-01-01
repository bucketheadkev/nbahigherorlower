/**
 * Rivals: one shared copy of today's group. Standings, boundaries, odds and prizes all come from
 * supabase/migrations/20261229_1_rivals.sql and 20261230_1_rivals_claims.sql; nothing here decides
 * anything. A finished race waits in `waiting` without its amounts until claimRivals() pays it.
 */

import { useEffect, useSyncExternalStore } from 'react';
import { noteServerTime, serverNow } from '@/lib/pro/store';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { BANK_CHANGED_EVENT } from '@/lib/tradeup/bank';

export interface RivalsPlayer {
  /** Seat in the group: stable for the day. */
  id: number;
  rank: number;
  name: string;
  earned: number;
  me: boolean;
}

export interface RivalsReward {
  from: number;
  to: number;
  xp: number;
  bank: { min: number; max: number; step: number; bps: number }[];
  coins?: { amount: number; bps: number };
  avatar?: { id: string; bps: number };
}

/** A finished race with a prize nobody has opened yet. */
export interface RivalsWaiting {
  day: string;
  rank: number;
  group_size: number;
  earned: number;
}

export interface RivalsResult extends RivalsWaiting {
  bank: number;
  xp: number;
  coins: number;
}

/** What a claim paid, and where every balance stands afterwards. */
export interface RivalsClaimed {
  day: string;
  rank: number;
  bank: number;
  xp: number;
  coins: number;
  avatar?: string | null;
  bank_balance: number;
  coin_balance: number;
  xp_total: number;
}

export interface RivalsRules {
  enabled: boolean;
  server_now: string;
  starts_at: string;
  ends_at: string;
  group_size: number;
  rewards: RivalsReward[];
  counts: string[];
  not_counted: string[];
}

export interface RivalsState extends RivalsRules {
  day: string;
  players: RivalsPlayer[];
  settling: boolean;
  /** Unclaimed, oldest first. */
  waiting: RivalsWaiting[];
  /** Claimed or without a prize, newest first. */
  results: RivalsResult[];
  /** The server's word that this is a test database. Never true on production. */
  test_tools: boolean;
}

type Failure = 'unavailable' | 'network';
type Result<T> = { ok: true; data: T; error?: undefined } | { ok: false; error: Failure; data?: undefined };

export interface RivalsSnapshot {
  accountId: string | null;
  state: RivalsState | null;
  error: Failure | null;
}

const LIVE_MS = 25_000;
const SETTLING_MS = 8_000;
const MISSING = new Set(['PGRST202', '42883', '42P01']);

async function request<T extends { enabled: boolean; server_now: string }>(fn: string): Promise<Result<T>> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc(fn);
    if (error) return { ok: false, error: MISSING.has(error.code) ? 'unavailable' : 'network' };
    const body = data as T | null;
    if (!body?.enabled) return { ok: false, error: 'unavailable' };
    noteServerTime(body.server_now);
    return { ok: true, data: body };
  } catch {
    return { ok: false, error: 'network' };
  }
}

/** Prizes, odds and the reset time, for players without an account. */
export const fetchRivalsRules = () => request<RivalsRules>('rivals_rules');

const EMPTY: RivalsSnapshot = { accountId: null, state: null, error: null };
let snap: RivalsSnapshot = EMPTY;
let reading: Promise<void> | null = null;
let timer: number | null = null;
/** Claimed on this device, in case an older read lands after the claim. */
const claimed = new Set<string>();
const listeners = new Set<() => void>();

function set(next: RivalsSnapshot): void {
  snap = next;
  for (const fn of listeners) fn();
}

const settle = (s: RivalsState): RivalsState => ({
  ...s,
  // A database from before claims has neither list in this shape.
  waiting: (s.waiting ?? []).filter((w) => !claimed.has(w.day)),
  results: s.results ?? [],
});

export function refreshRivals(accountId: string): Promise<void> {
  if (snap.accountId !== accountId) {
    reading = null;
    claimed.clear();
    set({ accountId, state: null, error: null });
  }
  if (reading) return reading;
  const run = request<RivalsState>('rivals_state').then((res) => {
    if (reading === run) reading = null;
    if (snap.accountId !== accountId) return;
    if (!res.ok) {
      set({ ...snap, error: res.error });
      return;
    }
    set({ accountId, state: settle(res.data), error: null });
    if (timer != null) window.clearTimeout(timer);
    // The next day and last night's prize arrive while the app is open. A little spread keeps every
    // phone from asking in the same second.
    const wait = res.data.settling ? SETTLING_MS : Date.parse(res.data.ends_at) - serverNow() + 600 + Math.random() * 2400;
    timer = window.setTimeout(() => void refreshRivals(accountId), Math.max(1000, wait));
  });
  reading = run;
  return run;
}

/**
 * Pays one finished race. The server rolled the prize when the race ended and pays it once; asking
 * again after a lost connection returns the same prize.
 */
export async function claimRivals(day: string): Promise<RivalsClaimed | null> {
  const owner = snap.accountId;
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('rivals_claim', { p_day: day });
    if (error || !data) return null;
    const paid = data as RivalsClaimed;
    if (snap.accountId !== owner) return null;
    claimed.add(day);
    const race = snap.state?.waiting.find((w) => w.day === day);
    if (snap.state) {
      const results = race && !isTestDay(day) ? [{ ...race, bank: paid.bank, xp: paid.xp, coins: paid.coins }, ...snap.state.results] : snap.state.results;
      set({ ...snap, state: { ...settle(snap.state), results: results.sort((a, b) => (a.day < b.day ? 1 : -1)) } });
    }
    return paid;
  } catch {
    return null;
  }
}

/** Test rewards are filed under 2001, where no race can be. */
export const isTestDay = (day: string) => day < '2002';

/** Test databases only: files a real reward for this place on the signed-in account. */
export async function addTestReward(accountId: string, rank: number, bonus: boolean): Promise<boolean> {
  try {
    const { error } = await getSupabaseBrowserClient().rpc('rivals_test_reward', { p_rank: rank, p_bonus: bonus });
    if (error) return false;
    await reading;
    await refreshRivals(accountId);
    return true;
  } catch {
    return false;
  }
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const read = () => snap;
const readServer = () => EMPTY;

/** Today's group for the signed-in account (null for guests). `live` keeps the standings moving. */
export function useRivals(accountId: string | null, live = false): RivalsSnapshot {
  const current = useSyncExternalStore(subscribe, read, readServer);

  useEffect(() => {
    if (!accountId) return;
    if (live || snap.accountId !== accountId || !snap.state) void refreshRivals(accountId);
    let soon = 0;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshRivals(accountId);
    };
    const onBank = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void refreshRivals(accountId), 1500);
    };
    document.addEventListener('visibilitychange', onVisible);
    if (live) window.addEventListener(BANK_CHANGED_EVENT, onBank);
    const poll = live ? window.setInterval(onVisible, LIVE_MS) : 0;
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(BANK_CHANGED_EVENT, onBank);
      window.clearInterval(poll);
      window.clearTimeout(soon);
    };
  }, [accountId, live]);

  return accountId && current.accountId === accountId ? current : EMPTY;
}

/** Whether a finished race is waiting to be opened. */
export function useRivalsWaiting(accountId: string | null): boolean {
  return (useRivals(accountId).state?.waiting.length ?? 0) > 0;
}

/** $0, $750K, $12M, $12.4M, $1.25B. */
export function cash(value: number): string {
  const n = Math.max(0, Math.round(value));
  const short = (v: number, digits: number) => String(Number(v.toFixed(digits)));
  if (n >= 1e9) return `$${short(n / 1e9, 2)}B`;
  if (n >= 1e6) return `$${short(Math.floor(n / 1e5) / 10, 1)}M`;
  if (n >= 1e3) return `$${Math.floor(n / 1e3)}K`;
  return `$${n}`;
}

export function ordinal(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${tail}`;
}

/** Basis points as a player reads them: 70%, 0.5%. */
export const odds = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

export const rewardFor = (rewards: RivalsReward[], rank: number) => rewards.find((r) => rank >= r.from && rank <= r.to) ?? null;
/** $8M–$25M */
export const bankRange = (r: RivalsReward) => `${cash(Math.min(...r.bank.map((b) => b.min)))}–${cash(Math.max(...r.bank.map((b) => b.max)))}`;

export type RivalsTier = 'gold' | 'silver' | 'bronze' | 'steel';
/** The metal a placement is struck in. */
export const tierFor = (rank: number): RivalsTier => (['gold', 'silver', 'bronze'] as const)[rank - 1] ?? 'steel';
export const lastPaidPlace = (rewards: RivalsReward[]) => rewards.reduce((max, r) => Math.max(max, r.to), 0);
