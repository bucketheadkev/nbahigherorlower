/**
 * Private 1v1 Bank rewards — server-authoritative $5M win credits (max 3/day Pacific).
 * Client never invents amounts; only reads get_h2h_bank_reward / get_my_h2h_bank_daily.
 */
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { announceOptimisticBankCreditForRun } from '@/lib/tradeup/bank';

export const H2H_BANK_WIN_AMOUNT = 5_000_000;
export const H2H_BANK_DAILY_MAX_WINS = 3;

export type H2HBankRewardMode = 'classic' | 'trivia';

export type H2HBankRewardStatus = {
  ok: boolean;
  awarded: boolean;
  amount: number;
  dailyUsed: number;
  dailyMax: number;
  dailyRemaining: number;
  dailyExhausted: boolean;
  pacificDay?: string;
  sourceRef?: string;
  error?: string;
};

function asInt(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function parseStatus(raw: unknown): H2HBankRewardStatus {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const awarded = Boolean(o.awarded);
  const dailyUsed = asInt(o.daily_used);
  const dailyMax = asInt(o.daily_max, H2H_BANK_DAILY_MAX_WINS);
  const dailyRemaining = asInt(o.daily_remaining, Math.max(0, dailyMax - dailyUsed));
  return {
    ok: o.ok !== false && !o.error,
    awarded,
    amount: awarded ? asInt(o.amount, H2H_BANK_WIN_AMOUNT) : 0,
    dailyUsed,
    dailyMax,
    dailyRemaining,
    dailyExhausted: Boolean(o.daily_exhausted) || dailyRemaining <= 0,
    pacificDay: typeof o.pacific_day === 'string' ? o.pacific_day : undefined,
    sourceRef: typeof o.source_ref === 'string' ? o.source_ref : undefined,
    error: typeof o.error === 'string' ? o.error : undefined,
  };
}

/** Status for a finished match (server already attempted award on settle). */
export async function fetchH2HBankReward(
  mode: H2HBankRewardMode,
  roomId: string,
  matchSeq: number,
): Promise<H2HBankRewardStatus | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_h2h_bank_reward', {
    p_mode: mode,
    p_room_id: roomId,
    p_match_seq: matchSeq,
  });
  if (error) {
    console.warn('[h2h-bank] get_h2h_bank_reward', error.message);
    return null;
  }
  return parseStatus(data);
}

export async function fetchMyH2HBankDaily(): Promise<H2HBankRewardStatus | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_my_h2h_bank_daily');
  if (error) {
    console.warn('[h2h-bank] get_my_h2h_bank_daily', error.message);
    return null;
  }
  return parseStatus(data);
}

/**
 * After a finished private match: poll reward status, floor Home Bank if paid.
 * Retries briefly — settle trigger can land a moment after the client sees finished.
 */
export async function loadH2HBankRewardAfterFinish(
  mode: H2HBankRewardMode,
  roomId: string,
  matchSeq: number,
  opts?: { announceFloor?: boolean },
): Promise<H2HBankRewardStatus | null> {
  const announce = opts?.announceFloor !== false;
  let last: H2HBankRewardStatus | null = null;
  for (let i = 0; i < 6; i++) {
    last = await fetchH2HBankReward(mode, roomId, matchSeq);
    if (last?.ok && (last.awarded || last.dailyExhausted || i >= 2)) break;
    await new Promise((r) => setTimeout(r, 180 + i * 120));
  }
  if (announce && last?.awarded && last.amount > 0) {
    const ref = last.sourceRef || `h2h_bank:${mode}:${roomId}:m${matchSeq}`;
    // Once per match ref — remount / poll retries must not raise the Home floor twice.
    announceOptimisticBankCreditForRun(ref, last.amount, {
      source: 'other',
      verifiedAmount: last.amount,
      settledAmount: last.amount,
      submitOutcome: 'ok',
    });
  }
  return last;
}

/** Chip copy for results: "+$5M BANK · 1/3" or exhausted note. */
export function formatH2HBankRewardLine(
  status: H2HBankRewardStatus | null | undefined,
  outcome: 'win' | 'loss' | 'tie',
  forfeit: boolean,
): string | null {
  if (!status?.ok) return null;
  const progress = `${status.dailyUsed}/${status.dailyMax}`;
  if (status.awarded && status.amount > 0) {
    return `+$5M BANK · ${progress}`;
  }
  if (outcome === 'win' && !forfeit && status.dailyExhausted) {
    return `Daily Bank rewards used · ${progress}`;
  }
  if (outcome === 'win' && !forfeit && status.dailyRemaining >= 0) {
    return `Bank rewards ${progress}`;
  }
  return null;
}
