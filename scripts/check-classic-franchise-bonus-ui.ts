/**
 * Pure UI math: Classic Run Rewards must include Franchise bonus separately from rollover.
 */
import assert from 'node:assert/strict';

function rewardsBankTotal(model: {
  bankRollover: number;
  franchiseBonus: number;
  triviaBonus: number;
}): number {
  return (
    Math.max(0, model.bankRollover) +
    Math.max(0, Math.round(model.franchiseBonus || 0)) +
    Math.max(0, model.triviaBonus)
  );
}

function breakdown(model: {
  bankRollover: number;
  franchiseBonus: number;
  triviaBonus: number;
}): string[] {
  const parts = [`Rollover ${Math.max(0, model.bankRollover)}`];
  const franchise = Math.max(0, Math.round(model.franchiseBonus || 0));
  if (franchise > 0) parts.push(`Franchise ${franchise}`);
  parts.push(`Trivia ${Math.max(0, model.triviaBonus)}`);
  return parts;
}

const leebrah = {
  bankRollover: 7_000_000,
  franchiseBonus: 20_000_000,
  triviaBonus: 0,
};
assert.equal(rewardsBankTotal(leebrah), 27_000_000);
assert.deepEqual(breakdown(leebrah), [
  'Rollover 7000000',
  'Franchise 20000000',
  'Trivia 0',
]);

const noFranchise = { bankRollover: 7_000_000, franchiseBonus: 0, triviaBonus: 3_000_000 };
assert.equal(rewardsBankTotal(noFranchise), 10_000_000);
assert.deepEqual(breakdown(noFranchise), ['Rollover 7000000', 'Trivia 3000000']);

console.log('check-classic-franchise-bonus-ui: ok');
