/**
 * Shared loader for production env files (never prints secrets).
 * Prefers .env.production.local, falls back to .env.production.backup.local.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PROD_REF = 'rqogjyjfatnyuoorvyix';
export const STG_REF = 'wxifsgypdyrruxybcrcw';

export function loadProductionEnv() {
  const env = {};
  for (const name of ['.env.production.local', '.env.production.backup.local']) {
    const file = path.join(ROOT, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(PRODUCTION_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return env;
}

export function assertProductionDbUrl(dbUrl) {
  const url = (dbUrl || '').trim();
  if (!url) {
    throw new Error(
      'Missing PRODUCTION_DATABASE_URL.\n' +
        'Paste the production Session pooler URI into .env.production.local (and/or .env.production.backup.local).',
    );
  }
  if (!url.includes(PROD_REF) || url.includes(STG_REF)) {
    throw new Error(`Refusing: DATABASE_URL must target production ${PROD_REF} only.`);
  }
  if (/\[YOUR-PASSWORD\]|paste_/i.test(url)) {
    throw new Error('PRODUCTION_DATABASE_URL still looks like a placeholder.');
  }
  return url;
}

export function assertProductionHttp(url) {
  const u = (url || '').trim().replace(/\/$/, '');
  if (!u.includes(PROD_REF) || u.includes(STG_REF)) {
    throw new Error(`Refusing: PRODUCTION_SUPABASE_URL must target ${PROD_REF} only.`);
  }
  return u;
}
