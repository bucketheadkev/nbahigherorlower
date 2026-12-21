import { ensureAnonymousSession } from '@/lib/supabase/auth';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import type { SpinPair } from '@/lib/tradeup/billionDollar';
import type { H2HPosition } from './h2hPenalty';
import type { H2HPickSelection } from './h2hState';
import { mapRoomRpcError, MultiplayerApiError } from './types';

/** Optional virtual-coin entries. Winner takes both entries; no cash value. */
export const H2H_ENTRY_FEES = [0, 250, 500, 1000] as const;
export type H2HEntryFee = (typeof H2H_ENTRY_FEES)[number];

export function isEntryFee(value: unknown): value is H2HEntryFee {
  return H2H_ENTRY_FEES.includes(Number(value) as H2HEntryFee);
}

export function entryFeeLabel(fee: number): string {
  return fee > 0 ? fee.toLocaleString('en-US') : 'Free';
}

export type H2HMatchKind = 'legacy' | 'friend' | 'ranked';
export type H2HTurnPhase = 'spin' | 'pick' | 'ready' | 'done';
export type H2HDraftSpin = { teamId: string; teamName: string; era: string };

export interface H2HV2Pick {
  position: H2HPosition;
  selection: H2HPickSelection;
  raw_value: number;
  locked_at: string | null;
}

export interface H2HV2State {
  room_id: string;
  room_code: string;
  room_status: 'waiting' | 'playing' | 'finished' | 'abandoned';
  match_kind: H2HMatchKind;
  entry_fee: number;
  turn_seconds: number;
  spin_seconds: number;
  host_user_id: string;
  players: Array<{ user_id: string; display_name: string; player_number: 1 | 2 }>;
  my_player_number: 1 | 2;
  has_match: boolean;
  phase: 'selecting' | 'reveal' | 'finished' | null;
  match_seq: number;
  /** Shared draft round 1–5 (simultaneous). */
  draft_round: number;
  /** True when per-player simultaneous columns are live. */
  simultaneous: boolean;
  my_phase: H2HTurnPhase | null;
  opponent_phase: H2HTurnPhase | null;
  my_spin: H2HDraftSpin | null;
  opponent_spin: H2HDraftSpin | null;
  my_deadline: number | null;
  my_rerolls: number;
  my_quota: number;
  my_round_locks: number;
  opponent_quota: number;
  opponent_round_locks: number;
  /** @deprecated alternating — null under simultaneous. */
  turn_player: 1 | 2 | null;
  /** Mirrors my_phase for older callers. */
  turn_phase: H2HTurnPhase | null;
  turn_deadline: number | null;
  turn_spin: H2HDraftSpin | null;
  turn_seq: number;
  forfeit_player: 1 | 2 | null;
  winner_player: 0 | 1 | 2 | null;
  pot_status: 'none' | 'held' | 'paid' | 'refunded';
  pot_amount: number;
  opponent_picks: H2HV2Pick[];
  /** Local clock minus server clock (ms). */
  clock_offset_ms: number;
}

/** v2 timed rooms only. Legacy rooms report turn_seconds 0. */
export function isTurnRoom(state: Pick<H2HV2State, 'turn_seconds'> | null | undefined): boolean {
  return Boolean(state && state.turn_seconds > 0);
}

function isMissingRpc(error: { message?: string; code?: string } | null): boolean {
  const msg = String(error?.message ?? '').toUpperCase();
  return (
    error?.code === 'PGRST202' ||
    msg.includes('PGRST202') ||
    msg.includes('SCHEMA CACHE') ||
    msg.includes('COULD NOT FIND THE FUNCTION')
  );
}

export class H2HV2UnavailableError extends MultiplayerApiError {
  constructor() {
    super('V2_MISSING', 'Online matchmaking is warming up. Try a friend match or play the AI.');
  }
}

async function rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) {
    if (isMissingRpc(error)) throw new H2HV2UnavailableError();
    throw mapRoomRpcError(error);
  }
  return data as T;
}

function asPlayerNumber(value: unknown): 1 | 2 | null {
  const n = Number(value);
  if (n === 1 || n === 2) return n;
  return null;
}

function asDraftPhase(value: unknown): H2HTurnPhase | null {
  return value === 'spin' || value === 'pick' || value === 'ready' || value === 'done'
    ? value
    : null;
}

