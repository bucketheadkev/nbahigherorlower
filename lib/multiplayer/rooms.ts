import { ensureAnonymousSession } from '@/lib/supabase/auth';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { parseMatchResult, type MatchResultRow } from './match';
import { parseH2HState, type H2HMatchState, type H2HPickSelection } from './h2hState';
import { parseShowdownCursor, type ShowdownCursor } from './showdownCursor';
import type { H2HPosition } from './h2hPenalty';
import { isH2HGameMode, type H2HGameMode } from './gameModes';
import {
  mapRoomRpcError,
  MultiplayerApiError,
  type RoomActionResult,
  type RoomLobbySnapshot,
  type RoomPlayerRow,
  type RoomRow,
  type RoomStatus,
  type StartRoomResult,
} from './types';

function asRoomStatus(value: unknown): RoomStatus {
  if (
    value === 'waiting' ||
    value === 'playing' ||
    value === 'finished' ||
    value === 'abandoned'
  ) {
    return value;
  }
  return 'waiting';
}

function asPlayerNumber(value: unknown): 1 | 2 {
  // PostgREST usually returns numbers; coerce so string "2" never collapses both seats to P1.
  return Number(value) === 2 ? 2 : 1;
}

function asOptionalTimestamp(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function parseActionResult(data: unknown): RoomActionResult {
  if (!data || typeof data !== 'object') {
    throw mapRoomRpcError(new Error('Empty room response'));
  }
  const row = data as Record<string, unknown>;
  return {
    room_id: String(row.room_id),
    room_code: String(row.room_code).toUpperCase(),
    host_user_id: String(row.host_user_id),
    status: asRoomStatus(row.status),
    expires_at: String(row.expires_at),
    player_id: String(row.player_id),
    player_number: asPlayerNumber(row.player_number),
    display_name: String(row.display_name),
    rejoined: Boolean(row.rejoined),
    game_mode: isH2HGameMode(row.game_mode) ? row.game_mode : 'classic',
  };
}

function parseStartResult(data: unknown): StartRoomResult {
  if (!data || typeof data !== 'object') {
    throw mapRoomRpcError(new Error('Empty start response'));
  }
  const row = data as Record<string, unknown>;
  return {
    room_id: String(row.room_id),
    room_code: String(row.room_code).toUpperCase(),
    host_user_id: String(row.host_user_id),
    status: asRoomStatus(row.status),
    expires_at: String(row.expires_at),
    started_at: asOptionalTimestamp(row.started_at),
  };
}

export function parseRoom(row: Record<string, unknown>): RoomRow {
  return {
    id: String(row.id),
    room_code: String(row.room_code).toUpperCase(),
    host_user_id: String(row.host_user_id),
    status: asRoomStatus(row.status),
    created_at: String(row.created_at),
    expires_at: String(row.expires_at),
    started_at: asOptionalTimestamp(row.started_at),
    game_mode: isH2HGameMode(row.game_mode) ? row.game_mode : 'classic',
    entry_fee: Number(row.entry_fee ?? 0) || 0,
    turn_seconds: Number(row.turn_seconds ?? 0) || 0,
  };
}

function parsePlayer(row: Record<string, unknown>): RoomPlayerRow {
  const progress = Number(row.match_progress ?? 0);
  return {
    id: String(row.id),
    room_id: String(row.room_id),
    user_id: String(row.user_id),
    display_name: String(row.display_name),
    player_number: asPlayerNumber(row.player_number),
    is_ready: Boolean(row.is_ready),
    joined_at: String(row.joined_at),
    match_progress: Number.isFinite(progress)
      ? Math.max(0, Math.min(5, Math.round(progress)))
      : 0,
  };
}

export async function createRoom(
  displayName: string,
  gameMode: H2HGameMode = 'classic',
): Promise<RoomActionResult> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('create_room', {
    display_name: displayName,
    game_mode: gameMode,
  });
  if (error) {
    const upper = String(error.message ?? '').toUpperCase();
    const missingModeRpc =
      upper.includes('PGRST202') ||
      upper.includes('PGRST203') ||
      upper.includes('SCHEMA CACHE') ||
      upper.includes('COULD NOT FIND THE FUNCTION');

    // Never silently create a classic lobby when the host picked another mode.
    if (missingModeRpc && gameMode !== 'classic') {
      throw new MultiplayerApiError(
        'RPC_MISSING',
        'Server update required for game modes. Run SQL 20260821_h2h_game_mode_fix.sql in Supabase.',
      );
    }

    // Classic-only fallback for installs that still only have create_room(display_name).
    if (missingModeRpc && gameMode === 'classic') {
      const retry = await supabase.rpc('create_room', { display_name: displayName });
      if (retry.error) throw mapRoomRpcError(retry.error);
      return parseActionResult(retry.data);
    }

    throw mapRoomRpcError(error);
  }

  const result = parseActionResult(data);

  // If create ignored the mode (old overload / missing column), host pins it.
  if (result.game_mode !== gameMode) {
    const { error: modeError } = await supabase.rpc('set_room_game_mode', {
      room_id: result.room_id,
      game_mode: gameMode,
    });
    if (modeError) {
      const upper = String(modeError.message ?? '').toUpperCase();
      if (
        gameMode !== 'classic' &&
        (upper.includes('PGRST202') ||
          upper.includes('SCHEMA CACHE') ||
          upper.includes('COULD NOT FIND THE FUNCTION'))
      ) {
        throw new MultiplayerApiError(
          'RPC_MISSING',
          'Server update required for game modes. Run SQL 20260821_h2h_game_mode_fix.sql in Supabase.',
        );
      }
      if (gameMode !== 'classic') throw mapRoomRpcError(modeError);
    }
  }

  return { ...result, game_mode: gameMode };
}

