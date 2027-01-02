/**
 * $1B Trivia Run + Daily Engagement — authenticated RPCs (coins/XP only).
 * The $1B ladder is a display meter; nothing here touches bank money.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isPermanentAuthUser } from '@/lib/account/userKind';
import {
  applyXpAward,
  deferCoinSync,
  getCoinRevision,
  hasInFlightCoinSpends,
  setXpCoins,
  XP_CHANGED_EVENT,
} from '@/lib/tradeup/xp/storage';
import {
  finishServerCoinSpend,
  isTransportCoinError,
  reserveServerCoinSpend,
} from '@/lib/tradeup/xp/serverSpend';
import type { TriviaRunDifficulty } from './config';

const MISSING = new Set(['PGRST202', '42883', '42P01']);

export type TriviaRunStatus = 'open' | 'awaiting_continue' | 'completed' | 'failed' | 'abandoned';

export interface TriviaRunQuestion {
  question_id: string;
  category: string;
  tier: number;
  prompt: string;
  choices: string[];
  step: number;
  expires_at: string;
  timer_seconds: number;
  seconds_left: number;
}

export interface TriviaRunState {
  run_id: string;
  difficulty: TriviaRunDifficulty;
  step: number;
  ladder: number;
  ladder_goal: number;
  correct_count: number;
  continues_used: number;
  continues_max: number;
  continue_coin_cost: number;
  status: TriviaRunStatus;
  server_now: string;
  question: TriviaRunQuestion | null;
  last_correct_index: number | null;
  reward_coins: number;
  reward_xp: number;
  full_reward_available: boolean;
  reward_kind: 'full' | 'replay' | null;
  coins_paid: number;
  xp_awarded: number;
}

export type TriviaRunAnswerResult = TriviaRunState & {
  ok: boolean;
  correct?: boolean;
  correct_index?: number;
  awaiting_continue?: boolean;
  completed?: boolean;
  failed?: boolean;
  reason?: 'timeout' | 'wrong' | 'not_open' | string;
  coins_awarded?: number;
  bank_awarded?: number;
  bank_balance?: number;
  xp_granted?: number;
  xp_ref?: string;
  coin_balance?: number;
};

export type TriviaRunContinueResult = TriviaRunState & {
  ok: boolean;
  continued?: boolean;
  reason?: 'ad_unavailable' | 'insufficient_coins' | 'no_continues' | 'not_awaiting_continue' | string;
  ad_ready?: boolean;
  coin_balance?: number;
};

export interface TriviaDifficultyOverview {
  reward_coins: number;
  reward_bank?: number;
  reward_xp: number;
  replay_xp: number;
  full_reward_available: boolean;
  clears_today: number;
  best_step: number;
  timer_seconds: number;
}

export interface TriviaRunOverview {
  difficulties: Record<TriviaRunDifficulty, TriviaDifficultyOverview>;
  runs_today: number;
  daily_start_cap: number;
  continues_max: number;
  continue_coin_cost: number;
  coin_balance: number;
  active_run: TriviaRunState | null;
  resets_at: string;
  server_now: string;
}

export type DailyChallengeKind = 'classic' | 'trivia_clear' | 'trivia_correct';

export interface DailyChallengeState {
  kind: DailyChallengeKind;
  goal: number;
  progress: number;
  claimed: boolean;
  coins: number;
  xp: number;
}

export type DailyTriviaStatus = 'unissued' | 'open' | 'correct' | 'incorrect' | 'expired';

export interface DailyEngagementState {
  utc_today: string;
  server_now: string;
  resets_at: string;
  streak_day: number;
  login: {
    claimable: boolean;
    next_day: number;
    coins: number;
    xp: number;
    rewards_coins: number[];
    rewards_xp: number[];
    login_total: number;
  };
  challenges: DailyChallengeState[];
  daily_trivia: {
    status: DailyTriviaStatus;
    coins: number;
    xp: number;
    seconds: number;
  };
}

export interface DailyTriviaQuestion {
  question_date: string;
  category: string;
  prompt: string;
  choices: string[];
  status: DailyTriviaStatus;
  seconds_left: number;
  choice_index: number | null;
  correct_index: number | null;
  coins: number;
  xp: number;
}

export interface DailyTriviaAnswerResult {
  ok: boolean;
  correct: boolean;
  status: DailyTriviaStatus;
  reason?: string;
  correct_index?: number;
  coins: number;
  xp: number;
  error?: string;
}

type Failure = { ok: false; error: string };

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

function errorCode(error: { code?: string; message?: string } | null): string {
  if (!error) return 'request_failed';
  if (error.code && MISSING.has(error.code)) return 'rpc_missing';
  const msg = (error.message || '').trim();
  return msg || 'request_failed';
}

function applyBalance(bal: unknown, source?: unknown): void {
  const n = typeof bal === 'number' ? bal : Number(bal);
  if (!Number.isFinite(n)) return;
  const revision =
    source && typeof source === 'object' ? responseRevisions.get(source) : undefined;
  if (hasInFlightCoinSpends()) {
    deferCoinSync();
    return;
  }
  if (revision !== undefined && revision !== getCoinRevision()) {
    void import('@/lib/tradeup/xp/cloudCoins')
      .then((m) => m.syncCloudCoinsIntoLocal())
      .catch(() => {});
    return;
  }
  setXpCoins(Math.max(0, Math.floor(n)));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(XP_CHANGED_EVENT));
  }
}

/** Server ledger grants each ref once; the client mirrors with the same ref. */
function applyServerXp(ref: unknown, xp: unknown): void {
  const r = typeof ref === 'string' ? ref : '';
  const n = Math.floor(Number(xp) || 0);
  if (!r || n <= 0) return;
  void import('@/lib/tradeup/xp/award')
    .then(({ syncServerXpGrant }) => {
      if (syncServerXpGrant(r, n) && typeof window !== 'undefined') {
        window.dispatchEvent(new Event(XP_CHANGED_EVENT));
      }
    })
    .catch(() => {
      if (applyXpAward({ runRef: r, xp: n, coins: 0 }) && typeof window !== 'undefined') {
        window.dispatchEvent(new Event(XP_CHANGED_EVENT));
      }
    });
}

