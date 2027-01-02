#!/usr/bin/env node
/**
 * Staging: Daily Half-Court Shot Phase 1 (+ hardening).
 * Refuses production. Deletes temp users at end.
 *
 *   node scripts/staging-halfcourt-shot-test.mjs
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
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? (detail ? ` — ${detail}` : '') : ` — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

/** Stationary zone: phase alone (hold/period ignored). Matches _halfcourt_target_center. */
function targetCenter(_holdMs, _periodMs, phaseRad) {
  let u = phaseRad / (2 * Math.PI);
  u = u - Math.floor(u);
  const tri = u < 0.5 ? u * 2 : (1 - u) * 2;
  return Math.max(0, Math.min(1, tri));
}
/** Oscillating marker: chargeMs = one-way travel. */
function powerAt(holdMs, chargeMs) {
  if (!(chargeMs > 0) || !(holdMs >= 0)) return 0;
  const cycle = chargeMs * 2;
  const t = holdMs % cycle;
  if (t <= chargeMs) return Math.min(1, t / chargeMs);
  return Math.max(0, 1 - (t - chargeMs) / chargeMs);
}
function isMake(holdMs, chargeMs, periodMs, phaseRad, halfWidth) {
  return Math.abs(powerAt(holdMs, chargeMs) - targetCenter(0, periodMs, phaseRad)) <= halfWidth;
}
function findHold(wantMake, chargeMs, periodMs, phaseRad, halfWidth, minHold = 40) {
  for (let hold = minHold; hold <= chargeMs; hold += 1) {
    if (isMake(hold, chargeMs, periodMs, phaseRad, halfWidth) === wantMake) return hold;
  }
  return wantMake ? Math.round(chargeMs * 0.5) : minHold;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeUser(tag) {
  const email = `hc-${tag}-${Date.now()}@example.com`;
  const password = `HcShot_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return { userId: created.data.user.id, client, tag, email };
}

async function bankBalance(uid) {
  const r = await db.query(`select coalesce(balance,0)::bigint as b from public.bank_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}
async function coinBalance(uid) {
  const r = await db.query(`select coalesce(balance,0)::bigint as b from public.coin_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}
async function setCoins(uid, amount) {
  await db.query(
    `insert into public.coin_accounts (user_id, balance, updated_at)
     values ($1, $2, now())
     on conflict (user_id) do update set balance = excluded.balance, updated_at = now()`,
    [uid, amount],
  );
}

async function rpc(client, name, args = {}) {
  const { data, error } = await client.rpc(name, args);
  return { data, error };
}

/** Arm → wait targetMs → resolve with matching hold. */
async function armWaitResolve(client, sessionId, targetMs) {
  const arm = await rpc(client, 'halfcourt_arm_attempt', { p_session_id: sessionId });
  if (!arm.data?.ok) return { arm, res: null };
  const wait = Math.max(0, targetMs);
  await sleep(wait);
  const res = await rpc(client, 'halfcourt_resolve_attempt', {
    p_session_id: sessionId,
    p_hold_ms: Math.round(wait),
  });
  return { arm, res };
}

const users = [];
try {
  await db.connect();

  for (const mig of [
    'supabase/migrations/20261214_2_halfcourt_shot.sql',
    'supabase/migrations/20261214_3_halfcourt_harden.sql',
    'supabase/migrations/20261214_4_halfcourt_fair_timing.sql',
    'supabase/migrations/20261214_5_halfcourt_recovery_cap.sql',
    'supabase/migrations/20261214_6_halfcourt_stationary_zone.sql',
    'supabase/migrations/20261214_7_halfcourt_oscillate_harder.sql',
    'supabase/migrations/20261228_4_reduce_daily_shot_prizes.sql',
  ]) {
    console.log(`Applying ${mig}…`);
    await db.query(fs.readFileSync(path.join(ROOT, mig), 'utf8'));
  }
  console.log('Migrations applied.');

  const fns = await db.query(`
    select
      to_regprocedure('public.halfcourt_state()') is not null as state_ok,
      to_regprocedure('public.halfcourt_begin_attempt(text)') is not null as begin_ok,
      to_regprocedure('public.halfcourt_arm_attempt(uuid)') is not null as arm_ok,
      to_regprocedure('public.halfcourt_resolve_attempt(uuid,integer)') is not null as resolve_ok
  `);
  check('RPCs exist', fns.rows[0].state_ok && fns.rows[0].begin_ok && fns.rows[0].arm_ok && fns.rows[0].resolve_ok);

  // Difficulty / prizes unchanged
  const settings = await db.query(
    `select charge_ms, period_ms, target_half_width, second_chance_coins, session_ttl_sec from halfcourt_settings where id`,
  );
  const s0 = settings.rows[0];
  check(
    'difficulty: 1100ms one-way, 4% zone',
    Number(s0.charge_ms) === 1100 && Number(s0.period_ms) === 1450 && Number(s0.target_half_width) === 0.02,
    `half=${s0.target_half_width}`,
  );
  check('session TTL ≥ 180s for long holds', Number(s0.session_ttl_sec) >= 180, `ttl=${s0.session_ttl_sec}`);
  check('second chance coins 100', Number(s0.second_chance_coins) === 100);

  // Stationary zone + oscillating power.
  const zone = await db.query(`
    select
      public._halfcourt_target_center(0, 1450, 1.2)::float8 as c0,
      public._halfcourt_target_center(400, 1450, 1.2)::float8 as c400,
      public._halfcourt_target_center(900, 1450, 1.2)::float8 as c900,
      public._halfcourt_power(550, 1100)::float8 as p550,
      public._halfcourt_power(1650, 1100)::float8 as p1650,
      public._halfcourt_power(2200, 1100)::float8 as p2200,
      public._halfcourt_is_make(550, 1100, 1450, 1.2, 0.02) as m_mid`);
  const z = zone.rows[0];
  check(
    'zone center stationary across holds',
    Math.abs(z.c0 - z.c400) < 1e-9 && Math.abs(z.c0 - z.c900) < 1e-9,
    `c0=${z.c0} c400=${z.c400} c900=${z.c900}`,
  );
  check('power mid outbound', Math.abs(z.p550 - 0.5) < 1e-9, `p550=${z.p550}`);
  check('power mid inbound (reverse)', Math.abs(z.p1650 - 0.5) < 1e-9, `p1650=${z.p1650}`);
  check('power full cycle back to 0', Math.abs(z.p2200) < 1e-9, `p2200=${z.p2200}`);
  const expectMake = Math.abs(0.5 - z.c0) <= 0.02;
  check('is_make matches oscillating power', Boolean(z.m_mid) === expectMake, `make=${z.m_mid} expect=${expectMake}`);

  const prizes = await db.query(`select s, public._halfcourt_prize_for_streak(s) as prize from generate_series(1, 7) s`);
  check(
    'prize increases by $1M each streak day',
    prizes.rows.map((r) => Number(r.prize)).join() === '1000000,2000000,3000000,4000000,5000000,6000000,7000000',
  );

  // Pacific / DST (spot)
  const springEdge = await db.query(`
    select public._halfcourt_pacific_day(timestamptz '2025-03-10 06:59:00+00')::text as before,
           public._halfcourt_pacific_day(timestamptz '2025-03-10 07:00:00+00')::text as after`);
  check('DST spring', springEdge.rows[0].before === '2025-03-09' && springEdge.rows[0].after === '2025-03-10');

  // ── User A: core + timing harden ──────────────────────────────────────────
  const a = await makeUser('a');
  users.push(a);

  let st = await rpc(a.client, 'halfcourt_state');
  check('state ok', st.data?.ok === true, JSON.stringify(st.error || st.data?.error));
  check('open does not set streak', Number(st.data?.participation_streak) === 0);

  let beg = await rpc(a.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  check('begin free', beg.data?.ok === true, JSON.stringify(beg.error || beg.data));
  const sess = beg.data.session;
  check('session unarmed', beg.data.session.armed === false || beg.data.session.armed_at == null);

  // Resolve without arm rejected
  const noArm = await rpc(a.client, 'halfcourt_resolve_attempt', { p_session_id: sess.id, p_hold_ms: 400 });
  check('resolve without arm rejected', noArm.data?.ok === false && noArm.data?.error === 'not_armed', JSON.stringify(noArm.data));

  const phaseAtBegin = Number(sess.phase_rad);
  check('phase locked at begin', Number.isFinite(phaseAtBegin));

  // Cherry-pick hold after long wait rejected (arm, wait 800, claim hold 100)
  const arm1 = await rpc(a.client, 'halfcourt_arm_attempt', { p_session_id: sess.id });
  check('arm ok', arm1.data?.ok === true, JSON.stringify(arm1.data || arm1.error));
  check(
    'arm does not re-roll phase',
    Number(arm1.data.session.phase_rad) === phaseAtBegin,
    `${arm1.data.session.phase_rad} vs ${phaseAtBegin}`,
  );
  await sleep(800);
  const cherry = await rpc(a.client, 'halfcourt_resolve_attempt', {
    p_session_id: sess.id,
    p_hold_ms: 100,
  });
  check(
    'cherry-pick short hold after wait rejected',
    cherry.data?.ok === false && cherry.data?.error === 'timing_mismatch',
    JSON.stringify(cherry.data),
  );
  check('cherry-pick soft-disarms', cherry.data?.disarmed === true, JSON.stringify(cherry.data));

  const stCherry = await rpc(a.client, 'halfcourt_state');
  const openAfterCherry = stCherry.data?.open_session;
  check('session still open after cherry-pick', openAfterCherry?.id === sess.id);
  check(
    'unarmed after cherry-pick',
    openAfterCherry && (openAfterCherry.armed === false || openAfterCherry.armed_at == null),
  );
  check(
    'phase unchanged after cherry-pick',
    Number(openAfterCherry?.phase_rad) === phaseAtBegin,
    `${openAfterCherry?.phase_rad} vs ${phaseAtBegin}`,
  );

  // Re-arm keeps the begin phase (no shopping).
  const arm2 = await rpc(a.client, 'halfcourt_arm_attempt', { p_session_id: sess.id });
  check('re-arm ok', arm2.data?.ok === true, JSON.stringify(arm2.data || arm2.error));
  check('re-arm keeps begin phase', Number(arm2.data.session.phase_rad) === phaseAtBegin);

  // Fair resolve: claim the hold we actually waited (client clock).
  const fairHold = 420;
  await sleep(fairHold);
  let aligned = await rpc(a.client, 'halfcourt_resolve_attempt', {
    p_session_id: sess.id,
    p_hold_ms: fairHold,
  });
  if (aligned.data?.error === 'timing_mismatch' && aligned.data?.retryable) {
    aligned = await rpc(a.client, 'halfcourt_resolve_attempt', {
      p_session_id: sess.id,
      p_hold_ms: fairHold,
    });
  }
  check('armed resolve ok', aligned.data?.ok === true, JSON.stringify(aligned.data));
  check('resolve uses client hold', Number(aligned.data?.hold_ms) === fairHold, JSON.stringify(aligned.data));
  check('streak advances only on resolve', Number(aligned.data?.participation_streak) === 1);
  const aResult = aligned.data?.result;

  // Duplicate resolve
  const dup = await rpc(a.client, 'halfcourt_resolve_attempt', { p_session_id: sess.id, p_hold_ms: 100 });
  check('duplicate resolve idempotent', dup.data?.ok && dup.data?.duplicate === true);

  st = await rpc(a.client, 'halfcourt_state');
  check('ads still disabled', st.data?.ad_second_chance_available === false);

  // Ensure a miss for second-chance path (force via fresh user if A made).
  let coinUser = a;
  if (aResult === 'make') {
    coinUser = await makeUser('a2');
    users.push(coinUser);
    beg = await rpc(coinUser.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
    const armMiss = await rpc(coinUser.client, 'halfcourt_arm_attempt', { p_session_id: beg.data.session.id });
    const missHold = findHold(
      false,
      armMiss.data.session.charge_ms,
      armMiss.data.session.period_ms,
      Number(armMiss.data.session.phase_rad),
      Number(armMiss.data.session.target_half_width),
    );
    await sleep(missHold);
    let missRes = await rpc(coinUser.client, 'halfcourt_resolve_attempt', {
      p_session_id: beg.data.session.id,
      p_hold_ms: missHold,
    });
    if (missRes.data?.error === 'timing_mismatch' && missRes.data?.retryable) {
      missRes = await rpc(coinUser.client, 'halfcourt_resolve_attempt', {
        p_session_id: beg.data.session.id,
        p_hold_ms: missHold,
      });
    }
    // If elapsed clamp turned a miss-hold into a make, force miss via SQL metadata path isn't available —
    // expire-armed already tested elsewhere; here require miss or skip coin with forced last_result.
    if (missRes.data?.result !== 'miss') {
      await db.query(
        `update halfcourt_progress set last_result='miss', made_day=null, last_prize_awarded=0,
           free_used_day=public._halfcourt_pacific_day(now()), paid_used_day=null
         where user_id=$1`,
        [coinUser.userId],
      );
    }
  }

  st = await rpc(coinUser.client, 'halfcourt_state');
  check('second chance after miss', st.data?.second_chance_remaining === true, JSON.stringify(st.data));

  // Insufficient coins
  await setCoins(coinUser.userId, 50);
  const poor = await rpc(coinUser.client, 'halfcourt_begin_attempt', { p_kind: 'coin' });
  check('insufficient coins', poor.data?.ok === false && poor.data?.error === 'insufficient_coins');
  check('coins unchanged', (await coinBalance(coinUser.userId)) === 50);

  // Ad unavailable
  const ad = await rpc(coinUser.client, 'halfcourt_begin_attempt', { p_kind: 'ad' });
  check('ad unavailable', ad.data?.ok === false && ad.data?.error === 'ad_unavailable');

  // Coin second chance + make
  await setCoins(coinUser.userId, 250);
  const beforeCoins = await coinBalance(coinUser.userId);
  beg = await rpc(coinUser.client, 'halfcourt_begin_attempt', { p_kind: 'coin' });
  check('coin begin', beg.data?.ok === true, JSON.stringify(beg.data || beg.error));
  check('coins deducted', (await coinBalance(coinUser.userId)) === beforeCoins - 100);
  const sess2 = beg.data.session;

  const armMake = await rpc(coinUser.client, 'halfcourt_arm_attempt', { p_session_id: sess2.id });
  const makeHold = findHold(
    true,
    armMake.data.session.charge_ms,
    armMake.data.session.period_ms,
    Number(armMake.data.session.phase_rad),
    Number(armMake.data.session.target_half_width),
  );
  await sleep(makeHold);
  const bankBefore = await bankBalance(coinUser.userId);
  let makeRes = await rpc(coinUser.client, 'halfcourt_resolve_attempt', {
    p_session_id: sess2.id,
    p_hold_ms: makeHold,
  });
  if (!makeRes.data?.ok && makeRes.data?.error === 'timing_mismatch' && makeRes.data?.retryable) {
    makeRes = await rpc(coinUser.client, 'halfcourt_resolve_attempt', {
      p_session_id: sess2.id,
      p_hold_ms: makeHold,
    });
  }
  check('coin resolve ok', makeRes.data?.ok === true, JSON.stringify(makeRes.data));
  if (makeRes.data?.result === 'make') {
    check('bank +$1M', Number(makeRes.data?.prize_awarded) === 1_000_000);
    check('bank balance', (await bankBalance(coinUser.userId)) === bankBefore + 1_000_000);
  } else {
    check('bank unchanged on miss', (await bankBalance(coinUser.userId)) === bankBefore);
  }

  // ── Interruption: unarmed expire voids + restores free ────────────────────
  const b = await makeUser('b');
  users.push(b);
  beg = await rpc(b.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  const bSess = beg.data.session.id;
  await db.query(
    `update public.halfcourt_sessions set expires_at = now() - interval '1 second', ttl_extended = true where id = $1`,
    [bSess],
  );
  st = await rpc(b.client, 'halfcourt_state');
  check('unarmed expire voids session', st.data?.open_session == null);
  check('free restored after unarmed void', st.data?.free_attempt_remaining === true);
  check('streak unchanged after void', Number(st.data?.participation_streak) === 0);
  const statusB = await db.query(`select status from halfcourt_sessions where id=$1`, [bSess]);
  check('session status void', statusB.rows[0].status === 'void');

  // Recover: can begin again
  beg = await rpc(b.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  check('begin after void recovery', beg.data?.ok === true, JSON.stringify(beg.data || beg.error));

  // Soft TTL extend once (unarmed near expiry)
  await db.query(
    `update public.halfcourt_sessions
     set expires_at = now() + interval '10 seconds', ttl_extended = false
     where id = $1`,
    [beg.data.session.id],
  );
  st = await rpc(b.client, 'halfcourt_state');
  check('soft TTL extended', st.data?.open_session != null && st.data.open_session.id === beg.data.session.id);
  const ext = await db.query(`select ttl_extended, expires_at > now() + interval '30 seconds' as extended from halfcourt_sessions where id=$1`, [
    beg.data.session.id,
  ]);
  check('ttl_extended flag', ext.rows[0].ttl_extended === true && ext.rows[0].extended === true);

  // Cannot restart unfavorable: arm then try begin new — reuses same
  await rpc(b.client, 'halfcourt_arm_attempt', { p_session_id: beg.data.session.id });
  const reuse = await rpc(b.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  check('begin reuses armed session', reuse.data?.reused === true && reuse.data.session.id === beg.data.session.id);
  check('armed session not re-rolled', reuse.data.session.armed === true);

  // Armed expire → forced miss, streak advances, no restart
  await db.query(
    `update public.halfcourt_sessions set expires_at = now() - interval '1 second' where id = $1`,
    [beg.data.session.id],
  );
  st = await rpc(b.client, 'halfcourt_state');
  check('armed expire forces miss streak', Number(st.data?.participation_streak) === 1 && st.data?.last_result === 'miss');
  check('free not restored after armed miss', st.data?.free_attempt_remaining === false);

  // ── Paid interrupt: unarmed void → re-issue without double charge ─────────
  const c = await makeUser('c');
  users.push(c);
  // Force a resolved miss so second chance unlocks (avoid RNG make on short hold).
  await db.query(
    `insert into public.halfcourt_progress (
       user_id, participation_streak, last_participation_day,
       free_used_day, last_result, last_prize_awarded
     ) values (
       $1, 1, public._halfcourt_pacific_day(now()),
       public._halfcourt_pacific_day(now()), 'miss', 0
     )
     on conflict (user_id) do update set
       participation_streak = 1,
       last_participation_day = public._halfcourt_pacific_day(now()),
       free_used_day = public._halfcourt_pacific_day(now()),
       paid_used_day = null,
       made_day = null,
       last_result = 'miss',
       last_prize_awarded = 0`,
    [c.userId],
  );
  st = await rpc(c.client, 'halfcourt_state');
  check('user c ready for second chance', st.data?.second_chance_remaining === true, JSON.stringify(st.data));

  await setCoins(c.userId, 200);
  const coinsBeforePaid = await coinBalance(c.userId);
  beg = await rpc(c.client, 'halfcourt_begin_attempt', { p_kind: 'coin' });
  check('paid begin', beg.data?.ok === true);
  check('paid coins deducted', (await coinBalance(c.userId)) === coinsBeforePaid - 100);
  const paidSess = beg.data.session.id;
  await db.query(
    `update public.halfcourt_sessions set expires_at = now() - interval '1 second', ttl_extended = true where id = $1`,
    [paidSess],
  );
  st = await rpc(c.client, 'halfcourt_state');
  check('paid unarmed void keeps second chance slot', st.data?.second_chance_remaining === true, JSON.stringify(st.data));
  check('paid coins NOT refunded (re-issue path)', (await coinBalance(c.userId)) === coinsBeforePaid - 100);

  // Re-issue usable attempt without second charge
  beg = await rpc(c.client, 'halfcourt_begin_attempt', { p_kind: 'coin' });
  check('paid re-issue after unarmed void', beg.data?.ok === true, JSON.stringify(beg.data || beg.error));
  check('no double charge on re-issue', (await coinBalance(c.userId)) === coinsBeforePaid - 100);
  check('re-issue is new session id', beg.data?.session?.id && beg.data.session.id !== paidSess);

  // Concurrent begins → single session
  const d = await makeUser('d');
  users.push(d);
  const [c1, c2] = await Promise.all([
    rpc(d.client, 'halfcourt_begin_attempt', { p_kind: 'free' }),
    rpc(d.client, 'halfcourt_begin_attempt', { p_kind: 'free' }),
  ]);
  check('concurrent begin both ok', c1.data?.ok && c2.data?.ok);
  check(
    'concurrent begin same session',
    c1.data.session.id === c2.data.session.id,
    `${c1.data?.session?.id} vs ${c2.data?.session?.id}`,
  );
  const cnt = await db.query(
    `select count(*)::int as n from halfcourt_sessions where user_id=$1 and status='issued'`,
    [d.userId],
  );
  check('only one issued session', cnt.rows[0].n === 1);

  // Inflated hold vs arm clock
  const armD = await rpc(d.client, 'halfcourt_arm_attempt', { p_session_id: c1.data.session.id });
  await sleep(40);
  const inflated = await rpc(d.client, 'halfcourt_resolve_attempt', {
    p_session_id: c1.data.session.id,
    p_hold_ms: 5000,
  });
  check(
    'inflated hold rejected',
    inflated.data?.ok === false && inflated.data?.error === 'timing_mismatch' && inflated.data?.retryable !== true,
    JSON.stringify(inflated.data),
  );
  const inflated2 = await rpc(d.client, 'halfcourt_resolve_attempt', {
    p_session_id: c1.data.session.id,
    p_hold_ms: 5000,
  });
  check(
    'inflated hold not graced on retry',
    inflated2.data?.ok === false && inflated2.data?.error === 'timing_mismatch',
    JSON.stringify(inflated2.data),
  );

  // Recovery cap: two soft-disarms allowed; third negative skew → miss (no bank)
  const cap = await makeUser('cap');
  users.push(cap);
  beg = await rpc(cap.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  const capSess = beg.data.session.id;
  for (let i = 1; i <= 2; i++) {
    await rpc(cap.client, 'halfcourt_arm_attempt', { p_session_id: capSess });
    await sleep(800);
    const soft = await rpc(cap.client, 'halfcourt_resolve_attempt', { p_session_id: capSess, p_hold_ms: 100 });
    check(
      `soft-disarm #${i}`,
      soft.data?.ok === false && soft.data?.disarmed === true && Number(soft.data?.disarm_count) === i,
      JSON.stringify(soft.data),
    );
  }
  await rpc(cap.client, 'halfcourt_arm_attempt', { p_session_id: capSess });
  await sleep(800);
  const bankCapBefore = await bankBalance(cap.userId);
  const capped = await rpc(cap.client, 'halfcourt_resolve_attempt', { p_session_id: capSess, p_hold_ms: 100 });
  check(
    'third soft-disarm consumes as miss',
    capped.data?.ok === true && capped.data?.result === 'miss' && Number(capped.data?.prize_awarded) === 0,
    JSON.stringify(capped.data),
  );
  check('recovery cap no bank credit', (await bankBalance(cap.userId)) === bankCapBefore);
  st = await rpc(cap.client, 'halfcourt_state');
  check('recovery cap advances streak as miss', Number(st.data?.participation_streak) === 1 && st.data?.last_result === 'miss');

  // Streak only on resolve — begin alone
  const e = await makeUser('e');
  users.push(e);
  await rpc(e.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  st = await rpc(e.client, 'halfcourt_state');
  check('begin alone no streak', Number(st.data?.participation_streak) === 0 && st.data?.last_result == null);

  // Skip day reset still works
  await db.query(
    `insert into public.halfcourt_progress (user_id, participation_streak, last_participation_day)
     values ($1, 3, public._halfcourt_pacific_day(now()) - 2)
     on conflict (user_id) do update
       set participation_streak = 3,
           last_participation_day = public._halfcourt_pacific_day(now()) - 2`,
    [e.userId],
  );
  // Clear open session for clean state read
  await db.query(`update halfcourt_sessions set status='void', resolved_at=now() where user_id=$1 and status='issued'`, [
    e.userId,
  ]);
  await db.query(`update halfcourt_progress set free_used_day = null where user_id=$1`, [e.userId]);
  st = await rpc(e.client, 'halfcourt_state');
  check('skipped day resets streak', Number(st.data?.participation_streak) === 0);

  // Long hold (5s): no auto-cap; oscillating power; skew vs full claim.
  const long = await makeUser('long');
  users.push(long);
  beg = await rpc(long.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  check('long begin', beg.data?.ok === true && Boolean(beg.data?.session?.id), JSON.stringify(beg.data || beg.error));
  const longSess = beg.data?.session;
  const longHold = 5000;
  const longExpect = isMake(
    longHold,
    longSess.charge_ms,
    longSess.period_ms,
    Number(longSess.phase_rad),
    Number(longSess.target_half_width),
  );
  // Use the shared arm→wait→resolve helper so a failed arm is not mistaken for scoring.
  let { arm: longArm, res: longRes } = await armWaitResolve(long.client, longSess.id, longHold);
  check('long arm ok', longArm.data?.ok === true, JSON.stringify(longArm.data || longArm.error));
  if (longRes?.data?.error === 'timing_mismatch' && longRes.data?.retryable) {
    longRes = await rpc(long.client, 'halfcourt_resolve_attempt', {
      p_session_id: longSess.id,
      p_hold_ms: longHold,
    });
  }
  check(
    '5s hold resolves without charge clamp',
    longRes?.data?.ok === true && Number(longRes.data?.hold_ms) === longHold,
    JSON.stringify(longRes?.data),
  );
  check(
    '5s hold scoring matches oscillating meter',
    longRes?.data?.ok === true && Boolean(longRes.data?.make) === longExpect,
    `make=${longRes?.data?.make} expect=${longExpect}`,
  );

  // Account isolation
  const steal = await rpc(a.client, 'halfcourt_arm_attempt', { p_session_id: c1.data.session.id });
  check('isolation on arm', steal.data?.ok === false && steal.data?.error === 'session_not_found');

  // Anonymous
  const anonClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const anonSign = await anonClient.auth.signInAnonymously();
  if (anonSign.data?.session) {
    const anonSt = await rpc(anonClient, 'halfcourt_state');
    check('anonymous rejected', Boolean(anonSt.error) || anonSt.data?.ok === false);
    await admin.auth.admin.deleteUser(anonSign.data.user.id).catch(() => {});
  } else {
    check('anonymous probe', false, anonSign.error?.message);
  }

  console.log(`\n${fails === 0 ? 'ALL PASS' : `${fails} FAIL(S)`}`);
} catch (e) {
  console.error('FATAL', e);
  fails += 1;
} finally {
  for (const u of users) {
    try {
      await db.query(`delete from public.halfcourt_sessions where user_id=$1`, [u.userId]);
      await db.query(`delete from public.halfcourt_progress where user_id=$1`, [u.userId]);
      await db.query(`delete from public.bank_ledger where user_id=$1`, [u.userId]);
      await db.query(`delete from public.bank_accounts where user_id=$1`, [u.userId]);
      await db.query(`delete from public.coin_ledger where user_id=$1`, [u.userId]);
      await db.query(`delete from public.coin_accounts where user_id=$1`, [u.userId]);
      await admin.auth.admin.deleteUser(u.userId);
    } catch (err) {
      console.warn('cleanup', u.tag, err.message);
    }
  }
  await db.end().catch(() => {});
}
process.exit(fails ? 1 : 0);
