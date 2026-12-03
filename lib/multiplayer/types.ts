import type { H2HGameMode } from './gameModes';

export type RoomStatus = 'waiting' | 'playing' | 'finished' | 'abandoned';

export interface RoomRow {
  id: string;
  room_code: string;
  host_user_id: string;
  status: RoomStatus;
  created_at: string;
  expires_at: string;
  started_at: string | null;
  game_mode: H2HGameMode;
  /** Turn-based (v2) rooms only; 0 on legacy rooms and pre-v2 servers. */
  entry_fee?: number;
  turn_seconds?: number;
}

export interface RoomPlayerRow {
  id: string;
  room_id: string;
  user_id: string;
  display_name: string;
  player_number: 1 | 2;
  is_ready: boolean;
  joined_at: string;
  match_progress: number;
}

export interface RoomLobbySnapshot {
  room: RoomRow;
  players: RoomPlayerRow[];
}

export interface RoomActionResult {
  room_id: string;
  room_code: string;
  host_user_id: string;
  status: RoomStatus;
  expires_at: string;
  player_id: string;
  player_number: 1 | 2;
  display_name: string;
  rejoined?: boolean;
  game_mode?: H2HGameMode;
}

export interface StartRoomResult {
  room_id: string;
  room_code: string;
  host_user_id: string;
  status: RoomStatus;
  expires_at: string;
  started_at: string | null;
}

export class MultiplayerApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'MultiplayerApiError';
    this.code = code;
  }
}