export async function joinRoom(
  roomCode: string,
  displayName: string,
): Promise<RoomActionResult> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('join_room', {
    room_code: roomCode.trim().toUpperCase(),
    display_name: displayName,
  });
  if (error) throw mapRoomRpcError(error);
  return parseActionResult(data);
}

export async function leaveRoom(roomId: string): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('leave_room', { room_id: roomId });
  if (error) throw mapRoomRpcError(error);
}

export async function setPlayerReady(
  roomId: string,
  ready: boolean,
): Promise<{ started: boolean; is_ready: boolean }> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('set_player_ready', {
    room_id: roomId,
    ready,
  });
  if (error) throw mapRoomRpcError(error);
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    started: Boolean(row.started),
    is_ready: ready ? Boolean(row.is_ready ?? true) : Boolean(row.is_ready ?? false),
  };
}

export async function startRoom(roomId: string): Promise<StartRoomResult> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('start_room', { room_id: roomId });
  if (error) throw mapRoomRpcError(error);
  return parseStartResult(data);
}

function isMissingLobbyRpc(error: { message?: string; code?: string } | null | undefined): boolean {
  const msg = String(error?.message ?? '').toUpperCase();
  return (
    error?.code === 'PGRST202' ||
    msg.includes('PGRST202') ||
    msg.includes('SCHEMA CACHE') ||
    msg.includes('COULD NOT FIND THE FUNCTION') ||
    msg.includes('GET_ROOM_LOBBY')
  );
}

async function fetchRoomLobbyViaTables(roomId: string): Promise<RoomLobbySnapshot> {
  const supabase = getSupabaseBrowserClient();

  const [roomRes, playersRes] = await Promise.all([
    supabase.from('rooms').select('*').eq('id', roomId).maybeSingle(),
    supabase
      .from('room_players')
      .select('*')
      .eq('room_id', roomId)
      .order('player_number', { ascending: true }),
  ]);

  if (roomRes.error) throw mapRoomRpcError(roomRes.error);
  if (playersRes.error) throw mapRoomRpcError(playersRes.error);
  if (!roomRes.data) {
    throw mapRoomRpcError(new Error('ROOM_INVALID'));
  }

  const room = parseRoom(roomRes.data as Record<string, unknown>);
  let players = (playersRes.data ?? []).map((row) =>
    parsePlayer(row as Record<string, unknown>),
  );

  // Turn-based friend rooms: if table SELECT only returns yourself (RLS / lag),
  // merge membership from h2h_v2_state (SECURITY DEFINER, full player list).
  // Static import — never hang the 500ms poll on a dynamic chunk load.
  if (players.length < 2 && (room.turn_seconds ?? 0) > 0) {
    try {
      const { probeH2HV2State } = await import('./h2hV2');
      const v2 = await Promise.race([
        probeH2HV2State(roomId),
        new Promise<null>((resolve) => {
          const t = typeof window !== 'undefined' ? window.setTimeout : setTimeout;
          t(() => resolve(null), 1800);
        }),
      ]);
      if (v2 && v2.players.length > players.length) {
        const byUser = new Map(players.map((p) => [p.user_id, p]));
        players = v2.players
          .map((p) => {
            const existing = byUser.get(p.user_id);
            if (existing) {
              return {
                ...existing,
                player_number: asPlayerNumber(p.player_number || existing.player_number),
                display_name: p.display_name || existing.display_name,
              };
            }
            return {
              id: `${roomId}:${p.user_id}`,
              room_id: roomId,
              user_id: p.user_id,
              display_name: p.display_name,
              player_number: asPlayerNumber(p.player_number),
              is_ready: false,
              joined_at: room.created_at,
              match_progress: 0,
            };
          })
          .sort((a, b) => a.player_number - b.player_number);

        if (players.length >= 2 && !players.some((p) => p.player_number === 2)) {
          players = players.map((p, i) => ({ ...p, player_number: i === 0 ? 1 : 2 }));
        }
      }
    } catch {
      /* table snapshot remains best effort */
    }
  }

  return { room, players };
}

