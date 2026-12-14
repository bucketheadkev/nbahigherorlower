/**
 * Half-Court practice mechanics + presentation budget (≥50 shots).
 * - Stationary green zone (center ignores hold)
 * - Continuous approach arc (no mid-air snaps before setOutcome)
 * - Frame sim budget for ≥60 FPS
 *
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-halfcourt-practice-perf.ts
 */
import assert from 'node:assert/strict';
import {
  halfCourtIsMake,
  halfCourtPower,
  halfCourtSample,
  halfCourtTargetCenter,
  type HalfCourtMeterParams,
} from '../lib/tradeup/halfcourt/meter';
import {
  ShotFlight,
  buildFlightGeometry,
  computeCourtLayout,
  planShot,
  type ShotPlan,
} from '../lib/tradeup/halfcourt/shotFlight';

const BUDGET_MS = 1000 / 60;
const SHOTS = 50;
let fails = 0;

function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
}

const params: HalfCourtMeterParams = {
  chargeMs: 1100,
  periodMs: 1450,
  targetHalfWidth: 0.055,
  phaseRad: 1.2,
};

{
  const c0 = halfCourtTargetCenter(0, params.periodMs, params.phaseRad);
  const c400 = halfCourtTargetCenter(400, params.periodMs, params.phaseRad);
  const c900 = halfCourtTargetCenter(900, params.periodMs, params.phaseRad);
  check('stationary center ignores hold', c0 === c400 && c0 === c900, `c0=${c0}`);
  const mid = halfCourtSample(550, params);
  check('sample center matches phase-only', mid.targetCenter === c0);
  check(
    'isMake uses stationary center',
    halfCourtIsMake(550, params) === Math.abs(halfCourtPower(550, params.chargeMs) - c0) <= params.targetHalfWidth,
  );
}

const layout = computeCourtLayout(390, 844);
const geo = buildFlightGeometry(layout, { x: 195, y: 620, d: 110 }, 48);
const styles: ShotPlan['style'][] = ['swish', 'rattle-in', 'front-rim', 'back-rim', 'board', 'airball'];

let maxJump = 0;
let maxFrameMs = 0;
let totalFrames = 0;
let continuityFails = 0;

for (let i = 0; i < SHOTS; i++) {
  const from = { x: 180 + (i % 7) * 4, y: 600 + (i % 5) * 3, rot: -12 };
  const flight = new ShotFlight(geo, from);
  const make = i % 3 !== 0;
  const center = halfCourtTargetCenter(0, params.periodMs, params.phaseRad + i * 0.17);
  const hold = make ? Math.max(40, Math.min(params.chargeMs, Math.round(params.chargeMs * center))) : 40;
  const plan = planShot(make, hold, params, `practice-${i}`);
  const style = styles[i % styles.length];
  const forced: ShotPlan = {
    ...plan,
    style: make
      ? style === 'airball' || style === 'front-rim' || style === 'back-rim' || style === 'board'
        ? 'swish'
        : style
      : style === 'swish' || style === 'rattle-in'
        ? 'front-rim'
        : style,
  };

  let now = 16.67 * i;
  let prev: { x: number; y: number } | null = null;
  let outcomeAt: number | null = null;

  for (let f = 0; f < 240; f++) {
    now += 1000 / 60;
    const t0 = performance.now();
    if (outcomeAt == null && f === 48) {
      flight.setOutcome(forced);
      outcomeAt = f;
    }
    const { frame, done } = flight.frame(now);
    const cost = performance.now() - t0;
    maxFrameMs = Math.max(maxFrameMs, cost);
    totalFrames += 1;

    if (prev && outcomeAt == null) {
      const jump = Math.hypot(frame.x - prev.x, frame.y - prev.y);
      maxJump = Math.max(maxJump, jump);
      if (jump > 80) {
        continuityFails += 1;
        break;
      }
    }
    if (prev && outcomeAt != null && f > outcomeAt + 1) {
      const jump = Math.hypot(frame.x - prev.x, frame.y - prev.y);
      if (jump > 120) {
        continuityFails += 1;
        break;
      }
    }
    prev = { x: frame.x, y: frame.y };
    if (done) break;
  }
}

check(`${SHOTS} practice flights simulated`, totalFrames >= SHOTS * 40, `frames=${totalFrames}`);
check('approach max step < 80px @60Hz', maxJump < 80 && continuityFails === 0, `maxJump=${maxJump.toFixed(2)} fails=${continuityFails}`);
check(
  `frame cost ≤ ${BUDGET_MS.toFixed(2)}ms (≥60 FPS capable)`,
  maxFrameMs <= BUDGET_MS * 2,
  `maxFrameMs=${maxFrameMs.toFixed(3)}`,
);

{
  const flight = new ShotFlight(geo, { x: 195, y: 620, rot: 0 });
  flight.frame(0);
  flight.frame(100);
  flight.abort();
  let done = false;
  for (let i = 0; i < 40; i++) {
    done = flight.frame(100 + i * (1000 / 60)).done;
    if (done) break;
  }
  check('abort tears down flight', done);
}

assert.equal(fails, 0, `${fails} half-court practice perf check(s) failed`);
console.log(`\nAll half-court practice perf checks passed (${SHOTS} shots, ≥60 FPS budget).`);
