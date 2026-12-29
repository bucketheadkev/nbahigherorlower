/**
 * Rivals: one shared copy of today's group. Standings, boundaries, odds and prizes all come from
 * supabase/migrations/20261229_1_rivals.sql; nothing here decides anything.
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
  bank: { amount: number; bps: number }[];
  coins?: { amount: number; bps: number };
}

export interface RivalsResult {
  day: string;
  rank: number;
  group_size: number;
  earned: number;
  bank: number;
  coins: number;
  seen: boolean;
  podium: { name: string; earned: number; me: boolean }[];
  /** The odds that were in force for this placement on that day. */
  options: { amount: number; bps: number }[] | null;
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
  results: RivalsResult[];
  bank_balance: number;
  coin_balance: number;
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

async function rpc<T extends { enabled: boolean; server_now: string }>(fn: string): Promise<Result<T>> {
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
export const fetchRivalsRules = () => rpc<RivalsRules>('rivals_rules');

const EMPTY: RivalsSnapshot = { accountId: null, state: null, error: null };
let snap: RivalsSnapshot = EMPTY;
let reading: Promise<void> | null = null;
let timer: number | null = null;
let acked = '';
const listeners = new Set<() => void>();

function set(next: RivalsSnapshot): void {
  snap = next;
  for (const fn of listeners) fn();
}

const withAcks = (s: RivalsState): RivalsState =>
  acked ? { ...s, results: s.results.map((r) => (r.day <= acked ? { ...r, seen: true } : r)) } : s;

export function refreshRivals(accountId: string): Promise<void> {
  if (snap.accountId !== accountId) {
    reading = null;
    acked = '';
    set({ accountId, state: null, error: null });
  }
  if (reading) return reading;
  const run = rpc<RivalsState>('rivals_state').then((res) => {
    if (reading === run) reading = null;
    if (snap.accountId !== accountId) return;
    if (!res.ok) {
      set({ ...snap, error: res.error });
      return;
    }
    set({ accountId, state: withAcks(res.data), error: null });
    if (timer != null) window.clearTimeout(timer);
    // The next day and last night's prize arrive while the app is open. A little spread keeps every
    // phone from asking in the same second.
    const wait = res.data.settling ? SETTLING_MS : Date.parse(res.data.ends_at) - serverNow() + 600 + Math.random() * 2400;
    timer = window.setTimeout(() => void refreshRivals(accountId), Math.max(1000, wait));
  });
  reading = run;
  return run;
}

/** Marks every result up to `day` as seen, on this device now and on the account for the rest. */
export function ackRivals(day: string): void {
  if (day > acked) acked = day;
  if (snap.state) set({ ...snap, state: withAcks(snap.state) });
  // The request is only sent once something waits on it. If it fails, the result shows again later.
  getSupabaseBrowserClient()
    .rpc('rivals_ack', { p_day: day })
    .then(undefined, () => undefined);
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
export const topPrize = (r: RivalsReward) => Math.max(...r.bank.map((b) => b.amount));
export const lastPaidPlace = (rewards: RivalsReward[]) => rewards.reduce((max, r) => Math.max(max, r.to), 0);
