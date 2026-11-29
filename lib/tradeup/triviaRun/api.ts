/**
 * $1B Trivia Run + Daily Engagement — authenticated RPCs (coins/XP only).
 * Never posts bank money.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isPermanentAuthUser } from '@/lib/account/userKind';
import { applyXpAward, setXpCoins, XP_CHANGED_EVENT } from '@/lib/tradeup/xp/storage';
import type { TriviaRunDifficulty } from './config';

const MISSING = new Set(['PGRST202', '42883']);

export interface TriviaRunQuestion {
  question_id: string;
  prompt: string;
  choices: string[];
  expires_at: string;
  step: number;
}

export interface TriviaRunState {
  run_id: string;
  difficulty: TriviaRunDifficulty;
  step: number;
  ladder: number;
  ladder_goal: number;
  continues_used: number;
  continues_max: number;
  continue_coin_cost: number;
  status: 'open' | 'awaiting_continue' | 'completed' | 'failed' | 'abandoned';
  question: TriviaRunQuestion | null;
  reward_coins: number;
  reward_xp: number;
  coins_awarded?: boolean;
  xp_awarded?: number;
}

export type TriviaRunAnswerResult = TriviaRunState & {
  ok: boolean;
  correct?: boolean;
  correct_index?: number;
  awaiting_continue?: boolean;
  completed?: boolean;
  failed?: boolean;
  reason?: string;
  coins_awarded?: number;
  xp_awarded?: number;
  coin_balance?: number;
};

export type TriviaRunContinueResult = TriviaRunState & {
  ok: boolean;
  continued?: boolean;
  reason?: string;
  ad_ready?: boolean;
  message?: string;
  coin_balance?: number;
};

export interface DailyEngagementState {
  utc_today: string;
  streak_day: number;
  login: {
    claimable: boolean;
    next_day: number;
    coins: number;
    xp: number;
    rewards: number[];
  };
  challenges: {
    classic: ChallengeState;
    trivia: ChallengeState;
  };
  daily_trivia: {
    claimable: boolean;
    completed: boolean;
    issued: boolean;
    coins: number;
    xp: number;
  };
}

interface ChallengeState {
  progress: number;
  goal: number;
  claimed: boolean;
  coins: number;
  xp: number;
}

async function permanentUid(): Promise<string | null> {
  try {
    const { data } = await getSupabaseBrowserClient().auth.getSession();
    const user = data.session?.user ?? null;
    if (!user || !isPermanentAuthUser(user)) return null;
    return user.id;
  } catch {
    return null;
  }
}

function applyBalance(bal: number | undefined): void {
  if (typeof bal !== 'number' || !Number.isFinite(bal)) return;
  setXpCoins(Math.max(0, Math.floor(bal)));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(XP_CHANGED_EVENT));
  }
}

function applyXpOnce(ref: string, xp: number): void {
  if (!ref || xp <= 0) return;
  applyXpAward({ runRef: ref, xp, coins: 0 });
}

function asState(raw: unknown): TriviaRunState | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.run_id !== 'string') return null;
  return raw as TriviaRunState;
}

export async function triviaRunBegin(
  difficulty: TriviaRunDifficulty,
): Promise<{ ok: true; state: TriviaRunState } | { ok: false; error: string }> {
  if (!(await permanentUid())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('trivia_run_begin', {
      p_difficulty: difficulty,
    });
    if (error) {
      if (error.code && MISSING.has(error.code)) return { ok: false, error: 'rpc_missing' };
      return { ok: false, error: error.message || 'begin_failed' };
    }
    const state = asState(data);
    if (!state) return { ok: false, error: 'bad_payload' };
    return { ok: true, state };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'begin_failed' };
  }
}

export async function triviaRunAnswer(
  runId: string,
  choiceIndex: number,
): Promise<TriviaRunAnswerResult | { ok: false; error: string }> {
  if (!(await permanentUid())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('trivia_run_answer', {
      p_run_id: runId,
      p_choice_index: choiceIndex,
    });
    if (error) {
      if (error.code && MISSING.has(error.code)) return { ok: false, error: 'rpc_missing' };
      return { ok: false, error: error.message || 'answer_failed' };
    }
    const result = data as TriviaRunAnswerResult;
    if (result?.coin_balance != null) applyBalance(result.coin_balance);
    if (result?.completed && result.xp_awarded) {
      applyXpOnce(`trivia_run_xp:${result.run_id}`, result.xp_awarded);
    }
    return result;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'answer_failed' };
  }
}

export async function triviaRunContinue(
  runId: string,
  method: 'coins' | 'ad',
): Promise<TriviaRunContinueResult | { ok: false; error: string }> {
  if (!(await permanentUid())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('trivia_run_continue', {
      p_run_id: runId,
      p_method: method,
    });
    if (error) {
      if (error.code && MISSING.has(error.code)) return { ok: false, error: 'rpc_missing' };
      return { ok: false, error: error.message || 'continue_failed' };
    }
    const result = data as TriviaRunContinueResult;
    if (result?.coin_balance != null) applyBalance(result.coin_balance);
    return result;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'continue_failed' };
  }
}

export async function triviaRunAbandon(runId: string): Promise<void> {
  if (!(await permanentUid()) || !runId) return;
  try {
    await getSupabaseBrowserClient().rpc('trivia_run_abandon', { p_run_id: runId });
  } catch {
    /* ignore */
  }
}

