#!/usr/bin/env node
/**
 * Isolated check: user-controlled Franchise team vs the other 29 generated teams.
 * Staging catalog only. No player records written.
 *
 *   node scripts/franchise-user-bias-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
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

await db.connect();
const config = (await db.query(`select config from public.fran_config limit 1`)).rows[0].config;
const teams = (await db.query(`select id from public.fran_teams order by idx`)).rows;
const players = (await db.query(`select player_id, person, team, eligible, price, sco, sho, def, ply, reb from public.fran_players`)).rows;
const byId = new Map(players.map((p) => [p.player_id, p]));

function draftRated(budget, reserve) {
  const SLOTS = ['PG', 'SG', 'SF', 'PF', 'C'];
  const roster = {};
  const people = new Set();
  let left = budget;
  while (Object.keys(roster).length < 5) {
    const open = SLOTS.filter((s) => !roster[s]);
    const cap = left - reserve * (open.length - 1);
    const team = teams[Math.floor(Math.random() * teams.length)].id;
    const legal = players
      .filter((p) => p.team === team && Number(p.price) <= cap && !people.has(p.person))
      .flatMap((p) => open.filter((s) => p.eligible.includes(s)).map((s) => ({ p, s })));
    if (!legal.length) continue;
    const scored = legal.map((item) => ({ item, n: rating(item.p) }));
    const best = scored.reduce((a, b) => (b.n > a.n ? b : a)).item;
    roster[best.s] = best.p.player_id;
    people.add(best.p.person);
    left -= Number(best.p.price);
  }
  return roster;
}

const reserve = Number(config.reserve_per_spot || 12_000_000);
const budget = 1_000_000_000 - Number(config.team_price) - Number(config.arenas.find((a) => a.id === 'standard').price) - Number(config.coaches.find((c) => c.id === 'balanced').price);
let userWins = 0;
let leagueWins = 0;
let userRankBetter = 0;
const N = 40;
for (let i = 0; i < N; i += 1) {
  const roster = draftRated(budget, reserve);
  const team = teams[i % teams.length].id;
  const sim = (
    await db.query(`select public._fran_season($1, $2, $3, $4::jsonb, $5::jsonb, $6) as r`, [
      team,
      'standard',
      'balanced',
      JSON.stringify(roster),
      JSON.stringify(config),
      120_000 + i,
    ])
  ).rows[0].r;
  const rows = Object.entries(sim.teams || {}).map(([id, t]) => ({ id, w: Number(t.w || 0), ovr: Number(t.ovr || t.rating || 0) }));
  const me = rows.find((r) => r.id === team);
  const others = rows.filter((r) => r.id !== team);
  const avgOther = others.reduce((a, b) => a + b.w, 0) / others.length;
  userWins += me?.w || 0;
  leagueWins += avgOther;
  const stronger = Object.values(roster).reduce((a, id) => a + rating(byId.get(id) || {}), 0) / 5;
  if ((me?.w || 0) >= avgOther) userRankBetter += 1;
  if (i === 0) console.log(JSON.stringify({ sampleTeam: team, userWins: me?.w, avgOther: Number(avgOther.toFixed(2)), rosterRating: Number(stronger.toFixed(2)), keys: Object.keys(sim.teams?.[team] || {}) }));
}
console.log(JSON.stringify({
  seasons: N,
  userAvgWins: Number((userWins / N).toFixed(2)),
  otherAvgWins: Number((leagueWins / N).toFixed(2)),
  userAtOrAboveLeaguePct: Number(((userRankBetter / N) * 100).toFixed(1)),
}));
await db.end();
