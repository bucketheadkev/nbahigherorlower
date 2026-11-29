#!/usr/bin/env node
/**
 * Run a .sql file against staging only (pg). Never prints credentials.
 *
 *   node scripts/staging-sql.mjs path/to/file.sql
 *   npm run staging:sql -- supabase/admin/SOME.sql
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const env = {};
const envFile = path.join(ROOT, '.env.staging.local');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const dbUrl = (env.STAGING_DATABASE_URL || process.env.STAGING_DATABASE_URL || '').trim();
const sqlArg = process.argv[2];
if (!sqlArg) {
  console.error('Usage: node scripts/staging-sql.mjs <file.sql>');
  process.exit(2);
}
if (!dbUrl.includes(STG) || dbUrl.includes(PROD) || /\[YOUR-PASSWORD\]|paste_/i.test(dbUrl)) {
  console.error('Refusing: STAGING_DATABASE_URL must target staging only.');
  process.exit(2);
}

const sqlPath = path.isAbsolute(sqlArg) ? sqlArg : path.join(ROOT, sqlArg);
if (!fs.existsSync(sqlPath)) {
  console.error(`SQL file not found: ${sqlPath}`);
  process.exit(2);
}

const sql = fs.readFileSync(sqlPath, 'utf8');
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false },
});

await client.connect();
console.log(`staging-sql → ${STG} :: ${path.relative(ROOT, sqlPath)}`);
try {
  const res = await client.query(sql);
  const results = Array.isArray(res) ? res : [res];
  for (const r of results) {
    if (r?.rows?.length) {
      console.log(JSON.stringify(r.rows, null, 2));
    } else if (r?.command) {
      console.log(`${r.command} ok${typeof r.rowCount === 'number' ? ` (${r.rowCount})` : ''}`);
    }
  }
  console.log('DONE');
} finally {
  await client.end();
}
