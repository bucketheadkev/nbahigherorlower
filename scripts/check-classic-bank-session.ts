/**
 * Regression: Classic session generation + optimistic Bank dedupe.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-classic-bank-session.ts
 */
import assert from 'node:assert/strict';
import {
  clearClassicRunSession,
  getActiveClassicRunId,
  getClassicSessionGeneration,
  prepareClassicRunSessionBegin,
  setActiveClassicRunId,
} from '../lib/tradeup/classicRunSession';
import {
  announceOptimisticBankCreditForRun,
  bindOptimisticBankCredit,
  resetOptimisticBankCreditRunsForTests,
} from '../lib/tradeup/bank';
import { classicRolloverOptimisticAmount } from '../lib/tradeup/bankOptimistic';

function resetSession() {
  clearClassicRunSession();
  assert.equal(getActiveClassicRunId(), null);
}

// --- Stale begin cannot overwrite a newer generation ---
{
  resetSession();
  const genA = prepareClassicRunSessionBegin();
  const genB = prepareClassicRunSessionBegin();
  assert.notEqual(genA, genB, 'each begin intent advances generation');
  assert.equal(getActiveClassicRunId(), null, 'prepare clears prior id');

  // Simulate late apply from A (must be rejected by caller using gen check).
  setActiveClassicRunId('11111111-1111-1111-1111-111111111111');
  assert.equal(getActiveClassicRunId(), '11111111-1111-1111-1111-111111111111');
  // B's clear path:
  const genC = prepareClassicRunSessionBegin();
  assert.ok(genC > genB);
  assert.equal(getActiveClassicRunId(), null, 'newer prepare drops stale id');
}

// --- Successful submit clears so fallback cannot reuse the UUID ---
{
  resetSession();
  prepareClassicRunSessionBegin();
  setActiveClassicRunId('22222222-2222-2222-2222-222222222222');
  const before = getClassicSessionGeneration();
  clearClassicRunSession();
  assert.equal(getActiveClassicRunId(), null);
  assert.ok(getClassicSessionGeneration() > before, 'clear advances generation');
}

// --- Optimistic Bank credit is once per run ref (idempotent replay) ---
{
  resetOptimisticBankCreditRunsForTests();
  let bumps = 0;
  bindOptimisticBankCredit((n) => {
    bumps += n;
  });
  const ref = 'run-abc';
  assert.equal(announceOptimisticBankCreditForRun(ref, 27_000_000), true);
  assert.equal(announceOptimisticBankCreditForRun(ref, 27_000_000), false, 'duplicate ref ignored');
  assert.equal(announceOptimisticBankCreditForRun('run-def', 10_000_000), true);
  assert.equal(bumps, 37_000_000, 'only first credit per ref applies');
  bindOptimisticBankCredit(null);
  resetOptimisticBankCreditRunsForTests();
}

// --- Out-of-order pull rule (mirror useBankBalance seq gate) ---
{
  let applied = 0;
  let server = 840_000_000;
  const pull = (seq: number, balance: number) => {
    if (seq < applied) return false;
    applied = seq;
    server = balance;
    return true;
  };
  assert.equal(pull(1, 840_000_000), true);
  assert.equal(pull(3, 900_000_000), true);
  assert.equal(pull(2, 850_000_000), false, 'older response must not overwrite');
  assert.equal(server, 900_000_000);
}

// --- Classic optimistic amount is verified surplus only ---
{
  assert.equal(classicRolloverOptimisticAmount(1_027_000_000), 27_000_000);
  assert.equal(classicRolloverOptimisticAmount(900_000_000), 0);
}

console.log('check-classic-bank-session: ok');
