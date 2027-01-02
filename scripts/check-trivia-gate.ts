/**
 * Fix C — Trivia gate uses settled evaluation total only.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-trivia-gate.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROLLOVER_GOAL, rolloverFor } from '../lib/tradeup/rollover';
import {
  decideTriviaGate,
  isTriviaEligibleFromSettledTotal,
  lockSettledTriviaTotal,
  type TriviaEligibility,
} from '../lib/tradeup/trivia/triviaGate';

const root = resolve(import.meta.dirname, '..');
const engine = readFileSync(resolve(root, 'components/tradeup/BillionTradeEngine.tsx'), 'utf8');
const results = readFileSync(
  resolve(root, 'components/tradeup/run/ClassicRunResults.tsx'),
  'utf8',
);

const pending = {
  evaluationSettled: false,
  settledTotal: 0,
  eligibility: 'pending' as TriviaEligibility,
};

// --- Winning run (above $1B): eligible once settled ---
{
  const win = ROLLOVER_GOAL + 50_000_000;
  assert.equal(isTriviaEligibleFromSettledTotal(win), true);
  assert.ok(rolloverFor(win) > 0);
  const locked = lockSettledTriviaTotal(pending, win);
  assert.equal(locked.lockedNow, true);
  assert.equal(locked.eligibility, 'eligible');
  assert.equal(locked.settledTotal, win);

  const open = decideTriviaGate({
    isClassicRun: true,
    evaluationSettled: locked.evaluationSettled,
    settledTotal: locked.settledTotal,
    eligibility: locked.eligibility,
    runRef: 'run-win',
    triviaOpened: false,
    triviaOpen: false,
  });
  assert.deepEqual(open, { action: 'open', runRef: 'run-win', settledTotal: win });
}

// --- Losing run (under $1B): skip Trivia ---
{
  const loss = ROLLOVER_GOAL - 1;
  assert.equal(isTriviaEligibleFromSettledTotal(loss), false);
  const locked = lockSettledTriviaTotal(pending, loss);
  assert.equal(locked.eligibility, 'ineligible');
  const decision = decideTriviaGate({
    isClassicRun: true,
    evaluationSettled: true,
    settledTotal: loss,
    eligibility: 'ineligible',
    runRef: 'run-loss',
    triviaOpened: false,
    triviaOpen: false,
  });
  assert.equal(decision.action, 'skip');
}

// --- Exact $1B (and above) unlocks Trivia; rollover cash can still be $0 at exact ---
{
  assert.equal(rolloverFor(ROLLOVER_GOAL), 0);
  assert.equal(isTriviaEligibleFromSettledTotal(ROLLOVER_GOAL), true);
  assert.equal(isTriviaEligibleFromSettledTotal(ROLLOVER_GOAL + 1), true);
  const locked = lockSettledTriviaTotal(pending, ROLLOVER_GOAL);
  assert.equal(locked.eligibility, 'eligible');
}

// --- Delayed evaluation: not settled → wait (never open on partial/animated) ---
{
  const decision = decideTriviaGate({
    isClassicRun: true,
    evaluationSettled: false,
    settledTotal: 0,
    eligibility: 'pending',
    runRef: 'run-early',
    triviaOpened: false,
    triviaOpen: false,
  });
  assert.equal(decision.action, 'wait');
}

// --- Intermediate animated total must not be used: lock ignores later smaller/partial ---
{
  const full = ROLLOVER_GOAL + 120_000_000;
  const partial = Math.floor(full * 0.4); // mid-count
  let state = { ...pending };
  state = lockSettledTriviaTotal(state, full);
  assert.equal(state.settledTotal, full);
  const dup = lockSettledTriviaTotal(state, partial);
  assert.equal(dup.lockedNow, false);
  assert.equal(dup.settledTotal, full, 'duplicate/partial callback cannot replace settled total');
  assert.equal(dup.eligibility, 'eligible');
}

// --- Duplicate completion callbacks: eligibility resolved once ---
{
  const total = ROLLOVER_GOAL + 10;
  let state = { ...pending };
  const first = lockSettledTriviaTotal(state, total);
  state = first;
  const second = lockSettledTriviaTotal(state, total + 999);
  assert.equal(second.lockedNow, false);
  assert.equal(second.settledTotal, total);
  assert.equal(first.eligibility, second.eligibility);
}

// --- Rapid Build Another taps: open once, then ignore ---
{
  const total = ROLLOVER_GOAL + 1;
  const base = {
    isClassicRun: true,
    evaluationSettled: true,
    settledTotal: total,
    eligibility: 'eligible' as const,
    runRef: 'run-rapid',
  };
  const first = decideTriviaGate({ ...base, triviaOpened: false, triviaOpen: false });
  assert.equal(first.action, 'open');
  const second = decideTriviaGate({ ...base, triviaOpened: true, triviaOpen: true });
  assert.equal(second.action, 'ignore');
  const whileOpen = decideTriviaGate({ ...base, triviaOpened: false, triviaOpen: true });
  assert.equal(whileOpen.action, 'ignore');
}

// --- Permanent: wait while Classic submit is pending (trivia_issue needs the session) ---
{
  const total = ROLLOVER_GOAL + 25_000_000;
  const base = {
    isClassicRun: true,
    evaluationSettled: true,
    settledTotal: total,
    eligibility: 'eligible' as const,
    runRef: 'sess-1',
    triviaOpened: false,
    triviaOpen: false,
  };
  assert.equal(decideTriviaGate({ ...base, submitStatus: 'pending' }).action, 'wait');
  // Failed submit still opens — sheet shows retry, never an unpaid local question.
  assert.equal(decideTriviaGate({ ...base, submitStatus: 'failed' }).action, 'open');
  // Catalog lag: verified under $1B must not skip Trivia when settled is eligible.
  const lagged = decideTriviaGate({
    ...base,
    submitStatus: 'ok',
    verifiedValue: ROLLOVER_GOAL - 1,
  });
  assert.deepEqual(lagged, { action: 'open', runRef: 'sess-1', settledTotal: total });
  const opened = decideTriviaGate({
    ...base,
    submitStatus: 'ok',
    verifiedValue: total,
  });
  assert.deepEqual(opened, { action: 'open', runRef: 'sess-1', settledTotal: total });
  // Guests / omitted submitStatus behave as ready.
  assert.equal(decideTriviaGate(base).action, 'open');
}

// --- Source: gate must not fall back to live priced/sumTeamValue for Trivia ---
{
  assert.match(engine, /decideTriviaGate/, 'engine uses trivia gate helper');
  assert.match(engine, /lockSettledTriviaTotal|markTriviaEvaluationSettled/, 'locks settled total');
  assert.match(engine, /triviaOpenedRef/, 'once-open guard');
  assert.match(engine, /evaluationSettledRef/, 'settled flag');
  // Evaluation CONTINUE gate must not re-sum for Trivia
  const gateSection = engine.slice(
    engine.indexOf('const continueFromEvaluation'),
    engine.indexOf('const finishTrivia'),
  );
  assert.doesNotMatch(
    gateSection,
    /pricedLineup\(slots\)\.reduce|sumTeamValue\(rosterList/,
    'continueFromEvaluation must not use live re-sum for Trivia',
  );
  // Evaluation → Trivia ($1B+) → Run Rewards (last)
  assert.match(results, /onContinue\(\)/, 'evaluation TAKE BONUS SHOT advances post-run');
  assert.match(results, /TAKE BONUS SHOT/, 'evaluation $1B+ CTA is TAKE BONUS SHOT');
  assert.match(results, /RUN IT BACK/, 'failed runs keep RUN IT BACK');
  assert.match(results, /Earn up to \$10M in Bonus Bank Money/, 'victory names the rebalanced max bonus');
  assert.match(results, /Are You Sure\?/, 'leaving an unused bonus shot asks for confirmation');
  assert.match(results, /Leave Anyway/, 'confirmation can leave without taking the shot');
  assert.match(results, /SHARE/, 'evaluation keeps SHARE');
  assert.match(engine, /ClassicRunRewards/, 'engine mounts dedicated Run Rewards screen');
  assert.match(engine, /continueFromEvaluation/, 'evaluation opens bonus shot before rewards');
  assert.match(engine, /pendingTriviaContinueRef/, 'CONTINUE wait resumes after submit');
  assert.match(engine, /postRunStep/, 'engine tracks evaluation → rewards steps');
  assert.match(engine, /setPostRunStep\('rewards'\)/, 'bonus shot exit lands on rewards');
  assert.match(engine, /HalfCourtShotScreen/, 'engine mounts bonus shot instead of ClassicTriviaSheet');
  assert.doesNotMatch(engine, /<ClassicTriviaSheet/, 'automatic post-win trivia is not mounted');
  assert.match(
    engine,
    /settledTeamValueRef\.current >= BILLION_GOAL/,
    'under-$1B skips Run Rewards and builds another',
  );
  const finishSubmit = engine.slice(
    engine.indexOf('classicSubmitStatusRef.current = \'pending\''),
    engine.indexOf('Prefer session submit'),
  );
  assert.doesNotMatch(
    finishSubmit,
    /setTriviaWaiting\(true\)/,
    'finishRun must not arm triviaWaiting before CONTINUE',
  );
  assert.match(engine, /pendingTriviaContinueRef\.current = true/, 'wait path arms durable CONTINUE resume');
}

console.log('check-trivia-gate: all assertions passed');