export async function fetchRoomLobby(roomId: string): Promise<RoomLobbySnapshot> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();

  // Prefer SECURITY DEFINER lobby RPC so both devices always see host + guest.
  try {
    const { data, error } = await supabase.rpc('get_room_lobby', { room_id: roomId });
    if (!error && data && typeof data === 'object') {
      const row = data as Record<string, unknown>;
      const roomRaw = row.room;
      const playersRaw = row.players;
      if (roomRaw && typeof roomRaw === 'object') {
        const room = parseRoom(roomRaw as Record<string, unknown>);
        const players = Array.isArray(playersRaw)
          ? playersRaw.map((p) => parsePlayer(p as Record<string, unknown>))
          : [];
        return { room, players };
      }
    }
    if (error && !isMissingLobbyRpc(error)) {
      throw mapRoomRpcError(error);
    }
  } catch (err) {
    if (err instanceof MultiplayerApiError && err.code !== 'RPC_MISSING') throw err;
    /* fall through to table path when RPC is absent */
  }

  return fetchRoomLobbyViaTables(roomId);
}

export async function updateMatchProgress(
  roomId: string,
  playerCount: number,
): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('update_match_progress', {
    room_id: roomId,
    player_count: playerCount,
  });
  if (error) throw mapRoomRpcError(error);
}

export async function submitMatchResult(
  roomId: string,
  lineup: unknown,
  totalValue: number,
): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('submit_match_result', {
    room_id: roomId,
    lineup,
    total_value: Math.round(totalValue),
  });
  if (error) throw mapRoomRpcError(error);
}

export async function fetchMatchResults(roomId: string): Promise<MatchResultRow[]> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from('match_results')
    .select('*')
    .eq('room_id', roomId)
    .order('submitted_at', { ascending: true });
  if (error) throw mapRoomRpcError(error);
  return (data ?? []).map((row) => parseMatchResult(row as Record<string, unknown>));
}

export async function initH2HMatch(roomId: string): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('init_h2h_match', { room_id: roomId });
  if (error) throw mapRoomRpcError(error);
}

export async function setH2HShowdownCursor(
  roomId: string,
  command: { started: boolean; index: number; finished: boolean },
): Promise<ShowdownCursor> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('set_h2h_showdown_cursor', {
    room_id: roomId,
    started: command.started,
    step_index: command.index,
    finished: command.finished,
  });
  if (error) throw mapRoomRpcError(error);
  return parseShowdownCursor(data);
}

export async function fetchH2HState(roomId: string): Promise<H2HMatchState> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('get_h2h_state', { room_id: roomId });
  if (error) throw mapRoomRpcError(error);
  return parseH2HState(data);
}

export interface LockH2HPickResult {
  locked: boolean;
  waiting?: boolean;
  finished?: boolean;
  resolved?: boolean;
  position?: string;
  my_count?: number;
  opp_count?: number;
  p1_total?: number;
  p2_total?: number;
}

export async function lockH2HPick(
  roomId: string,
  position: H2HPosition,
  selection: H2HPickSelection,
  rawValue: number,
): Promise<LockH2HPickResult> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: position,
    selection,
    raw_value: Math.round(rawValue),
  });
  if (error) throw mapRoomRpcError(error);
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    locked: Boolean(row.locked ?? true),
    waiting: row.waiting != null ? Boolean(row.waiting) : undefined,
    finished: row.finished != null ? Boolean(row.finished) : undefined,
    resolved: row.resolved != null ? Boolean(row.resolved) : undefined,
    position: row.position != null ? String(row.position) : undefined,
    my_count: row.my_count != null ? Math.round(Number(row.my_count)) : undefined,
    opp_count: row.opp_count != null ? Math.round(Number(row.opp_count)) : undefined,
    p1_total: row.p1_total != null ? Math.round(Number(row.p1_total)) : undefined,
    p2_total: row.p2_total != null ? Math.round(Number(row.p2_total)) : undefined,
  };
}

/**
 * Replace an already-locked seat with a new player (Player Swap perk).
 * Uses clear + lock — there is no dedicated swap RPC yet.
 */