function isRunState(raw: unknown): raw is TriviaRunState {
  return Boolean(raw && typeof raw === 'object' && typeof (raw as { run_id?: unknown }).run_id === 'string');
}

const responseRevisions = new WeakMap<object, number>();

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<{ data: T } | Failure> {
  const revision = getCoinRevision();
  if (!(await permanentUid())) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc(fn, args);
    if (error) return { ok: false, error: errorCode(error) };
    if (data && typeof data === 'object') responseRevisions.set(data, revision);
    return { data: data as T };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'request_failed' };
  }
}

// ── Trivia Run ───────────────────────────────────────────────────────────────

export async function fetchTriviaRunOverview(): Promise<{ ok: true; overview: TriviaRunOverview } | Failure> {
  const res = await rpc<TriviaRunOverview>('trivia_run_overview');
  if ('ok' in res) return res;
  if (!res.data || typeof res.data !== 'object') return { ok: false, error: 'bad_payload' };
  applyBalance(res.data.coin_balance, res.data);
  return { ok: true, overview: res.data };
}

export async function triviaRunBegin(
  difficulty: TriviaRunDifficulty,
): Promise<{ ok: true; state: TriviaRunState } | Failure> {
  const res = await rpc<unknown>('trivia_run_begin', { p_difficulty: difficulty });
  if ('ok' in res) return res;
  if (!isRunState(res.data)) return { ok: false, error: 'bad_payload' };
  return { ok: true, state: res.data };
}

/** Pass -1 when the local clock ran out. */
export async function triviaRunAnswer(
  runId: string,
  choiceIndex: number,
): Promise<TriviaRunAnswerResult | Failure> {
  const res = await rpc<TriviaRunAnswerResult>('trivia_run_answer', {
    p_run_id: runId,
    p_choice_index: choiceIndex,
  });
  if ('ok' in res) return res;
  const result = res.data;
  if (!isRunState(result)) return { ok: false, error: 'bad_payload' };
  if (result.coin_balance != null) applyBalance(result.coin_balance, result);
  if (result.completed) applyServerXp(result.xp_ref, result.xp_granted);
  if (result.completed && (Number(result.bank_awarded) || 0) > 0 && typeof window !== 'undefined') {
    void import('@/lib/tradeup/bank').then(({ BANK_CHANGED_EVENT }) => {
      window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
    });
  }
  return result;
}

