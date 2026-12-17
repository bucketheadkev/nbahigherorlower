/**
 * Smoke-check client live earnings estimator (no DB).
 *   node scripts/check-tycoon-live-earnings.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

function estimate(state, nowMs) {
  const owned = state.owned;
  const earnings = state.earnings;
  if (!owned || !earnings) {
    return { collectible: 0, capped: false, capRemainingMs: 0 };
  }
  const capHours = state.settings.passiveCapHours || 24;
  const startedMs = Date.parse(owned.incomeAccrualStartedAt);
  const lastMs = Date.parse(owned.incomeLastSettledAt);
  const rate = Math.max(0, owned.incomeRateSnapshot || owned.passivePerDay);
  const windowEndMs = startedMs + capHours * MS_PER_HOUR;
  const effectiveMs = Math.min(nowMs, windowEndMs);
  const elapsedMs = Math.max(0, effectiveMs - lastMs);
  const units = owned.incomeCarryUnits + elapsedMs * rate;
  const add = Math.floor(units / MS_PER_DAY);
  return {
    collectible: owned.incomeAccrued + add,
    capped: nowMs >= windowEndMs,
    capRemainingMs: Math.max(0, Math.floor(windowEndMs - nowMs)),
  };
}

const T0 = Date.parse('2026-06-15T17:00:00.000Z');
const base = {
  settings: { passiveCapHours: 24, passiveEnabled: true },
  earnings: { collectible: 0, dailyIncome: 5_000_000, capRemainingMs: 0, capHours: 24, capped: false, passiveEnabled: true },
  owned: {
    passivePerDay: 5_000_000,
    incomeRateSnapshot: 5_000_000,
    incomeAccrued: 0,
    incomeCarryUnits: 0,
    incomeAccrualStartedAt: '2026-06-15T17:00:00.000Z',
    incomeLastSettledAt: '2026-06-15T17:00:00.000Z',
  },
};

const sixHours = estimate(base, T0 + 6 * MS_PER_HOUR);
assert.equal(sixHours.collectible, 1_250_000);

const overCap = estimate(base, T0 + 30 * MS_PER_HOUR);
assert.equal(overCap.collectible, 5_000_000);
assert.equal(overCap.capped, true);

const fractional = estimate(
  {
    ...base,
    owned: { ...base.owned, incomeCarryUnits: 86_399_999 },
  },
  T0 + 1,
);
assert.equal(fractional.collectible, 1);

console.log('PASS  live earnings estimator (partial day, 24h cap, fractional carry)');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['arena-basic.png', 'arena-premium.png', 'arena-elite.png']) {
  const p = path.join(root, 'public/images/franchise', f);
  assert.ok(fs.existsSync(p), `missing ${f}`);
}
console.log('PASS  franchise arena assets present');
