#!/usr/bin/env node
/**
 * Confirm verified backup + rollback SQL are ready before main deploy.
 *   node scripts/production-backup-rollback-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { assertProductionDbUrl, loadProductionEnv, PROD_REF } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

const backupRoot = path.join(os.homedir() || process.env.USERPROFILE || ROOT, '1brun-backups');
const dirs = fs.existsSync(backupRoot)
  ? fs.readdirSync(backupRoot).filter((d) => d.startsWith('1brun-prod-')).sort()
  : [];
check('backup folder exists', dirs.length > 0, backupRoot);
const latest = dirs.length ? path.join(backupRoot, dirs[dirs.length - 1]) : null;

if (latest) {
  const publicSql = path.join(latest, 'public.sql');
  const authSql = path.join(latest, 'auth.sql');
  const manifestPath = path.join(latest, 'MANIFEST.json');
  check('public.sql present', fs.existsSync(publicSql) && fs.statSync(publicSql).size > 100_000);
  check('auth.sql present', fs.existsSync(authSql) && fs.statSync(authSql).size > 10_000);
  check('MANIFEST.json present', fs.existsSync(manifestPath));
  const raw = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '');
  const m = JSON.parse(raw);
  check('manifest projectRef production', m.projectRef === PROD_REF, String(m.projectRef));
  check('manifest auth_users >= 1', Number(m.liveCounts?.auth_users) >= 1);
  const pubText = fs.readFileSync(publicSql, 'utf8');
  check('dump includes bank_ledger', /bank_ledger/i.test(pubText));
  check('dump includes coin_ledger|profiles', /coin_ledger|profiles/i.test(pubText));
  console.log(`  latest backup: ${latest}`);
}

const rollback = path.join(ROOT, 'supabase/admin/2026-11-23_SECURE_coin_bank_ROLLBACK.sql');
check('SECURE rollback SQL present', fs.existsSync(rollback));
if (fs.existsSync(rollback)) {
  const t = fs.readFileSync(rollback, 'utf8');
  check('rollback restores legacy submit path', /submit_classic_leaderboard_lineup/i.test(t));
}

// Live counts still reachable
const env = loadProductionEnv();
const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL);
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const c = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await c.connect();
await c.query('BEGIN READ ONLY');
const live = await c.query(`
  select
    (select count(*)::int from auth.users) as auth_users,
    (to_regprocedure('public.classic_run_begin()') is not null) as secure_on,
    case when to_regprocedure('public.submit_classic_leaderboard_lineup(jsonb,text)') is null then true
         else pg_get_functiondef('public.submit_classic_leaderboard_lineup(jsonb,text)'::regprocedure)
              like '%use_classic_run_submit%' end as legacy_stubbed
`);
await c.query('ROLLBACK');
await c.end();
check('live DB reachable', true);
check('SECURE active on production', live.rows[0].secure_on === true && live.rows[0].legacy_stubbed === true);
console.log(`  live auth_users=${live.rows[0].auth_users}`);

console.log(fails ? `\n${fails} FAIL — not ready for main deploy` : '\nBACKUP + ROLLBACK READY');
process.exit(fails ? 1 : 0);
