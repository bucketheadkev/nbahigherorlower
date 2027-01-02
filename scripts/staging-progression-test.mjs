#!/usr/bin/env node
/**
 * Staging only: level rewards, lifetime Bank milestones (bank:1..4), profile icons and server XP.
 *
 *   node scripts/staging-progression-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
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
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};
const errMsg = (r) => r?.error?.message ?? '';
const users = [];

async function makeUser(tag) {
  const email = `prog-${tag}-${Date.now()}@example.com`;
  const password = `Prog_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  const user = { userId: created.data.user.id, client, name: `P${tag}${Date.now() % 100000}` };
  users.push(user);
  return user;
}

const coins = async (u) => Number((await u.client.rpc('get_my_coin_balance')).data ?? 0);
const bank = async (u) =>
  Number((await db.query('select coalesce(balance,0) b from public.bank_accounts where user_id=$1', [u.userId])).rows[0]?.b ?? 0);
const prog = async (u) => (await u.client.rpc('get_my_progression')).data;
const claim = (u, key) => u.client.rpc('claim_progression_reward', { p_key: key });
let refN = 0;
async function giveXp(u, total) {
  let left = total;
  while (left > 0) {
    const n = Math.min(1000, left);
    await db.query('select public._xp_grant($1, $2, $3, $4)', [u.userId, n, 'admin_test', `test:${refN++}:${Date.now()}`]);
    left -= n;
  }
}
const bankPost = (u, amount) =>
  db.query(`select public.bank_post($1, $2, 'admin_adjustment', $3, '{}'::jsonb)`, [
    u.userId,
    amount,
    `prog-test:${Date.now()}:${Math.random()}`,
  ]);

// lib/tradeup/xp/config.ts
const xpToAdvance = (level) => Math.round(100 * Math.pow(1.18, Math.max(1, Math.floor(level)) - 1));
function jsLevel(total) {
  let level = 1;
  let rem = Math.max(0, Math.floor(total));
  for (let i = 0; i < 10000; i += 1) {
    const need = xpToAdvance(level);
    if (rem < need) return level;
    rem -= need;
    level += 1;
  }
  return level;
}

try {
  await db.connect();

  // --- XP curve parity --------------------------------------------------------
  const samples = [0, 99, 100, 217, 218, 1000, 5000, 25_000, 250_000, 2_000_000];
  let cum = 0;
  for (let l = 1; l <= 60; l += 1) {
    cum += xpToAdvance(l);
    samples.push(cum - 1, cum);
  }
  const sql = await db.query('select t, public.xp_level_for(t) lvl from unnest($1::bigint[]) t', [samples]);
  const mismatch = sql.rows.filter((r) => Number(r.lvl) !== jsLevel(Number(r.t)));
  check('SQL level curve matches client curve', mismatch.length === 0, JSON.stringify(mismatch.slice(0, 5)));
  const xpRun = await db.query(
    'select public.xp_classic_run_for(0) a, public.xp_classic_run_for(500000000) b, public.xp_classic_run_for(1000000000) c, public.xp_classic_run_for(3000000000) d',
  );
  const xr = xpRun.rows[0];
  check('Classic XP formula (50 / 100 / 250 / 250)', [xr.a, xr.b, xr.c, xr.d].map(Number).join() === '50,100,250,250', JSON.stringify(xr));

  // --- Level rewards ----------------------------------------------------------
  const a = await makeUser('a');
  let s = await prog(a);
  check('New account: level 1, nothing claimable', s?.level === 1 && s?.claimable?.length === 0, JSON.stringify(s));

  await giveXp(a, 1000);
  s = await prog(a);
  check('1,000 XP = level 7 (rewards 3/5/7 claimable)', s?.level === 7 && s?.claimable?.join() === 'level:3,level:5,level:7', JSON.stringify(s));

  const c0 = await coins(a);
  const burst = await Promise.all(Array.from({ length: 6 }, () => claim(a, 'level:3')));
  const granted = burst.filter((r) => r.data?.ok && r.data?.already === false).length;
  check('Concurrent duplicate claims pay once', granted === 1 && (await coins(a)) === c0 + 5, `${granted} granted, ${await coins(a)} coins`);

  const replay = await claim(a, 'level:3');
  check('Replay returns already=true', replay.data?.already === true, JSON.stringify(replay.data));

  const locked = await claim(a, 'level:10');
  check('Level 10 locked at level 7', /reward_locked/.test(errMsg(locked)), errMsg(locked) || JSON.stringify(locked.data));
  const bogus = await claim(a, 'level:4');
  check('Non-reward level rejected', /invalid_reward/.test(errMsg(bogus)), errMsg(bogus) || 'accepted');
  const junk = await claim(a, "level:3' or 1=1");
  check('Malformed key rejected', /invalid_reward/.test(errMsg(junk)), errMsg(junk) || 'accepted');

  const b0 = await bank(a);
  const l5 = await claim(a, 'level:5');
  check('Level 5 pays $1M Bank', l5.data?.bank === 1_000_000 && (await bank(a)) === b0 + 1_000_000, JSON.stringify(l5.data));
  const l7 = await claim(a, 'level:7');
  check('Level 7 pays 10 coins', l7.data?.coins === 10 && (await coins(a)) === c0 + 15, JSON.stringify(l7.data));

  const iconLocked = await a.client.rpc('set_my_profile_icon', { p_icon: 'gold' });
  check('Gold icon locked before level 10', /icon_locked|invalid_icon/.test(errMsg(iconLocked)), errMsg(iconLocked) || 'accepted');

  // Level 10 starts at 1,909 lifetime XP.
  await giveXp(a, 1000);
  s = await prog(a);
  const l10 = await claim(a, 'level:10');
  check('Level 10 pays 10 coins and no profile icon', s?.level >= 10 && l10.data?.coins === 10 && l10.data?.icon == null, JSON.stringify(l10.data));
  const setGold = await a.client.rpc('set_my_profile_icon', { p_icon: 'gold' });
  check('Level 10 no longer unlocks a profile icon', /icon_locked|invalid_icon/.test(errMsg(setGold)), errMsg(setGold) || JSON.stringify(setGold.data));
  const setCrown = await a.client.rpc('set_my_profile_icon', { p_icon: 'crown' });
  check('Crown still locked', /icon_locked|invalid_icon/.test(errMsg(setCrown)), errMsg(setCrown) || 'accepted');
  s = await prog(a);
  check('New claims leave the default icon in place', s?.unlocked_icons?.join() === 'chrome' && s?.profile_icon === 'chrome', JSON.stringify(s));

  await db.query('insert into public.profiles (user_id, username) values ($1, $2) on conflict do nothing', [a.userId, a.name]);
  const pub = createClient(url, anon, { auth: { persistSession: false } });
  const icons = await pub.rpc('get_profile_icons', { p_usernames: [a.name.toLowerCase(), 'nobody_here'] });
  check(
    'Public icon lookup does not invent a newly issued icon',
    !icons.error && (icons.data?.length ?? 0) <= 1 && (icons.data?.[0]?.icon == null || icons.data?.[0]?.icon === 'chrome'),
    errMsg(icons) || JSON.stringify(icons.data),
  );

  // --- Bank milestones --------------------------------------------------------
  const b = await makeUser('b');
  await bankPost(b, 300_000_000);
  s = await prog(b);
  check('$300M peak → bank:1 claimable', s?.claimable?.join() === 'bank:1', JSON.stringify(s?.claimable));
  const bc0 = await coins(b);
  const m1 = await claim(b, 'bank:1');
  check('$250M milestone pays 15 coins', m1.data?.coins === 15 && (await coins(b)) === bc0 + 15, JSON.stringify(m1.data));
  const m2early = await claim(b, 'bank:2');
  check('$500M locked at $300M', /reward_locked/.test(errMsg(m2early)), errMsg(m2early) || 'accepted');

  await bankPost(b, 1_000_000_000);
  s = await prog(b);
  check(
    '$1.3B peak → bank:2..4 claimable only (lifetime cap)',
    s?.claimable?.join() === 'bank:2,bank:3,bank:4',
    JSON.stringify(s?.claimable),
  );
  const pays = [];
  for (const k of ['bank:2', 'bank:3', 'bank:4']) pays.push((await claim(b, k)).data);
  const step4Coins = Number(pays[2]?.coins);
  check(
    'Lifetime track pays 40 / 65 / 90 coins + Wall of Fame',
    pays.map((p) => p?.coins).join() === `40,65,${step4Coins}` &&
      step4Coins === 90 &&
      pays[2]?.wall_of_fame === true &&
      pays[2]?.step === 4,
    JSON.stringify(pays),
  );
  const bank5 = await claim(b, 'bank:5');
  check(
    'bank:5 never claimable after extra billions',
    /invalid_reward|reward_locked/.test(errMsg(bank5)),
    errMsg(bank5) || 'accepted',
  );
  check(
    'Coins add up for lifetime track only',
    (await coins(b)) === bc0 + 15 + 40 + 65 + step4Coins,
    `${await coins(b)}`,
  );
  const wof = await db.query('select 1 from public.wall_of_fame where user_id=$1', [b.userId]);
  check('Wall of Fame induction at $1B', wof.rowCount === 1, 'not inducted');

  await bankPost(b, -1_000_000_000);
  await bankPost(b, 200_000_000);
  s = await prog(b);
  check('Spending never re-arms milestones', s?.claimable?.length === 0 && s?.bank_peak >= 1_300_000_000, JSON.stringify(s));
  const reArm = await claim(b, 'bank:1');
  check('already-claimed bank:1 stays claimed', reArm.data?.already === true || /reward_locked|invalid_reward/.test(errMsg(reArm)), errMsg(reArm) || JSON.stringify(reArm.data));

  // Extra billions after $1B never open bank:5+.
  const c = await makeUser('c');
  await bankPost(c, 10_000_000_000);
  s = await prog(c);
  check(
    '$10B peak → only bank:1..4 claimable',
    s?.claimable?.join() === 'bank:1,bank:2,bank:3,bank:4',
    JSON.stringify(s?.claimable),
  );
  const bank40 = await claim(c, 'bank:40');
  check('bank:40 rejected', /invalid_reward|reward_locked/.test(errMsg(bank40)), errMsg(bank40) || 'accepted');

  // Pre-launch baseline past the lifetime track → nothing bank-claimable.
  const c2 = await makeUser('c2');
  await bankPost(c2, 2_600_000_000);
  await db.query(
    'insert into public.progression_state (user_id, bank_ms_baseline) values ($1, 8) on conflict (user_id) do update set bank_ms_baseline = 8',
    [c2.userId],
  );
  s = await prog(c2);
  check('Baseline 8 → no bank milestones claimable', (s?.claimable || []).filter((k) => String(k).startsWith('bank:')).length === 0, JSON.stringify(s?.claimable));
  const old = await claim(c2, 'bank:4');
  check('Pre-launch milestone not claimable', /reward_locked|invalid_reward/.test(errMsg(old)), errMsg(old) || 'accepted');

  // Level Bank money can cross a milestone: $249M + level 5 ($1M) = $250M.
  const d = await makeUser('d');
  await bankPost(d, 249_000_000);
  await giveXp(d, 600);
  check('Before level-5 cash: no bank milestone', !(await prog(d))?.claimable?.includes('bank:1'), '');
  await claim(d, 'level:5');
  check('Level-5 cash crossing $250M arms bank:1', (await prog(d))?.claimable?.includes('bank:1'), JSON.stringify((await prog(d))?.claimable));

  // --- Server XP sources ------------------------------------------------------
  await db.query(
    `insert into public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id) values ($1, 1200000000, '[]'::jsonb, $2)`,
    [d.userId, `prog-test-${Date.now()}`],
  ).catch((e) => console.log('   (run insert skipped:', e.message, ')'));
  const runXp = await db.query(`select xp from public.xp_grant_ledger where user_id=$1 and kind='classic_run'`, [d.userId]);
  check('Verified Classic run grants 250 XP on the server', runXp.rows.length === 1 && Number(runXp.rows[0].xp) === 250, JSON.stringify(runXp.rows));

  const e = await makeUser('e');
  const f = await makeUser('f');
  const q1 = await e.client.rpc('h2h_v2_find_match', { display_name: e.name.slice(0, 12), entry_fee: 0 });
  const q2 = await f.client.rpc('h2h_v2_find_match', { display_name: f.name.slice(0, 12), entry_fee: 0 });
  const room = q2.data?.room_id;
  check('1V1 test room matched', Boolean(room), errMsg(q1) || errMsg(q2) || JSON.stringify(q2.data));
  if (room) {
    await f.client.rpc('leave_room', { room_id: room });
    const rows = await db.query(
      `select user_id, xp from public.xp_grant_ledger where kind='h2h_match' and source_ref like $1`,
      [`h2h:${room}:m%`],
    );
    const byUser = Object.fromEntries(rows.rows.map((r) => [r.user_id, Number(r.xp)]));
    check('Forfeit: winner +100 XP, leaver nothing', byUser[e.userId] === 100 && byUser[f.userId] == null, JSON.stringify(byUser));
    await e.client.rpc('leave_room', { room_id: room });
  }

  // --- Guests ------------------------------------------------------------------
  const g = createClient(url, anon, { auth: { persistSession: false } });
  await g.auth.signInAnonymously();
  const gp = await g.rpc('get_my_progression');
  check('Anonymous guest cannot use server progression', /permanent_account_required/.test(errMsg(gp)), errMsg(gp) || 'allowed');
  const gid = (await g.auth.getUser()).data.user?.id;
  if (gid) await admin.auth.admin.deleteUser(gid).catch(() => undefined);
} catch (err) {
  console.error(err);
  fails += 1;
} finally {
  for (const u of users) await admin.auth.admin.deleteUser(u.userId).catch(() => undefined);
  await db.end();
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
