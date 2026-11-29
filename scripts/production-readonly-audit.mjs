#!/usr/bin/env node
/**
 * Read-only production economy audit via pg (no writes).
 *   npm run production:audit
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertProductionDbUrl, loadProductionEnv, PROD_REF } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = loadProductionEnv();
const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL || process.env.PRODUCTION_DATABASE_URL);

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

await client.connect();
await client.query('BEGIN READ ONLY');
const { rows } = await client.query(`
  select * from (
    select 10 as sort, 'surface'::text as section, 'classic_run_begin'::text as check_name,
           (to_regprocedure('public.classic_run_begin()') is not null)::text as value
    union all select 11, 'surface', 'classic_spin',
           (to_regprocedure('public.classic_spin(uuid,text)') is not null)::text
    union all select 12, 'surface', 'submit_classic_leaderboard_lineup',
           (to_regprocedure('public.submit_classic_leaderboard_lineup(jsonb,text)') is not null)::text
    union all select 20, 'achievements', 'elite_company_pays',
           coalesce((select public.achievement_cash_reward('elite-company')::text
                     where to_regprocedure('public.achievement_cash_reward(text)') is not null), 'missing')
    union all select 21, 'achievements', 'hit_1b_pays',
           coalesce((select public.achievement_cash_reward('hit-1b')::text
                     where to_regprocedure('public.achievement_cash_reward(text)') is not null), 'missing')
    union all select 22, 'achievements', 'bank_trigger_present',
           exists (
             select 1 from pg_trigger t
             join pg_class c on c.oid = t.tgrelid
             join pg_namespace n on n.oid = c.relnamespace
             where n.nspname='public' and c.relname='user_achievement_progress'
               and t.tgname='bank_credit_achievements_trg' and not t.tgisinternal
           )::text
    union all select 30, 'counts', 'auth_users', (select count(*)::text from auth.users)
    union all select 31, 'counts', 'bank_accounts', (select count(*)::text from public.bank_accounts)
    union all select 32, 'counts', 'bank_ledger', (select count(*)::text from public.bank_ledger)
    union all select 33, 'counts', 'coin_ledger',
           coalesce((select count(*)::text from public.coin_ledger), '0')
    union all select 34, 'counts', 'leaderboard_runs',
           (select count(*)::text from public.user_leaderboard_runs)
  ) q order by sort
`);
await client.query('ROLLBACK');
await client.end();

console.log(`Production read-only audit (${PROD_REF})\n`);
for (const r of rows) {
  console.log(`  ${r.section.padEnd(12)} ${r.check_name.padEnd(36)} ${r.value}`);
}

const map = Object.fromEntries(rows.map((r) => [r.check_name, r.value]));
const triggerOn = map.bank_trigger_present === 'true';
const elite = map.elite_company_pays;
const hit = map.hit_1b_pays;
const legacy = map.submit_classic_leaderboard_lineup === 'true';
const secureMissing = map.classic_run_begin === 'false';

console.log('\nInterpretation');
console.log(`  App Store Classic path (legacy submit): ${legacy ? 'PRESENT' : 'MISSING'}`);
console.log(`  Secure Classic RPCs: ${secureMissing ? 'MISSING (expected Case 2)' : 'PRESENT'}`);
console.log(
  `  Achievement mint risk: ${
    triggerOn || (elite !== '0' && elite !== 'missing') || (hit !== '0' && hit !== 'missing')
      ? 'LIVE — purge required before safe playtesting'
      : 'already $0 / trigger absent'
  }`,
);
console.log('\nDONE (no writes)');
