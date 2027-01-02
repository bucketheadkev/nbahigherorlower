#!/usr/bin/env node
/**
 * Staging-only account deletion check. Creates one throwaway user, then rolls back.
 *
 *   node scripts/staging-delete-account-test.mjs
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
let fails = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
};

await db.connect();
try {
  await db.query('BEGIN');
  const uid = randomUUID();
  await db.query(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_anonymous)
     values ($1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, crypt('TempDel9!', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), false)`,
    [uid, `del-${Date.now()}@example.com`],
  );
  await db.query(`insert into public.profiles (user_id, username) values ($1, $2) on conflict (user_id) do update set username = excluded.username`, [
    uid,
    `del${Date.now().toString(36).slice(-6)}`,
  ]);
  await db.query(`select public.coin_post($1::uuid, 25, 'admin_adjustment', $2, '{}'::jsonb)`, [uid, `del:${randomUUID()}`]);
  await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated', aud: 'authenticated' })]);
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
  await db.query('SET LOCAL ROLE authenticated');
  const result = await db.query(`select public.delete_my_data() as r`);
  await db.query('RESET ROLE');
  check('delete_my_data returns deleted', result.rows[0].r?.ok === true && result.rows[0].r?.deleted === true, JSON.stringify(result.rows[0].r));
  const left = await db.query(
    `select
       (select count(*) from auth.users where id=$1) as users,
       (select count(*) from public.profiles where user_id=$1) as profiles,
       (select count(*) from public.coin_accounts where user_id=$1) as coins,
       (select count(*) from public.bank_accounts where user_id=$1) as bank`,
    [uid],
  );
  check('auth user and owned rows are gone', Number(left.rows[0].users) === 0 && Number(left.rows[0].profiles) === 0 && Number(left.rows[0].coins) === 0, JSON.stringify(left.rows[0]));
} catch (err) {
  fails += 1;
  console.error('ERROR', err.message);
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
