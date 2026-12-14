#!/usr/bin/env node
/**
 * Staging: Half-Court fair timing + green-zone lock.
 * Artificial delays 0/50/100/200/350/500ms (symmetric, asymmetric, jitter).
 * Refuses production. Deletes temp users at end.
 *
 *   node scripts/staging-halfcourt-fair-timing-test.mjs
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
};

/** Stationary zone: phase alone (hold ignored). */
function targetCenter(_holdMs, _periodMs, phaseRad) {
  let u = phaseRad / (2 * Math.PI);
  u = u - Math.floor(u);
  const tri = u < 0.5 ? u * 2 : (1 - u) * 2;
  return Math.max(0, Math.min(1, tri));
}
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
  const email = `hc-fair-${tag}-${Date.now()}@example.com`;
  const password = `HcFair_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return { userId: created.data.user.id, client, tag, email };
}

async function rpc(client, name, args = {}) {
  const { data, error } = await client.rpc(name, args);
  return { data, error };
}

async function bankBalance(uid) {
  const r = await db.query(`select coalesce(balance,0)::bigint as b from public.bank_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}

/**
 * Simulate real client clocks: press starts hold + fires arm (uplink = armDelay);
 * release after measuredHold fires resolve (uplink = resDelay). Hold is never rewritten.
 */
async function shootWithDelays(client, sessionId, measuredHold, { armDelay = 0, resDelay = 0 } = {}) {
  const armP = (async () => {
    await sleep(armDelay);
    return rpc(client, 'halfcourt_arm_attempt', { p_session_id: sessionId });
  })();
  await sleep(Math.max(0, measuredHold));
  await sleep(Math.max(0, resDelay));
  const arm = await armP;
  if (!arm.data?.ok) return { arm, res: null, measuredHold };
  let res = await rpc(client, 'halfcourt_resolve_attempt', {
    p_session_id: sessionId,
    p_hold_ms: Math.round(measuredHold),
  });
  // Positive-skew grace: retry identical hold once (never rewrite hold).
  if (res.data?.error === 'timing_mismatch' && res.data?.retryable && !res.data?.disarmed) {
    await sleep(60);
    res = await rpc(client, 'halfcourt_resolve_attempt', {
      p_session_id: sessionId,
      p_hold_ms: Math.round(measuredHold),
    });
  }
  return { arm, res, measuredHold };
}

const users = [];
const delayCases = [0, 50, 100, 200, 350, 500];

