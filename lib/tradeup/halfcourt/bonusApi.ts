/**
 * Classic post-win Half-Court bonus shot RPCs.
 * Server owns difficulty, timing, overlap scoring, and Bank payout.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { announceOptimisticBankCreditForRun } from '@/lib/tradeup/bank';
import {
  CLASSIC_BONUS_DIFFICULTIES,
  CLASSIC_BONUS_RETRY_COINS_DEFAULT,
  classicBonusChargeMs,
  classicBonusPrize,
  HALFCOURT_DEFAULT_DIFFICULTY,
  type ClassicBonusDifficulty,
} from './config';
import type { HalfCourtResolveResult, HalfCourtSession } from './api';

export type ClassicBonusShotState = {
  ok: boolean;
  eligible?: boolean;
  skipped?: boolean;
  resolved?: boolean;
  difficulty?: ClassicBonusDifficulty;
  rolloverAmount?: number;
  verifiedValue?: number;
  prizeAmount?: number;
  prizeAwarded?: number;
  result?: 'make' | 'miss' | null;
  sessionId?: string;
  session?: HalfCourtSession | null;
  error?: string;
  retryable?: boolean;
  disarmed?: boolean;
  /** Miss resolved — player may buy another attempt. */
  retryAvailable?: boolean;
  retryCoins?: number;
  paidRetries?: number;
  charged?: boolean;
  reused?: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asNum(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function asDiff(v: unknown): ClassicBonusDifficulty {
  const d = String(v ?? 'easy');
  return d === 'medium' || d === 'hard' ? d : 'easy';
}

function parseSession(raw: unknown, difficulty: ClassicBonusDifficulty): HalfCourtSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id : '';
  if (!id) return null;
  return {
    id,
    attemptKind: 'free',
    issuedAt: String(o.issued_at ?? new Date().toISOString()),
    expiresAt: String(o.expires_at ?? new Date(Date.now() + 180_000).toISOString()),
    armedAt: o.armed_at == null ? null : String(o.armed_at),
    armed: o.armed === true || o.armed_at != null,
    chargeMs: asNum(o.charge_ms, classicBonusChargeMs(difficulty)),
    periodMs: asNum(o.period_ms, HALFCOURT_DEFAULT_DIFFICULTY.periodMs),
    targetHalfWidth: asNum(o.target_half_width, HALFCOURT_DEFAULT_DIFFICULTY.targetHalfWidth),
    phaseRad: asNum(o.phase_rad),
    prizeAmount: asNum(o.prize_amount, classicBonusPrize(difficulty)),
    seed: asNum(o.seed),
  };
}

export function parseClassicBonusState(data: unknown): ClassicBonusShotState {
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const difficulty = asDiff(o.difficulty);
  const result = o.result === 'make' || o.result === 'miss' ? o.result : null;
  const resolved = o.resolved === true;
  return {
    ok: o.ok === true,
    eligible: o.eligible === true,
    skipped: o.skipped === true,
    resolved,
    difficulty,
    rolloverAmount: asNum(o.rollover_amount),
    verifiedValue: asNum(o.verified_value),
    prizeAmount: asNum(o.prize_amount, CLASSIC_BONUS_DIFFICULTIES[difficulty].prize),
    prizeAwarded: asNum(o.prize_awarded),
    result,
    sessionId: typeof o.session_id === 'string' ? o.session_id : undefined,
    session: parseSession(o.session, difficulty),
    error: typeof o.error === 'string' ? o.error : undefined,
    retryable: o.retryable === true,
    disarmed: o.disarmed === true,
    retryAvailable: o.retry_available === true || (resolved && result === 'miss'),
    retryCoins: asNum(o.retry_coins, CLASSIC_BONUS_RETRY_COINS_DEFAULT),
    paidRetries: asNum(o.paid_retries),
    charged: o.charged === true,
    reused: o.reused === true,
  };
}

