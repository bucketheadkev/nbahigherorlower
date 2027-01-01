/**
 * Franchise: the signed-in player's one open run, shared by every Franchise screen.
 *
 * Prices, budgets, spins, results and rewards all come from supabase/migrations/20270102_2_franchise_mode.sql;
 * nothing here decides anything. Every action sends the version it was looking at, so a repeated tap or a
 * retry after a lost reply returns the run as it stands instead of acting twice.
 */

import { useEffect, useSyncExternalStore } from 'react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { setXpCoins } from '@/lib/tradeup/xp/storage';

export type Pos = 'PG' | 'SG' | 'SF' | 'PF' | 'C';
export type Slot = Pos | `B${Pos}`;
export type ArenaId = 'standard' | 'premium' | 'elite';
export type CoachId = 'balanced' | 'offensive' | 'defensive' | 'pace' | 'interior' | 'elite';
export type Result = 'miss' | 'playin' | 'r1' | 'r2' | 'cf' | 'finals' | 'champion';
/** Scoring, shooting, defense, playmaking, rebounding. */
export type Ratings = [number, number, number, number, number];

export interface Card {
  id: string;
  /** name, team, era, positions, price, ratings */
  n: string;
  t: string;
  e: string;
  p: Pos[];
  c: number;
  r: Ratings;
  /** Already on this roster, in this era or another. */
  used?: boolean;
}

export interface Reward {
  coins: number;
  bank: number;
  xp: number;
}

export interface FranConfig {
  entry_coins: number;
  budget: number;
  team_price: number;
  /** 5 for a new franchise. Missing or 10 means the run started with a bench. */
  slots?: number;
  rerolls: number;
  reserve_per_spot: number;
  arenas: { id: ArenaId; price: number; home_pct: number }[];
  coaches: { id: CoachId; price: number }[];
  rewards: Record<Result, Reward>;
}

export interface TeamSeason {
  conf: 'East' | 'West';
  w: number;
  l: number;
  seed: number;
  hw: number;
  aw: number;
  ppg: number;
  opp: number;
  streak: number;
  off: number;
  def: number;
  arena: ArenaId;
  coach: CoachId;
  value: number;
  rate: Ratings;
  five: { n: string; p: Pos; c: number; e: string }[];
  /** One letter a day: W, L or - . Only for the player's own conference. */
  log: string | null;
}

export interface StatLine {
  slot: Slot;
  id: string;
  name: string;
  g: number;
  min: number;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  tpm: number;
}

export interface PlayInGame {
  h: string;
  a: string;
  hs: number;
  as: number;
  ot: number;
  w: string;
}

/** Each game: better seed's points, the other team's points, overtimes, 1 when the better seed is home. */
export interface Series {
  c: 'East' | 'West' | 'Finals';
  hi: string;
  lo: string;
  g: [number, number, number, number][];
  w: string;
}

export interface Sim {
  me: string;
  days: number;
  teams: Record<string, TeamSeason>;
  /** The player's 82: day, opponent, 1 at home, points, opponent points, overtimes. */
  games: [number, string, number, number, number, number][];
  stats: StatLine[];
  rounds: Series[][];
  playin?: Record<'East' | 'West', [PlayInGame, PlayInGame, PlayInGame]>;
  post_stats?: StatLine[] | null;
  champion?: string;
  mvp?: StatLine & { team: string };
}

export interface Run {
  id: string;
  version: number;
  status: 'setup' | 'draft' | 'playing' | 'complete' | 'abandoned';
  team: string | null;
  arena: ArenaId | null;
  coach: CoachId | null;
  left: number;
  /** The most the next player may cost. */
  cap: number;
  rerolls: number;
  /** 1 season, 2 play-in, 3 to 6 the rounds. */
  revealed: number;
  config: FranConfig;
  roster: Partial<Record<Slot, Card>>;
  strength: { r: Ratings; fit: number } | null;
  spin: { team: string; no: number; replaced: string | null; board: Card[] } | null;
  sim: Sim | null;
  result: Result | null;
  reward: (Reward & { first_title: boolean; best_record: boolean; title_streak: number; titles: number }) | null;
  paid: (Reward & { coin_balance: number; bank_balance: number; xp_total: number }) | null;
}

export interface Career {
  seasons?: number;
  playoffs?: number;
  finals?: number;
  championships?: number;
  title_streak?: number;
  best_title_streak?: number;
  best_wins?: number | null;
}

export interface FranState {
  enabled: boolean;
  config: FranConfig;
  coins: number;
  pro: boolean;
  career: Career;
  run: Run | null;
}

export type Failure = 'unavailable' | 'network' | 'insufficient_coins' | 'rejected';
export interface FranSnapshot {
  accountId: string | null;
  state: FranState | null;
  error: Failure | null;
  /** An action is on its way; every button that would send another waits for it. */
  busy: boolean;
}