export async function replaceH2HPick(
  roomId: string,
  position: H2HPosition,
  selection: H2HPickSelection,
  rawValue: number,
): Promise<LockH2HPickResult> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error: clearError } = await supabase.rpc('clear_h2h_pick', {
    room_id: roomId,
    player_position: position,
  });
  if (clearError) throw mapRoomRpcError(clearError);

  // Flag so simultaneous-round AI does not consume this round's seat quota on a swap.
  const swapSelection = { ...selection, h2h_swap: true };
  const { data, error: lockError } = await supabase.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: position,
    selection: swapSelection,
    raw_value: Math.round(rawValue),
  });
  if (lockError) throw mapRoomRpcError(lockError);

  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    locked: Boolean(row.locked ?? true),
    waiting: row.waiting != null ? Boolean(row.waiting) : undefined,
    finished: row.finished != null ? Boolean(row.finished) : undefined,
    resolved: row.resolved != null ? Boolean(row.resolved) : undefined,
    position: row.position != null ? String(row.position) : undefined,
    my_count: row.my_count != null ? Math.round(Number(row.my_count)) : undefined,
    opp_count: row.opp_count != null ? Math.round(Number(row.opp_count)) : undefined,
    p1_total: row.p1_total != null ? Math.round(Number(row.p1_total)) : undefined,
    p2_total: row.p2_total != null ? Math.round(Number(row.p2_total)) : undefined,
  };
}

export async function moveH2HPick(
  roomId: string,
  fromPosition: H2HPosition,
  toPosition: H2HPosition,
  selection: H2HPickSelection,
  rawValue: number,
): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const args = {
    room_id: roomId,
    from_position: fromPosition,
    to_position: toPosition,
    selection,
    raw_value: Math.round(rawValue),
  };

  const { error } = await supabase.rpc('move_h2h_pick', args);
  if (!error) return;

  const upper = String(error.message ?? '').toUpperCase();
  const missingRpc =
    error.code === 'PGRST202' ||
    upper.includes('PGRST202') ||
    upper.includes('SCHEMA CACHE') ||
    upper.includes('COULD NOT FIND THE FUNCTION');

  // Only the legacy "RPC missing" path may clear+relock. Any other failure must not
  // delete a valid pick when the relock cannot complete.
  if (!missingRpc) throw mapRoomRpcError(error);

  const { error: clearError } = await supabase.rpc('clear_h2h_pick', {
    room_id: roomId,
    player_position: fromPosition,
  });
  if (clearError) throw mapRoomRpcError(clearError);

  const { error: lockError } = await supabase.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: toPosition,
    selection,
    raw_value: Math.round(rawValue),
  });
  if (lockError) throw mapRoomRpcError(lockError);
}

export async function ackH2HContinue(roomId: string): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('ack_h2h_continue', { room_id: roomId });
  if (error) throw mapRoomRpcError(error);
}

export async function ackH2HRematch(roomId: string): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('ack_h2h_rematch', { room_id: roomId });
  if (!error) return;

  const upper = String(error.message ?? '').toUpperCase();
  const missingRpc =
    upper.includes('PGRST202') ||
    upper.includes('SCHEMA CACHE') ||
    upper.includes('ACK_H2H_REMATCH');

  if (missingRpc) {
    const { error: initError } = await supabase.rpc('init_h2h_match', { room_id: roomId });
    if (initError) throw mapRoomRpcError(initError);
    return;
  }

  throw mapRoomRpcError(error);
}

export async function seedH2HTradeUpStarter(
  roomId: string,
  starter: Record<string, unknown>,
): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('seed_h2h_tradeup_starter', {
    room_id: roomId,
    starter,
  });
  if (error) throw mapRoomRpcError(error);
}

export async function applyH2HTradeUpDecision(
  roomId: string,
  didTrade: boolean,
  newPlayer: Record<string, unknown> | null,
): Promise<void> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { error } = await supabase.rpc('apply_h2h_tradeup_decision', {
    room_id: roomId,
    did_trade: didTrade,
    new_player: newPlayer,
  });
  if (error) throw mapRoomRpcError(error);
}

/** Fallback when get_h2h_state lacks mode columns — members can SELECT matches. */
export async function fetchH2HMatchExtras(roomId: string): Promise<{
  game_mode: H2HGameMode;
  mode_config: unknown;
} | null> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from('h2h_matches')
    .select('game_mode, mode_config')
    .eq('room_id', roomId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  return {
    game_mode: isH2HGameMode(row.game_mode) ? row.game_mode : 'classic',
    mode_config: row.mode_config ?? {},
  };
}