export async function fetchClassicBonusShotState(sessionId: string): Promise<ClassicBonusShotState> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  if (!UUID_RE.test(sessionId)) return { ok: false, error: 'bad_session' };
  const { data, error } = await supabase.rpc('classic_bonus_shot_state', { p_session_id: sessionId });
  if (error) return { ok: false, error: error.message };
  return parseClassicBonusState(data);
}

export async function beginClassicBonusShot(
  sessionId: string,
  difficulty: ClassicBonusDifficulty,
): Promise<ClassicBonusShotState> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  const { data, error } = await supabase.rpc('classic_bonus_shot_begin', {
    p_session_id: sessionId,
    p_difficulty: difficulty,
  });
  if (error) return { ok: false, error: error.message };
  return parseClassicBonusState(data);
}

export async function armClassicBonusShot(shotId: string, trackWidthPx: number): Promise<ClassicBonusShotState> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  const { data, error } = await supabase.rpc('classic_bonus_shot_arm', {
    p_shot_id: shotId,
    p_track_width_px: Math.round(trackWidthPx),
  });
  if (error) return { ok: false, error: error.message };
  return parseClassicBonusState(data);
}

export async function resolveClassicBonusShot(
  shotId: string,
  holdMs: number,
  trackWidthPx: number,
): Promise<HalfCourtResolveResult & ClassicBonusShotState> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  const { data, error } = await supabase.rpc('classic_bonus_shot_resolve', {
    p_shot_id: shotId,
    p_hold_ms: Math.round(holdMs),
    p_track_width_px: Math.round(trackWidthPx),
  });
  if (error) return { ok: false, error: error.message };
  const parsed = parseClassicBonusState(data);
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const prizeAwarded = asNum(o.prize_awarded);
  const ledgerRef = parsed.sessionId || shotId;
  if (parsed.ok && prizeAwarded > 0) {
    announceOptimisticBankCreditForRun(`classic_shot:${ledgerRef}`, prizeAwarded, {
      source: 'classic_shot_bonus',
      verifiedAmount: prizeAwarded,
      settledAmount: prizeAwarded,
      submitOutcome: 'ok',
    });
  }
  return {
    ...parsed,
    make: o.make === true,
    holdMs: asNum(o.hold_ms, holdMs),
    prizeAmount: asNum(o.prize_amount, parsed.prizeAmount),
    prizeAwarded,
    elapsedMs: o.elapsed_ms == null ? undefined : asNum(o.elapsed_ms),
    skewMs: o.skew_ms == null ? undefined : asNum(o.skew_ms),
    late: o.retryable === true || o.disarmed === true ? true : undefined,
    duplicate: o.duplicate === true,
    retryable: o.retryable === true,
    disarmed: o.disarmed === true,
    result: o.result === 'make' || o.result === 'miss' ? o.result : parsed.result ?? undefined,
    meter: parsed.session
      ? {
          chargeMs: parsed.session.chargeMs,
          periodMs: parsed.session.periodMs,
          targetHalfWidth: parsed.session.targetHalfWidth,
          phaseRad: parsed.session.phaseRad,
        }
      : undefined,
  };
}

export async function skipClassicBonusShot(sessionId: string): Promise<ClassicBonusShotState> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  const { data, error } = await supabase.rpc('classic_bonus_shot_skip', { p_session_id: sessionId });
  if (error) return { ok: false, error: error.message };
  return parseClassicBonusState(data);
}

/** Pay 100 coins to reset a missed Classic bonus shot (same prize / difficulty). */
export async function retryClassicBonusShot(sessionId: string): Promise<ClassicBonusShotState> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { ok: false, error: 'no_client' };
  if (!UUID_RE.test(sessionId)) return { ok: false, error: 'bad_session' };
  const { data, error } = await supabase.rpc('classic_bonus_shot_retry', { p_session_id: sessionId });
  if (error) return { ok: false, error: error.message };
  return parseClassicBonusState(data);
}
