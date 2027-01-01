/**
 * Builds the Franchise player table.
 *
 *   npm run build:franchise-players
 *
 * Existing cards come from the same roster data and the same price resolver Classic uses, so a player
 * costs exactly what he costs there. Extra players come from data/franchise/exclusive-players.txt and
 * only ever reach fran_players. Writes supabase/migrations/20270102_1_franchise_mode_players.sql.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { getEligiblePositions } from '../lib/tradeup/alternatePositions';
import { resolveAuthoritativePlayerValue } from '../lib/tradeup/billionDollar';
import { DECADE_ERAS, decadePlayerToTradePlayer, type DecadeRosterPlayer } from '../lib/tradeup/decadeRosters';
import { TEAMS } from '../lib/tradeup/teams';
import type { Position } from '../lib/tradeup/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const rosters = require('../lib/tradeup/data/decadeRosters.json') as Record<string, Record<string, DecadeRosterPlayer[]>>;
const seats = require('../data/classic-player-seat-values.json') as { player_id: string; value_pg: number }[];
const gap = require('../data/decades/gap-report.json') as { missing: { era: string; team: string; name: string }[] };

const M = 1_000_000;
const POS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const KEYS = ['sco', 'sho', 'def', 'ply', 'reb'] as const;
type Key = (typeof KEYS)[number];
type Ratings = Record<Key, number>;

const slug = (name: string) =>
  name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48);

/** The same man under two names must never be drafted twice. */
const SAME_PERSON: Record<string, string> = {
  metta_world_peace: 'ron_artest',
  mahdi_abdul_rahman: 'walt_hazzard',
  ike_austin: 'isaac_austin',
};
const person = (s: string) => SAME_PERSON[s] ?? s;

/** Known specialists the box score under-rates, mostly because the pool has no steals or 3-point data. */
const SHOOTERS = `stephen_curry klay_thompson ray_allen reggie_miller kyle_korver steve_nash steve_kerr dale_ellis larry_bird
 peja_stojakovic dirk_nowitzki kevin_durant damian_lillard james_harden jj_redick j_j_redick buddy_hield duncan_robinson joe_harris
 mark_price dell_curry seth_curry craig_hodges hubert_davis tim_legler jeff_hornacek glen_rice chris_mullin drazen_petrovic
 dennis_scott allan_houston wesley_person michael_redd rashard_lewis mike_miller jason_kapono jason_terry danny_green
 bradley_beal cj_mccollum c_j_mccollum devin_booker kyrie_irving trae_young luke_kennard desmond_bane tyrese_haliburton
 bojan_bogdanovic kevin_love karl_anthony_towns danny_ainge michael_adams eddie_house anthony_morrow brent_barry
 jerry_west pete_maravich rick_barry world_b_free kiki_vandeweghe kyle_lowry paul_george khris_middleton jamal_murray
 eric_gordon wesley_matthews davis_bertans patty_mills bobby_portis brook_lopez ryan_anderson channing_frye sam_perkins
 terry_porter vernon_maxwell john_starks nick_anderson tim_hardaway_jr malik_beasley jalen_brunson sam_hauser`.split(/\s+/);
const DEFENDERS = `bill_russell ben_wallace dikembe_mutombo hakeem_olajuwon rudy_gobert david_robinson tim_duncan kevin_garnett
 scottie_pippen michael_jordan gary_payton dennis_rodman sidney_moncrief bobby_jones bruce_bowen tony_allen ron_artest
 metta_world_peace kawhi_leonard draymond_green marcus_smart jrue_holiday patrick_beverley andre_iguodala shane_battier
 mark_eaton alvin_robertson mookie_blaylock nate_thurmond wes_unseld dave_debusschere walt_frazier jerry_sloan norm_van_lier
 dave_cowens tree_rollins manute_bol marcus_camby theo_ratliff alonzo_mourning shawn_marion andrei_kirilenko tyson_chandler
 joakim_noah dwight_howard anthony_davis bam_adebayo giannis_antetokounmpo victor_wembanyama evan_mobley jaren_jackson_jr
 matisse_thybulle alex_caruso og_anunoby mikal_bridges herbert_jones derrick_white lu_dort luguentz_dort dyson_daniels
 michael_cooper dennis_johnson maurice_cheeks t_r_dunn paul_pressey derrick_mckey derek_harper nate_mcmillan doug_christie
 eddie_jones raja_bell trevor_ariza thabo_sefolosha luc_mbah_a_moute p_j_tucker jae_crowder kenyon_martin serge_ibaka
 larry_nance elvin_hayes wilt_chamberlain kareem_abdul_jabbar george_gervin_x ben_simmons robert_williams chet_holmgren
 amen_thompson dwyane_wade kobe_bryant jason_kidd clifford_robinson bo_outlaw`.split(/\s+/);

