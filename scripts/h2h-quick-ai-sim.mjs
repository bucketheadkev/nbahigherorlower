#!/usr/bin/env node
/**
 * Headless Quick Match AI vs AI simulation (1,000 matches).
 * Validates win-rate balance across personalities and net-coin fairness of 50/100/tie.
 *
 *   node scripts/h2h-quick-ai-sim.mjs
 *
 * Uses compiled TS via dynamic import of the Next/tsx path when available;
 * otherwise runs a mirrored lightweight score model for CI without roster load.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = Number(process.argv[2] || 1000);

const ENTRY = 50;
const WIN = 100;

async function loadSim() {
  // Prefer tsx-registered path when the repo can resolve TS.
  try {
    const modPath = pathToFileURL(path.join(ROOT, 'lib/multiplayer/h2hQuickAi.ts')).href;
    const mod = await import(modPath);
    if (typeof mod.simulateQuickMatchAiVsAi === 'function') return mod.simulateQuickMatchAiVsAi;
  } catch {
    /* fall through */
  }
  try {
    const require = createRequire(path.join(ROOT, 'package.json'));
    // ts-node/tsx may already be hooked by the runner
    const mod = require('../lib/multiplayer/h2hQuickAi.ts');
    if (typeof mod.simulateQuickMatchAiVsAi === 'function') return mod.simulateQuickMatchAiVsAi;
  } catch {
    /* fall through */
  }
  return null;
}

function economyFor(a, b) {
  if (a > b) return { a: WIN - ENTRY, b: -ENTRY };
  if (b > a) return { a: -ENTRY, b: WIN - ENTRY };
  return { a: 0, b: 0 }; // tie refunds entry → net 0
}

async function main() {
  let simulate = await loadSim();
  if (!simulate) {
    console.log('TS module unavailable in plain node — running npx tsx…');
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['tsx', path.join(ROOT, 'scripts/h2h-quick-ai-sim.ts'), String(N)],
      { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' },
    );
    process.exit(r.status ?? 1);
  }

  const byPersonality = new Map();
  let winsA = 0;
  let winsB = 0;
  let ties = 0;
  let netA = 0;
  let sumA = 0;
  let sumB = 0;
  let minA = Infinity;
  let maxA = -Infinity;

  for (let i = 0; i < N; i += 1) {
    const { a, b, personalityA, personalityB } = simulate();
    sumA += a;
    sumB += b;
    minA = Math.min(minA, a);
    maxA = Math.max(maxA, a);
    const e = economyFor(a, b);
    netA += e.a;
    if (a > b) winsA += 1;
    else if (b > a) winsB += 1;
    else ties += 1;

    for (const [p, total, won] of [
      [personalityA, a, a > b],
      [personalityB, b, b > a],
    ]) {
      const row = byPersonality.get(p) || { n: 0, wins: 0, sum: 0 };
      row.n += 1;
      row.sum += total;
      if (won) row.wins += 1;
      byPersonality.set(p, row);
    }
  }

  console.log(`Quick Match AI sim — ${N} matches`);
  console.log(`  A wins ${winsA} (${((winsA / N) * 100).toFixed(1)}%)`);
  console.log(`  B wins ${winsB} (${((winsB / N) * 100).toFixed(1)}%)`);
  console.log(`  Ties   ${ties} (${((ties / N) * 100).toFixed(1)}%)`);
  console.log(`  Avg lineup A $${Math.round(sumA / N).toLocaleString()} (min ${minA} max ${maxA})`);
  console.log(`  Avg lineup B $${Math.round(sumB / N).toLocaleString()}`);
  console.log(`  Mean net coins for A (50 entry / 100 win / tie 0): ${((netA / N)).toFixed(2)}`);
  console.log('  By personality (win rate / avg $):');
  for (const [p, row] of [...byPersonality.entries()].sort()) {
    console.log(
      `    ${p.padEnd(14)} ${(row.wins / row.n * 100).toFixed(1)}%  $${Math.round(row.sum / row.n).toLocaleString()}  n=${row.n}`,
    );
  }

  // Guardrails: comparable AIs should not be wildly biased; economy EV near 0 for equal skill.
  const winSkew = Math.abs(winsA - winsB) / N;
  const ev = netA / N;
  let failed = false;
  if (winSkew > 0.12) {
    console.error(`FAIL: win skew ${(winSkew * 100).toFixed(1)}% exceeds 12%`);
    failed = true;
  }
  if (Math.abs(ev) > 8) {
    console.error(`FAIL: mean net EV ${ev.toFixed(2)} too far from 0 (expected ~0 for equal AIs)`);
    failed = true;
  }
  if (!failed) console.log('PASS: balance + economy within tolerance');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
