#!/usr/bin/env node
/**
 * Production SQL runner — READ-ONLY by default.
 *
 *   node scripts/production-sql.mjs path/to.sql            # SELECT / read-only only
 *   APPROVE_PRODUCTION_SQL=1 node scripts/production-sql.mjs path/to.sql --apply
 *
 * Never prints credentials. Refuses staging URLs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertProductionDbUrl, loadProductionEnv } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = loadProductionEnv();
const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL || process.env.PRODUCTION_DATABASE_URL);

const sqlArg = process.argv[2];
const apply = process.argv.includes('--apply');
if (!sqlArg) {
  console.error('Usage: node scripts/production-sql.mjs <file.sql> [--apply]');
  process.exit(2);
}
if (apply && process.env.APPROVE_PRODUCTION_SQL !== '1') {
  console.error(
    'Refusing --apply without APPROVE_PRODUCTION_SQL=1.\n' +
      'Default mode is read-only. Do not apply production SQL without explicit approval.',
  );
  process.exit(2);
}

const sqlPath = path.isAbsolute(sqlArg) ? sqlArg : path.join(ROOT, sqlArg);
if (!fs.existsSync(sqlPath)) {
  console.error(`SQL file not found: ${sqlPath}`);
  process.exit(2);
}

const sql = fs.readFileSync(sqlPath, 'utf8');
if (!apply) {
  // Block obvious writes in read-only mode (best-effort; still wraps in READ ONLY txn).
  if (/\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|call)\b/i.test(sql)) {
    console.error(
      'Read-only mode: SQL looks like it may mutate. Use a SELECT-only file, or --apply with APPROVE_PRODUCTION_SQL=1 after approval.',
    );
    process.exit(2);
  }
}

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false },
});

await client.connect();
console.log(
  `production-sql → rqogjyjfatnyuoorvyix :: ${path.relative(ROOT, sqlPath)} :: ${apply ? 'APPLY' : 'READ-ONLY'}`,
);
try {
  if (!apply) await client.query('BEGIN READ ONLY');
  const res = await client.query(sql);
  if (!apply) await client.query('COMMIT');
  const results = Array.isArray(res) ? res : [res];
  for (const r of results) {
    if (r?.rows?.length) console.log(JSON.stringify(r.rows, null, 2));
    else if (r?.command) console.log(`${r.command} ok${typeof r.rowCount === 'number' ? ` (${r.rowCount})` : ''}`);
  }
  console.log('DONE');
} catch (e) {
  if (!apply) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
  }
  throw e;
} finally {
  await client.end();
}