/** Rebound-heavy early eras are brought back to a modern game. */
const ERA: Record<string, { pts: number; reb: number; ast: number; sho: number }> = {
  '1960s': { pts: 0.93, reb: 0.68, ast: 1.12, sho: -5 },
  '1970s': { pts: 0.97, reb: 0.82, ast: 1.06, sho: -4 },
  '1980s': { pts: 0.97, reb: 0.95, ast: 0.98, sho: -2 },
  '1990s': { pts: 1.02, reb: 0.98, ast: 1, sho: 1 },
  '2000s': { pts: 1.05, reb: 1, ast: 1.05, sho: 2 },
  '2010s': { pts: 1.02, reb: 1, ast: 1, sho: 3 },
  '2020s': { pts: 0.96, reb: 1, ast: 0.96, sho: 4 },
};
const BASE: Record<Position, Ratings> = {
  PG: { sco: 0, sho: 60, def: 53, ply: 0, reb: 0 },
  SG: { sco: 0, sho: 64, def: 55, ply: 0, reb: 0 },
  SF: { sco: 0, sho: 58, def: 57, ply: 0, reb: 0 },
  PF: { sco: 0, sho: 47, def: 60, ply: 0, reb: 0 },
  C: { sco: 0, sho: 36, def: 64, ply: 0, reb: 0 },
};
/** What a player with no stats on file leans toward at his position. */
const LEAN: Record<Position, Ratings> = {
  PG: { sco: 0, sho: 3, def: -3, ply: 11, reb: -11 },
  SG: { sco: 3, sho: 7, def: -1, ply: 0, reb: -9 },
  SF: { sco: 1, sho: 3, def: 1, ply: -3, reb: -2 },
  PF: { sco: 0, sho: -7, def: 3, ply: -8, reb: 12 },
  C: { sco: -2, sho: -16, def: 8, ply: -9, reb: 19 },
};

/** Price sets the level, with less added per dollar near the top, so depth is worth buying. */
export const overallFor = (dollars: number) => 38 + 57 * Math.pow(Math.max(0, dollars / M - 9) / 199, 0.62);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const mean = (r: Ratings) => KEYS.reduce((a, k) => a + r[k], 0) / KEYS.length;

/** Keep the shape, set the average to the level the price bought (plus a small steal or reach). */
function settle(shape: Ratings, overall: number, edge: number): Ratings {
  const mid = mean(shape);
  const out = {} as Ratings;
  for (const k of KEYS) out[k] = Math.round(clamp(overall + edge + clamp(shape[k] - mid, -24, 24), 18, 99));
  return out;
}

function fromStats(p: DecadeRosterPlayer, era: string, id: string, overall: number): Ratings {
  const e = ERA[era]!;
  const pts = p.ppg * e.pts;
  const raw: Ratings = {
    sco: 32 + pts * 2.35,
    sho: BASE[p.pos].sho + e.sho + pts * 0.45 + (SHOOTERS.includes(id) ? 17 : 0),
    def: BASE[p.pos].def + Math.min(18, p.bpg * 7) + (overall - 60) * 0.2 + (DEFENDERS.includes(id) ? 17 : 0),
    ply: 30 + p.apg * e.ast * 7,
    reb: 27 + p.rpg * e.reb * 5,
  };
  const edge = clamp((mean(raw) - overall) * 0.25, -4, 4);
  const shape = {} as Ratings;
  for (const k of KEYS) shape[k] = raw[k] * 0.72 + overall * 0.28;
  return settle(shape, overall, edge);
}

const TAG: Record<string, Key> = { S: 'sho', D: 'def', P: 'ply', R: 'reb', O: 'sco' };
function fromTags(pos: Position, tags: string, overall: number): Ratings {
  const shape = { ...LEAN[pos] };
  for (const t of tags) shape[TAG[t]!] += tags.length > 1 ? 9 : 13;
  return settle(shape, overall, 1);
}

type Card = { id: string; person: string; name: string; team: string; era: string; eligible: Position[]; price: number; r: Ratings; exclusive: boolean };
const cards = new Map<string, Card>();
const teamIds = new Set(TEAMS.map((t) => t.id));
const problems: string[] = [];

for (const era of DECADE_ERAS) {
  for (const [team, list] of Object.entries(rosters[era] ?? {})) {
    if (!teamIds.has(team)) continue;
    for (const row of list) {
      const p = decadePlayerToTradePlayer(row, team, era);
      if (cards.has(p.id)) continue;
      const s = slug(p.name);
      const price = resolveAuthoritativePlayerValue(p);
      const eligible = getEligiblePositions(p);
      cards.set(p.id, {
        id: p.id, person: person(s), name: p.name, team, era, price, exclusive: false,
        eligible: [p.primaryPosition, ...eligible.filter((x) => x !== p.primaryPosition)],
        r: fromStats(row, era, s, overallFor(price)),
      });
    }
  }
}
const classicCount = cards.size;
for (const row of seats) {
  const c = cards.get(row.player_id);
  if (c && c.price !== row.value_pg) problems.push(`price differs from Classic: ${row.player_id} ${c.price} vs ${row.value_pg}`);
}

