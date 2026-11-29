#!/usr/bin/env node
/** Read-only production status. No secrets printed. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertProductionDbUrl, loadProductionEnv } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = loadProductionEnv();
const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL);
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const c = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await c.connect();
await c.query('BEGIN READ ONLY');
const { rows } = await c.query(`
  select
    coalesce((select public.achievement_cash_reward('elite-company')::text
              where to_regprocedure('public.achievement_cash_reward(text)') is not null), 'missing') as elite,
    coalesce((select public.achievement_cash_reward('hit-1b')::text
              where to_regprocedure('public.achievement_cash_reward(text)') is not null), 'missing') as hit,
    exists (
      select 1 from pg_trigger t
      join pg_class cl on cl.oid = t.tgrelid
      join pg_namespace n on n.oid = cl.relnamespace
      where n.nspname = 'public' and cl.relname = 'user_achievement_progress'
        and t.tgname = 'bank_credit_achievements_trg' and not t.tgisinternal
    ) as trigger_present,
    (to_regprocedure('public.submit_classic_leaderboard_lineup(jsonb,text)') is not null) as legacy_present,
    (to_regprocedure('public.classic_run_begin()') is not null) as secure_begin,
    case
      when to_regprocedure('public.submit_classic_leaderboard_lineup(jsonb,text)') is null then null
      else pg_get_functiondef('public.submit_classic_leaderboard_lineup(jsonb,text)'::regprocedure)
           like '%use_classic_run_submit%'
    end as legacy_stubbed,
    (select count(*)::int from auth.users) as auth_users,
    (select count(*)::int from public.bank_ledger) as bank_ledger,
    (select count(*)::int from public.bank_accounts) as bank_accounts
`);
await c.query('ROLLBACK');
await c.end();
console.log(JSON.stringify(rows[0], null, 2));
