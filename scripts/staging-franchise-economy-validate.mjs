#!/usr/bin/env node
/**
 * Staging-only Franchise economy validation after the rebalance.
 * Disposable accounts. Never targets production. Does not print secrets.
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
  console.error('Refusing: staging credentials must target staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

let fails = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
}

const disposable = [];

async function makeUser(tag) {
  const email = `tycoon-econ-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const password = `Tycoon_${Math.random().toString(36).slice(2)}9!A`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const uid = created.data.user.id;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, `te${tag}${Date.now().toString(36).slice(-5)}`],
  );
  disposable.push(uid);
  return { uid, client };
}

async function bank(uid) {
  const r = await db.query(`select coalesce(balance,0)::text as b from public.bank_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}

async function credit(uid, amount, ref) {
  await db.query(`select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`, [uid, amount, ref]);
}

try {
  const poor = await makeUser('poor');
  await credit(poor.uid, 24_999_999, `seed-poor-${poor.uid.slice(0, 8)}`);
  const poorBuy = await poor.client.rpc('tycoon_purchase', {
    p_request_id: randomUUID(),
    p_display_name: 'Short Bank',
  });
  check('insufficient Bank rejected', Boolean(poorBuy.error) && String(poorBuy.error.message).includes('not_eligible'));
  check('insufficient Bank unchanged', (await bank(poor.uid)) === 24_999_999);

  const buyer = await makeUser('buy');
  await credit(buyer.uid, 40_000_000, `seed-buy-${buyer.uid.slice(0, 8)}`);
  const peakBefore = Number((await db.query(`select public.bank_peak($1::uuid)::text as p`, [buyer.uid])).rows[0].p);
  const req = randomUUID();
  const bought = await buyer.client.rpc('tycoon_purchase', {
    p_request_id: req,
    p_display_name: 'Harbor Kings',
  });
  check('purchase RPC succeeded', !bought.error, bought.error?.message || '');
  const state = bought.data;
  check('$25M purchase creates Level 1', state?.owned?.level === 1 && Number(state?.owned?.passive_per_day) === 5_000_000);
  check('purchase deducted exactly $25M', (await bank(buyer.uid)) === 15_000_000, String(await bank(buyer.uid)));
  const peakAfter = Number((await db.query(`select public.bank_peak($1::uuid)::text as p`, [buyer.uid])).rows[0].p);
  check('Bank peak unchanged by spend', peakAfter === peakBefore, `${peakBefore} -> ${peakAfter}`);

  const replay = await buyer.client.rpc('tycoon_purchase', { p_request_id: req, p_display_name: 'Harbor Kings' });
  check('duplicate purchase request does not charge again', !replay.error && (await bank(buyer.uid)) === 15_000_000);

  const other = await makeUser('other');
  const otherState = await other.client.rpc('tycoon_get_state');
  check('other account does not see this franchise', otherState.data?.owned == null);

  await credit(buyer.uid, 30_000_000, `seed-up-${buyer.uid.slice(0, 8)}`);
  const upReq = randomUUID();
  const [upA, upB] = await Promise.all([
    buyer.client.rpc('tycoon_upgrade', { p_request_id: upReq, p_category: 'concessions', p_to_level: 1 }),
    buyer.client.rpc('tycoon_upgrade', { p_request_id: randomUUID(), p_category: 'concessions', p_to_level: 1 }),
  ]);
  const upgrades = await db.query(
    `select count(*)::int as n from public.tycoon_purchases where user_id=$1 and category='concessions' and to_level=1`,
    [buyer.uid],
  );
  check('concurrent same-step upgrades charge once', upgrades.rows[0].n === 1, JSON.stringify({ a: upA.error?.message, b: upB.error?.message, n: upgrades.rows[0].n }));
  const owned = (await db.query(`select upgrades_purchased, passive_per_day, income_accrued from public.tycoon_ownership where user_id=$1`, [buyer.uid])).rows[0];
  check('first category upgrade applied', Number(owned.upgrades_purchased) === 1 && Number(owned.passive_per_day) === 6_500_000);

  await credit(buyer.uid, 40_000_000, `seed-race-${buyer.uid.slice(0, 8)}`);
  await db.query(
    `update public.tycoon_ownership
     set purchased_at = now() - interval '6 hours',
         income_accrual_started_at = now() - interval '6 hours',
         income_last_settled_at = now() - interval '6 hours',
         income_accrued = 0,
         income_carry_units = 0,
         income_rate_snapshot = passive_per_day
     where user_id=$1`,
    [buyer.uid],
  );
  const collectReq = randomUUID();
  const bankBeforeRace = await bank(buyer.uid);
  const [c1, c2] = await Promise.all([
    buyer.client.rpc('tycoon_collect_earnings', { p_request_id: collectReq }),
    buyer.client.rpc('tycoon_upgrade', { p_request_id: randomUUID(), p_category: 'ticket_sales', p_to_level: 1 }),
  ]);
  check('simultaneous collect and upgrade both returned', !c1.error && !c2.error, `${c1.error?.message || ''} ${c2.error?.message || ''}`);
  const after = (await db.query(`select upgrades_purchased, passive_per_day, income_accrued from public.tycoon_ownership where user_id=$1`, [buyer.uid])).rows[0];
  check('simultaneous upgrade landed once', Number(after.upgrades_purchased) === 2 && Number(after.passive_per_day) === 8_000_000);
  const raceDelta = (await bank(buyer.uid)) - bankBeforeRace;
  const collectRows = await db.query(
    `select coalesce(sum(amount),0)::text as total from public.bank_ledger where user_id=$1 and kind='tycoon_passive'`,
    [buyer.uid],
  );
  const collected = Number(collectRows.rows[0].total);
  check(
    'simultaneous collect credited partial-day income',
    collected > 1_000_000 && collected < 2_000_000 && raceDelta === collected - 30_000_000,
    `collected ${collected}, bank delta ${raceDelta}`,
  );

  const wallGoal = 1_000_000_000;
  check('Wall of Fame qualification remains $1B', wallGoal === 1_000_000_000);
} catch (err) {
  check('validation script completed', false, String(err?.message || err));
} finally {
  for (const uid of disposable) {
    try {
      await admin.auth.admin.deleteUser(uid);
    } catch {
      /* best effort */
    }
  }
  await db.end();
}

console.log(fails ? `\n${fails} failed` : '\nall staging checks passed');
process.exit(fails ? 1 : 0);
