/**
 * Regression: optimistic Bank floor must match authoritative credits through expiry.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-bank-optimistic-expiry.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  announceOptimisticBankCreditForRun,
  bindOptimisticBankCredit,
  resetOptimisticBankCreditRunsForTests,
} from '../lib/tradeup/bank';
import {
  allowLocalTriviaBankCredit,
  applyOptimisticFloor,
  BANK_CHANGE_RECHECK_MS,
  classicRolloverOptimisticAmount,
  clearOptimisticBankCreditsForTests,
  displayWithFloor,
  listOptimisticBankCredits,
  reconcileOptimisticFloor,
} from '../lib/tradeup/bankOptimistic';
/** Keep in sync with lib/tradeup/trivia/index.ts TRIVIA_BONUS_HARD. */
const TRIVIA_BONUS_HARD = 25_000_000;

const engineSrc = readFileSync(resolve('components/tradeup/BillionTradeEngine.tsx'), 'utf8');
const triviaSrc = readFileSync(resolve('components/tradeup/trivia/ClassicTriviaSheet.tsx'), 'utf8');

assert.match(
  engineSrc,
  /classicRolloverOptimisticAmount\(result\.verifiedValue\)/,
  'Classic optimistic uses verified surplus only',
);
assert.doesNotMatch(
  engineSrc,
  /Math\.max\(\s*rolloverFor\(result\.verifiedValue\),\s*rolloverFor\(settledTeamValueRef/,
  'Classic no longer max(verified, settled) for Bank floor',
);
assert.match(
  triviaSrc,
  /allowLocalTriviaBankCredit\(permanent\)/,
  'Trivia gates local Bank credit for permanent accounts',
);
assert.match(
  triviaSrc,
  /Never present an unpaid local question as reward-bearing/,
  'Permanent trivia_issue failure must not open unpaid local pack',
);
assert.match(
  triviaSrc,
  /if \(permanent\) \{\s*[\s\S]*?setPhase\('error'\)/,
  'Permanent issue failure lands on error/retry phase',
);
assert.match(
  triviaSrc,
  /Permanent must never settle a reward-bearing result without a challenge/,
  'finish() without challengeId cannot fake a permanent win',
);

assert.equal(BANK_CHANGE_RECHECK_MS[BANK_CHANGE_RECHECK_MS.length - 1], 10_000);

// --- Verified-only classic surplus ---
{
  assert.equal(classicRolloverOptimisticAmount(1_002_000_000), 2_000_000);
  assert.equal(classicRolloverOptimisticAmount(1_000_000_000), 0);
  assert.equal(classicRolloverOptimisticAmount(999_000_000), 0);
  // Settled higher must not be credited by the helper.
  const verified = classicRolloverOptimisticAmount(1_001_000_000);
  const settled = 10_000_000;
  assert.equal(verified, 1_000_000);
  assert.ok(settled > verified);
}

assert.equal(allowLocalTriviaBankCredit(true), false);
assert.equal(allowLocalTriviaBankCredit(false), true);

function resetAll() {
  resetOptimisticBankCreditRunsForTests();
  clearOptimisticBankCreditsForTests();
  bindOptimisticBankCredit(null);
}

// --- Exact balance through expiry: verified surplus only ---
{
  resetAll();
  const serverStart = 800_000_000;
  let server = serverStart;
  let floor: number | null = null;
  const device = 0;

  const verifiedSurplus = classicRolloverOptimisticAmount(1_002_000_000); // 2M
  const settledSurplus = 10_000_000; // would have inflated under the old Math.max
  assert.ok(settledSurplus > verifiedSurplus);

  const bumps: number[] = [];
  bindOptimisticBankCredit((n) => {
    bumps.push(n);
    const display = displayWithFloor(server, device, floor) ?? server;
    floor = applyOptimisticFloor(floor, display, n);
  });

  assert.equal(
    announceOptimisticBankCreditForRun('run-1', classicRolloverOptimisticAmount(1_002_000_000), {
      source: 'classic_rollover',
      verifiedAmount: verifiedSurplus,
      settledAmount: settledSurplus,
      submitOutcome: 'ok',
    }),
    true,
  );
  assert.equal(bumps.length, 1);
  assert.equal(bumps[0], 2_000_000);
  assert.equal(displayWithFloor(server, device, floor), 802_000_000);

  // Idempotent replay must not raise the floor again.
  assert.equal(announceOptimisticBankCreditForRun('run-1', 2_000_000), false);
  assert.equal(bumps.length, 1);

  // Server posts the verified surplus (authoritative).
  server = serverStart + verifiedSurplus;
  floor = reconcileOptimisticFloor(floor, server, device);
  assert.equal(floor, null, 'floor clears when ledger catches verified surplus');
  assert.equal(displayWithFloor(server, device, floor), 802_000_000);

  // Advance past optimistic expiry window with a matching ledger — no drop.
  for (const ms of BANK_CHANGE_RECHECK_MS) {
    floor = reconcileOptimisticFloor(floor, server, device, {
      dropIfStale: ms === BANK_CHANGE_RECHECK_MS[BANK_CHANGE_RECHECK_MS.length - 1],
    });
  }
  assert.equal(displayWithFloor(server, device, floor), 802_000_000);
}

// --- Old inflation pattern would leave a phantom that expiry drops ---
{
  resetAll();
  const serverStart = 500_000_000;
  let server = serverStart;
  let floor: number | null = null;
  const device = 0;
  const verifiedSurplus = 1_000_000;
  const settledSurplus = 10_000_000;

  // Simulate the BUG: credit settled.
  floor = applyOptimisticFloor(floor, server, settledSurplus);
  assert.equal(displayWithFloor(server, device, floor), 510_000_000);

  // Server only posts verified.
  server = serverStart + verifiedSurplus;
  floor = reconcileOptimisticFloor(floor, server, device);
  assert.equal(floor, 510_000_000, 'floor remains while inflated above ledger');
  assert.equal(displayWithFloor(server, device, floor), 510_000_000);

  // At final recheck, stale floor drops — UI correction, not a ledger decrease.
  floor = reconcileOptimisticFloor(floor, server, device, { dropIfStale: true });
  assert.equal(floor, null);
  assert.equal(displayWithFloor(server, device, floor), 501_000_000);
  assert.equal(server, 501_000_000, 'authoritative balance never lost the verified credit');
}

// --- Trivia + classic combination, repeated callbacks ---
{
  resetAll();
  let server = 100_000_000;
  let floor: number | null = null;
  const device = 0;
  bindOptimisticBankCredit((n) => {
    const display = displayWithFloor(server, device, floor) ?? server;
    floor = applyOptimisticFloor(floor, display, n);
  });

  const runRef = 'run-combo';
  const classic = classicRolloverOptimisticAmount(1_005_000_000); // 5M
  assert.equal(announceOptimisticBankCreditForRun(runRef, classic, { source: 'classic_rollover' }), true);

  const triviaRef = `trivia:${runRef}:hard`;
  const trivia = TRIVIA_BONUS_HARD;
  assert.equal(
    announceOptimisticBankCreditForRun(triviaRef, trivia, { source: 'trivia_bonus', verifiedAmount: trivia }),
    true,
  );
  // Delayed duplicate trivia callback
  assert.equal(announceOptimisticBankCreditForRun(triviaRef, trivia, { source: 'trivia_bonus' }), false);

  const expected = 100_000_000 + classic + trivia;
  assert.equal(displayWithFloor(server, device, floor), expected);

  // Delayed authoritative responses land exactly.
  server = expected;
  floor = reconcileOptimisticFloor(floor, server, device);
  assert.equal(floor, null);
  for (const ms of BANK_CHANGE_RECHECK_MS) {
    floor = reconcileOptimisticFloor(floor, server, device, {
      dropIfStale: ms === 10_000,
    });
  }
  assert.equal(displayWithFloor(server, device, floor), expected);

  assert.ok(listOptimisticBankCredits().length >= 2);
}

// --- Home remount: floor is in-memory; after expiry display == server ---
{
  resetAll();
  let server = 200_000_000;
  let floor: number | null = null;
  bindOptimisticBankCredit((n) => {
    const display = displayWithFloor(server, 0, floor) ?? server;
    floor = applyOptimisticFloor(floor, display, n);
  });
  announceOptimisticBankCreditForRun('run-remount', 3_000_000, { source: 'classic_rollover' });
  assert.equal(displayWithFloor(server, 0, floor), 203_000_000);

  // Remount without server catch-up → simulate unwire clearing floor is NOT done;
  // expiry path drops stale floor to authoritative.
  server = 200_000_000; // unpersisted
  floor = reconcileOptimisticFloor(floor, server, 0, { dropIfStale: true });
  assert.equal(displayWithFloor(server, 0, floor), 200_000_000);
}

resetAll();
console.log('check-bank-optimistic-expiry: ok');
