#!/usr/bin/env node
/**
 * Post-SECURE production smoke using DATABASE_URL only (temp auth user via SQL + JWT role simulation).
 * Creates/deletes a throwaway auth user. Never prints secrets.
 *
 *   node scripts/production-economy-smoke.mjs
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { assertProductionDbUrl, loadProductionEnv, PROD_REF } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = loadProductionEnv();
const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL);
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

const email = `prod-smoke-${Date.now()}@example.com`;
const userId = randomUUID();
let created = false;

await client.connect();
try {
  // Surface checks
  const surface = await client.query(`
    select
      (to_regprocedure('public.classic_run_begin()') is not null) as begin_ok,
      (to_regprocedure('public.classic_spin(uuid,text)') is not null) as spin_ok,
      (to_regprocedure('public.classic_run_submit(uuid)') is not null) as submit_ok,
      (to_regprocedure('public.coin_claim_welcome()') is not null) as welcome_ok,
      (to_regprocedure('public.get_my_coin_balance()') is not null) as coin_bal_ok,
      (to_regprocedure('public.get_my_bank_balance()') is not null) as bank_bal_ok,
      coalesce((select public.achievement_cash_reward('hit-1b')::bigint), -1) as hit_pay,
      exists (
        select 1 from pg_trigger t
        join pg_class c on c.oid=t.tgrelid
        join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relname='user_achievement_progress'
          and t.tgname='bank_credit_achievements_trg' and not t.tgisinternal
      ) as ach_trg,
      case when to_regprocedure('public.submit_classic_leaderboard_lineup(jsonb,text)') is null then true
           else pg_get_functiondef('public.submit_classic_leaderboard_lineup(jsonb,text)'::regprocedure)
                like '%use_classic_run_submit%' end as legacy_stubbed,
      (select count(*)::int from pg_publication_tables
       where pubname='supabase_realtime'
         and tablename in ('user_leaderboard_runs','bank_accounts','user_leaderboard_pb')) as rt_n
  `);
  const s = surface.rows[0];
  check('classic_run_begin', s.begin_ok);
  check('classic_spin', s.spin_ok);
  check('classic_run_submit', s.submit_ok);
  check('coin_claim_welcome', s.welcome_ok);
  check('get_my_coin_balance', s.coin_bal_ok);
  check('get_my_bank_balance', s.bank_bal_ok);
  check('achievement pay $0', Number(s.hit_pay) === 0, String(s.hit_pay));
  check('achievement trigger absent', s.ach_trg === false);
  check('legacy submit stubbed (new client required)', s.legacy_stubbed === true);
  check('realtime publication', Number(s.rt_n) >= 2, String(s.rt_n));

  // Preserve counts
  const before = await client.query(`
    select
      (select count(*)::int from auth.users) as auth_users,
      (select count(*)::int from public.bank_ledger) as bank_ledger,
      (select count(*)::int from public.bank_accounts) as bank_accounts
  `);

  // Temp user in auth.users (minimal) + profile
  await client.query(
    `insert into auth.users (
       id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at
     ) values (
       $1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, crypt('TempSmoke9!', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
     )`,
    [userId, email],
  );
  created = true;
  await client.query(
    `insert into public.profiles (user_id, username) values ($1::uuid, $2)
     on conflict (user_id) do nothing`,
    [userId, `PS${Date.now().toString(36).slice(-6)}`],
  );

  // Impersonate permanent user. Use session-level set_config (is_local=false):
  // node-pg auto-commits each statement, so transaction-local settings vanish.
  const claims = JSON.stringify({
    sub: userId,
    role: 'authenticated',
    aud: 'authenticated',
    is_anonymous: false,
  });
  await client.query(`select set_config('request.jwt.claims', $1, false)`, [claims]);
  await client.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId]);
  await client.query(`select set_config('request.jwt.claim.role', 'authenticated', false)`);
  await client.query(`select set_config('request.jwt.claim.aud', 'authenticated', false)`);
  await client.query(`select set_config('request.jwt.claim.is_anonymous', 'false', false)`);

  const uidCheck = await client.query(`select auth.uid()::text as uid, auth.jwt()->>'is_anonymous' as anon`);
  check(
    'auth.uid impersonation',
    uidCheck.rows[0].uid === userId && uidCheck.rows[0].anon !== 'true',
    JSON.stringify(uidCheck.rows[0]),
  );

  let welcomeBal = null;
  try {
    const w = await client.query(`select public.coin_claim_welcome() as bal`);
    welcomeBal = Number(w.rows[0].bal);
    check('welcome coins', welcomeBal > 0, String(welcomeBal));
  } catch (e) {
    check('welcome coins', false, e instanceof Error ? e.message : String(e));
  }

  try {
    const begin = await client.query(`select public.classic_run_begin() as sid`);
    const sid = begin.rows[0].sid;
    check('begin classic session', typeof sid === 'string' && /[0-9a-f-]{36}/i.test(String(sid)), String(sid));
  } catch (e) {
    check('begin classic session', false, e instanceof Error ? e.message : String(e));
  }

  // Achievement upsert must not mint
  const bank0 = await client.query(`select public.get_my_bank_balance() as b`);
  await client.query(
    `insert into public.user_achievement_progress (user_id, completed_ids, billion_streak, h2h_wins, counted_h2h_rooms)
     values ($1::uuid, array['elite-company','hit-1b'], 0, 0, '{}')
     on conflict (user_id) do update set completed_ids = excluded.completed_ids`,
    [userId],
  );
  const bank1 = await client.query(`select public.get_my_bank_balance() as b`);
  check(
    'achievement upsert $0 bank',
    Number(bank0.rows[0].b) === Number(bank1.rows[0].b),
    `${bank0.rows[0].b}→${bank1.rows[0].b}`,
  );

  // Cleanup temp user
  await client.query(`delete from auth.users where id = $1::uuid`, [userId]);
  created = false;

  const after = await client.query(`
    select
      (select count(*)::int from auth.users) as auth_users,
      (select count(*)::int from public.bank_ledger) as bank_ledger,
      (select count(*)::int from public.bank_accounts) as bank_accounts
  `);
  check(
    'account counts preserved',
    Number(after.rows[0].auth_users) === Number(before.rows[0].auth_users) &&
      Number(after.rows[0].bank_ledger) === Number(before.rows[0].bank_ledger),
    JSON.stringify({ before: before.rows[0], after: after.rows[0] }),
  );

  console.log(`\nTarget ${PROD_REF}`);
} catch (e) {
  console.error('smoke crashed:', e instanceof Error ? e.message : e);
  fails += 1;
  if (created) {
    try {
      await client.query(`delete from auth.users where id = $1::uuid`, [userId]);
    } catch {
      /* ignore */
    }
  }
} finally {
  await client.end();
}

console.log(fails ? `\n${fails} FAIL` : '\nALL PRODUCTION SMOKE PASS');
process.exit(fails ? 1 : 0);