export async function triviaRunContinue(
  runId: string,
  method: 'coins' | 'ad',
  cost = 0,
): Promise<TriviaRunContinueResult | Failure> {
  const spend =
    method === 'coins' && cost > 0
      ? reserveServerCoinSpend(cost, `trivia_run_continue:${runId}`)
      : null;
  let res: Awaited<ReturnType<typeof rpc<TriviaRunContinueResult>>>;
  try {
    res = await rpc<TriviaRunContinueResult>('trivia_run_continue', {
      p_run_id: runId,
      p_method: method,
    });
  } catch (err) {
    if (spend) finishServerCoinSpend(spend, { status: 'unknown' });
    throw err;
  }
  if ('ok' in res) {
    if (spend) {
      finishServerCoinSpend(spend, {
        status: isTransportCoinError(res.error) ? 'unknown' : 'failed',
      });
    }
    return res;
  }
  const result = res.data;
  if (!isRunState(result)) {
    if (spend) finishServerCoinSpend(spend, { status: 'unknown' });
    return { ok: false, error: 'bad_payload' };
  }
  if (spend) {
    const balance = result.coin_balance != null ? Number(result.coin_balance) : undefined;
    finishServerCoinSpend(spend, {
      status: result.ok === false ? 'failed' : 'charged',
      balance,
    });
  } else if (result.coin_balance != null) {
    applyBalance(result.coin_balance, result);
  }
  return result;
}

export async function triviaRunAbandon(runId: string): Promise<void> {
  if (!runId) return;
  await rpc('trivia_run_abandon', { p_run_id: runId });
}

// ── Daily engagement ─────────────────────────────────────────────────────────

/** Home + clipboard listen for this after Classic / Trivia progress. */
export const DAILY_STATE_EVENT = 'oneb:daily-state';

function broadcastDailyState(state: DailyEngagementState | null) {
  if (typeof window === 'undefined' || !state) return;
  window.dispatchEvent(new CustomEvent(DAILY_STATE_EVENT, { detail: state }));
}

export async function fetchDailyEngagement(): Promise<DailyEngagementState | null> {
  const uid = await permanentUid();
  if (!uid) {
    const { guestDailyState } = await import('./guestDaily');
    return guestDailyState();
  }
  const res = await rpc<DailyEngagementState>('daily_engagement_state');
  if ('ok' in res) {
    // Permanent session but RPC unavailable — never fall back to guest mint.
    return null;
  }
  return res.data && Array.isArray(res.data.challenges) ? res.data : null;
}

/** Pull daily state (server for permanent, local for guest) and notify Home / clipboard. */
export async function refreshAndBroadcastDailyEngagement(): Promise<DailyEngagementState | null> {
  const next = await fetchDailyEngagement();
  broadcastDailyState(next);
  return next;
}

export async function claimDailyLogin(): Promise<
  | { ok: true; coins: number; xp: number; day: number; state: DailyEngagementState }
  | (Failure & { state?: DailyEngagementState })
> {
  const uid = await permanentUid();
  if (!uid) {
    const { guestClaimLogin } = await import('./guestDaily');
    return guestClaimLogin();
  }
  const res = await rpc<Record<string, unknown>>('daily_claim_login');
  if ('ok' in res) return res;
  const row = res.data ?? {};
  const state = row.state as DailyEngagementState | undefined;
  if (row.coin_balance != null) applyBalance(row.coin_balance, row);
  if (!row.ok) return { ok: false, error: String(row.reason || 'claim_failed'), state };
  applyServerXp(row.xp_ref, row.xp_granted);
  // Server returned ok but minted 0 coins (ledger reject) — treat as failure so UI retries cleanly.
  if ((Number(row.coins) || 0) <= 0 && (Number(row.xp_granted) || 0) <= 0) {
    return { ok: false, error: 'claim_failed', state };
  }
  return {
    ok: true,
    coins: Number(row.coins) || 0,
    xp: Number(row.xp_granted) || 0,
    day: Number(row.day) || 0,
    state: state as DailyEngagementState,
  };
}

