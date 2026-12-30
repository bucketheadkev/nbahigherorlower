/**
 * Wall of Fame jerseys (supabase/migrations/20261231_1_wall_jerseys.sql).
 *
 * The server decides who is on the wall (a $1B Bank) and stores what they wear. Until that
 * migration is applied the wall still opens from the older functions, everyone in the house
 * jersey, and making one stays hidden.
 */

import { fetchMyWallStatus, fetchWallPage, searchWallOfFame, type WallEntry } from '@/lib/account/wallOfFameCloud';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { HOUSE_TEAM } from '@/lib/tradeup/jersey/teams';
import type { JerseyLook } from '@/lib/tradeup/jersey/render';

export const JERSEY_NAME_MAX = 12;

export interface WallMember {
  /** No. 1 reached $1B first. */
  n: number;
  user: string;
  at: string;
  /** Null until they make a jersey. */
  look: JerseyLook | null;
}

export interface WallRecord {
  games: number;
  wins: number;
  best: number;
}

export type WallSort = 'newest' | 'oldest';

export interface WallPageResult {
  /** Everyone inducted, whatever the search. */
  members: number;
  /** How many this search matches. */
  total: number;
  entries: WallMember[];
}

/** What hangs on the wall for a member: their own jersey, or the house one with their username. */
export function jerseyOf(m: WallMember): JerseyLook {
  return m.look ?? { name: m.user.toUpperCase(), num: '1B', team: HOUSE_TEAM };
}

