#!/usr/bin/env node
/**
 * Apply SECURE economy SQL to production (chunked). Requires:
 *   APPROVE_PRODUCTION_SQL=1
 *   APPROVE_PRODUCTION_SECURE=1
 * Does not print credentials. Refuses staging.
 *
 *   APPROVE_PRODUCTION_SQL=1 APPROVE_PRODUCTION_SECURE=1 node scripts/production-apply-secure.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertProductionDbUrl, loadProductionEnv, PROD_REF } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.APPROVE_PRODUCTION_SQL !== '1' || process.env.APPROVE_PRODUCTION_SECURE !== '1') {
  console.error(
    'Refusing: set APPROVE_PRODUCTION_SQL=1 and APPROVE_PRODUCTION_SECURE=1 to apply SECURE to production.',
  );
  process.exit(2);
}

const env = loadProductionEnv();
const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL || process.env.PRODUCTION_DATABASE_URL);
const securePath = path.join(ROOT, 'supabase/admin/2026-11-23_SECURE_coin_bank_REVIEW.sql');
const realtimePath = path.join(ROOT, 'supabase/admin/2026-11-28_LEADERBOARD_REALTIME.sql');
const purgePath = path.join(ROOT, 'supabase/admin/2026-11-28_PRODUCTION_ACHIEVEMENT_PURGE.sql');

function splitSql(sql) {
  const out = [];
  let i = 0;
  let start = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (c === '$') {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j += 1;
      if (sql[j] === '$') {
        const tag = sql.slice(i, j + 1);
        const end = sql.indexOf(tag, j + 1);
        if (end < 0) throw new Error(`unclosed dollar quote at ${i}`);
        i = end + tag.length;
        continue;
      }
    }
    if (c === ';') {
      const stmt = sql.slice(start, i).trim();
      if (stmt) out.push(stmt);
      start = i + 1;
    }
    i += 1;
  }
  const last = sql.slice(start).trim();
  if (last) out.push(last);
  return out;
}

async function applyFile(client, filePath) {
  let raw = fs.readFileSync(filePath, 'utf8');
  raw = raw
    .replace(/^BEGIN;\s*/m, '')
    .replace(/\nCOMMIT;\s*$/m, '\n')
    .replace(/\n-- Verify[\s\S]*$/m, '\n');
  const stmts = splitSql(raw);
  let ok = 0;
  let skipped = 0;
  for (const stmt of stmts) {
    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(stmt)) continue;
    try {
      await client.query(stmt);
      ok += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/already exists|duplicate_object|duplicate key|multiple primary keys/i.test(msg)) {
        skipped += 1;
        continue;
      }
      throw new Error(`${path.basename(filePath)}: ${msg.slice(0, 500)}\n---\n${stmt.slice(0, 280)}`);
    }
  }
  console.log(`  ${path.basename(filePath)}: applied=${ok} skipped_exists=${skipped} stmts=${stmts.length}`);
}

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();
console.log(`production-apply-secure → ${PROD_REF}`);
try {
  console.log('1/3 SECURE_coin_bank_REVIEW…');
  await applyFile(client, securePath);
  console.log('2/3 LEADERBOARD_REALTIME…');
  await applyFile(client, realtimePath);
  console.log('3/3 re-confirm achievement purge…');
  await applyFile(client, purgePath);
  console.log('DONE');
} finally {
  await client.end();
}
