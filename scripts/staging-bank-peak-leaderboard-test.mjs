/**
 * Staging: Bank leaderboard ranks by peak_balance; spendable balance stays separate.
 * Refuses production. Cleans disposable auth users.
 *
 *   node scripts/staging-bank-peak-leaderboard-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
console.log(`staging-bank-peak-leaderboard → ${new URL(url).host}`);

let fails = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
}

const disposable = [];

async function makeUser(tag) {
  const email = `peak-lb-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const password = `Peak_${Math.random().toString(36).slice(2)}9!A`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const uid = created.data.user.id;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  const username = `pk${tag}${Date.now().toString(36).slice(-5)}`;
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, username],
  );
  const u = { uid, email, password, client, tag, username };
  disposable.push(u);
  return u;
}

async function cleanup() {
  for (const u of disposable) {
    try {
      await db.query(`delete from public.bank_ledger where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_accounts where user_id=$1`, [u.uid]);
      await db.query(`delete from public.profiles where user_id=$1`, [u.uid]);
      await admin.auth.admin.deleteUser(u.uid);
    } catch (err) {
      console.error('cleanup', u.tag, err instanceof Error ? err.message : err);
      fails += 1;
    }
  }
}

try {
  const col = (
    await db.query(
      `select 1 from information_schema.columns
       where table_schema='public' and table_name='bank_accounts' and column_name='peak_balance'`,
    )
  ).rows[0];
  check('peak_balance_column', Boolean(col));

  const def = (
    await db.query(`select pg_get_functiondef('public.get_bank_leaderboard_top(integer)'::regprocedure) as d`)
  ).rows[0].d;
  check('leaderboard_orders_by_peak', /peak_balance/i.test(def) && !/ORDER BY a\.balance/i.test(def));

  const rich = await makeUser('rich');
  const mid = await makeUser('mid');

  // Rich peaks at $2B then spends down to $50M (Franchise-style spend).
  await db.query(`select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`, [
    rich.uid,
    '2000000000',
    `peak-seed-${rich.uid.slice(0, 8)}`,
  ]);
  await db.query(`select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`, [
    rich.uid,
    '-1950000000',
    `peak-spend-${rich.uid.slice(0, 8)}`,
  ]);

  await db.query(`select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`, [
    mid.uid,
    '500000000',
    `peak-seed-${mid.uid.slice(0, 8)}`,
  ]);

  const richAcct = (
    await db.query(
      `select balance::text, peak_balance::text from public.bank_accounts where user_id=$1`,
      [rich.uid],
    )
  ).rows[0];
  check('rich_spendable_50m', Number(richAcct.balance) === 50_000_000, JSON.stringify(richAcct));
  check('rich_peak_stays_2b', Number(richAcct.peak_balance) === 2_000_000_000, JSON.stringify(richAcct));

  const midAcct = (
    await db.query(
      `select balance::text, peak_balance::text from public.bank_accounts where user_id=$1`,
      [mid.uid],
    )
  ).rows[0];
  check('mid_balance_equals_peak', Number(midAcct.balance) === 500_000_000 && Number(midAcct.peak_balance) === 500_000_000);

  const top = (await db.query(`select * from public.get_bank_leaderboard_top(200)`)).rows;
  const richRow = top.find((r) => r.username === rich.username);
  const midRow = top.find((r) => r.username === mid.username);
  check('both_on_board', Boolean(richRow && midRow), JSON.stringify({ richRow, midRow }));
  check(
    'peak_outranks_current_balance',
    richRow && midRow && Number(richRow.rank) < Number(midRow.rank),
    `rich=#${richRow?.rank} mid=#${midRow?.rank}`,
  );
  check('board_shows_peak_not_spendable', Number(richRow?.bank_total) === 2_000_000_000);

  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [rich.uid]);
  await db.query(`select set_config('request.jwt.claim.is_anonymous', 'false', false)`);
  const spendable = Number(
    (await db.query(`select public.get_my_bank_balance()::text as b`)).rows[0].b,
  );
  check('get_my_bank_balance_is_spendable', spendable === 50_000_000, String(spendable));

  const myRank = (await db.query(`select * from public.get_my_bank_leaderboard_rank()`)).rows[0];
  check('my_rank_reports_peak', Number(myRank?.bank_total) === 2_000_000_000, JSON.stringify(myRank));
} catch (err) {
  console.error(err);
  fails += 1;
} finally {
  await cleanup();
  await db.end();
}

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAIL(s)`);
process.exit(fails === 0 ? 0 : 1);
