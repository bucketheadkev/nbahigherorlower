#!/usr/bin/env node
/**
 * Staging only: apply 20261221_3_h2h_quick_match.sql
 *   node scripts/_apply-staging-h2h-quick-match.mjs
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
  path.join(ROOT, 'supabase/migrations/20261221_3_h2h_quick_match.sql'),
  'utf8',
);
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query(sql);
  const fns = await db.query(`
    select proname from pg_proc
    where proname in ('h2h_quick_start','h2h_quick_settle','h2h_quick_abandon','h2h_quick_tech_refund','h2h_quick_record')
    order by proname`);
  console.log('Applied. RPCs:', fns.rows.map((r) => r.proname).join(', '));
  const kinds = await db.query(`
    select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'coin_ledger_kind_check'`);
  const def = kinds.rows[0]?.def || '';
  for (const k of ['h2h_quick_entry', 'h2h_quick_payout', 'h2h_quick_refund']) {
    console.log(k, def.includes(k) ? 'ok' : 'MISSING');
  }
} finally {
  await db.end();
}
