/**
 * Community Voting RPCs. Every rule (one vote per card per week, hidden results,
 * rate limits) lives server-side; this module only relays results.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isPermanentAuthUser } from '@/lib/account/userKind';

const MISSING = new Set(['PGRST202', '42883', '42P01']);

export type VoteDirection = 'raise' | 'lower';

export interface VoteResult {
  player_id: string;
  direction: VoteDirection;
  raise: number;
  lower: number;
  total: number;
}

export interface VoteState {
  enabled: boolean;
  access: 'everyone' | 'members';
  has_access: boolean;
  week_start: string;
  /** Present after decade-rotation SQL is pasted. */
  active_era?: string;
  era_day?: number;
  era_resets_at?: string;
  resets_at: string;
  server_now: string;
  votes: VoteResult[];
}

export type VoteCastResult = VoteResult & { ok: boolean; error?: 'already_voted' | string };

type Failure = { ok: false; error: string };

async function hasPermanentSession(): Promise<boolean> {
  try {
    const { data } = await getSupabaseBrowserClient().auth.getSession();
    const user = data.session?.user ?? null;
    return Boolean(user && isPermanentAuthUser(user));
  } catch {
    return false;
  }
}

function errorCode(error: { code?: string; message?: string } | null): string {
  if (!error) return 'request_failed';
  if (error.code && MISSING.has(error.code)) return 'rpc_missing';
  const msg = (error.message || '').trim();
  if (msg.includes('permanent_account_required')) return 'sign_in_required';
  return msg || 'request_failed';
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<{ data: T } | Failure> {
  if (!(await hasPermanentSession())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc(fn, args);
    if (error) return { ok: false, error: errorCode(error) };
    return { data: data as T };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export function fetchVoteState(): Promise<{ data: VoteState } | Failure> {
  return rpc<VoteState>('community_vote_state');
}

export function castVote(
  playerId: string,
  direction: VoteDirection,
): Promise<{ data: VoteCastResult } | Failure> {
  return rpc<VoteCastResult>('community_vote_cast', { p_player_id: playerId, p_direction: direction });
}

export function raisePercent(r: Pick<VoteResult, 'raise' | 'total'>): number {
  return r.total > 0 ? Math.round((r.raise / r.total) * 100) : 0;
}
