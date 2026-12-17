/**
 * Client-side estimate of collectible passive income between server settles.
 * Display-only — collect always uses server timestamps via RPC.
 * Rates are daily internally; the Franchise UI shows only the collectible amount.
 */

import type { TycoonSnapshot } from '@/lib/account/tycoonCloud';
import { TYCOON_MS_PER_DAY, TYCOON_PASSIVE_CAP_HOURS } from '@/lib/tradeup/tycoon/config';

const MS_PER_HOUR = 3_600_000;

export interface LiveEarningsView {
  collectible: number;
  capRemainingMs: number;
  capped: boolean;
  dailyIncome: number;
  passiveEnabled: boolean;
}

export function estimateLiveTycoonEarnings(
  state: TycoonSnapshot | null,
  nowMs: number = Date.now(),
): LiveEarningsView {
  if (!state?.owned || !state.earnings) {
    return {
      collectible: 0,
      capRemainingMs: 0,
      capped: false,
      dailyIncome: 0,
      passiveEnabled: Boolean(state?.settings.passiveEnabled),
    };
  }

  const passiveEnabled = state.settings.passiveEnabled && state.earnings.passiveEnabled;
  const daily = Math.max(0, state.owned.passivePerDay || state.earnings.dailyIncome || 0);
  const capHours = state.settings.passiveCapHours || TYCOON_PASSIVE_CAP_HOURS;
  const startedMs = state.owned.incomeAccrualStartedAt
    ? Date.parse(state.owned.incomeAccrualStartedAt)
    : NaN;
  const lastMs = state.owned.incomeLastSettledAt
    ? Date.parse(state.owned.incomeLastSettledAt)
    : NaN;
  const rate = Math.max(0, state.owned.incomeRateSnapshot || daily);
  const accrued = Math.max(0, state.owned.incomeAccrued);
  const carry = Math.max(0, state.owned.incomeCarryUnits);

  if (!passiveEnabled || !Number.isFinite(startedMs) || !Number.isFinite(lastMs)) {
    return {
      collectible: accrued,
      capRemainingMs: Math.max(0, state.earnings.capRemainingMs),
      capped: state.earnings.capped,
      dailyIncome: daily,
      passiveEnabled,
    };
  }

  const windowEndMs = startedMs + capHours * MS_PER_HOUR;
  const effectiveMs = Math.min(nowMs, windowEndMs);
  const elapsedMs = Math.max(0, effectiveMs - lastMs);
  const units = carry + elapsedMs * rate;
  const add = Math.floor(units / TYCOON_MS_PER_DAY);
  const collectible = accrued + Math.max(0, add);
  const capRemainingMs = Math.max(0, Math.floor(windowEndMs - nowMs));

  return {
    collectible,
    capRemainingMs,
    capped: capRemainingMs <= 0,
    dailyIncome: daily,
    passiveEnabled,
  };
}
