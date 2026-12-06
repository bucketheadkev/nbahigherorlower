/**
 * Private 1v1 Trivia — client RPC wrappers.
 * Correct answers are only present after the server enters reveal/finished.
 */

import { ensureAnonymousSession } from '@/lib/supabase/auth';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { MultiplayerApiError } from './types';
import {
  H2H_TRIVIA_QUESTION_COUNT,
  H2H_TRIVIA_SECONDS,
} from './gameModes';

export { H2H_TRIVIA_QUESTION_COUNT, H2H_TRIVIA_SECONDS };

export interface H2HTriviaPlayer {
  user_id: string;
  display_name: string;
  player_number: 1 | 2;
}

export interface H2HTriviaQuestionView {
  id: string;
  prompt: string;
  choices: string[];
  /** Only set during reveal / finished. */
  correct_index: number | null;
  index: number;
}

export interface H2HTriviaState {
  room_id: string;
  room_code: string;
  room_status: string;
  game_mode: 'trivia';
  match_seq: number;
  phase: 'question' | 'reveal' | 'finished';
  question_count: number;
  current_q: number;
  question_started_at: number | null;
  question_deadline: number | null;
  reveal_until: number | null;
  server_now: number;
  clock_offset_ms: number;
  my_player_number: 1 | 2;
  players: H2HTriviaPlayer[];
  p1_score: number;
  p2_score: number;
  p1_correct_ms: number;
  p2_correct_ms: number;
  winner_player: 0 | 1 | 2 | null;
  forfeit_player: 1 | 2 | null;
  p1_rematch: boolean;
  p2_rematch: boolean;
  my_answered: boolean;
  opponent_answered: boolean;
  my_choice: number | null;
  my_correct: boolean | null;
  question: H2HTriviaQuestionView | null;
}

function mapRpcError(error: { message?: string; code?: string } | null): MultiplayerApiError {
  const raw = String(error?.message ?? 'Request failed');
  const upper = raw.toUpperCase();
  if (upper.includes('NOT_TRIVIA_MODE')) {
    return new MultiplayerApiError('NOT_TRIVIA_MODE', 'This lobby is not a Trivia match.');
  }
  if (upper.includes('MATCH_NOT_READY')) {
    return new MultiplayerApiError('MATCH_NOT_READY', 'Trivia match is not ready yet.');
  }
  if (upper.includes('STALE_QUESTION')) {
    return new MultiplayerApiError('STALE_QUESTION', 'That question already moved on.');
  }
  if (upper.includes('WRONG_PHASE')) {
    return new MultiplayerApiError('WRONG_PHASE', 'You can’t answer right now.');
  }
  if (upper.includes('TURN_EXPIRED')) {
    return new MultiplayerApiError('TURN_EXPIRED', 'Time’s up on that question.');
  }
  if (upper.includes('NO_TRIVIA_QUESTIONS') || upper.includes('PGRST202')) {
    return new MultiplayerApiError(
      'RPC_MISSING',
      'Server update required for 1v1 Trivia. Run SQL 2026-12-05_H2H_TRIVIA_PASTE.sql in Supabase.',
    );
  }
  return new MultiplayerApiError(error?.code ?? 'RPC_ERROR', raw);
}

function ts(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const n = Date.parse(String(value));
  return Number.isFinite(n) ? n : null;
}

function parsePlayer(row: Record<string, unknown>): H2HTriviaPlayer | null {
  const num = Number(row.player_number);
  if (num !== 1 && num !== 2) return null;
  return {
    user_id: String(row.user_id ?? ''),
    display_name: String(row.display_name ?? 'Player'),
    player_number: num,
  };
}

