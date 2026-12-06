#!/usr/bin/env node
/**
 * Apply get_room_lobby to staging or production.
 *   node scripts/apply-get-room-lobby.mjs staging
 *   APPROVE_PRODUCTION_SQL=1 node scripts/apply-get-room-lobby.mjs production
 *
 * Never prints connection strings or secrets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = String(process.argv[2] || '').toLowerCase();
const sqlPath = path.join(ROOT, 'supabase/admin/2026-12-04_H2H_GET_ROOM_LOBBY_PASTE.sql');

function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '(invalid)';
  }
}

if (target !== 'staging' && target !== 'production') {
  console.error('Usage: node scripts/apply-get-room-lobby.mjs staging|production');
  process.exit(2);
}

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');

let dbUrl = '';
if (target === 'staging') {
  const env = { ...loadEnvFile(path.join(ROOT, '.env.staging.local')), ...process.env };
  dbUrl = (env.STAGING_DATABASE_URL || '').trim();
  if (!dbUrl || !/wxifsgypdyrruxybcrcw/i.test(dbUrl)) {
    console.error('STAGING_DATABASE_URL missing or not staging. Refusing.');
    process.exit(2);
  }
} else {
  if (process.env.APPROVE_PRODUCTION_SQL !== '1') {
    console.error('Refusing production apply without APPROVE_PRODUCTION_SQL=1');
    process.exit(2);
  }
  const { assertProductionDbUrl, loadProductionEnv } = await import('./load-production-env.mjs');
  const env = loadProductionEnv();
  dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL || process.env.PRODUCTION_DATABASE_URL);
}

const sql = fs.readFileSync(sqlPath, 'utf8');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();
console.log(`applying get_room_lobby → ${target} (${hostOf(dbUrl)})`);
await client.query(sql);
const check = await client.query(
  `select to_regprocedure('public.get_room_lobby(uuid)') is not null as ok`,
);
await client.end();
console.log(check.rows[0]?.ok ? 'PASS get_room_lobby installed' : 'FAIL missing after apply');
process.exit(check.rows[0]?.ok ? 0 : 1);
