import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|["']$/g, '');
}
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: env.STAGING_DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const c = await db.query(
  `select pg_get_constraintdef(oid) as def from pg_constraint where conname like '%xp_grant%'`,
);
console.log(c.rows);
const k = await db.query(
  `select distinct kind from public.xp_grant_ledger order by 1 limit 30`,
);
console.log('kinds', k.rows);
await db.end();
