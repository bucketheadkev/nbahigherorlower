/**
 * Frame-by-frame visual path audit for Half-Court flight (no browser required).
 * Writes a simple SVG + JSON of sample frames for make/miss styles.
 *
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-halfcourt-flight-visual.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ShotFlight,
  buildFlightGeometry,
  computeCourtLayout,
} from '../lib/tradeup/halfcourt/shotFlight.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(ROOT, 'tmp-halfcourt-flight-audit');
fs.mkdirSync(outDir, { recursive: true });

const layout = computeCourtLayout(390, 844);
const geo = buildFlightGeometry(layout, { x: 195, y: 680, d: 120 }, 48);
const from = { x: 195, y: 680, rot: -10 };

const plans = [
  { make: true, style: 'swish', side: 1, jitter: 0.4, errorHalfWidths: 0 },
  { make: true, style: 'rattle-in', side: -1, jitter: 0.6, errorHalfWidths: 0.8 },
  { make: false, style: 'front-rim', side: 1, jitter: 0.5, errorHalfWidths: -1.2 },
  { make: false, style: 'back-rim', side: -1, jitter: 0.3, errorHalfWidths: 1.4 },
  { make: false, style: 'board', side: 1, jitter: 0.7, errorHalfWidths: 2.8 },
  { make: false, style: 'airball', side: -1, jitter: 0.2, errorHalfWidths: -3 },
];

let fails = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
};

for (const plan of plans) {
  const flight = new ShotFlight(geo, from);
  const samples = [];
  let now = 0;
  let outcomeAt = null;
  let prev = null;
  let maxJump = 0;
  let minY = from.y;
  let crossedRimFromAbove = false;
  let enteredBelow = false;
  let contactAt = null;

  for (let f = 0; f < 320; f++) {
    now += 1000 / 60;
    // Typical resolve latency — confirm mid-rise (not after long hang).
    if (outcomeAt == null && f === 28) {
      flight.setOutcome(plan);
      outcomeAt = f;
    }
    const { frame, events, done } = flight.frame(now);
    minY = Math.min(minY, frame.y);
    for (const e of events) {
      if (
        (e.type === 'net' || e.type === 'rim' || e.type === 'board' || e.type === 'score' || e.type === 'floor') &&
        contactAt == null
      ) {
        contactAt = now / 1000;
      }
    }
    if (prev) {
      const jump = Math.hypot(frame.x - prev.x, frame.y - prev.y);
      maxJump = Math.max(maxJump, jump);
      // Descending into rim region: y should approach rim from above (smaller y is up).
      if (
        plan.make &&
        !frame.front &&
        frame.y <= geo.hoop.rimFrontY + 8 &&
        frame.y >= geo.hoop.rimTopY - 40 &&
        prev.y < frame.y &&
        prev.y < geo.hoop.rimTopY
      ) {
        crossedRimFromAbove = true;
      }
      if (plan.make && frame.y > geo.hoop.rimFrontY + 20 && prev.y > geo.hoop.netBottomY && frame.y < geo.hoop.rimTopY) {
        enteredBelow = true;
      }
    }
    if (f % 4 === 0 || done) {
      samples.push({
        f,
        t: Number((now / 1000).toFixed(3)),
        x: Number(frame.x.toFixed(1)),
        y: Number(frame.y.toFixed(1)),
        front: frame.front,
        opacity: Number(frame.opacity.toFixed(2)),
      });
    }
    prev = { x: frame.x, y: frame.y };
    if (done) break;
  }

  check(`${plan.style} continuous`, maxJump < 140, `maxJump=${maxJump.toFixed(1)}`);
  check(`${plan.style} reaches above rim`, minY < geo.hoop.rimTopY, `minY=${minY.toFixed(1)} rim=${geo.hoop.rimTopY.toFixed(1)}`);
  if (plan.make) {
    check(`${plan.style} descends from above`, crossedRimFromAbove && !enteredBelow, `fromAbove=${crossedRimFromAbove} below=${enteredBelow}`);
  }
  // Release → rim/net contact should land in the premium 1.3–1.7s window (settle/bounce may run longer).
  check(
    `${plan.style} contact ~1.3–1.7s`,
    contactAt != null && contactAt >= 1.15 && contactAt <= 1.85,
    `contactAt=${contactAt?.toFixed(2)}s`,
  );

  // SVG path for visual review
  const pts = samples.map((s) => `${s.x},${s.y}`).join(' ');
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${layout.w}" height="${layout.h}" viewBox="0 0 ${layout.w} ${layout.h}">
  <rect width="100%" height="100%" fill="#03102c"/>
  <circle cx="${geo.hoop.x}" cy="${geo.hoop.rimTopY}" r="${geo.hoop.rimHalfW}" fill="none" stroke="#ffa06e" stroke-width="2"/>
  <line x1="${geo.hoop.x - geo.hoop.rimHalfW}" y1="${geo.hoop.rimTopY}" x2="${geo.hoop.x + geo.hoop.rimHalfW}" y2="${geo.hoop.rimTopY}" stroke="#fff" stroke-width="2"/>
  <circle cx="${geo.apex.x}" cy="${geo.apex.y}" r="4" fill="#4ade80"/>
  <polyline fill="none" stroke="#38bdf8" stroke-width="2" points="${pts}"/>
  ${samples
    .filter((_, i) => i % 3 === 0)
    .map((s) => `<circle cx="${s.x}" cy="${s.y}" r="3" fill="${s.front ? '#f97316' : '#e2e8f0'}"/>`)
    .join('\n  ')}
</svg>`;
  fs.writeFileSync(path.join(outDir, `${plan.style}.svg`), svg);
  fs.writeFileSync(path.join(outDir, `${plan.style}.json`), JSON.stringify({ plan, rimTopY: geo.hoop.rimTopY, apexY: geo.apex.y, samples }, null, 2));
}

if (fails) {
  console.error(`\n${fails} visual path check(s) failed — see ${outDir}`);
  process.exit(1);
}
console.log(`\nVisual path audit OK — SVGs in ${outDir}`);
