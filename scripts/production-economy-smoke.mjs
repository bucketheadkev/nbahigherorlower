#!/usr/bin/env node
/**
 * Production E2E economy verification (DATABASE_URL only).
 * Covers: secure RPCs, welcome/spend coins, bank awards, cross-account leaderboard,
 * achievement $0, account persistence, count preservation. Temp users deleted.
 *
 *   npm run production:smoke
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

const tempIds = [];

async function createUser(tag) {
  const id = randomUUID();
  const email = `prod-e2e-${tag}-${Date.now()}@example.com`;
  const username = `E2${tag}${Date.now().toString(36).slice(-5)}`;
  await client.query(
    `insert into auth.users (
       id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at
     ) values (
       $1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, crypt('TempSmoke9!', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
     )`,
    [id, email],
  );
  await client.query(
    `insert into public.profiles (user_id, username) values ($1::uuid, $2)
     on conflict (user_id) do nothing`,
    [id, username],
  );
  tempIds.push(id);
  return { id, email, username };
}

async function impersonate(userId) {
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
}

async function cleanupTemps() {
  for (const id of tempIds) {
    await client.query(`delete from public.user_achievement_progress where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.coin_ledger where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.bank_ledger where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.bank_accounts where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.user_leaderboard_runs where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.user_leaderboard_pb where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.classic_run_sessions where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.profiles where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from auth.users where id=$1::uuid`, [id]).catch(() => {});
  }
  tempIds.length = 0;
}

await client.connect();
try {
  const surface = await client.query(`
    select
      (to_regprocedure('public.classic_run_begin()') is not null) as begin_ok,
      (to_regprocedure('public.classic_run_submit(uuid)') is not null) as submit_ok,
      (to_regprocedure('public.coin_claim_welcome()') is not null) as welcome_ok,
      (to_regprocedure('public.coin_buy_perk_pack(text,text)') is not null) as perk_ok,
      (to_regprocedure('public.bank_post(uuid,bigint,text,text,jsonb)') is not null) as bank_post_ok,
      (to_regprocedure('public.get_bank_leaderboard_top(integer)') is not null) as bank_lb_ok,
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
  check('secure classic + coins surface', s.begin_ok && s.submit_ok && s.welcome_ok && s.perk_ok);
  check('bank_post + bank leaderboard RPCs', s.bank_post_ok && s.bank_lb_ok);
  check('achievement pay $0', Number(s.hit_pay) === 0, String(s.hit_pay));
  check('achievement trigger absent', s.ach_trg === false);
  check('legacy submit stubbed', s.legacy_stubbed === true);
  check('realtime publication', Number(s.rt_n) >= 2, String(s.rt_n));

  const before = await client.query(`
    select
      (select count(*)::int from auth.users) as auth_users,
      (select count(*)::int from public.bank_ledger) as bank_ledger,
      (select count(*)::int from public.bank_accounts) as bank_accounts,
      (select count(*)::int from public.coin_ledger) as coin_ledger
  `);

  const a = await createUser('a');
  const b = await createUser('b');

  await impersonate(a.id);
  const uid = await client.query(`select auth.uid()::text as uid`);
  check('A auth.uid', uid.rows[0].uid === a.id, JSON.stringify(uid.rows[0]));

  const welcome = await client.query(`select public.coin_claim_welcome() as bal`);
  const welcomeBal = Number(welcome.rows[0].bal);
  check('A welcome coins', welcomeBal > 0, String(welcomeBal));

  const bal1 = Number((await client.query(`select public.get_my_coin_balance() as b`)).rows[0].b);
  check('A coin balance after welcome', bal1 === welcomeBal, String(bal1));

  // Top up so perk spend (500) is affordable — welcome is 200.
  await client.query(
    `select public.coin_post($1::uuid, 1000::bigint, 'admin_adjustment', $2, '{}'::jsonb)`,
    [a.id, `e2e-topup-${randomUUID()}`],
  );
  const balFunded = Number((await client.query(`select public.get_my_coin_balance() as b`)).rows[0].b);
  check('A funded for spend test', balFunded >= bal1 + 1000, String(balFunded));

  // Deduction — coin_buy_perk_pack returns inventory jsonb; balance via get_my_coin_balance
  let afterSpend = balFunded;
  try {
    const req = `perk${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await client.query(`select public.coin_buy_perk_pack('double_draft', $1) as inv`, [req]);
    afterSpend = Number((await client.query(`select public.get_my_coin_balance() as b`)).rows[0].b);
    check('A coin deduction (perk pack)', afterSpend === balFunded - 500, `${balFunded}→${afterSpend}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check('A coin deduction (perk pack)', false, msg.slice(0, 200));
    afterSpend = Number((await client.query(`select public.get_my_coin_balance() as b`)).rows[0].b);
  }

  // Persistence: clear and re-impersonate
  await client.query(`select set_config('request.jwt.claim.sub', '', false)`);
  await impersonate(a.id);
  const balPersist = Number((await client.query(`select public.get_my_coin_balance() as b`)).rows[0].b);
  check('A coins persist across re-auth', balPersist === afterSpend, String(balPersist));

  // Bank award (server-side bank_post) + live leaderboard visibility from B
  const bankRef = `e2e-bank-${randomUUID()}`;
  await client.query(
    `select public.bank_post($1::uuid, 250000::bigint, 'admin_adjustment', $2, '{}'::jsonb)`,
    [a.id, bankRef],
  );
  const bankA = Number((await client.query(`select public.get_my_bank_balance() as b`)).rows[0].b);
  check('A bank award credited', bankA >= 250000, String(bankA));

  await impersonate(b.id);
  let seen = false;
  let detail = '';
  for (let i = 0; i < 10; i++) {
    const top = await client.query(`select * from public.get_bank_leaderboard_top(100)`);
    detail = JSON.stringify(top.rows.slice(0, 5));
    seen = top.rows.some((row) => {
      const name = String(row.username || '').toLowerCase();
      const total = Number(row.bank_total ?? 0);
      return name === a.username.toLowerCase() && total >= 250000;
    });
    if (seen) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  check('B sees A on bank leaderboard (live)', seen, detail);

  // Classic session begin (A)
  await impersonate(a.id);
  const begin = await client.query(`select public.classic_run_begin() as sid`);
  check(
    'A classic_run_begin',
    typeof begin.rows[0].sid === 'string' && /[0-9a-f-]{36}/i.test(String(begin.rows[0].sid)),
    String(begin.rows[0].sid),
  );

  // Achievement cannot mint
  const beforeAch = Number((await client.query(`select public.get_my_bank_balance() as b`)).rows[0].b);
  await client.query(
    `insert into public.user_achievement_progress (user_id, completed_ids, billion_streak, h2h_wins, counted_h2h_rooms)
     values ($1::uuid, array['elite-company','hit-1b'], 0, 0, '{}')
     on conflict (user_id) do update set completed_ids = excluded.completed_ids`,
    [a.id],
  );
  const afterAch = Number((await client.query(`select public.get_my_bank_balance() as b`)).rows[0].b);
  check('achievement upsert mints $0', afterAch === beforeAch, `${beforeAch}→${afterAch}`);

  await cleanupTemps();

  const after = await client.query(`
    select
      (select count(*)::int from auth.users) as auth_users,
      (select count(*)::int from public.bank_ledger) as bank_ledger,
      (select count(*)::int from public.bank_accounts) as bank_accounts,
      (select count(*)::int from public.coin_ledger) as coin_ledger
  `);
  check(
    'existing account/ledger counts preserved',
    Number(after.rows[0].auth_users) === Number(before.rows[0].auth_users) &&
      Number(after.rows[0].bank_ledger) === Number(before.rows[0].bank_ledger) &&
      Number(after.rows[0].bank_accounts) === Number(before.rows[0].bank_accounts),
    JSON.stringify({ before: before.rows[0], after: after.rows[0] }),
  );

  console.log(`\nTarget ${PROD_REF}`);
} catch (e) {
  console.error('smoke crashed:', e instanceof Error ? e.message : e);
  fails += 1;
  try {
    await cleanupTemps();
  } catch {
    /* ignore */
  }
} finally {
  await client.end();
}

console.log(fails ? `\n${fails} FAIL` : '\nALL PRODUCTION E2E PASS');
process.exit(fails ? 1 : 0);
