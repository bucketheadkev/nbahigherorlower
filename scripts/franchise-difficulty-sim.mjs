#!/usr/bin/env node
/**
 * Isolated Franchise season simulations against the live staging catalog.
 * Does not charge coins or write player records.
 *
 *   node scripts/franchise-difficulty-sim.mjs 150
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
const SEASONS = Math.max(1, Number(process.argv[2] || 150));
const SLOTS = ['PG', 'SG', 'SF', 'PF', 'C'];

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

const rating = (p) => (Number(p.sco) + Number(p.sho) + Number(p.def) + Number(p.ply) + Number(p.reb)) / 5;
const money = (n) => Math.round(Number(n) || 0);

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function draft(style, players, teams, budget, reserve, rng) {
  const roster = {};
  const people = new Set();
  let left = budget;
  const pickFrom = (legal, score) => legal.reduce((a, b) => (score(b) > score(a) ? b : a));
  while (Object.keys(roster).length < SLOTS.length) {
    const open = SLOTS.filter((s) => !roster[s]);
    const cap = left - reserve * (open.length - 1);
    const team = teams[Math.floor(rng() * teams.length)].id;
    const legal = players
      .filter((p) => p.team === team && p.price <= cap && !people.has(p.person))
      .flatMap((p) => open.filter((s) => p.eligible.includes(s)).map((s) => ({ p, s })));
    if (!legal.length) continue;
    const unit = left / open.length;
    const score = ({ p, s }) => {
      if (style === 'random') return rng();
      if (style === 'budget') return -Math.abs(p.price - unit) / 1e6 + rng();
      if (style === 'rated') return rating(p) + (s === p.eligible[0] ? 0.01 : 0);
      if (style === 'balance') return rating(p) - Math.abs(p.price - unit) / 2e7;
      if (style === 'attrs') return Number(p.sco) * 1.1 + Number(p.def) + Number(p.reb) * 0.8 + Number(p.sho) + Number(p.ply);
      if (style === 'stars') return p.price;
      if (style === 'mix') return Object.keys(roster).length < 2 ? p.price : rating(p) - p.price / 8e6;
      return rating(p);
    };
    const scored = legal.map((item) => ({ item, n: score(item) }));
    const best = scored.reduce((a, b) => (b.n > a.n ? b : a)).item;
    roster[best.s] = best.p.player_id;
    people.add(best.p.person);
    left -= best.p.price;
  }
  return roster;
}

function setupFor(style, i, coaches, arenas) {
  if (style === 'cheap-setup') return { arena: 'standard', coach: 'balanced' };
  if (style === 'elite-setup') return { arena: 'elite', coach: 'elite' };
  if (style === 'coach-arena') return { arena: arenas[i % arenas.length].id, coach: coaches[i % coaches.length].id };
  if (style === 'attrs' || style === 'rated' || style === 'mix') return { arena: 'premium', coach: 'offensive' };
  return { arena: 'standard', coach: 'balanced' };
}

await db.connect();
const config = (await db.query(`select config from public.fran_config limit 1`)).rows[0].config;
const teams = (await db.query(`select id from public.fran_teams order by idx`)).rows;
const players = (await db.query(`select player_id, person, team, eligible, price, sco, sho, def, ply, reb from public.fran_players`)).rows.map((p) => ({
  ...p,
  price: Number(p.price),
  eligible: p.eligible,
}));
const rewards = config.rewards;
const reserve = Number(config.reserve_per_spot || 12_000_000);
const teamPrice = Number(config.team_price);
const styles = ['random', 'budget', 'rated', 'balance', 'attrs', 'stars', 'mix', 'cheap-setup', 'elite-setup', 'coach-arena'];

console.log(`catalog ${players.length} players, ${teams.length} teams, ${SEASONS} seasons per strategy`);

for (const style of styles) {
  const wins = [];
  const coins = [];
  const bank = [];
  const res = {};
  let playoffs = 0;
  let finals = 0;
  let champs = 0;
  let failed = 0;
  for (let i = 0; i < SEASONS; i += 1) {
    const rng = mulberry32(10_000 + i * 17 + style.length * 91);
    const setup = setupFor(style, i, config.coaches, config.arenas);
    const arenaPrice = Number(config.arenas.find((a) => a.id === setup.arena).price);
    const coachPrice = Number(config.coaches.find((c) => c.id === setup.coach).price);
    const budget = 1_000_000_000 - teamPrice - arenaPrice - coachPrice;
    let roster;
    try {
      roster = draft(style === 'cheap-setup' || style === 'elite-setup' || style === 'coach-arena' ? 'rated' : style, players, teams, budget, reserve, rng);
    } catch {
      failed += 1;
      continue;
    }
    if (Object.keys(roster).length !== 5) {
      failed += 1;
      continue;
    }
    const team = teams[i % teams.length].id;
    const sim = (
      await db.query(`select public._fran_season($1, $2, $3, $4::jsonb, $5::jsonb, $6) as r`, [
        team,
        setup.arena,
        setup.coach,
        JSON.stringify(roster),
        JSON.stringify(config),
        90_000 + i,
      ])
    ).rows[0].r;
    const w = Number(sim.teams?.[team]?.w ?? 0);
    const result = sim.result;
    wins.push(w);
    res[result] = (res[result] || 0) + 1;
    if (result !== 'miss') playoffs += 1;
    if (result === 'finals' || result === 'champion') finals += 1;
    if (result === 'champion') champs += 1;
    coins.push(Number(rewards[result]?.coins || 0));
    bank.push(Number(rewards[result]?.bank || 0));
  }
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const n = wins.length || 1;
  console.log(
    JSON.stringify({
      style,
      seasons: wins.length,
      failed,
      avgWins: Number(avg(wins).toFixed(2)),
      playoffPct: Number(((playoffs / n) * 100).toFixed(1)),
      finalsPct: Number(((finals / n) * 100).toFixed(1)),
      champPct: Number(((champs / n) * 100).toFixed(1)),
      avgCoins: Number(avg(coins).toFixed(2)),
      avgBank: money(avg(bank)),
      results: res,
    }),
  );
}

await db.end();
