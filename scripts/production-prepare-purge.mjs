#!/usr/bin/env node
/**
 * Prepare App Store-compatible production achievement purge:
 * - Verifies purge SQL file exists and is write-scoped only to achievement mint path
 * - Optionally runs read-only audit if PRODUCTION_DATABASE_URL is set
 * - Does NOT apply anything
 *
 *   npm run production:prepare-purge
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadProductionEnv } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const purgePath = path.join(ROOT, 'supabase/admin/2026-11-28_PRODUCTION_ACHIEVEMENT_PURGE.sql');
const sql = fs.readFileSync(purgePath, 'utf8');

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

check('purge SQL present', fs.existsSync(purgePath));
check('does not drop auth.users', !/drop table.*auth\.users/i.test(sql));
check('does not truncate bank_ledger', !/truncate\s+.*bank_ledger/i.test(sql));
check('does not truncate coin_ledger', !/truncate\s+.*coin_ledger/i.test(sql));
check('does not stub classic submit', !/use_classic_run_submit/i.test(sql));
check('zeros achievement_cash_reward', /achievement_cash_reward/i.test(sql) && /SELECT 0::bigint/i.test(sql));
check('drops bank_credit_achievements_trg', /DROP TRIGGER IF EXISTS bank_credit_achievements_trg/i.test(sql));
check('mentions approval gate in header', /approval required|Do NOT run until/i.test(sql));

const env = loadProductionEnv();
const hasDb = Boolean((env.PRODUCTION_DATABASE_URL || '').trim());
check('persistent PRODUCTION_DATABASE_URL configured', hasDb, 'paste into .env.production.local');

if (hasDb) {
  const audit = spawnSync('node', ['scripts/production-readonly-audit.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    shell: true,
  });
  if (audit.stdout) process.stdout.write(audit.stdout);
  if (audit.stderr) process.stderr.write(audit.stderr);
  check('read-only audit runnable', audit.status === 0, `exit ${audit.status}`);
} else {
  console.log('SKIP  read-only audit — waiting for PRODUCTION_DATABASE_URL');
}

console.log(
  fails
    ? `\n${fails} FAIL — purge not ready`
    : '\nPURGE PACKAGE READY — awaiting explicit approval to apply (APPROVE_PRODUCTION_SQL=1)',
);
process.exit(fails ? 1 : 0);
