/**
 * Apply client market adjust to classic_player_seat_values
 * (cut then raise: pub $203–210M +$1M; pub $180–196M +$5M).
 * Classic submit + H2H v2 both read this table. Community Vote uses the client resolver.
 * Re-run after regenerating data/classic-player-seat-values.json (npm run generate:leaderboard-values).
 *
 * Usage:
 *   TARGET=production node scripts/_apply-market-cut-seat-values.mjs
 *   TARGET=staging node scripts/_apply-market-cut-seat-values.mjs
 *   TARGET=production DRY_RUN=1 node scripts/_apply-market-cut-seat-values.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = (process.env.TARGET || '').toLowerCase();
const DRY = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const PROD = 'rqogjyjfatnyuoorvyix';
const STAGING = 'wxifsgypdyrruxybcrcw';

function loadEnv(file) {
  const out = {};
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) return out;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

if (TARGET !== 'production' && TARGET !== 'staging') {
  console.error('Set TARGET=production or TARGET=staging');
  process.exit(2);
}

const envFile = TARGET === 'production' ? '.env.production.local' : '.env.staging.local';
const env = loadEnv(envFile);
const url =
  TARGET === 'production'
    ? env.PRODUCTION_DATABASE_URL
    : env.STAGING_DATABASE_URL || env.DATABASE_URL;
const expectHost = TARGET === 'production' ? PROD : STAGING;
if (!url || !url.includes(expectHost)) {
  console.error(`Missing/wrong DB URL in ${envFile} (need host ${expectHost})`);
  process.exit(2);
}

const catalog = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data/classic-player-seat-values.json'), 'utf8'),
);
if (!Array.isArray(catalog) || catalog.length < 1000) {
  console.error('catalog looks wrong', catalog?.length);
  process.exit(3);
}

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();

const before = await db.query(
  `select player_id,
          value_pg::bigint as value_pg, value_sg::bigint as value_sg,
          value_sf::bigint as value_sf, value_pf::bigint as value_pf, value_c::bigint as value_c,
          primary_position
   from public.classic_player_seat_values`,
);
const byId = Object.fromEntries(before.rows.map((r) => [r.player_id, r]));

const updates = [];
const inserts = [];
for (const row of catalog) {
  const cur = byId[row.player_id];
  if (!cur) {
    inserts.push(row);
    continue;
  }
  const same =
    Number(cur.value_pg) === row.value_pg &&
    Number(cur.value_sg) === row.value_sg &&
    Number(cur.value_sf) === row.value_sf &&
    Number(cur.value_pf) === row.value_pf &&
    Number(cur.value_c) === row.value_c &&
    cur.primary_position === row.primary_position;
  if (!same) updates.push({ old: cur, next: row });
}

const changedHigh = updates.filter((u) => {
  const o = Math.max(
    Number(u.old.value_pg),
    Number(u.old.value_sg),
    Number(u.old.value_sf),
    Number(u.old.value_pf),
    Number(u.old.value_c),
  );
  return o >= 180_000_000;
});

const samples = changedHigh.slice(0, 12).map((u) => ({
  id: u.next.player_id,
  old: Number(u.old.value_pg),
  next: u.next.value_pg,
  delta: u.next.value_pg - Number(u.old.value_pg),
}));

console.log(
  JSON.stringify(
    {
      target: TARGET,
      host: expectHost,
      dry: DRY,
      catalog: catalog.length,
      dbRows: before.rows.length,
      updates: updates.length,
      inserts: inserts.length,
      updatesFrom180Plus: changedHigh.length,
      samples,
    },
    null,
    2,
  ),
);

if (DRY) {
  await db.end();
  process.exit(0);
}

const BATCH = 200;
const all = [...updates.map((u) => u.next), ...inserts];
await db.query('begin');
try {
  for (let i = 0; i < all.length; i += BATCH) {
    const chunk = all.slice(i, i + BATCH);
    const values = [];
    const params = [];
    let n = 1;
    for (const r of chunk) {
      values.push(
        `($${n++}, $${n++}, $${n++}::bigint, $${n++}::bigint, $${n++}::bigint, $${n++}::bigint, $${n++}::bigint)`,
      );
      params.push(
        r.player_id,
        r.primary_position,
        r.value_pg,
        r.value_sg,
        r.value_sf,
        r.value_pf,
        r.value_c,
      );
    }
    await db.query(
      `insert into public.classic_player_seat_values
         (player_id, primary_position, value_pg, value_sg, value_sf, value_pf, value_c)
       values ${values.join(',')}
       on conflict (player_id) do update set
         primary_position = excluded.primary_position,
         value_pg = excluded.value_pg,
         value_sg = excluded.value_sg,
         value_sf = excluded.value_sf,
         value_pf = excluded.value_pf,
         value_c = excluded.value_c`,
      params,
    );
  }

  // Spot-check new bands on primary seats.
  const dirk = await db.query(
    `select value_pf, value_c from public.classic_player_seat_values
     where player_id = 'hist_2010s_DAL_dirk_nowitzki'`,
  );
  const mj = await db.query(
    `select value_sg from public.classic_player_seat_values
     where player_id = 'hist_1990s_CHI_michael_jordan'`,
  );
  const reggie = await db.query(
    `select value_sg from public.classic_player_seat_values
     where player_id = 'hist_1990s_IND_reggie_miller'`,
  );
  const wiltGsw = await db.query(
    `select value_c from public.classic_player_seat_values
     where player_id = 'hist_1960s_GSW_wilt_chamberlain'`,
  );

  await db.query('commit');
  console.log(
    JSON.stringify(
      {
        ok: true,
        applied: all.length,
        spot: {
          dirk: dirk.rows[0],
          mj90: mj.rows[0],
          reggie: reggie.rows[0],
          wiltGsw: wiltGsw.rows[0],
        },
      },
      null,
      2,
    ),
  );
} catch (err) {
  await db.query('rollback');
  console.error(err);
  process.exit(1);
} finally {
  await db.end();
}
