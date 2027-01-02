/**
 * tsx entry for Quick Match AI vs AI simulation.
 *   npx tsx scripts/h2h-quick-ai-sim.ts [N=1000]
 */
import { simulateQuickMatchAiVsAi } from '../lib/multiplayer/h2hQuickAi';

const N = Number(process.argv[2] || 1000);
const ENTRY = 100;
const WIN = 200;

const byPersonality = new Map<string, { n: number; wins: number; sum: number }>();
let winsA = 0;
let winsB = 0;
let ties = 0;
let netA = 0;
let sumA = 0;
let sumB = 0;

for (let i = 0; i < N; i += 1) {
  const { a, b, personalityA, personalityB } = simulateQuickMatchAiVsAi();
  sumA += a;
  sumB += b;
  if (a > b) {
    winsA += 1;
    netA += WIN - ENTRY;
  } else if (b > a) {
    winsB += 1;
    netA -= ENTRY;
  } else {
    ties += 1;
  }

  for (const [p, total, won] of [
    [personalityA, a, a > b] as const,
    [personalityB, b, b > a] as const,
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
console.log(`  Avg lineup A $${Math.round(sumA / N).toLocaleString()}`);
console.log(`  Avg lineup B $${Math.round(sumB / N).toLocaleString()}`);
console.log(`  Mean net coins for A: ${(netA / N).toFixed(2)}`);
console.log('  By personality:');
for (const [p, row] of [...byPersonality.entries()].sort()) {
  console.log(
    `    ${p.padEnd(14)} ${((row.wins / row.n) * 100).toFixed(1)}%  $${Math.round(row.sum / row.n).toLocaleString()}  n=${row.n}`,
  );
}

const winSkew = Math.abs(winsA - winsB) / N;
const ev = netA / N;
let failed = false;
if (winSkew > 0.12) {
  console.error(`FAIL: win skew ${(winSkew * 100).toFixed(1)}% exceeds 12%`);
  failed = true;
}
if (Math.abs(ev) > 8) {
  console.error(`FAIL: mean net EV ${ev.toFixed(2)} too far from 0`);
  failed = true;
}
if (!failed) console.log('PASS: balance + economy within tolerance');
process.exit(failed ? 1 : 0);
