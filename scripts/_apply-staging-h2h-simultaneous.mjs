#!/usr/bin/env node
/**
 * Staging only: apply 20261221_2_h2h_simultaneous_rounds.sql
 *   node scripts/_apply-staging-h2h-simultaneous.mjs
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
const sql = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/20261221_2_h2h_simultaneous_rounds.sql'),
  'utf8',
);
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query(sql);
  const cols = await db.query(`
    select column_name from information_schema.columns
    where table_schema='public' and table_name='h2h_matches'
      and column_name in ('draft_round','p1_phase','p2_phase','p1_quota','p2_quota')
    order by column_name`);
  console.log('Applied. Columns:', cols.rows.map((r) => r.column_name).join(', '));
  const fn = await db.query(`select proname from pg_proc where proname = 'h2h_v2_set_double_draft'`);
  console.log('Double draft RPC:', fn.rows.length ? 'present' : 'MISSING');
} finally {
  await db.end();
}
