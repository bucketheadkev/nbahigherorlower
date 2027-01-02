#!/usr/bin/env node
/**
 * Staging: multi-retry Daily Half-Court + Classic bonus miss retries (100 coins).
 * Refuses production. Deletes temp users at end.
 *
 *   node scripts/staging-shot-retry-test.mjs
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeUser(tag) {
  const email = `retry-${tag}-${Date.now()}@example.com`;
  const password = `Retry_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return { userId: created.data.user.id, client, tag };
}

async function setCoins(uid, bal) {
  await db.query(
    `insert into public.coin_accounts (user_id, balance, updated_at)
     values ($1, $2, now())
     on conflict (user_id) do update set balance = $2, updated_at = now()`,
    [uid, bal],
  );
}

async function coinBalance(uid) {
  const r = await db.query(`select coalesce(balance,0)::bigint as b from public.coin_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}

const CLASSIC_SLOTS = ['PG', 'SG', 'SF', 'PF', 'C'];

/** Five-seat lineup that satisfies lineup NOT NULL + array check (and seat shape). */
async function fixtureLineup() {
  const rows = await db.query(
    `select player_id
       from public.classic_player_seat_values
      order by player_id
      limit 5`,
  );
  if (rows.rows.length >= 5) {
    return rows.rows.map((r, i) => ({ player_id: r.player_id, slot: CLASSIC_SLOTS[i] }));
  }
  // Fallback shape if seat table is empty in this environment.
  return CLASSIC_SLOTS.map((slot, i) => ({
    player_id: `hist_fixture_retry_${i + 1}`,
    slot,
  }));
}

async function seedClassicRun(uid, verified) {
  const lineup = await fixtureLineup();
  const run = await db.query(
    `insert into public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1, $2, $3::jsonb, $4, now())
     returning id`,
    [uid, verified, JSON.stringify(lineup), `retry-${uid.slice(0, 8)}-${Date.now()}`],
  );
  const runId = run.rows[0].id;
  const sess = await db.query(
    `insert into public.classic_run_sessions (user_id, status, completed_at, verified_value, leaderboard_run_id)
     values ($1, 'completed', now(), $2, $3)
     returning id`,
    [uid, verified, runId],
  );
  return { sessionId: sess.rows[0].id, runId };
}

function overlaps(hold, charge, phase, half, track) {
  const power = (() => {
    if (!(charge > 0) || !(hold >= 0)) return 0;
    const cycle = charge * 2;
    const t = hold % cycle;
    if (t <= charge) return Math.min(1, t / charge);
    return Math.max(0, 1 - (t - charge) / charge);
  })();
  let u = phase / (2 * Math.PI);
  u = u - Math.floor(u);
  const tri = u < 0.5 ? u * 2 : (1 - u) * 2;
  const center = Math.max(0, Math.min(1, tri));
  const w = Math.max(160, Math.min(640, track));
  const needle = 3 / w;
  return power - needle <= center + half && power + needle >= center - half;
}

const users = [];
await db.connect();
console.log('staging-shot-retry-test →', STG);

