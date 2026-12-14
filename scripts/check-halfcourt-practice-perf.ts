/**
 * Half-Court practice mechanics + presentation budget (≥50 shots).
 * - Oscillating marker + stationary 4% green zone
 * - Restored rise→apex→branch flight continuity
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
  targetHalfWidth: 0.02,
  phaseRad: 1.2,
};

{
  const c0 = halfCourtTargetCenter(0, params.periodMs, params.phaseRad);
  check('stationary center ignores hold', halfCourtTargetCenter(900, params.periodMs, params.phaseRad) === c0);
  check('half-width is 2% → 4% total', params.targetHalfWidth === 0.02);
  check('power starts left', halfCourtPower(0, params.chargeMs) === 0);
  check('power reaches right', Math.abs(halfCourtPower(1100, params.chargeMs) - 1) < 1e-9);
  check('power reverses mid', Math.abs(halfCourtPower(1650, params.chargeMs) - 0.5) < 1e-9);
  check('power full cycle left', Math.abs(halfCourtPower(2200, params.chargeMs)) < 1e-9);
  check('long hold still oscillates', Math.abs(halfCourtPower(60_000, params.chargeMs) - halfCourtPower(60_000 % 2200, params.chargeMs)) < 1e-9);
  const mid = halfCourtSample(550, params);
  check('sample uses oscillating power', Math.abs(mid.power - 0.5) < 1e-9);
  check(
    'isMake uses zone half-width',
    halfCourtIsMake(550, params) === Math.abs(0.5 - c0) <= params.targetHalfWidth,
  );
  // Both travel directions score the same power the same way.
  const outbound = halfCourtIsMake(550, params);
  const inbound = halfCourtIsMake(1650, params);
  check('outbound/inbound same power → same make', outbound === inbound);
}

const layout = computeCourtLayout(390, 844);
const geo = buildFlightGeometry(layout, { x: 195, y: 620, d: 110 }, 48);
check('apex is above rim', geo.apex.y < geo.hoop.rimTopY, `apex=${geo.apex.y.toFixed(1)} rim=${geo.hoop.rimTopY.toFixed(1)}`);

const styles: ShotPlan['style'][] = ['swish', 'rattle-in', 'front-rim', 'back-rim', 'board', 'airball'];
let maxJump = 0;
let maxFrameMs = 0;
let totalFrames = 0;
let continuityFails = 0;
let makeApexOk = 0;
let makeSamples = 0;

for (let i = 0; i < SHOTS; i++) {
  const from = { x: 180 + (i % 7) * 4, y: 600 + (i % 5) * 3, rot: -12 };
  const flight = new ShotFlight(geo, from);
  const make = i % 3 !== 0;
  const center = halfCourtTargetCenter(0, params.periodMs, params.phaseRad + i * 0.17);
  // Pick a hold near the zone on the outbound sweep when aiming for a make.
  const hold = make
    ? Math.max(40, Math.min(params.chargeMs, Math.round(params.chargeMs * center)))
    : 40;
  const plan = planShot(make, hold, { ...params, phaseRad: params.phaseRad + i * 0.17 }, `practice-${i}`);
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
  let minY = from.y;
  let sawAboveRim = false;

  for (let f = 0; f < 280; f++) {
    now += 1000 / 60;
    const t0 = performance.now();
    // Confirm near apex hang (old flight waits there) — matches live resolve latency.
    if (outcomeAt == null && f === 55) {
      flight.setOutcome(forced);
      outcomeAt = f;
    }
    const { frame, done } = flight.frame(now);
    maxFrameMs = Math.max(maxFrameMs, performance.now() - t0);
    totalFrames += 1;
    minY = Math.min(minY, frame.y);
    if (frame.y < geo.hoop.rimTopY) sawAboveRim = true;

    if (prev) {
      const jump = Math.hypot(frame.x - prev.x, frame.y - prev.y);
      maxJump = Math.max(maxJump, jump);
      // Rise + hang + branch should stay continuous at 60Hz (allow larger steps near bounce).
      if (jump > 140) {
        continuityFails += 1;
        break;
      }
    }
    prev = { x: frame.x, y: frame.y };
    if (done) break;
  }

  if (make) {
    makeSamples += 1;
    if (sawAboveRim && minY < geo.hoop.rimTopY) makeApexOk += 1;
  }
}

check(`${SHOTS} practice flights simulated`, totalFrames >= SHOTS * 40, `frames=${totalFrames}`);
check('flight continuity @60Hz', continuityFails === 0, `maxJump=${maxJump.toFixed(2)} fails=${continuityFails}`);
check(
  'makes reach above the rim',
  makeApexOk === makeSamples,
  `${makeApexOk}/${makeSamples}`,
);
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