function asSpin(raw: unknown): H2HDraftSpin | null {
  if (!raw || typeof raw !== 'object') return null;
  const spin = raw as Record<string, unknown>;
  const teamId = String(spin.teamId ?? '');
  if (!teamId) return null;
  return {
    teamId,
    teamName: String(spin.teamName ?? ''),
    era: String(spin.era ?? ''),
  };
}

export function parseH2HV2State(data: unknown, requestStartedAt: number): H2HV2State {
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const serverNow = row.server_now ? Date.parse(String(row.server_now)) : NaN;
  // Midpoint of the request approximates when the server stamped `now()`.
  const localMid = (requestStartedAt + Date.now()) / 2;
  const players = Array.isArray(row.players) ? row.players : [];
  const opp = Array.isArray(row.opponent_picks) ? row.opponent_picks : [];
  const myPhase = asDraftPhase(row.my_phase) ?? asDraftPhase(row.turn_phase);
  const mySpin = asSpin(row.my_spin) ?? asSpin(row.turn_spin);
  const myDeadlineRaw = row.my_deadline ?? row.turn_deadline;
  const winner = row.winner_player;
  return {
    room_id: String(row.room_id ?? ''),
    room_code: String(row.room_code ?? '').toUpperCase(),
    room_status:
      row.room_status === 'playing' ||
      row.room_status === 'finished' ||
      row.room_status === 'abandoned'
        ? row.room_status
        : 'waiting',
    match_kind:
      row.match_kind === 'friend' || row.match_kind === 'ranked' ? row.match_kind : 'legacy',
    entry_fee: Math.max(0, Number(row.entry_fee ?? 0) || 0),
    turn_seconds: Math.max(0, Number(row.turn_seconds ?? 0) || 0),
    spin_seconds: Math.max(0, Number(row.spin_seconds ?? 0) || 0),
    host_user_id: String(row.host_user_id ?? ''),
    players: players.map((p) => {
      const pr = p as Record<string, unknown>;
      return {
        user_id: String(pr.user_id ?? ''),
        display_name: String(pr.display_name ?? 'Player'),
        player_number: Number(pr.player_number) === 2 ? 2 : 1,
      };
    }),
    my_player_number: Number(row.my_player_number) === 2 ? 2 : 1,
    has_match: Boolean(row.has_match),
    phase:
      row.phase === 'selecting' || row.phase === 'reveal' || row.phase === 'finished'
        ? row.phase
        : null,
    match_seq: Number(row.match_seq ?? 0) || 0,
    draft_round: Math.max(1, Math.min(5, Number(row.draft_round ?? 1) || 1)),
    simultaneous: Boolean(row.simultaneous),
    my_phase: myPhase,
    opponent_phase: asDraftPhase(row.opponent_phase),
    my_spin: mySpin,
    opponent_spin: asSpin(row.opponent_spin),
    my_deadline: myDeadlineRaw ? Date.parse(String(myDeadlineRaw)) : null,
    my_rerolls: Math.max(0, Number(row.my_rerolls ?? 0) || 0),
    my_quota: Math.max(1, Math.min(2, Number(row.my_quota ?? 1) || 1)),
    my_round_locks: Math.max(0, Number(row.my_round_locks ?? 0) || 0),
    opponent_quota: Math.max(1, Math.min(2, Number(row.opponent_quota ?? 1) || 1)),
    opponent_round_locks: Math.max(0, Number(row.opponent_round_locks ?? 0) || 0),
    turn_player: asPlayerNumber(row.turn_player),
    turn_phase: myPhase,
    turn_deadline: myDeadlineRaw ? Date.parse(String(myDeadlineRaw)) : null,
    turn_spin: mySpin,
    turn_seq: Number(row.turn_seq ?? 0) || 0,
    forfeit_player: asPlayerNumber(row.forfeit_player),
    winner_player: winner === 0 || winner === 1 || winner === 2 ? winner : null,
    pot_status:
      row.pot_status === 'held' || row.pot_status === 'paid' || row.pot_status === 'refunded'
        ? row.pot_status
        : 'none',
    pot_amount: Math.max(0, Number(row.pot_amount ?? 0) || 0),
    opponent_picks: opp.flatMap((raw) => {
      const p = raw as Record<string, unknown>;
      const sel = p.selection as Record<string, unknown> | null;
      if (!sel || !sel.name) return [];
      const position = String(p.position ?? sel.position ?? 'PG') as H2HPosition;
      return [
        {
          position,
          selection: {
            name: String(sel.name),
            position,
            teamId: String(sel.teamId ?? ''),
            teamName: String(sel.teamName ?? ''),
            era: String(sel.era ?? ''),
            dollarValue: Math.round(Number(p.raw_value ?? sel.dollarValue ?? 0)),
            playerId: String(sel.playerId ?? ''),
          },
          raw_value: Math.round(Number(p.raw_value ?? 0)),
          locked_at: p.locked_at ? String(p.locked_at) : null,
        },
      ];
    }),
    clock_offset_ms: Number.isFinite(serverNow) ? localMid - serverNow : 0,
  };
}