const known = new Set(gap.missing.map((m) => `${m.team}|${m.era}|${slug(m.name)}`));
fs.readFileSync(path.join(ROOT, 'data/franchise/exclusive-players.txt'), 'utf8').split(/\r?\n/).forEach((line, i) => {
  if (!line.trim() || line.startsWith('#')) return;
  const [team, era, name, elig, price, tags] = line.split('|').map((x) => x.trim());
  const at = `line ${i + 1} (${team} ${era} ${name})`;
  const eligible = (elig ?? '').split(',') as Position[];
  const millions = Number(price);
  if (!teamIds.has(team!)) return void problems.push(`${at}: unknown team`);
  if (!eligible.length || eligible.some((p) => !POS.includes(p))) return void problems.push(`${at}: bad positions`);
  if (!(millions >= 5 && millions <= 75)) return void problems.push(`${at}: price must be 5 to 75`);
  if (![...(tags ?? '')].every((t) => TAG[t])) return void problems.push(`${at}: bad strengths`);
  const s = slug(name!);
  const id = `hist_${era}_${team}_${s}`;
  if (cards.has(id)) return void problems.push(`${at}: already in the pool`);
  if (!known.has(`${team}|${era}|${s}`)) return void problems.push(`${at}: not listed for that team and era`);
  cards.set(id, { id, person: person(s), name: name!, team: team!, era: era!, eligible, price: millions * M, exclusive: true, r: fromTags(eligible[0]!, tags ?? '', overallFor(millions * M)) });
});

if (problems.length) {
  console.error(`${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

const all = [...cards.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
const esc = (s: string) => s.replace(/'/g, "''");
const rows = all.map((c) =>
  `('${esc(c.id)}','${esc(c.person)}','${esc(c.name)}','${c.team}','${c.era}','{${c.eligible.join(',')}}',${c.price},${KEYS.map((k) => c.r[k]).join(',')},${c.exclusive})`);
const out: string[] = [
  '-- Franchise player table. Generated by scripts/build-franchise-players.ts; do not edit by hand.',
  '-- Used by Franchise only. Classic, 1v1 and Bounty keep their own tables, which this never touches.',
  '-- Safe to re-run.',
  'BEGIN;',
  `CREATE TABLE IF NOT EXISTS public.fran_players (
  player_id text PRIMARY KEY,
  person text NOT NULL,
  name text NOT NULL,
  team text NOT NULL,
  era text NOT NULL,
  eligible text[] NOT NULL,
  price bigint NOT NULL CHECK (price > 0),
  sco smallint NOT NULL, sho smallint NOT NULL, def smallint NOT NULL, ply smallint NOT NULL, reb smallint NOT NULL,
  exclusive boolean NOT NULL DEFAULT false
);`,
  'CREATE INDEX IF NOT EXISTS fran_players_team_idx ON public.fran_players (team, price);',
  'ALTER TABLE public.fran_players ENABLE ROW LEVEL SECURITY;',
  'REVOKE ALL ON TABLE public.fran_players FROM PUBLIC, anon, authenticated;',
];
for (let i = 0; i < rows.length; i += 400) {
  out.push(`INSERT INTO public.fran_players (player_id,person,name,team,era,eligible,price,sco,sho,def,ply,reb,exclusive) VALUES\n${rows.slice(i, i + 400).join(',\n')}
ON CONFLICT (player_id) DO UPDATE SET person=excluded.person,name=excluded.name,team=excluded.team,era=excluded.era,eligible=excluded.eligible,price=excluded.price,sco=excluded.sco,sho=excluded.sho,def=excluded.def,ply=excluded.ply,reb=excluded.reb,exclusive=excluded.exclusive;`);
}
out.push('COMMIT;', '');
const file = path.join(ROOT, 'supabase/migrations/20270102_1_franchise_mode_players.sql');
fs.writeFileSync(file, out.join('\n'), 'utf8');

const bands = [[5, 15], [15, 30], [30, 50], [50, 75]] as const;
let thin = 0;
const gaps: string[] = [];
for (const t of TEAMS) for (const p of POS) bands.forEach(([lo, hi], b) => {
  const n = new Set(all.filter((c) => c.team === t.id && c.eligible[0] === p && c.price >= lo * M && c.price < hi * M).map((c) => c.person)).size;
  if (n < 2) { thin += 1; if (n === 0) gaps.push(`${t.id} ${p} $${lo}-${hi}M`); }
});
console.log(`${classicCount} Classic cards at unchanged prices + ${all.length - classicCount} Franchise-only = ${all.length}`);
console.log(`spots with fewer than 2 primary players: ${thin} of 600; with none: ${gaps.length}${gaps.length ? ` (${gaps.join(', ')})` : ''}`);
for (const n of ['stephen_curry', 'bill_russell', 'steve_nash', 'dennis_rodman', 'shane_battier', 'kyle_korver', 'shaquille_o_neal']) {
  const c = all.find((x) => x.person === n);
  if (c) console.log(`  ${c.name} ${c.era} ${c.team} $${c.price / M}M ${JSON.stringify(c.r)}`);
}