export function mapRoomRpcError(error: unknown): MultiplayerApiError {
  const raw =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message ?? '')
      : error instanceof Error
        ? error.message
        : String(error ?? '');

  const upper = raw.toUpperCase();

  if (upper.includes('PGRST202') || upper.includes('SCHEMA CACHE')) {
    return new MultiplayerApiError(
      'RPC_MISSING',
      'Server update required. In the Supabase SQL editor, run supabase/migrations/20260913_h2h_showdown_cursor_and_raw_totals.sql, then start the showdown again.',
    );
  }

  if (upper.includes('ROOM_INVALID') || upper.includes('INVALID ROOM')) {
    return new MultiplayerApiError('ROOM_INVALID', 'That room code is invalid.');
  }
  if (upper.includes('ROOM_EXPIRED')) {
    return new MultiplayerApiError('ROOM_EXPIRED', 'This lobby has expired.');
  }
  if (upper.includes('ROOM_FULL')) {
    return new MultiplayerApiError('ROOM_FULL', 'This lobby is full.');
  }
  if (upper.includes('ROOM_STARTED') || upper.includes('ROOM_PLAYING')) {
    return new MultiplayerApiError('ROOM_STARTED', 'This match has already started.');
  }
  if (upper.includes('ROOM_FINISHED')) {
    return new MultiplayerApiError('ROOM_FINISHED', 'This lobby has already finished.');
  }
  if (upper.includes('ROOM_ABANDONED')) {
    return new MultiplayerApiError(
      'ROOM_ABANDONED',
      'That lobby is no longer available. Create or join a new one.',
    );
  }
  if (upper.includes('NOT_HOST')) {
    return new MultiplayerApiError('NOT_HOST', 'Only the host can start the match.');
  }
  if (upper.includes('SHOWDOWN_SKIP') || upper.includes('SHOWDOWN_STALE')) {
    return new MultiplayerApiError(
      'SHOWDOWN_STALE',
      'That showdown step is no longer current. In the Supabase SQL editor, run supabase/migrations/20260914_h2h_rematch_showdown_reset.sql, then start the showdown again.',
    );
  }
  if (upper.includes('NEED_TWO_PLAYERS')) {
    return new MultiplayerApiError('NEED_TWO_PLAYERS', 'Two players are required to start.');
  }
  if (upper.includes('PLAYERS_NOT_READY')) {
    return new MultiplayerApiError(
      'PLAYERS_NOT_READY',
      'Both players must be ready before starting.',
    );
  }
  if (upper.includes('INVALID_DISPLAY_NAME')) {
    return new MultiplayerApiError(
      'INVALID_DISPLAY_NAME',
      'Use 2–16 letters, numbers, spaces, or . _ -',
    );
  }
  if (upper.includes('NOT_AUTHENTICATED')) {
    return new MultiplayerApiError('NOT_AUTHENTICATED', 'Sign-in failed. Try again.');
  }
  if (upper.includes('NOT_IN_ROOM')) {
    return new MultiplayerApiError('NOT_IN_ROOM', 'You are not in this lobby.');
  }
  if (upper.includes('ROOM_NOT_PLAYING')) {
    return new MultiplayerApiError('ROOM_NOT_PLAYING', 'This match is not in progress.');
  }
  if (upper.includes('INVALID_PROGRESS') || upper.includes('PROGRESS_DECREASE')) {
    return new MultiplayerApiError('INVALID_PROGRESS', 'Could not update match progress.');
  }
  if (upper.includes('INVALID_LINEUP')) {
    return new MultiplayerApiError('INVALID_LINEUP', 'Lineup must contain exactly five players.');
  }
  if (upper.includes('INVALID_TOTAL')) {
    return new MultiplayerApiError('INVALID_TOTAL', 'Match total did not match the lineup.');
  }
  if (upper.includes('ALREADY_SUBMITTED')) {
    return new MultiplayerApiError('ALREADY_SUBMITTED', 'You already submitted this match.');
  }
  if (upper.includes('ALREADY_LOCKED')) {
    return new MultiplayerApiError('ALREADY_LOCKED', 'You already locked this position.');
  }
  if (upper.includes('NO_PICK')) {
    return new MultiplayerApiError(
      'NO_PICK',
      'That player is not in the slot you tapped — try again.',
    );
  }
  if (upper.includes('MOVE_H2H_PICK') || upper.includes('move_h2h_pick')) {
    return new MultiplayerApiError(
      'RPC_MISSING',
      'Move is not enabled on the server. Re-run supabase/migrations/20260829_h2h_move_pick.sql in Supabase.',
    );
  }
  if (upper.includes('WRONG_POSITION')) {
    return new MultiplayerApiError(
      'WRONG_POSITION',
      '1V1 draft server update needed. In Supabase → SQL Editor, run supabase/migrations/20260825_h2h_full_roster_draft.sql, then start a new match.',
    );
  }
  if (upper.includes('WRONG_PHASE')) {
    return new MultiplayerApiError('WRONG_PHASE', 'This matchup is not ready for that action.');
  }
  if (upper.includes('DELETE_MY_DATA') || upper.includes('PGRST202')) {
    const missingDelete =
      upper.includes('DELETE_MY_DATA') ||
      upper.includes('delete_my_data') ||
      (upper.includes('SCHEMA CACHE') && upper.includes('DELETE'));
    if (missingDelete) {
      return new MultiplayerApiError(
        'DELETE_UNAVAILABLE',
        'Data deletion is not available yet. Contact onebillionrun@gmail.com for help.',
      );
    }
  }
  if (upper.includes('INVALID_POSITION') || upper.includes('INVALID_SELECTION')) {
    return new MultiplayerApiError('INVALID_SELECTION', 'That player pick is not valid for this round.');
  }
  if (upper.includes('ROUND_NOT_RESOLVED')) {
    return new MultiplayerApiError('ROUND_NOT_RESOLVED', 'Wait for the matchup to resolve.');
  }
  if (upper.includes('INSUFFICIENT_COINS')) {
    return new MultiplayerApiError('INSUFFICIENT_COINS', 'Not enough coins for this entry.');
  }
  if (upper.includes('COINS_NEED_ACCOUNT')) {
    return new MultiplayerApiError('COINS_NEED_ACCOUNT', 'Coin matches need a signed-in account.');
  }
  if (upper.includes('NOT_YOUR_TURN')) {
    return new MultiplayerApiError('NOT_YOUR_TURN', 'Hold on — it’s your opponent’s turn.');
  }
  if (upper.includes('TURN_EXPIRED')) {
    return new MultiplayerApiError('TURN_EXPIRED', 'Your turn timed out.');
  }
  if (upper.includes('OPPONENT_LEFT')) {
    return new MultiplayerApiError('OPPONENT_LEFT', 'Your opponent has left the room.');
  }
  if (upper.includes('DUPLICATE_PLAYER')) {
    return new MultiplayerApiError('DUPLICATE_PLAYER', 'That player is already in your five.');
  }
  if (upper.includes('PICK_NOT_FROM_SPIN') || upper.includes('UNKNOWN_PLAYER')) {
    return new MultiplayerApiError('INVALID_SELECTION', 'That player isn’t from your roll.');
  }
  if (upper.includes('REROLL_LIMIT')) {
    return new MultiplayerApiError('REROLL_LIMIT', 'No more rerolls this turn.');
  }
  if (upper.includes('INVALID_ENTRY_FEE')) {
    return new MultiplayerApiError('INVALID_ENTRY_FEE', 'Pick Free, 250, 500 or 1,000 coins.');
  }

  return new MultiplayerApiError(
    'UNKNOWN',
    raw.trim() || 'Something went wrong. Please try again.',
  );
}
