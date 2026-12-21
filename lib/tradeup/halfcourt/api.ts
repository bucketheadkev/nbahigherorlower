import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { announceOptimisticBankCreditForRun } from '@/lib/tradeup/bank';
import {
  HALFCOURT_DEFAULT_DIFFICULTY,
  HALFCOURT_PRIZE_LADDER_USD,
  HALFCOURT_SECOND_CHANCE_COINS_DEFAULT,
} from './config';

export type HalfCourtAttemptKind = 'free' | 'coin' | 'ad';

export type HalfCourtSession = {
  id: string;
  attemptKind: HalfCourtAttemptKind;
  issuedAt: string;
  expiresAt: string;
  armedAt: string | null;
  armed: boolean;
  chargeMs: number;
  periodMs: number;
  targetHalfWidth: number;
  phaseRad: number;
  prizeAmount: number;
  seed: number;
};

export type HalfCourtState = {
  ok: boolean;
  pacificDay: string;
  serverNow: string;
  resetsAt: string;
  participationStreak: number;
  displayStreak: number;
  nextPrize: number;
  prizeLadder: number[];
  freeAttemptRemaining: boolean;
  /** Paid retries still available today (0–HALFCOURT_PAID_RETRIES_MAX). */
  secondChanceRemaining: number;
  secondChanceCoins: number;
  adSecondChanceAvailable: boolean;
  madeToday: boolean;
  lastResult: 'make' | 'miss' | null;
  lastPrizeAwarded: number;
  difficulty: {
    chargeMs: number;
    periodMs: number;
    targetHalfWidth: number;
    sessionTtlSec: number;
    armEarlySlackMs: number;
    armLateSlackMs: number;
    minHoldMs: number;
  };
  openSession: HalfCourtSession | null;
  error?: string;
};

export type HalfCourtResolveResult = {
  ok: boolean;
  duplicate?: boolean;
  make?: boolean;
  result?: 'make' | 'miss';
  holdMs?: number;
  prizeAmount?: number;
  prizeAwarded?: number;
  participationStreak?: number;
  state?: HalfCourtState;
  error?: string;
  /** Server elapsed since arm (timing_mismatch responses only). */
  elapsedMs?: number;
  skewMs?: number;
  /** Client hold at release, measured from press (meter origin). */
  clientHoldMs?: number;
  /**
   * True when the server had to evaluate the shot later than the release
   * (release before arm confirmed, or a retry after a lost request).
   */
  late?: boolean;
  /** Armed session meter parameters the server evaluated against. */
  meter?: { chargeMs: number; periodMs: number; targetHalfWidth: number; phaseRad: number };
};

function asNum(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function parseSession(raw: unknown): HalfCourtSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'string') return null;
  const armedAt = o.armed_at == null || o.armed_at === '' ? null : String(o.armed_at);
  return {
    id: o.id,
    attemptKind: (o.attempt_kind as HalfCourtAttemptKind) || 'free',
    issuedAt: String(o.issued_at ?? ''),
    expiresAt: String(o.expires_at ?? ''),
    armedAt,
    armed: Boolean(o.armed) || armedAt != null,
    chargeMs: asNum(o.charge_ms, HALFCOURT_DEFAULT_DIFFICULTY.chargeMs),
    periodMs: asNum(o.period_ms, HALFCOURT_DEFAULT_DIFFICULTY.periodMs),
    targetHalfWidth: asNum(o.target_half_width, HALFCOURT_DEFAULT_DIFFICULTY.targetHalfWidth),
    phaseRad: asNum(o.phase_rad, 0),
    prizeAmount: asNum(o.prize_amount, 0),
    seed: asNum(o.seed, 0),
  };
}

export function parseHalfCourtState(raw: unknown): HalfCourtState | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.ok === false) {
    return {
      ok: false,
      error: typeof o.error === 'string' ? o.error : 'error',
      pacificDay: '',
      serverNow: '',
      resetsAt: '',
      participationStreak: 0,
      displayStreak: 0,
      nextPrize: HALFCOURT_PRIZE_LADDER_USD[0],
      prizeLadder: [...HALFCOURT_PRIZE_LADDER_USD],
      freeAttemptRemaining: false,
      secondChanceRemaining: 0,
      secondChanceCoins: HALFCOURT_SECOND_CHANCE_COINS_DEFAULT,
      adSecondChanceAvailable: false,
      madeToday: false,
      lastResult: null,
      lastPrizeAwarded: 0,
      difficulty: {
        ...HALFCOURT_DEFAULT_DIFFICULTY,
        armEarlySlackMs: 200,
        armLateSlackMs: 600,
        minHoldMs: 40,
      },
      openSession: null,
    };
  }
  const ladder = Array.isArray(o.prize_ladder)
    ? o.prize_ladder.map((x) => asNum(x)).filter((n) => n > 0)
    : [...HALFCOURT_PRIZE_LADDER_USD];
  const diff = (o.difficulty && typeof o.difficulty === 'object'
    ? (o.difficulty as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const last = o.last_result;
  return {
    ok: true,
    pacificDay: String(o.pacific_day ?? ''),
    serverNow: String(o.server_now ?? ''),
    resetsAt: String(o.resets_at ?? ''),
    participationStreak: asNum(o.participation_streak),
    displayStreak: asNum(o.display_streak, asNum(o.participation_streak)),
    nextPrize: asNum(o.next_prize, HALFCOURT_PRIZE_LADDER_USD[0]),
    prizeLadder: ladder.length ? ladder : [...HALFCOURT_PRIZE_LADDER_USD],
    freeAttemptRemaining: Boolean(o.free_attempt_remaining),
    secondChanceRemaining: (() => {
      const raw = o.second_chance_remaining;
      if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.floor(raw));
      return raw ? 1 : 0;
    })(),
    secondChanceCoins: asNum(o.second_chance_coins, HALFCOURT_SECOND_CHANCE_COINS_DEFAULT),
    adSecondChanceAvailable: Boolean(o.ad_second_chance_available),
    madeToday: Boolean(o.made_today),
    lastResult: last === 'make' || last === 'miss' ? last : null,
    lastPrizeAwarded: asNum(o.last_prize_awarded),
    difficulty: {
      chargeMs: asNum(diff.charge_ms, HALFCOURT_DEFAULT_DIFFICULTY.chargeMs),
      periodMs: asNum(diff.period_ms, HALFCOURT_DEFAULT_DIFFICULTY.periodMs),
      targetHalfWidth: asNum(diff.target_half_width, HALFCOURT_DEFAULT_DIFFICULTY.targetHalfWidth),
      sessionTtlSec: asNum(diff.session_ttl_sec, HALFCOURT_DEFAULT_DIFFICULTY.sessionTtlSec),
      armEarlySlackMs: asNum(diff.arm_early_slack_ms, 200),
      armLateSlackMs: asNum(diff.arm_late_slack_ms, 600),
      minHoldMs: asNum(diff.min_hold_ms, 40),
    },
    openSession: parseSession(o.open_session),
  };
}

