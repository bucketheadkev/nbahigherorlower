/**
 * Bank milestones are lifetime bank:1..4 only — extra billions never re-arm coins.
 * Also locks the intended coin payout tables (bank + level) against config drift.
 *
 * Run:
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-bank-milestone-lifetime.ts
 */
import assert from 'node:assert/strict';
import {
  BANK_MILESTONE_MAX_INDEX,
  BANK_STEP_COINS,
  LEVEL_REWARDS,
  bankMilestoneDef,
  bankStepsForPeak,
  completedCycleSteps,
} from '../lib/tradeup/progression/config';

assert.equal(BANK_MILESTONE_MAX_INDEX, 4);
assert.equal(bankStepsForPeak(249_999_999), 0);
assert.equal(bankStepsForPeak(250_000_000), 1);
assert.equal(bankStepsForPeak(999_999_999), 3);
assert.equal(bankStepsForPeak(1_000_000_000), 4);
assert.equal(bankStepsForPeak(10_000_000_000), 4, 'extra billions stay capped at 4');

assert.equal(bankMilestoneDef(4)?.key, 'bank:4');
assert.equal(bankMilestoneDef(5), null);
assert.equal(bankMilestoneDef(40), null);

assert.equal(completedCycleSteps(999_999_999), 0);
assert.equal(completedCycleSteps(1_000_000_000), 4);
assert.equal(completedCycleSteps(10_000_000_000), 4);

// Intended bank milestone coin payouts: 100 / 250 / 400 / 500 (1,250 total).
assert.deepEqual([...BANK_STEP_COINS], [100, 250, 400, 500]);
assert.equal(
  BANK_STEP_COINS.reduce((sum, n) => sum + n, 0),
  1_250,
);
assert.equal(bankMilestoneDef(1)?.coins, 100);
assert.equal(bankMilestoneDef(2)?.coins, 250);
assert.equal(bankMilestoneDef(3)?.coins, 400);
assert.equal(bankMilestoneDef(4)?.coins, 500);
assert.equal(bankMilestoneDef(4)?.major, true);

// Intended level coin payouts (bank-money steps unchanged / ignored here).
const expectedLevelCoins: Record<number, number> = {
  3: 5,
  7: 10,
  10: 10,
  20: 10,
  25: 5,
  35: 10,
  40: 10,
  50: 400,
};
assert.deepEqual(
  LEVEL_REWARDS.filter((r) => r.bank > 0).map((r) => [r.level, r.bank]),
  [[5, 1_000_000], [15, 2_000_000], [30, 3_000_000], [45, 5_000_000]],
);
let levelCoinTotal = 0;
for (const [level, coins] of Object.entries(expectedLevelCoins)) {
  const hit = LEVEL_REWARDS.find((r) => r.level === Number(level));
  assert.ok(hit, `missing level ${level}`);
  assert.equal(hit!.coins, coins, `level ${level} coins`);
  levelCoinTotal += coins;
}
assert.equal(levelCoinTotal, 460);

console.log('check-bank-milestone-lifetime: ok');
