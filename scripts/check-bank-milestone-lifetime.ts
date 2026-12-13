/**
 * Bank milestones are lifetime bank:1..4 only — extra billions never re-arm coins.
 */
import assert from 'node:assert/strict';
import {
  BANK_MILESTONE_MAX_INDEX,
  bankMilestoneDef,
  bankStepsForPeak,
  completedCycleSteps,
} from '../lib/tradeup/progression/config.ts';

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

console.log('check-bank-milestone-lifetime: ok');