const MISSING = new Set(['PGRST202', '42883', '42P01']);
const EMPTY: FranSnapshot = { accountId: null, state: null, error: null, busy: false };
let snap: FranSnapshot = EMPTY;
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: FranSnapshot): void {
  snap = next;
  for (const fn of listeners) fn();
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<{ data: T; error?: undefined } | { data?: undefined; error: Failure }> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc(fn, args);
    if (error) {
      if (MISSING.has(error.code) || /not_available/.test(error.message)) return { error: 'unavailable' };
      if (/insufficient_coins/.test(error.message)) return { error: 'insufficient_coins' };
      // The server answered and said no; anything without a code never reached it.
      return { error: error.code ? 'rejected' : 'network' };
    }
    return data ? { data: data as T } : { error: 'network' };
  } catch {
    return { error: 'network' };
  }
}

/** Prices and rewards for players without an account. */
export async function fetchFranRules(): Promise<FranConfig | Failure> {
  const res = await call<{ enabled: boolean; config: FranConfig }>('fran_rules');
  if (!res.data) return res.error;
  return res.data.enabled ? res.data.config : 'unavailable';
}

export function refreshFranchise(accountId: string): Promise<void> {
  if (snap.accountId !== accountId) {
    reading = null;
    set({ ...EMPTY, accountId });
  }
  if (reading) return reading;
  const run = call<FranState>('fran_state').then((res) => {
    if (reading === run) reading = null;
    // An action that started meanwhile knows more than this read does.
    if (snap.accountId !== accountId || snap.busy) return;
    if (res.data) set({ ...snap, state: res.data, error: null });
    else set({ ...snap, error: res.error });
  });
  reading = run;
  return run;
}

/** Sends one action and puts the run it returns on screen. Null when it did not go through. */
async function act(fn: string, args: Record<string, unknown> = {}): Promise<FranState | null> {
  const owner = snap.accountId;
  if (!owner || snap.busy) return null;
  set({ ...snap, busy: true, error: null });
  let res = await call<FranState>(fn, args);
  // A dropped connection may have dropped only the reply. Asking again with the same version is safe.
  if (res.error === 'network') {
    await new Promise((r) => window.setTimeout(r, 900));
    res = await call<FranState>(fn, args);
  }
  if (snap.accountId !== owner) return null;
  if (!res.data) {
    set({ ...snap, busy: false, error: res.error });
    // Out of step with the server: show what it has.
    if (res.error === 'rejected') void refreshFranchise(owner);
    return null;
  }
  set({ ...snap, busy: false, error: null, state: res.data });
  return res.data;
}

const at = () => ({ p_run: snap.state?.run?.id, p_version: snap.state?.run?.version });

export async function startFranchise(): Promise<FranState | null> {
  const next = await act('fran_start');
  if (next) setXpCoins(Number(next.coins));
  return next;
}
export const buyStep = (step: 'team' | 'arena' | 'coach', choice: string) => act('fran_buy', { ...at(), p_step: step, p_choice: choice });
export const spinTeam = (reroll = false) => act('fran_spin', { ...at(), p_reroll: reroll });
export const pickPlayer = (player: string, slot: Slot) => act('fran_pick', { ...at(), p_player: player, p_slot: slot });
export const movePlayer = (from: Slot, to: Slot) => act('fran_move', { ...at(), p_from: from, p_to: to });
export const simulateSeason = () => act('fran_simulate', at());
export const advanceSeason = () => act('fran_advance', at());
export const claimReward = () => act('fran_claim', { p_run: snap.state?.run?.id });
export const abandonRun = () => act('fran_abandon', { p_run: snap.state?.run?.id });
export const clearFranError = () => {
  if (snap.error) set({ ...snap, error: null });
};

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** The open run for the signed-in account. `live` reads it again each time the screen opens. */
export function useFranchise(accountId: string | null, live: boolean): FranSnapshot {
  const current = useSyncExternalStore(subscribe, () => snap, () => EMPTY);
  useEffect(() => {
    if (accountId && live) void refreshFranchise(accountId);
  }, [accountId, live]);
  return accountId && current.accountId === accountId ? current : EMPTY;
}

/* ---------- What this phone has already shown ---------- */

const SEEN_KEY = 'oneb_fran_seen_v1';

/** The last stage watched for this run, so coming back never replays or skips one. */
export function stageSeen(runId: string): number {
  try {
    const [id, n] = (window.localStorage.getItem(SEEN_KEY) ?? '').split('|');
    return id === runId ? Number(n) || 0 : 0;
  } catch {
    return 0;
  }
}
export function markStageSeen(runId: string, stage: number): void {
  try {
    if (stage > stageSeen(runId)) window.localStorage.setItem(SEEN_KEY, `${runId}|${stage}`);
  } catch {
    /* private mode: the stage simply plays again */
  }
}

/** The last stage a result is still playing in. Mirrors _fran_last_stage in the migration. */
export const lastStage = (r: Result) => ({ miss: 1, playin: 2, r1: 3, r2: 4, cf: 5, finals: 6, champion: 6 })[r];
