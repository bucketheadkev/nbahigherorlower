/**
 * Staging: Classic rollover → bank_accounts → Bank leaderboard sync.
 * Refuses production. Always rolls back.
 *
 *   node scripts/staging-bank-rollover-leaderboard-test.mjs
 *   node scripts/staging-bank-rollover-leaderboard-test.mjs --apply
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PROD_REF = 'rqogjyjfatnyuoorvyix';
const STAGING_REF = 'wxifsgypdyrruxybcrcw';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPLY = process.argv.includes('--apply');

const envFile = path.join(root, '.env.staging.local');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
const dbUrl = (process.env.STAGING_DATABASE_URL ?? '').trim();
if (!dbUrl || !dbUrl.includes(STAGING_REF) || dbUrl.includes(PROD_REF)) {
  console.error('STAGING_DATABASE_URL missing or not staging. Refusing.');
  process.exit(2);
}

const require = createRequire(path.join(root, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

if (APPLY) {
  console.error('Refusing --apply: reapplying 20261130_1 would rewind newer Classic and Bank functions.');
  process.exit(2);
}

let pass = 0;
let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  -> ${detail}` : ''}`);
};

const q = async (sql, params = []) => (await client.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];

await client.query('BEGIN');
try {
  const hasTrg = await one(
    `select exists(select 1 from pg_trigger where tgname='classic_rollover_on_run_trg') as ok`,
  );
  check('rollover trigger present', hasTrg.ok === true);

  const hasPay = await one(
    `select to_regprocedure('public.classic_rollover_pay(public.user_leaderboard_runs)') is not null as ok`,
  );
  check('classic_rollover_pay present', hasPay.ok === true);

  const aId = randomUUID();
  const bId = randomUUID();
  const tag = Date.now();
  for (const [id, name, email] of [
    [aId, `RollA${tag}`, `roll-a-${tag}@example.com`],
    [bId, `RollB${tag}`, `roll-b-${tag}@example.com`],
  ]) {
    await q(
      `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
         raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_anonymous)
       values ($1,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',$2,
         crypt('TempRoll9!', gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), false)`,
      [id, email],
    );
    await q(
      `insert into public.profiles (user_id, username) values ($1, $2)
       on conflict (user_id) do update set username = excluded.username`,
      [id, name],
    );
  }

  const beforeA = Number((await one(`select coalesce(balance,0) b from public.bank_accounts where user_id=$1`, [aId]))?.b ?? 0);

  // Simulate verified $1.008B Classic finish (same insert classic_run_submit uses).
  const run = await one(
    `insert into public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1, 1008000000, '[]'::jsonb, $2, now())
     returning id::text, verified_value`,
    [aId, `client-${tag}`],
  );
  const surplus = 8_000_000;

  const ledger = await one(
    `select amount::bigint amt from public.bank_ledger
     where user_id=$1 and kind='classic_run_bonus' and source_ref=$2`,
    [aId, run.id],
  );
  check('server ledger got classic_run_bonus', Number(ledger?.amt) === surplus, `${ledger?.amt}`);

  const afterA = Number((await one(`select balance from public.bank_accounts where user_id=$1`, [aId])).balance);
  check('bank_accounts increased by surplus', afterA === beforeA + surplus, `${beforeA} -> ${afterA}`);

  // Idempotent: paying again must not double-credit.
  await q(`select public.classic_rollover_pay(r.*) from public.user_leaderboard_runs r where r.id=$1::uuid`, [
    run.id,
  ]);
  const afterDup = Number((await one(`select balance from public.bank_accounts where user_id=$1`, [aId])).balance);
  check('duplicate pay is no-op', afterDup === afterA, `${afterDup}`);
  const hits = Number(
    (await one(
      `select count(*)::int n from public.bank_ledger where user_id=$1 and kind='classic_run_bonus' and source_ref=$2`,
      [aId, run.id],
    )).n,
  );
  check('exactly one ledger row for the run', hits === 1, `${hits}`);

  // Viewer B sees A on the Bank leaderboard with the new balance.
  const top = await q(`select * from public.get_bank_leaderboard_top(100)`);
  const row = top.find((t) => t.username === `RollA${tag}`);
  check(
    'Bank leaderboard shows authoritative balance for A',
    row && Number(row.bank_total) === afterA,
    JSON.stringify(row),
  );

  // Without the trigger, a run would not credit — prove by disabling briefly inside SAVEPOINT.
  await client.query('SAVEPOINT no_trg');
  await q(`drop trigger if exists classic_rollover_on_run_trg on public.user_leaderboard_runs`);
  const unpaidRun = await one(
    `insert into public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1, 1005000000, '[]'::jsonb, $2, now())
     returning id::text`,
    [aId, `client-notrg-${tag}`],
  );
  const noPay = await one(
    `select count(*)::int n from public.bank_ledger where user_id=$1 and source_ref=$2`,
    [aId, unpaidRun.id],
  );
  check('missing trigger leaves bank unpaid (repro)', Number(noPay.n) === 0, `${noPay.n}`);
  await client.query('ROLLBACK TO SAVEPOINT no_trg');

  // Trigger restored by rollback of drop; insert again and confirm pay.
  const restored = await one(
    `insert into public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1, 1003000000, '[]'::jsonb, $2, now())
     returning id::text`,
    [aId, `client-restored-${tag}`],
  );
  const paidAgain = await one(
    `select amount::bigint amt from public.bank_ledger where user_id=$1 and source_ref=$2`,
    [aId, restored.id],
  );
  check('trigger pays after restore', Number(paidAgain?.amt) === 3_000_000, `${paidAgain?.amt}`);
} finally {
  await client.query('ROLLBACK');
  await client.end();
}

console.log(`\n${pass} passed, ${fail} failed (all test data rolled back)`);
process.exit(fail ? 1 : 0);
