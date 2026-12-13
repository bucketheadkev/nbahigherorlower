/**
 * Client-side estimate of collectible passive income between server settles.
 * Display-only — collect always uses server timestamps via RPC.
 */

import type { TycoonSnapshot } from '@/lib/account/tycoonCloud';

const MS_PER_HOUR = 3_600_000;

export interface LiveEarningsView {
  collectible: number;
  capRemainingMs: number;
  capped: boolean;
  hourlyIncome: number;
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
      hourlyIncome: 0,
      passiveEnabled: Boolean(state?.settings.passiveEnabled),
    };
  }

  const passiveEnabled = state.settings.passiveEnabled && state.earnings.passiveEnabled;
  const hourly = state.owned.passivePerHour;
  const capHours = state.settings.passiveCapHours || 24;
  const startedMs = state.owned.incomeAccrualStartedAt
    ? Date.parse(state.owned.incomeAccrualStartedAt)
    : NaN;
  const lastMs = state.owned.incomeLastSettledAt
    ? Date.parse(state.owned.incomeLastSettledAt)
    : NaN;
  const rate = Math.max(0, state.owned.incomeRateSnapshot || hourly);
  const accrued = Math.max(0, state.owned.incomeAccrued);
  const carry = Math.max(0, state.owned.incomeCarryUnits);

  if (!passiveEnabled || !Number.isFinite(startedMs) || !Number.isFinite(lastMs)) {
    return {
      collectible: accrued,
      capRemainingMs: Math.max(0, state.earnings.capRemainingMs),
      capped: state.earnings.capped,
      hourlyIncome: hourly,
      passiveEnabled,
    };
  }

  const windowEndMs = startedMs + capHours * MS_PER_HOUR;
  const effectiveMs = Math.min(nowMs, windowEndMs);
  const elapsedMs = Math.max(0, effectiveMs - lastMs);
  const units = carry + elapsedMs * rate;
  const add = Math.floor(units / MS_PER_HOUR);
  const collectible = accrued + Math.max(0, add);
  const capRemainingMs = Math.max(0, Math.floor(windowEndMs - nowMs));

  return {
    collectible,
    capRemainingMs,
    capped: capRemainingMs <= 0,
    hourlyIncome: hourly,
    passiveEnabled,
  };
}