export function parseH2HTriviaState(data: unknown, localStartedMs: number): H2HTriviaState {
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const serverNow = ts(row.server_now) ?? Date.now();
  const localMid = localStartedMs + (Date.now() - localStartedMs) / 2;
  const qRaw = row.question && typeof row.question === 'object'
    ? (row.question as Record<string, unknown>)
    : null;
  const choicesRaw = qRaw && Array.isArray(qRaw.choices) ? qRaw.choices : [];
  const players = Array.isArray(row.players)
    ? row.players
        .map((p) => (p && typeof p === 'object' ? parsePlayer(p as Record<string, unknown>) : null))
        .filter((p): p is H2HTriviaPlayer => Boolean(p))
    : [];

  const phaseRaw = String(row.phase ?? 'question');
  const phase: H2HTriviaState['phase'] =
    phaseRaw === 'reveal' || phaseRaw === 'finished' ? phaseRaw : 'question';

  const winner = row.winner_player == null ? null : Number(row.winner_player);
  const forfeit = row.forfeit_player == null ? null : Number(row.forfeit_player);
  const correct =
    qRaw && qRaw.correct_index != null && Number.isFinite(Number(qRaw.correct_index))
      ? Number(qRaw.correct_index)
      : null;

  return {
    room_id: String(row.room_id ?? ''),
    room_code: String(row.room_code ?? '').toUpperCase(),
    room_status: String(row.room_status ?? ''),
    game_mode: 'trivia',
    match_seq: Math.max(1, Math.floor(Number(row.match_seq) || 1)),
    phase,
    question_count: Math.max(1, Math.floor(Number(row.question_count) || H2H_TRIVIA_QUESTION_COUNT)),
    current_q: Math.max(0, Math.floor(Number(row.current_q) || 0)),
    question_started_at: ts(row.question_started_at),
    question_deadline: ts(row.question_deadline),
    reveal_until: ts(row.reveal_until),
    server_now: serverNow,
    clock_offset_ms: Number.isFinite(serverNow) ? localMid - serverNow : 0,
    my_player_number: Number(row.my_player_number) === 2 ? 2 : 1,
    players,
    p1_score: Math.max(0, Math.floor(Number(row.p1_score) || 0)),
    p2_score: Math.max(0, Math.floor(Number(row.p2_score) || 0)),
    p1_correct_ms: Math.max(0, Math.floor(Number(row.p1_correct_ms) || 0)),
    p2_correct_ms: Math.max(0, Math.floor(Number(row.p2_correct_ms) || 0)),
    winner_player: winner === 0 || winner === 1 || winner === 2 ? winner : null,
    forfeit_player: forfeit === 1 || forfeit === 2 ? forfeit : null,
    p1_rematch: Boolean(row.p1_rematch),
    p2_rematch: Boolean(row.p2_rematch),
    my_answered: Boolean(row.my_answered),
    opponent_answered: Boolean(row.opponent_answered),
    my_choice:
      row.my_choice == null || row.my_choice === ''
        ? null
        : Math.max(0, Math.min(3, Math.floor(Number(row.my_choice)))),
    my_correct: row.my_correct == null ? null : Boolean(row.my_correct),
    question: qRaw
      ? {
          id: String(qRaw.id ?? ''),
          prompt: String(qRaw.prompt ?? ''),
          choices: choicesRaw.map((c) => String(c ?? '')).slice(0, 4),
          correct_index: correct,
          index: Math.max(0, Math.floor(Number(qRaw.index) || 0)),
        }
      : null,
  };
}

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  await ensureAnonymousSession();
  const supabase = getSupabaseBrowserClient();
  const started = Date.now();
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw mapRpcError(error);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    (data as Record<string, unknown>)._client_started_ms = started;
  }
  return data;
}

export async function fetchH2HTriviaState(roomId: string): Promise<H2HTriviaState> {
  const started = Date.now();
  const data = await rpc('h2h_trivia_state', { room_id: roomId });
  return parseH2HTriviaState(data, started);
}

export async function submitH2HTriviaAnswer(
  roomId: string,
  qIndex: number,
  choiceIndex: number,
): Promise<H2HTriviaState> {
  const started = Date.now();
  const data = await rpc('h2h_trivia_answer', {
    room_id: roomId,
    q_index: qIndex,
    choice_index: choiceIndex,
  });
  return parseH2HTriviaState(data, started);
}

export async function requestH2HTriviaRematch(roomId: string): Promise<{
  started: boolean;
  state?: H2HTriviaState;
  p1_rematch?: boolean;
  p2_rematch?: boolean;
}> {
  const started = Date.now();
  const data = await rpc('h2h_trivia_rematch', { room_id: roomId });
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (row.ok && row.rematched) {
    return { started: true, state: await fetchH2HTriviaState(roomId) };
  }
  if (row.phase || row.question) {
    return { started: true, state: parseH2HTriviaState(data, started) };
  }
  return {
    started: Boolean(row.started),
    p1_rematch: Boolean(row.p1_rematch),
    p2_rematch: Boolean(row.p2_rematch),
  };
}

export async function forfeitH2HTrivia(roomId: string): Promise<H2HTriviaState> {
  const started = Date.now();
  const data = await rpc('h2h_trivia_forfeit', { room_id: roomId });
  return parseH2HTriviaState(data, started);
}

export async function ensureH2HTriviaMatch(roomId: string): Promise<void> {
  await rpc('init_h2h_trivia_match', { room_id: roomId });
}
