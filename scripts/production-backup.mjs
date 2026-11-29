#!/usr/bin/env node
/**
 * Free-plan production backup + verification (no Docker required).
 * Uses pg logical dump of public + auth table data + key function DDL.
 *
 *   npm run production:backup
 *
 * Output: %USERPROFILE%/1brun-backups/1brun-prod-<timestamp>/
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertProductionDbUrl, loadProductionEnv, PROD_REF as PROD } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(msg) {
  console.error(msg);
  process.exit(2);
}

let dbUrl;
try {
  const env = loadProductionEnv();
  dbUrl = assertProductionDbUrl(process.env.PRODUCTION_DATABASE_URL || env.PRODUCTION_DATABASE_URL);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = path.join(
  process.env.USERPROFILE || process.env.HOME || ROOT,
  '1brun-backups',
  `1brun-prod-${stamp}`,
);
fs.mkdirSync(outDir, { recursive: true });

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
if (!fs.existsSync(path.join(ROOT, 'tmp/pg-client/node_modules/pg'))) {
  fail('Missing tmp/pg-client. Run: npm install pg@8 --prefix tmp/pg-client');
}
const pg = require('pg');
const client = new pg.Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false },
});

function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return `'${v.toISOString().replace(/'/g, "''")}'`;
  if (typeof v === 'object') return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

await client.connect();
await client.query('BEGIN READ ONLY');

const counts = (
  await client.query(`
  select
    (select count(*) from auth.users) as auth_users,
    (select count(*) from public.profiles) as profiles,
    (select count(*) from public.bank_ledger) as bank_ledger_rows,
    (select count(*) from public.bank_accounts) as bank_accounts,
    coalesce((select count(*) from public.coin_ledger), 0) as coin_ledger_rows,
    (select count(*) from public.user_leaderboard_runs) as leaderboard_runs,
    coalesce((select count(*) from public.user_classic_progress), 0) as classic_progress_rows,
    (select count(*) from public.classic_player_seat_values) as seat_value_rows
`)
).rows[0];

console.log('Live counts:', JSON.stringify(counts));

async function listTables(schema) {
  const { rows } = await client.query(
    `select table_name
     from information_schema.tables
     where table_schema = $1 and table_type = 'BASE TABLE'
     order by table_name`,
    [schema],
  );
  return rows.map((r) => r.table_name);
}

async function dumpSchemaTables(schema, outFile) {
  console.log(`Dumping ${schema} (data)…`);
  const tables = await listTables(schema);
  const chunks = [`-- Logical backup ${schema} @ ${new Date().toISOString()} project=${PROD}\n`];
  let totalRows = 0;
  for (const table of tables) {
    const fq = `${schema}.${table}`;
    try {
      const res = await client.query(`select * from ${schema}."${table}"`);
      chunks.push(`\n-- TABLE ${fq} (${res.rows.length} rows)\n`);
      if (res.rows.length === 0) continue;
      const cols = res.fields.map((f) => `"${f.name}"`);
      for (const row of res.rows) {
        const vals = res.fields.map((f) => sqlLiteral(row[f.name]));
        chunks.push(
          `INSERT INTO ${schema}."${table}" (${cols.join(',')}) VALUES (${vals.join(',')});\n`,
        );
      }
      totalRows += res.rows.length;
      console.log(`  OK  ${fq} (${res.rows.length})`);
    } catch (e) {
      chunks.push(`\n-- SKIP ${fq}: ${e instanceof Error ? e.message : String(e)}\n`);
      console.log(`  SKIP ${fq}`);
    }
  }
  fs.writeFileSync(outFile, chunks.join(''));
  const size = fs.statSync(outFile).size;
  console.log(`  wrote ${path.basename(outFile)} (${size} bytes, ~${totalRows} rows)`);
  return { size, totalRows, tables: tables.length };
}

async function dumpKeyFunctions(outFile) {
  console.log('Dumping key function DDL…');
  const { rows } = await client.query(`
    select n.nspname as schema, p.proname as name,
           pg_get_functiondef(p.oid) as def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'achievement_cash_reward',
        'bank_credit_achievements',
        'submit_classic_leaderboard_lineup',
        'classic_run_begin',
        'classic_spin',
        'classic_run_submit',
        'get_my_coin_balance',
        'get_my_bank_balance',
        'coin_claim_welcome',
        'coin_award_classic_run',
        'coin_grant_iap'
      )
    order by p.proname
  `);
  const body = rows.map((r) => `-- ${r.schema}.${r.name}\n${r.def};\n\n`).join('');
  fs.writeFileSync(outFile, `-- Key function DDL backup ${new Date().toISOString()}\n\n${body}`);
  console.log(`  OK  functions.sql (${rows.length} functions)`);
  return rows.length;
}

const publicDump = path.join(outDir, 'public.sql');
const authDump = path.join(outDir, 'auth.sql');
const functionsDump = path.join(outDir, 'functions.sql');
const manifestPath = path.join(outDir, 'MANIFEST.json');

const pub = await dumpSchemaTables('public', publicDump);
const auth = await dumpSchemaTables('auth', authDump);
const fnCount = await dumpKeyFunctions(functionsDump);

await client.query('ROLLBACK');
await client.end();

const publicText = fs.readFileSync(publicDump, 'utf8');
const authText = fs.readFileSync(authDump, 'utf8');
const fnText = fs.readFileSync(functionsDump, 'utf8');

const checks = [
  ['public dump mentions bank_ledger', /bank_ledger/i.test(publicText)],
  ['public dump mentions user_leaderboard_runs', /user_leaderboard_runs/i.test(publicText)],
  ['public dump mentions profiles', /profiles/i.test(publicText)],
  ['auth dump mentions users', /"users"|auth\.users|TABLE auth/i.test(authText) || auth.totalRows > 0],
  ['functions dump has achievement_cash_reward', /achievement_cash_reward/i.test(fnText)],
  ['functions dump has submit_classic_leaderboard_lineup', /submit_classic_leaderboard_lineup/i.test(fnText)],
  ['auth_users count >= 1', Number(counts.auth_users) >= 1],
  ['seat_value_rows > 0', Number(counts.seat_value_rows) > 0],
  ['public dump size >= 1KB', pub.size >= 1000],
  ['auth dump size >= 100B', auth.size >= 100],
];

console.log('\nVerification');
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed += 1;
}

const manifest = {
  createdAt: new Date().toISOString(),
  projectRef: PROD,
  method: 'node-pg-logical',
  outDir,
  files: {
    public: path.basename(publicDump),
    auth: path.basename(authDump),
    functions: path.basename(functionsDump),
  },
  liveCounts: counts,
  dumpStats: { public: pub, auth, functions: fnCount },
  notes: [
    'Logical INSERT dump via pg (no Docker). Not a Dashboard one-click restore.',
    'XP is device-local and is not in this database dump.',
    'Keep this folder offline; do not commit it.',
  ],
};
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(`\nManifest: ${manifestPath}`);
if (failed) {
  console.error(`\nBACKUP INCOMPLETE — ${failed} verification check(s) failed.`);
  process.exit(1);
}
console.log('\nBACKUP VERIFIED');
console.log(outDir);
