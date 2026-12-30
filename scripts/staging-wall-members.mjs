#!/usr/bin/env node
/**
 * Fills the staging Wall of Fame with simulated members, for testing it at scale. Staging only.
 *
 *   node scripts/staging-wall-members.mjs            tops the wall up to 4,000 simulated members
 *   node scripts/staging-wall-members.mjs 10000      or to any other number
 *   node scripts/staging-wall-members.mjs --remove   takes every simulated member off again
 *
 * They have no Bank, runs or password, so they appear on the wall and nowhere else. About one in
 * nine has not made a jersey yet.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
const MAIL = '@wall-sim.invalid';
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
const pg = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'))('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
const count = async () => (await db.query('SELECT count(*)::int AS n FROM auth.users WHERE email LIKE $1', [`%${MAIL}`])).rows[0].n;

const FIRST = ['Marcus', 'Jaylen', 'Dre', 'Tyrese', 'Malik', 'Devin', 'Coach', 'Big', 'Lil', 'Trey', 'Isaiah', 'Mateo', 'Luka', 'Nico', 'Andre', 'Zion', 'Kobe', 'Jordan', 'Cam', 'Scottie', 'Amari', 'Darius', 'Quinn', 'Rico', 'Santi', 'Theo', 'Omar', 'Jamal', 'Kenji', 'Elijah'];
const LAST = ['Buckets', 'Hoops', 'Handles', 'Splash', 'Dimes', 'Glass', 'Clutch', 'Swish', 'Brooks', 'Rivera', 'Carter', 'Hayes', 'Okafor', 'Reed', 'Santos', 'Banks', 'Wells', 'Foster', 'Monroe', 'Price', 'Stone', 'Cruz', 'Lane', 'Fox', 'West'];
const TEAMS = ['ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE', 'DET', 'IND', 'MIA', 'MIL', 'NYK', 'ORL', 'PHI', 'TOR', 'WAS', 'DAL', 'DEN', 'GSW', 'HOU', 'LAC', 'LAL', 'MEM', 'MIN', 'NOP', 'OKC', 'PHX', 'POR', 'SAC', 'SAS', 'UTA'];

let seed = 20261231;
const roll = (n) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * n);
};
const pick = (list) => list[roll(list.length)];

try {
  const have = await count();
  if (process.argv.includes('--remove')) {
    await db.query('DELETE FROM auth.users WHERE email LIKE $1', [`%${MAIL}`]);
    console.log(`Removed ${have - (await count())} simulated members.`);
  } else {
    const goal = Number(process.argv[2]) || 4000;
    for (let at = have; at < goal; at += 1000) {
      const rows = [];
      for (let i = at; i < Math.min(goal, at + 1000); i += 1) {
        const [a, b] = [pick(FIRST), pick(LAST)];
        const styles = [`${a} ${b}`, b, a, `${a[0]}. ${b}`, `${a}${roll(99)}`, `THE ${b}`];
        const name = styles.map((s) => s.toUpperCase()).filter((s) => s.length <= 12);
        const n = roll(101);
        rows.push({
          mail: `${i}${MAIL}`,
          user: `${a}${b}_${i}`.slice(0, 20),
          days: ((goal - i) / goal) * 400 + roll(1000) / 1000,
          name: roll(9) ? pick(name) : null,
          num: n === 100 ? '00' : String(n),
          team: pick(TEAMS),
        });
      }
      await db.query(
        `WITH r AS (SELECT *, gen_random_uuid() AS id, now() - days * interval '1 day' AS t
                    FROM jsonb_to_recordset($1::jsonb) AS x(mail text, "user" text, days float8, name text, num text, team text)),
         u AS (INSERT INTO auth.users (instance_id, id, aud, role, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
               SELECT '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', mail, t, t, '{}', '{}' FROM r RETURNING id)
         SELECT jsonb_agg(to_jsonb(r)) AS made, (SELECT count(*) FROM u) FROM r`,
        [JSON.stringify(rows)],
      ).then(async ({ rows: [{ made }] }) => {
        const all = JSON.stringify(made);
        const from = `jsonb_to_recordset($1::jsonb) AS x(id uuid, "user" text, t timestamptz, name text, num text, team text)`;
        await db.query(`INSERT INTO public.profiles (user_id, username) SELECT id, "user" FROM ${from}`, [all]);
        await db.query(`INSERT INTO public.wall_of_fame (user_id, inducted_at, balance_at_induction) SELECT id, t, 1000000000 FROM ${from}`, [all]);
        await db.query(`INSERT INTO public.wall_jerseys (user_id, name, number, team) SELECT id, name, num, team FROM ${from} WHERE name IS NOT NULL`, [all]);
      });
    }
    await db.query('ANALYZE public.wall_of_fame');
    await db.query('ANALYZE public.wall_jerseys');
    await db.query('ANALYZE public.profiles');
    console.log(`${await count()} simulated members on the staging wall.`);
  }
} finally {
  await db.end();
}