export async function fetchDailyEngagement(): Promise<DailyEngagementState | null> {
  if (!(await permanentUid())) return null;
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('daily_engagement_state');
    if (error) return null;
    return data as DailyEngagementState;
  } catch {
    return null;
  }
}

export async function claimDailyLogin(): Promise<
  | { ok: true; coins: number; xp: number; day: number; state: DailyEngagementState }
  | { ok: false; error: string }
> {
  if (!(await permanentUid())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('daily_claim_login');
    if (error) return { ok: false, error: error.message || 'claim_failed' };
    const row = data as Record<string, unknown>;
    if (row.coin_balance != null) applyBalance(Number(row.coin_balance));
    if (!row.ok) return { ok: false, error: String(row.reason || 'claim_failed') };
    if (Number(row.xp) > 0) {
      applyXpOnce(`daily_login:${String(row.utc_today)}`, Number(row.xp));
    }
    return {
      ok: true,
      coins: Number(row.coins) || 0,
      xp: Number(row.xp) || 0,
      day: Number(row.day) || 0,
      state: data as DailyEngagementState,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'claim_failed' };
  }
}

export async function claimDailyChallenge(
  kind: 'classic' | 'trivia',
): Promise<{ ok: true; coins: number; xp: number; state: DailyEngagementState } | { ok: false; error: string }> {
  if (!(await permanentUid())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('daily_claim_challenge', {
      p_kind: kind,
    });
    if (error) return { ok: false, error: error.message || 'claim_failed' };
    const row = data as Record<string, unknown>;
    if (row.coin_balance != null) applyBalance(Number(row.coin_balance));
    if (row.ok && Number(row.xp) > 0) {
      applyXpOnce(`daily_challenge:${kind}:${String(row.utc_today)}`, Number(row.xp));
    }
    if (!row.ok) return { ok: false, error: String(row.reason || 'claim_failed') };
    return {
      ok: true,
      coins: Number(row.coins) || 0,
      xp: Number(row.xp) || 0,
      state: data as DailyEngagementState,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'claim_failed' };
  }
}

export async function noteClassicDailyProgress(): Promise<void> {
  if (!(await permanentUid())) return;
  try {
    await getSupabaseBrowserClient().rpc('daily_note_classic_complete');
  } catch {
    /* ignore until migration applied */
  }
}

export async function dailyTriviaIssue(): Promise<{
  challenge_id: string;
  prompt: string;
  choices: string[];
  status: string;
  claimed: boolean;
} | null> {
  if (!(await permanentUid())) return null;
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('daily_trivia_issue');
    if (error) return null;
    return data as {
      challenge_id: string;
      prompt: string;
      choices: string[];
      status: string;
      claimed: boolean;
    };
  } catch {
    return null;
  }
}

export async function dailyTriviaAnswer(
  challengeId: string,
  choiceIndex: number,
): Promise<{
  ok: boolean;
  correct?: boolean;
  coins?: number;
  xp?: number;
  correct_index?: number;
  error?: string;
}> {
  if (!(await permanentUid())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('daily_trivia_answer', {
      p_challenge_id: challengeId,
      p_choice_index: choiceIndex,
    });
    if (error) return { ok: false, error: error.message };
    const row = data as Record<string, unknown>;
    if (row.coin_balance != null) applyBalance(Number(row.coin_balance));
    if (row.correct && Number(row.xp) > 0) {
      applyXpOnce(`daily_trivia:${challengeId}`, Number(row.xp));
    }
    return {
      ok: Boolean(row.ok),
      correct: Boolean(row.correct),
      coins: Number(row.coins) || 0,
      xp: Number(row.xp) || 0,
      correct_index: typeof row.correct_index === 'number' ? row.correct_index : undefined,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'answer_failed' };
  }
}