try {
  await db.connect();

  for (const mig of [
    'supabase/migrations/20261214_2_halfcourt_shot.sql',
    'supabase/migrations/20261214_3_halfcourt_harden.sql',
    'supabase/migrations/20261214_4_halfcourt_fair_timing.sql',
    'supabase/migrations/20261214_5_halfcourt_recovery_cap.sql',
    'supabase/migrations/20261214_6_halfcourt_stationary_zone.sql',
    'supabase/migrations/20261214_7_halfcourt_oscillate_harder.sql',
  ]) {
    console.log(`Applying ${mig}…`);
    await db.query(fs.readFileSync(path.join(ROOT, mig), 'utf8'));
  }

  const settings = await db.query(
    `select charge_ms, period_ms, target_half_width, arm_early_slack_ms, arm_late_slack_ms
     from halfcourt_settings where id`,
  );
  const s0 = settings.rows[0];
  check(
    'difficulty: 1100ms one-way, 4% zone',
    Number(s0.charge_ms) === 1100 && Number(s0.period_ms) === 1450 && Number(s0.target_half_width) === 0.02,
  );
  check(
    'network slack covers 500ms asymmetric arm',
    Number(s0.arm_late_slack_ms) >= 500,
    `late=${s0.arm_late_slack_ms}`,
  );

  // ── Phase lock at begin ───────────────────────────────────────────────────
  const z = await makeUser('zone');
  users.push(z);
  let beg = await rpc(z.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  check('begin', beg.data?.ok === true, JSON.stringify(beg.data || beg.error));
  const phase0 = Number(beg.data.session.phase_rad);
  const reopen = await rpc(z.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
  check('reopen reuses session', reopen.data?.reused === true);
  check('reopen same phase', Number(reopen.data.session.phase_rad) === phase0);
  const armZ = await rpc(z.client, 'halfcourt_arm_attempt', { p_session_id: beg.data.session.id });
  check('arm keeps phase', Number(armZ.data.session.phase_rad) === phase0);
  // Clean this session so later users aren't blocked — force void via expire
  await db.query(
    `update halfcourt_sessions set status='void', resolved_at=now(), armed_at=null where id=$1`,
    [beg.data.session.id],
  );
  await db.query(`update halfcourt_progress set free_used_day=null where user_id=$1`, [z.userId]);

  // ── Centered makes survive delay matrix ───────────────────────────────────
  console.log('\n── Centered makes under delay ──');
  const makeResults = [];
  for (const d of delayCases) {
    for (const mode of ['sym', 'arm_heavy', 'res_heavy', 'jitter']) {
      const u = await makeUser(`m${d}${mode[0]}`);
      users.push(u);
      beg = await rpc(u.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
      if (!beg.data?.ok) {
        check(`begin ${d}/${mode}`, false, JSON.stringify(beg.data || beg.error));
        continue;
      }
      const sess = beg.data.session;
      const hold = findHold(
        true,
        sess.charge_ms,
        sess.period_ms,
        Number(sess.phase_rad),
        Number(sess.target_half_width),
      );
      let armDelay = 0;
      let resDelay = 0;
      if (mode === 'sym') {
        armDelay = d;
        resDelay = d;
      } else if (mode === 'arm_heavy') {
        armDelay = d;
        resDelay = 0;
      } else if (mode === 'res_heavy') {
        armDelay = 0;
        resDelay = d;
      } else {
        armDelay = Math.round(d * (0.4 + Math.random() * 0.4));
        resDelay = Math.max(0, d - armDelay + Math.round((Math.random() - 0.5) * d * 0.3));
      }
      const earlySlack = Number(s0.arm_early_slack_ms);
      const t0 = Date.now();
      const { res } = await shootWithDelays(u.client, sess.id, hold, { armDelay, resDelay });
      const ms = Date.now() - t0;
      // Heavy resolve uplink can exceed early slack; that must soft-disarm (not miss).
      const expectRecovery = mode === 'res_heavy' && resDelay > earlySlack;
      let ok;
      if (expectRecovery) {
        ok =
          res?.data?.ok === false &&
          res.data.error === 'timing_mismatch' &&
          res.data.disarmed === true;
      } else {
        ok = res?.data?.ok === true && res.data.result === 'make' && Number(res.data.hold_ms) === hold;
      }
      makeResults.push({ d, mode, hold, armDelay, resDelay, ok, ms, body: res?.data, expectRecovery });
      check(
        `${expectRecovery ? 'recover' : 'make'} d=${d} ${mode} hold=${hold}`,
        ok,
        ok
          ? expectRecovery
            ? `soft-disarm skew=${res.data.skew_ms} ${ms}ms`
            : `elapsed=${res.data.elapsed_ms} skew=${res.data.skew_ms} ${ms}ms`
          : JSON.stringify(res?.data || res?.error),
      );
    }
  }

  // ── Outside-zone misses stay misses ───────────────────────────────────────
  console.log('\n── Outside-zone misses ──');
  for (const d of [0, 200, 500]) {
    const u = await makeUser(`miss${d}`);
    users.push(u);
    beg = await rpc(u.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
    const sess = beg.data.session;
    const hold = findHold(
      false,
      sess.charge_ms,
      sess.period_ms,
      Number(sess.phase_rad),
      Number(sess.target_half_width),
    );
    const { res } = await shootWithDelays(u.client, sess.id, hold, { armDelay: d, resDelay: Math.round(d / 2) });
    check(
      `miss d=${d} hold=${hold}`,
      res?.data?.ok === true && res.data.result === 'miss' && Number(res.data.hold_ms) === hold,
      JSON.stringify(res?.data),
    );
  }

  // ── No double payout ──────────────────────────────────────────────────────
  console.log('\n── Duplicate resolve ──');
  {
    const u = await makeUser('dup');
    users.push(u);
    beg = await rpc(u.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
    const sess = beg.data.session;
    const hold = findHold(
      true,
      sess.charge_ms,
      sess.period_ms,
      Number(sess.phase_rad),
      Number(sess.target_half_width),
    );
    const bank0 = await bankBalance(u.userId);
    const { res } = await shootWithDelays(u.client, sess.id, hold, {});
    const bank1 = await bankBalance(u.userId);
    const dup = await rpc(u.client, 'halfcourt_resolve_attempt', { p_session_id: sess.id, p_hold_ms: hold });
    const bank2 = await bankBalance(u.userId);
    check('first resolve ok', res?.data?.ok === true, JSON.stringify(res?.data));
    check('duplicate idempotent', dup.data?.ok && dup.data?.duplicate === true);
    check('no double bank credit', bank2 === bank1);
    if (res?.data?.result === 'make') {
      check('single prize', bank1 === bank0 + Number(res.data.prize_awarded));
    }
  }

  // ── Inflated hold still rejected ──────────────────────────────────────────
  {
    const u = await makeUser('inf');
    users.push(u);
    beg = await rpc(u.client, 'halfcourt_begin_attempt', { p_kind: 'free' });
    await rpc(u.client, 'halfcourt_arm_attempt', { p_session_id: beg.data.session.id });
    await sleep(40);
    const inf = await rpc(u.client, 'halfcourt_resolve_attempt', {
      p_session_id: beg.data.session.id,
      p_hold_ms: 5000,
    });
    check(
      'inflated hold rejected',
      inf.data?.ok === false && inf.data?.error === 'timing_mismatch',
      JSON.stringify(inf.data),
    );
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  const makePass = makeResults.filter((r) => r.ok).length;
  console.log(`\nCentered makes: ${makePass}/${makeResults.length}`);
  const failed = makeResults.filter((r) => !r.ok);
  if (failed.length) {
    console.log('Failed cases:');
    for (const f of failed) {
      console.log(`  d=${f.d} ${f.mode} arm=${f.armDelay} res=${f.resDelay}`, f.body);
    }
  }
} catch (e) {
  console.error(e);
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
    } catch {
      /* best effort */
    }
  }
  await db.end().catch(() => {});
}

console.log(fails ? `\nFAILED (${fails})` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
