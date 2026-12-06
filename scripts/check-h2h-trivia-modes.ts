/**
 * Static checks for 1v1 Trivia mode wiring (no network).
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-h2h-trivia-modes.ts
 */
import assert from 'node:assert/strict';

const {
  hubH2HModes,
  isH2HGameMode,
  modeDef,
  H2H_TRIVIA_QUESTION_COUNT,
  H2H_TRIVIA_SECONDS,
} = await import('../lib/multiplayer/gameModes');
const { h2hMatchXpForOutcome } = await import('../lib/tradeup/xp/award');
const { XP_COMPLETED_RUN } = await import('../lib/tradeup/xp/config');

assert.equal(isH2HGameMode('trivia'), true);
assert.equal(isH2HGameMode('classic'), true);
assert.equal(H2H_TRIVIA_QUESTION_COUNT, 10);
assert.equal(H2H_TRIVIA_SECONDS, 15);

const hub = hubH2HModes();
assert.deepEqual(
  hub.map((m) => m.id),
  ['classic', 'trivia'],
);
assert.match(modeDef('classic').title, /CLASSIC/i);
assert.match(modeDef('trivia').title, /TRIVIA/i);

assert.equal(h2hMatchXpForOutcome('win'), XP_COMPLETED_RUN * 3);
assert.equal(h2hMatchXpForOutcome('loss'), XP_COMPLETED_RUN);
assert.equal(h2hMatchXpForOutcome('tie'), XP_COMPLETED_RUN);

console.log('check-h2h-trivia-modes: ok');