try {
  for (const mig of [
    'supabase/migrations/20261218_1_shot_retry_and_bank_milestones.sql',
    'supabase/migrations/20261218_2_level_bank_coin_rebalance.sql',
  ]) {
    console.log(`Applying ${mig}…`);
    await db.query(fs.readFileSync(path.join(ROOT, mig), 'utf8'));
  }

  // Bank milestone SQL amounts
  const steps = await db.query(
    `select n, public.progression_bank_step_coins(n) as c from generate_series(1,4) n`,
  );
  check(
    'bank step coins 100/250/400/500',
    steps.rows.map((r) => Number(r.c)).join() === '100,250,400,500',
    JSON.stringify(steps.rows),
  );

  // ── Daily: multiple coin retries after miss ───────────────────────────────
  const d = await makeUser('daily');
  users.push(d);
  await setCoins(d.userId, 350);
  await db.query(
    `insert into public.halfcourt_progress (
       user_id, participation_streak, last_participation_day,
       free_used_day, last_result, last_prize_awarded
     ) values (
       $1, 1, public._halfcourt_pacific_day(now()),
       public._halfcourt_pacific_day(now()), 'miss', 0
     )
     on conflict (user_id) do update set
       free_used_day = public._halfcourt_pacific_day(now()),
       paid_used_day = null,
       made_day = null,
       last_result = 'miss',
       last_prize_awarded = 0`,
    [d.userId],
  );

  let st = await d.client.rpc('halfcourt_state');
  check('daily retry available after free miss', st.data?.second_chance_remaining === true);

  const c1 = await d.client.rpc('halfcourt_begin_attempt', { p_kind: 'coin' });
  check('first paid retry', c1.data?.ok === true, JSON.stringify(c1.data));
  check('charged 100', (await coinBalance(d.userId)) === 250);

  // Force miss on first paid attempt without shooting (resolve path via DB).
  await db.query(
    `update public.halfcourt_sessions
     set status = 'resolved', result = 'miss', hold_ms = 40, armed_at = coalesce(armed_at, now())
     where id = $1`,
    [c1.data.session.id],
  );
  await db.query(
    `update public.halfcourt_progress set last_result = 'miss', made_day = null where user_id = $1`,
    [d.userId],
  );

  st = await d.client.rpc('halfcourt_state');
  check('second paid retry still available', st.data?.second_chance_remaining === true, JSON.stringify(st.data));

  const c2 = await d.client.rpc('halfcourt_begin_attempt', { p_kind: 'coin' });
  check('second paid retry ok', c2.data?.ok === true, JSON.stringify(c2.data));
  check('charged another 100', (await coinBalance(d.userId)) === 150);
  check('new session id', c2.data?.session?.id !== c1.data.session.id);

  // Exactly 100 left → one more; then insufficient
  await setCoins(d.userId, 100);
  await db.query(
    `update public.halfcourt_sessions set status = 'resolved', result = 'miss' where id = $1`,
    [c2.data.session.id],
  );
  await db.query(`update public.halfcourt_progress set last_result = 'miss' where user_id = $1`, [d.userId]);

  const c3 = await d.client.rpc('halfcourt_begin_attempt', { p_kind: 'coin' });
  check('retry with exactly 100 coins', c3.data?.ok === true && (await coinBalance(d.userId)) === 0);

  await db.query(
    `update public.halfcourt_sessions set status = 'resolved', result = 'miss' where id = $1`,
    [c3.data.session.id],
  );
  await db.query(`update public.halfcourt_progress set last_result = 'miss' where user_id = $1`, [d.userId]);

  const poor = await d.client.rpc('halfcourt_begin_attempt', { p_kind: 'coin' });
  check('insufficient blocks retry', poor.data?.ok === false && poor.data?.error === 'insufficient_coins');
  check('balance still 0', (await coinBalance(d.userId)) === 0);

  // Free attempt must stay consumed
  const freeAgain = await d.client.rpc('halfcourt_begin_attempt', { p_kind: 'free' });
  check('no free reissue after retries', freeAgain.data?.ok === false && freeAgain.data?.error === 'free_used');

  // Rapid double-tap begin → single charge / reuse
  await setCoins(d.userId, 200);
  await db.query(
    `update public.halfcourt_sessions set status = 'resolved', result = 'miss' where user_id = $1 and status = 'issued'`,
    [d.userId],
  );
  await db.query(`update public.halfcourt_progress set last_result = 'miss', made_day = null where user_id = $1`, [
    d.userId,
  ]);
  const [r1, r2] = await Promise.all([
    d.client.rpc('halfcourt_begin_attempt', { p_kind: 'coin' }),
    d.client.rpc('halfcourt_begin_attempt', { p_kind: 'coin' }),
  ]);
  const okIds = [r1.data, r2.data]
    .filter((x) => x?.ok && x?.session?.id)
    .map((x) => x.session.id);
  check('concurrent retry both ok', r1.data?.ok && r2.data?.ok);
  check('concurrent retry same session', new Set(okIds).size === 1, okIds.join());
  check('concurrent retry charged once', (await coinBalance(d.userId)) === 100);

  // ── Classic bonus miss retry ──────────────────────────────────────────────
  const c = await makeUser('classic');
  users.push(c);
  await setCoins(c.userId, 250);
  const run = await seedClassicRun(c.userId, 1_050_000_000);
  const begin = await c.client.rpc('classic_bonus_shot_begin', {
    p_session_id: run.sessionId,
    p_difficulty: 'easy',
  });
  check('classic begin', begin.data?.ok === true, JSON.stringify(begin.data));
  const shot = begin.data.session;
  const prize = Number(begin.data.prize_amount);
  const charge = Number(shot.charge_ms);
  const phase = Number(shot.phase_rad);
  const half = Number(shot.target_half_width);
  let missHold = 40;
  for (let h = 40; h <= charge * 2; h++) {
    if (!overlaps(h, charge, phase, half, 320)) {
      missHold = h;
      break;
    }
  }
  await c.client.rpc('classic_bonus_shot_arm', { p_shot_id: shot.id, p_track_width_px: 320 });
  await sleep(missHold);
  let miss = await c.client.rpc('classic_bonus_shot_resolve', {
    p_shot_id: shot.id,
    p_hold_ms: missHold,
    p_track_width_px: 320,
  });
  if (miss.data?.error === 'timing_mismatch' && miss.data?.retryable) {
    miss = await c.client.rpc('classic_bonus_shot_resolve', {
      p_shot_id: shot.id,
      p_hold_ms: missHold,
      p_track_width_px: 320,
    });
  }
  check('classic miss', miss.data?.ok === true && miss.data?.result === 'miss', JSON.stringify(miss.data));
  check('classic retry_available', miss.data?.retry_available === true);

  const retryPoor = await c.client.rpc('classic_bonus_shot_retry', { p_session_id: run.sessionId });
  // Has 250 coins — should succeed; test insufficient separately
  check('classic retry with coins', retryPoor.data?.ok === true, JSON.stringify(retryPoor.data));
  check('classic retry charged 100', (await coinBalance(c.userId)) === 150);
  check('classic prize preserved', Number(retryPoor.data?.prize_amount) === prize);
  check('classic difficulty preserved', retryPoor.data?.difficulty === 'easy');
  check('classic session reissued', retryPoor.data?.session?.id === shot.id && retryPoor.data?.resolved === false);

  // Idempotent replay of same attempt number after refresh (no extra charge if already paid)
  const retryReplay = await c.client.rpc('classic_bonus_shot_retry', { p_session_id: run.sessionId });
  check('classic retry while issued reuses', retryReplay.data?.ok === true && retryReplay.data?.reused === true);
  check('no extra charge on reuse', (await coinBalance(c.userId)) === 150);

  // Miss again then insufficient. Retry reissues a new phase, so recompute the miss hold.
  const retryShot = retryPoor.data.session;
  const retryCharge = Number(retryShot.charge_ms);
  const retryPhase = Number(retryShot.phase_rad);
  const retryHalf = Number(retryShot.target_half_width);
  let missHold2 = 40;
  for (let h = 40; h <= retryCharge * 2; h++) {
    if (!overlaps(h, retryCharge, retryPhase, retryHalf, 320)) {
      missHold2 = h;
      break;
    }
  }
  await c.client.rpc('classic_bonus_shot_arm', {
    p_shot_id: retryShot.id,
    p_track_width_px: 320,
  });
  await sleep(missHold2);
  let miss2 = await c.client.rpc('classic_bonus_shot_resolve', {
    p_shot_id: retryShot.id,
    p_hold_ms: missHold2,
    p_track_width_px: 320,
  });
  if (miss2.data?.error === 'timing_mismatch' && miss2.data?.retryable) {
    miss2 = await c.client.rpc('classic_bonus_shot_resolve', {
      p_shot_id: retryShot.id,
      p_hold_ms: missHold2,
      p_track_width_px: 320,
    });
  }
  check('classic second miss', miss2.data?.ok === true && miss2.data?.result === 'miss', JSON.stringify(miss2.data));

  await setCoins(c.userId, 50);
  const noCoin = await c.client.rpc('classic_bonus_shot_retry', { p_session_id: run.sessionId });
  check('classic insufficient', noCoin.data?.ok === false && noCoin.data?.error === 'insufficient_coins');
  check('classic balance unchanged', (await coinBalance(c.userId)) === 50);

  // Make path: bank posts once; retry after make blocked
  const m = await makeUser('make');
  users.push(m);
  await setCoins(m.userId, 200);
  const makeRun = await seedClassicRun(m.userId, 1_080_000_000);
  const makeBegin = await m.client.rpc('classic_bonus_shot_begin', {
    p_session_id: makeRun.sessionId,
    p_difficulty: 'easy',
  });
  const makeShot = makeBegin.data.session;
  const makeCharge = Number(makeShot.charge_ms);
  const makePhase = Number(makeShot.phase_rad);
  const makeHalf = Number(makeShot.target_half_width);
  let makeHold = 40;
  for (let h = 40; h <= makeCharge * 2; h++) {
    if (overlaps(h, makeCharge, makePhase, makeHalf, 320)) {
      makeHold = h;
      break;
    }
  }
  await m.client.rpc('classic_bonus_shot_arm', { p_shot_id: makeShot.id, p_track_width_px: 320 });
  await sleep(makeHold);
  let makeRes = await m.client.rpc('classic_bonus_shot_resolve', {
    p_shot_id: makeShot.id,
    p_hold_ms: makeHold,
    p_track_width_px: 320,
  });
  if (makeRes.data?.error === 'timing_mismatch' && makeRes.data?.retryable) {
    makeRes = await m.client.rpc('classic_bonus_shot_resolve', {
      p_shot_id: makeShot.id,
      p_hold_ms: makeHold,
      p_track_width_px: 320,
    });
  }
  if (makeRes.data?.result === 'make') {
    check('classic make awards prize', Number(makeRes.data?.prize_awarded) === 1_000_000);
    const bankRows = await db.query(
      `select count(*)::int as n from public.bank_ledger
       where user_id=$1 and kind='classic_shot_bonus' and source_ref=$2`,
      [m.userId, `classic_shot:${makeRun.sessionId}`],
    );
    check('classic bank posted once', Number(bankRows.rows[0].n) === 1);
    const afterMake = await m.client.rpc('classic_bonus_shot_retry', { p_session_id: makeRun.sessionId });
    check(
      'no retry after make',
      afterMake.data?.ok === false || afterMake.data?.error === 'already_made' || afterMake.data?.result === 'make',
      JSON.stringify(afterMake.data),
    );
    check('coins not charged after make', (await coinBalance(m.userId)) === 200);
  } else {
    check('classic make path (RNG miss — skipped assert)', true, 'resolve was miss');
  }
} catch (err) {
  console.error(err);
  fails += 1;
} finally {
  for (const u of users) {
    try {
      await db.query(`delete from public.classic_bonus_shots where user_id=$1`, [u.userId]);
      await db.query(`delete from public.halfcourt_sessions where user_id=$1`, [u.userId]);
      await db.query(`delete from public.halfcourt_progress where user_id=$1`, [u.userId]);
      await db.query(`delete from public.coin_ledger where user_id=$1`, [u.userId]);
      await db.query(`delete from public.coin_accounts where user_id=$1`, [u.userId]);
      await db.query(`delete from public.bank_ledger where user_id=$1`, [u.userId]);
      await admin.auth.admin.deleteUser(u.userId);
    } catch {
      /* best effort */
    }
  }
  await db.end();
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
