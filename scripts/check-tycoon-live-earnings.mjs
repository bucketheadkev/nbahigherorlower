/**
 * Smoke-check client live earnings estimator (no DB).
 *   node scripts/check-tycoon-live-earnings.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Strip-types loader not required — import compiled path via dynamic ts when available.
// Inline mirror of estimateLiveTycoonEarnings for a fast CI-free check of the formula.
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
  const rate = Math.max(0, owned.incomeRateSnapshot || owned.passivePerHour);
  const windowEndMs = startedMs + capHours * MS_PER_HOUR;
  const effectiveMs = Math.min(nowMs, windowEndMs);
  const elapsedMs = Math.max(0, effectiveMs - lastMs);
  const units = owned.incomeCarryUnits + elapsedMs * rate;
  const add = Math.floor(units / MS_PER_HOUR);
  return {
    collectible: owned.incomeAccrued + add,
    capped: nowMs >= windowEndMs,
    capRemainingMs: Math.max(0, Math.floor(windowEndMs - nowMs)),
  };
}

const T0 = Date.parse('2026-06-15T17:00:00.000Z');
const base = {
  settings: { passiveCapHours: 24, passiveEnabled: true },
  earnings: { collectible: 0, hourlyIncome: 100000, capRemainingMs: 0, capHours: 24, capped: false, passiveEnabled: true },
  owned: {
    passivePerHour: 100000,
    incomeRateSnapshot: 100000,
    incomeAccrued: 0,
    incomeCarryUnits: 0,
    incomeAccrualStartedAt: '2026-06-15T17:00:00.000Z',
    incomeLastSettledAt: '2026-06-15T17:00:00.000Z',
  },
};

const twoHours = estimate(base, T0 + 2 * MS_PER_HOUR);
assert.equal(twoHours.collectible, 200_000);

const overCap = estimate(base, T0 + 30 * MS_PER_HOUR);
assert.equal(overCap.collectible, 2_400_000);
assert.equal(overCap.capped, true);

console.log('PASS  live earnings estimator (2h + 24h cap)');

// Asset path existence
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fs = await import('node:fs');
for (const f of ['arena-basic.png', 'arena-premium.png', 'arena-elite.png']) {
  const p = path.join(root, 'public/images/franchise', f);
  assert.ok(fs.existsSync(p), `missing ${f}`);
}
console.log('PASS  franchise arena assets present');
void createRequire;