/**
 * Pays challenge rewards only after every play is cleared.
 * Guest awards a single bundle; permanent claims each server row only once the set is complete.
 */
export async function claimDailyChallenge(
  kind: DailyChallengeKind,
): Promise<
  | { ok: true; coins: number; xp: number; state: DailyEngagementState }
  | (Failure & { state?: DailyEngagementState })
> {
  const uid = await permanentUid();
  if (!uid) {
    const { guestClaimChallenge } = await import('./guestDaily');
    return guestClaimChallenge(kind);
  }

  const current = await fetchDailyEngagement();
  if (!current?.challenges?.length) return { ok: false, error: 'claim_failed' };
  const allClear = current.challenges.every((c) => c.progress >= c.goal);
  if (!allClear) return { ok: false, error: 'incomplete', state: current };
  const pending = current.challenges.filter((c) => !c.claimed);
  if (!pending.length) return { ok: false, error: 'already_claimed', state: current };

  let coins = 0;
  let xp = 0;
  let state: DailyEngagementState = current;
  for (const challenge of pending) {
    const res = await rpc<Record<string, unknown>>('daily_claim_challenge', {
      p_kind: challenge.kind,
    });
    if ('ok' in res) return { ...res, state };
    const row = res.data ?? {};
    if (row.state && Array.isArray((row.state as DailyEngagementState).challenges)) {
      state = row.state as DailyEngagementState;
    }
    if (row.coin_balance != null) applyBalance(row.coin_balance, row);
    if (!row.ok) {
      return { ok: false, error: String(row.reason || 'claim_failed'), state };
    }
    applyServerXp(row.xp_ref, row.xp_granted);
    coins += Number(row.coins) || 0;
    xp += Number(row.xp_granted) || 0;
  }
  if (coins <= 0 && xp <= 0) return { ok: false, error: 'claim_failed', state };
  return { ok: true, coins, xp, state };
}

/**
 * After a verified Classic submit: bump guest local progress or refresh server state.
 */
export async function noteClassicDailyProgress(): Promise<void> {
  const uid = await permanentUid();
  if (!uid) {
    const { guestNoteClassicComplete } = await import('./guestDaily');
    broadcastDailyState(guestNoteClassicComplete());
    return;
  }
  await refreshAndBroadcastDailyEngagement();
}

/** Guest Trivia Run progress toward clipboard challenges (no-op for permanent — server tracks). */
export async function noteGuestTriviaDailyProgress(opts: {
  clears?: number;
  correct?: number;
}): Promise<void> {
  if (await permanentUid()) return;
  const { guestNoteTriviaProgress } = await import('./guestDaily');
  broadcastDailyState(guestNoteTriviaProgress(opts));
}

/** Starts today's single timed attempt (or returns the existing one). */
export async function dailyTriviaIssue(): Promise<{ ok: true; question: DailyTriviaQuestion } | Failure> {
  const res = await rpc<DailyTriviaQuestion>('daily_trivia_issue');
  if ('ok' in res) return res;
  if (!res.data || !Array.isArray(res.data.choices)) return { ok: false, error: 'bad_payload' };
  return { ok: true, question: res.data };
}

/** Pass -1 when the local clock ran out. */
export async function dailyTriviaAnswer(choiceIndex: number): Promise<DailyTriviaAnswerResult> {
  const res = await rpc<Record<string, unknown>>('daily_trivia_answer', { p_choice_index: choiceIndex });
  if ('ok' in res) {
    return { ok: false, correct: false, status: 'open', coins: 0, xp: 0, error: res.error };
  }
  const row = res.data ?? {};
  if (row.coin_balance != null) applyBalance(row.coin_balance, row);
  if (row.correct) applyServerXp(row.xp_ref, row.xp_granted);
  return {
    ok: Boolean(row.ok),
    correct: Boolean(row.correct),
    status: (row.status as DailyTriviaStatus) || 'incorrect',
    reason: typeof row.reason === 'string' ? row.reason : undefined,
    correct_index: typeof row.correct_index === 'number' ? row.correct_index : undefined,
    coins: Number(row.coins) || 0,
    xp: Number(row.xp_granted) || 0,
  };
}