/** Names the server will take: letters, digits, spaces and . ' - in capitals. */
export function cleanJerseyName(raw: string): string {
  return raw
    .replace(/[‘’`´]/g, "'")
    .replace(/[‐-―]/g, '-')
    .toUpperCase()
    // Accents the lettering doesn't have come off rather than taking the letter with them.
    .replace(/[^\u0000-ÿ]/g, (c) => c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
    .replace(/_/g, ' ')
    .replace(/[^A-ZÀ-ÖØ-Þ0-9 .'-]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[ .'-]+/, '')
    .slice(0, JERSEY_NAME_MAX);
}

/** 00, 0 and 1-99, the numbers a player can wear. */
export const JERSEY_NUMBERS = ['00', ...Array.from({ length: 100 }, (_, i) => String(i))];

/** Digits as typed, so 07 becomes 7 while 0 and 00 stay two different numbers. */
export function cleanJerseyNumber(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 2);
  return d.length === 2 && d !== '00' ? String(Number(d)) : d;
}

const MISSING = new Set(['PGRST202', '42883']);
const isMissing = (e: { code?: string } | null) => Boolean(e?.code && MISSING.has(e.code));

type Row = Record<string, unknown>;

function member(row: Row): WallMember {
  const { name, num, team } = row;
  return {
    n: Number(row.n) || 0,
    user: String(row.user ?? ''),
    at: String(row.at ?? ''),
    look: typeof name === 'string' && typeof num === 'string' && typeof team === 'string' ? { name, num, team } : null,
  };
}

const fromOld = (e: WallEntry): WallMember => ({ n: e.number, user: e.username, at: e.inductedAt, look: null });

/** The same page from the functions released apps use, where No. 1 is always first. */
async function oldPage(offset: number, limit: number, sort: WallSort, query: string): Promise<WallPageResult | null> {
  if (query) {
    const hits = await searchWallOfFame(query, 60);
    if (!hits.ok) return null;
    return { members: hits.entries.length, total: hits.entries.length, entries: hits.entries.slice(offset, offset + limit).map(fromOld) };
  }
  if (sort === 'oldest') {
    const r = await fetchWallPage(offset, limit);
    return r.ok ? { members: r.page.total, total: r.page.total, entries: r.page.entries.map(fromOld) } : null;
  }
  const first = await fetchWallPage(0, 1);
  if (!first.ok) return null;
  const { total } = first.page;
  const end = total - offset;
  if (end <= 0) return { members: total, total, entries: [] };
  const start = Math.max(0, end - limit);
  const r = await fetchWallPage(start, end - start);
  return r.ok ? { members: total, total, entries: r.page.entries.map(fromOld).sort((a, b) => b.n - a.n) } : null;
}

/** One page of the wall, or null when it couldn't be read. */
export async function fetchWallJerseys(offset: number, limit: number, sort: WallSort, query: string): Promise<WallPageResult | null> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('get_wall_jerseys', {
      p_offset: offset,
      p_limit: limit,
      p_sort: sort,
      p_query: query || null,
    });
    if (isMissing(error)) return await oldPage(offset, limit, sort, query);
    if (error) {
      console.error('[wall]', error.message);
      return null;
    }
    const raw = (data ?? {}) as Row;
    return {
      members: Number(raw.members) || 0,
      total: Number(raw.total) || 0,
      entries: Array.isArray(raw.entries) ? (raw.entries as Row[]).map(member) : [],
    };
  } catch {
    return null;
  }
}

/** A member's Classic record, or null when there isn't one to show. */
export async function fetchWallRecord(user: string): Promise<WallRecord | null> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('get_wall_member', { p_username: user });
    if (error || !data) return null;
    const raw = data as Row;
    return { games: Number(raw.games) || 0, wins: Number(raw.wins) || 0, best: Number(raw.best) || 0 };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The signed-in player's own place, shared by the wall and the jersey screen.
// ---------------------------------------------------------------------------

export interface MyJersey {
  /** The server has answered for this account. */
  ready: boolean;
  /** Making a jersey is available on this database. */
  open: boolean;
  /** Null until they reach $1B. */
  member: WallMember | null;
}

const NOBODY: MyJersey = { ready: false, open: false, member: null };
let mine: MyJersey = NOBODY;
let owner: string | null = null;
let asked = 0;
const listeners = new Set<() => void>();

function setMine(next: MyJersey) {
  mine = next;
  listeners.forEach((fn) => fn());
}

export const getMyJersey = () => mine;
export const getNoJersey = () => NOBODY;
export function subscribeMyJersey(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Reads the caller's place again. A failed read keeps what is already known. */
export async function refreshMyJersey(username: string | null): Promise<void> {
  const turn = ++asked;
  if (username !== owner) {
    owner = username;
    setMine(NOBODY);
  }
  if (!username) return;
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('get_my_wall_jersey');
    if (isMissing(error)) {
      const old = await fetchMyWallStatus();
      if (turn !== asked || !old.ok) return;
      const { inductedAt, number } = old.status;
      setMine({ ready: true, open: false, member: inductedAt && number ? { n: number, user: username, at: inductedAt, look: null } : null });
      return;
    }
    if (error || turn !== asked) return;
    const raw = (data ?? {}) as Row;
    setMine({ ready: true, open: true, member: raw.user ? member(raw) : null });
  } catch {
    /* keep what is known */
  }
}

export type JerseyRefusal = 'blocked' | 'name' | 'number' | 'account' | 'offline';

/** Saves the caller's jersey. Resolves to null once it is stored, or to why it wasn't. */
export async function saveMyJersey(look: JerseyLook): Promise<JerseyRefusal | null> {
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('save_my_wall_jersey', {
      p_name: look.name,
      p_number: look.num,
      p_team: look.team,
    });
    if (error) {
      const why = error.message ?? '';
      if (why.includes('name_blocked')) return 'blocked';
      if (why.includes('invalid_name')) return 'name';
      if (why.includes('invalid_number')) return 'number';
      if (why.includes('permanent_account_required') || why.includes('not_inducted')) return 'account';
      console.error('[wall] save', why);
      return 'offline';
    }
    asked += 1;
    setMine({ ready: true, open: true, member: member(data as Row) });
    return null;
  } catch {
    return 'offline';
  }
}

// ---------------------------------------------------------------------------
// Moving between the two screens.
// ---------------------------------------------------------------------------

/** Opens the jersey screen from anywhere. */
export const JERSEY_MAKER_EVENT = 'oneb:jersey-maker';
export const openJerseyMaker = () => window.dispatchEvent(new Event(JERSEY_MAKER_EVENT));

/** Takes the wall to the player's jersey the next time it is on screen. */
export const WALL_SEEK_EVENT = 'oneb:wall-seek';
let seekWaiting = false;
export function seekMyJersey(): void {
  seekWaiting = true;
  window.dispatchEvent(new Event(WALL_SEEK_EVENT));
}
export function takeWallSeek(): boolean {
  const had = seekWaiting;
  seekWaiting = false;
  return had;
}
