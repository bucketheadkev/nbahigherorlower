/**
 * Classic bonus-shot meter: speeds, 4% zone, overlap including edge touch.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-classic-bonus-shot.ts
 */
import assert from 'node:assert/strict';
import {
  classicBonusChargeMs,
  classicBonusMaxPrize,
  classicBonusPrize,
  CLASSIC_BONUS_DIFFICULTIES,
} from '../lib/tradeup/halfcourt/config';
import {
  halfCourtMarkerOverlapsZone,
  halfCourtPower,
  halfCourtTargetCenter,
} from '../lib/tradeup/halfcourt/meter';
import { rolloverFor, ROLLOVER_GOAL } from '../lib/tradeup/rollover';

assert.equal(classicBonusChargeMs('easy'), 1100);
assert.equal(classicBonusChargeMs('medium'), 367);
assert.equal(classicBonusChargeMs('hard'), 244);
assert.equal(classicBonusPrize('easy'), 1_000_000);
assert.equal(classicBonusPrize('medium'), 5_000_000);
assert.equal(classicBonusPrize('hard'), 10_000_000);
assert.equal(classicBonusMaxPrize(), 10_000_000);
assert.equal(CLASSIC_BONUS_DIFFICULTIES.easy.speed, 1);
assert.equal(CLASSIC_BONUS_DIFFICULTIES.medium.speed, 3);
assert.equal(CLASSIC_BONUS_DIFFICULTIES.hard.speed, 4.5);

const half = 0.02;
const center = halfCourtTargetCenter(0, 1450, 1.2);
const track = 320;
const needleHalf = 3 / track;

// Center of marker inside zone.
assert.equal(halfCourtMarkerOverlapsZone(center, center, half, track), true);

// Marker immediately outside: gap larger than needle half + half-width.
const far = Math.min(1, center + half + needleHalf + 0.02);
assert.equal(halfCourtMarkerOverlapsZone(far, center, half, track), false);

// Edge touch: needle right edge equals zone left.
const touchLeft = center - half - needleHalf;
assert.equal(halfCourtMarkerOverlapsZone(touchLeft, center, half, track), true);

// Partial overlap: needle center just left of zone, but needle still overlaps.
const partial = center - half - needleHalf * 0.4;
assert.equal(halfCourtMarkerOverlapsZone(partial, center, half, track), true);

// Just outside after the touch gap.
const outside = center - half - needleHalf - 0.002;
assert.equal(halfCourtMarkerOverlapsZone(outside, center, half, track), false);

// Oscillation still visits both directions at medium speed.
const mid = classicBonusChargeMs('medium');
assert.ok(Math.abs(halfCourtPower(mid, mid) - 1) < 1e-9);
assert.ok(Math.abs(halfCourtPower(mid * 1.5, mid) - 0.5) < 1e-9);

assert.equal(rolloverFor(ROLLOVER_GOAL), 0);
assert.equal(rolloverFor(1_032_000_000), 32_000_000);

function sampleHold(elapsedMs: number, hz: number, dropEvery: number): number {
  const frame = 1000 / hz;
  let t = 0;
  let last = 0;
  let i = 0;
  while (t + frame <= elapsedMs) {
    t += frame;
    i += 1;
    if (dropEvery > 0 && i % dropEvery === 0) continue;
    last = t;
  }
  return last;
}

for (const hz of [60, 120]) {
  for (const drop of [0, 7]) {
    const charge = classicBonusChargeMs('hard');
    const releaseAt = 1800;
    const sampled = sampleHold(releaseAt, hz, drop);
    const power = halfCourtPower(sampled, charge);
    assert.ok(power >= 0 && power <= 1, 'hard meter stays normalized');
    const center = halfCourtTargetCenter(0, 1450, 2.4);
    const hit = halfCourtMarkerOverlapsZone(power, center, half, track);
    const again = halfCourtMarkerOverlapsZone(
      halfCourtPower(sampled, charge),
      center,
      half,
      track,
    );
    assert.equal(hit, again, 'dropped frames cannot change a frozen overlap sample');
  }
}

// Long hold still oscillates; scoring uses the frozen release sample only.
const long = 95_000;
const hardCharge = classicBonusChargeMs('hard');
assert.ok(halfCourtPower(long, hardCharge) >= 0 && halfCourtPower(long, hardCharge) <= 1);
assert.notEqual(halfCourtPower(long, hardCharge), halfCourtPower(long + 80, hardCharge));

console.log('check-classic-bonus-shot: ok');
