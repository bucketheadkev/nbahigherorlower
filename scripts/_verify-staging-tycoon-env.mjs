import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const env = {};
const raw = fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8');
for (const line of raw.split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}

const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const dbUrl = env.STAGING_DATABASE_URL || '';
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';

let host = '';
try {
  host = new URL(url).host;
} catch {
  host = '';
}

const refOk = host.includes(STG) && !host.includes(PROD);
const dbOk = dbUrl.includes(STG) && !dbUrl.includes(PROD);

console.log(
  JSON.stringify(
    {
      host,
      refOk,
      dbOk,
      hasAnon: anon.length > 20,
      hasService: service.length > 20,
      hasDbUrl: dbUrl.length > 20,
      refuse: !(refOk && dbOk && anon && service && dbUrl),
    },
    null,
    2,
  ),
);

if (!(refOk && dbOk && anon && service && dbUrl)) process.exit(2);