export async function fetchHalfCourtState(): Promise<HalfCourtState | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('halfcourt_state');
  if (error) {
    console.warn('[halfcourt] state', error.message);
    return null;
  }
  return parseHalfCourtState(data);
}

export async function beginHalfCourtAttempt(
  kind: HalfCourtAttemptKind = 'free',
): Promise<{ ok: boolean; session?: HalfCourtSession; state?: HalfCourtState; error?: string; reused?: boolean }> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  const { data, error } = await supabase.rpc('halfcourt_begin_attempt', { p_kind: kind });
  if (error) return { ok: false, error: error.message };
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (o.ok === false) {
    return {
      ok: false,
      error: typeof o.error === 'string' ? o.error : 'begin_failed',
      state: parseHalfCourtState(o.state) ?? undefined,
    };
  }
  return {
    ok: true,
    reused: Boolean(o.reused),
    session: parseSession(o.session) ?? undefined,
    state: parseHalfCourtState(o.state) ?? undefined,
  };
}

export async function armHalfCourtAttempt(
  sessionId: string,
): Promise<{
  ok: boolean;
  session?: HalfCourtSession;
  state?: HalfCourtState;
  armedAt?: string;
  serverNow?: string;
  error?: string;
}> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  const { data, error } = await supabase.rpc('halfcourt_arm_attempt', { p_session_id: sessionId });
  if (error) return { ok: false, error: error.message };
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (o.ok === false) {
    return {
      ok: false,
      error: typeof o.error === 'string' ? o.error : 'arm_failed',
      state: parseHalfCourtState(o.state) ?? undefined,
    };
  }
  return {
    ok: true,
    armedAt: o.armed_at != null ? String(o.armed_at) : undefined,
    serverNow: o.server_now != null ? String(o.server_now) : undefined,
    session: parseSession(o.session) ?? undefined,
    state: parseHalfCourtState(o.state) ?? undefined,
  };
}

export async function resolveHalfCourtAttempt(
  sessionId: string,
  holdMs: number,
): Promise<HalfCourtResolveResult> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  const { data, error } = await supabase.rpc('halfcourt_resolve_attempt', {
    p_session_id: sessionId,
    p_hold_ms: Math.round(holdMs),
  });
  if (error) return { ok: false, error: error.message };
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (o.ok === false) {
    return {
      ok: false,
      error: typeof o.error === 'string' ? o.error : 'resolve_failed',
      elapsedMs: o.elapsed_ms == null ? undefined : asNum(o.elapsed_ms),
      skewMs: o.skew_ms == null ? undefined : asNum(o.skew_ms),
      late: o.retryable === true || o.disarmed === true ? true : undefined,
      state: parseHalfCourtState(o.state) ?? undefined,
    };
  }
  const prizeAwarded = asNum(o.prize_awarded);
  const state = parseHalfCourtState(o.state) ?? undefined;
  if (prizeAwarded > 0) {
    announceOptimisticBankCreditForRun(`halfcourt:${sessionId}`, prizeAwarded, {
      source: 'other',
      verifiedAmount: prizeAwarded,
      settledAmount: prizeAwarded,
      submitOutcome: 'ok',
    });
  }
  return {
    ok: true,
    duplicate: Boolean(o.duplicate),
    make: Boolean(o.make),
    result: o.result === 'make' || o.result === 'miss' ? o.result : undefined,
    holdMs: asNum(o.hold_ms, holdMs),
    elapsedMs: o.elapsed_ms == null ? undefined : asNum(o.elapsed_ms),
    skewMs: o.skew_ms == null ? undefined : asNum(o.skew_ms),
    prizeAmount: asNum(o.prize_amount),
    prizeAwarded,
    participationStreak: asNum(o.participation_streak),
    state,
  };
}

const SESSION_STORE_KEY = 'halfcourt:open_session_v1';

export function persistHalfCourtSession(session: HalfCourtSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.sessionStorage.removeItem(SESSION_STORE_KEY);
      return;
    }
    window.sessionStorage.setItem(SESSION_STORE_KEY, JSON.stringify({ id: session.id, at: Date.now() }));
  } catch {
    /* ignore quota */
  }
}

export function readPersistedHalfCourtSessionId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { id?: string };
    return typeof o.id === 'string' ? o.id : null;
  } catch {
    return null;
  }
}