export async function fetchH2HV2State(roomId: string): Promise<H2HV2State> {
  const started = Date.now();
  const data = await rpc('h2h_v2_state', { room_id: roomId });
  return parseH2HV2State(data, started);
}

/** Null when the server has no v2 support yet (legacy room path). */
export async function probeH2HV2State(roomId: string): Promise<H2HV2State | null> {
  try {
    return await fetchH2HV2State(roomId);
  } catch (err) {
    if (err instanceof H2HV2UnavailableError) return null;
    throw err;
  }
}

export interface H2HCreateResult {
  room_id: string;
  room_code: string;
  entry_fee: number;
}

export async function createFriendRoom(displayName: string, fee: number): Promise<H2HCreateResult> {
  const data = await rpc<Record<string, unknown>>('h2h_v2_create_room', {
    display_name: displayName,
    entry_fee: fee,
  });
  return {
    room_id: String(data?.room_id ?? ''),
    room_code: String(data?.room_code ?? '').toUpperCase(),
    entry_fee: Number(data?.entry_fee ?? fee) || 0,
  };
}

export type FindMatchResult =
  | { status: 'searching'; inQueue: number }
  | { status: 'matched'; roomId: string; roomCode: string; entryFee: number };

function parseFind(data: unknown): FindMatchResult | { status: 'cancelled' } {
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (row.status === 'matched') {
    return {
      status: 'matched',
      roomId: String(row.room_id ?? ''),
      roomCode: String(row.room_code ?? ''),
      entryFee: Number(row.entry_fee ?? 0) || 0,
    };
  }
  if (row.status === 'cancelled') return { status: 'cancelled' };
  return { status: 'searching', inQueue: Number(row.in_queue ?? 1) || 1 };
}

export async function findMatch(displayName: string, fee: number): Promise<FindMatchResult> {
  const res = parseFind(
    await rpc('h2h_v2_find_match', { display_name: displayName, entry_fee: fee }),
  );
  return res.status === 'cancelled' ? { status: 'searching', inQueue: 1 } : res;
}

export async function cancelMatchmaking(): Promise<FindMatchResult | { status: 'cancelled' }> {
  try {
    return parseFind(await rpc('h2h_v2_cancel_queue'));
  } catch {
    return { status: 'cancelled' };
  }
}

export async function reportSpin(roomId: string, pair: SpinPair): Promise<void> {
  await rpc('h2h_v2_spun', {
    room_id: roomId,
    spin: { teamId: pair.team.id, teamName: pair.team.fullName, era: pair.era },
  });
}

/** Server-side Double Draft quota=2 for this round. Client still spends the perk charge once. */
export async function activateDoubleDraft(roomId: string): Promise<{ quota: number; already: boolean }> {
  const data = await rpc<Record<string, unknown>>('h2h_v2_set_double_draft', { room_id: roomId });
  return {
    quota: Math.max(1, Number(data?.quota ?? 2) || 2),
    already: Boolean(data?.already),
  };
}

export async function claimTurnTimeout(roomId: string): Promise<boolean> {
  const data = await rpc<Record<string, unknown>>('h2h_v2_claim_timeout', { room_id: roomId });
  return Boolean(data?.ok);
}

/** Refund any escrow stuck in dead matches. Silent when the server lacks v2. */
export async function reclaimStaleEscrow(): Promise<void> {
  try {
    await rpc('h2h_v2_reclaim');
  } catch {
    /* best effort */
  }
}
