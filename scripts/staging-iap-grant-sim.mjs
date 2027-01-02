#!/usr/bin/env node
/**
 * Staging-only simulated IAP grants. Never charges Apple. Never targets production.
 *
 *   node scripts/staging-iap-grant-sim.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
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

const PRODUCTS = [
  ['com.1brun.coins.600', 600],
  ['com.1brun.coins.1200', 1200],
  ['com.1brun.coins.2600', 2600],
  ['com.1brun.coins.6000', 6000],
  ['com.1brun.coins.17000', 30000],
  ['com.1brun.premium', 2500],
  ['com.1brun.removeads', 0],
  ['com.1brun.pro.monthly', 0],
];

let fails = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
};

await db.connect();
try {
  await db.query('BEGIN');
  const catalog = await db.query(`select product_id, coins, active from public.iap_product_catalog order by product_id`);
  for (const [id, coins] of PRODUCTS) {
    const row = catalog.rows.find((r) => r.product_id === id);
    check(`${id} catalog grants ${coins}`, row && Number(row.coins) === coins && row.active === true, JSON.stringify(row));
  }

  const uid = randomUUID();
  await db.query(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_anonymous)
     values ($1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, crypt('TempIap9!', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), false)`,
    [uid, `iap-sim-${Date.now()}@example.com`],
  );

  const coins = async () =>
    Number((await db.query(`select coalesce(balance,0)::bigint as b from public.coin_accounts where user_id=$1`, [uid])).rows[0]?.b ?? 0);

  for (const [id, amount] of PRODUCTS) {
    const before = await coins();
    const tx = `sim${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const first = await db.query(
      `select public._iap_apply_transaction($1::uuid, $2, $3, $2, 'Simulated', $4) as r`,
      [uid, tx, id, id === 'com.1brun.pro.monthly' ? new Date(Date.now() + 30 * 864e5).toISOString() : null],
    );
    const after = await coins();
    const granted = after - before;
    const expected = id === 'com.1brun.pro.monthly' ? 1000 : amount;
    check(`${id} first grant ${expected}`, first.rows[0].r?.ok !== false && granted === expected, JSON.stringify({ granted, r: first.rows[0].r }));
    const second = await db.query(
      `select public._iap_apply_transaction($1::uuid, $2, $3, $2, 'Simulated', $4) as r`,
      [uid, tx, id, id === 'com.1brun.pro.monthly' ? new Date(Date.now() + 30 * 864e5).toISOString() : null],
    );
    check(`${id} duplicate transaction grants nothing`, (await coins()) === after, JSON.stringify(second.rows[0].r));
  }
} catch (err) {
  fails += 1;
  console.error('ERROR', err.message);
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
