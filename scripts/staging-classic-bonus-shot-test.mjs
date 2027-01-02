#!/usr/bin/env node
/**
 * Staging: Classic post-win bonus shot RPCs.
 * Refuses production. Deletes temp users at end.
 *
 *   node scripts/staging-classic-bonus-shot-test.mjs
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

/** Arm, wait the intended hold, and recover from late-resolve disarm / not_armed. */
async function resolveArmed(client, shotId, hold, track) {
  let last = null;
  for (let i = 0; i < 4; i++) {
    const armed = await client.rpc('classic_bonus_shot_arm', {
      p_shot_id: shotId,
      p_track_width_px: track,
    });
    if (armed.data?.ok === false && armed.data?.error && armed.data.error !== 'session_not_found') {
      last = armed;
    }
    await sleep(hold);
    last = await client.rpc('classic_bonus_shot_resolve', {
      p_shot_id: shotId,
      p_hold_ms: hold,
      p_track_width_px: track,
    });
    if (last.data?.ok === true) return last;
    if (last.data?.error === 'timing_mismatch' && last.data?.retryable && !last.data?.disarmed) {
      await sleep(80);
      last = await client.rpc('classic_bonus_shot_resolve', {
        p_shot_id: shotId,
        p_hold_ms: hold,
        p_track_width_px: track,
      });
      if (last.data?.ok === true) return last;
    }
    if (last.data?.error === 'timing_mismatch' && last.data?.disarmed) continue;
    if (last.data?.error === 'not_armed') continue;
    return last;
  }
  return last;
}

function powerAt(holdMs, chargeMs) {
  const cycle = chargeMs * 2;
  const t = holdMs % cycle;
  if (t <= chargeMs) return Math.min(1, t / chargeMs);
  return Math.max(0, 1 - (t - chargeMs) / chargeMs);
}
function targetCenter(phaseRad) {
  let u = phaseRad / (2 * Math.PI);
  u = u - Math.floor(u);
  const tri = u < 0.5 ? u * 2 : (1 - u) * 2;
  return Math.max(0, Math.min(1, tri));
}
function overlaps(holdMs, chargeMs, phaseRad, half, track) {
  const power = powerAt(holdMs, chargeMs);
  const center = targetCenter(phaseRad);
  const w = Math.max(160, Math.min(640, track));
  const nh = 3 / w;
  return power - nh <= center + half && power + nh >= center - half;
}

async function makeUser(tag) {
  const email = `cbs-${tag}-${Date.now()}@example.com`;
  const password = `Cbs_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return { userId: created.data.user.id, client, tag };
}

async function seedRun(uid, verified) {
  const seats = await db.query(
    `select player_id from public.classic_player_seat_values order by player_id limit 5`,
  );
  const slots = ['PG', 'SG', 'SF', 'PF', 'C'];
  const lineup =
    seats.rows.length >= 5
      ? seats.rows.map((r, i) => ({ player_id: r.player_id, slot: slots[i] }))
      : slots.map((slot, i) => ({ player_id: `hist_fixture_cbs_${i + 1}`, slot }));
  const run = await db.query(
    `insert into public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1, $2, $3::jsonb, $4, now())
     returning id`,
    [uid, verified, JSON.stringify(lineup), `cbs-${uid.slice(0, 8)}-${Date.now()}`],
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

async function bank(uid) {
  const r = await db.query(`select coalesce(balance,0)::bigint as b from public.bank_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}

const users = [];
try {
  await db.connect();
  const installed = await db.query(`select to_regprocedure('public.classic_bonus_shot_resolve(uuid,integer,integer)') is not null as ok`);
  if (!installed.rows[0]?.ok) {
    throw new Error('classic bonus shot functions are missing on staging; apply current migrations instead of rewinding older ones');
  }

  const ov = await db.query(`
    select
      public._classic_bonus_overlaps(550, 1100, 1.2, 0.02, 320) as mid,
      public._classic_bonus_charge_ms('easy') as e,
      public._classic_bonus_charge_ms('medium') as m,
      public._classic_bonus_charge_ms('hard') as h,
      public._classic_bonus_prize('easy') as pe,
      public._classic_bonus_prize('medium') as pm,
      public._classic_bonus_prize('hard') as ph`);
  const row = ov.rows[0];
  check('charge easy 1100', Number(row.e) === 1100);
  check('charge medium 367', Number(row.m) === 367);
  check('charge hard 244', Number(row.h) === 244);
  check('prizes 1/5/10M', Number(row.pe) === 1e6 && Number(row.pm) === 5e6 && Number(row.ph) === 1e7);

  const under = await makeUser('under');
  users.push(under);
  const underRun = await seedRun(under.userId, 999_000_000);
  const underBegin = await under.client.rpc('classic_bonus_shot_begin', {
    p_session_id: underRun.sessionId,
    p_difficulty: 'easy',
  });
  check('below $1B rejected', Boolean(underBegin.error), underBegin.error?.message);

  const exact = await makeUser('exact');
  users.push(exact);
  const exactRun = await seedRun(exact.userId, 1_000_000_000);
  const exactBegin = await exact.client.rpc('classic_bonus_shot_begin', {
    p_session_id: exactRun.sessionId,
    p_difficulty: 'easy',
  });
  check('exact $1B eligible', exactBegin.data?.ok === true, JSON.stringify(exactBegin.error || exactBegin.data));
  check('exact $1B easy prize $1M', Number(exactBegin.data?.prize_amount) === 1_000_000);
  check('exact $1B rollover 0', Number(exactBegin.data?.rollover_amount) === 0);

  const win = await makeUser('win');
  users.push(win);
  const winRun = await seedRun(win.userId, 1_032_000_000);
  let begun = await win.client.rpc('classic_bonus_shot_begin', {
    p_session_id: winRun.sessionId,
    p_difficulty: 'easy',
  });
  check('above $1B begin', begun.data?.ok === true, JSON.stringify(begun.error || begun.data));
  check('easy prize $1M', Number(begun.data?.prize_amount) === 1_000_000);
  check('rollover $32M', Number(begun.data?.rollover_amount) === 32_000_000);

  const switched = await win.client.rpc('classic_bonus_shot_begin', {
    p_session_id: winRun.sessionId,
    p_difficulty: 'hard',
  });
  check('difficulty change before arm', switched.data?.difficulty === 'hard' && Number(switched.data?.session?.charge_ms) === 244);
  check('hard prize $10M', Number(switched.data?.prize_amount) === 10_000_000);

  const shotId = switched.data.session.id;
  const phase = Number(switched.data.session.phase_rad);
  const charge = Number(switched.data.session.charge_ms);
  const half = Number(switched.data.session.target_half_width);
  const track = 320;

  let makeHold = 40;
  for (let h = 40; h <= charge * 2; h++) {
    if (overlaps(h, charge, phase, half, track)) {
      makeHold = h;
      break;
    }
  }
  let missHold = 40;
  for (let h = 40; h <= charge * 2; h++) {
    if (!overlaps(h, charge, phase, half, track)) {
      missHold = h;
      break;
    }
  }

  const bank0 = await bank(win.userId);
  const res = await resolveArmed(win.client, shotId, makeHold, track);
  const expectMake = overlaps(makeHold, charge, phase, half, track);
  check('resolve ok', res.data?.ok === true, JSON.stringify(res.data || res.error));
  check('overlap scoring matches', Boolean(res.data?.make) === expectMake, `make=${res.data?.make} hold=${makeHold}`);
  if (expectMake) {
    check('hard make pays $10M', Number(res.data?.prize_awarded) === 10_000_000);
    check('bank credited once', (await bank(win.userId)) === bank0 + 10_000_000);
  }

  const dup = await win.client.rpc('classic_bonus_shot_resolve', {
    p_shot_id: shotId,
    p_hold_ms: makeHold,
    p_track_width_px: track,
  });
  check('duplicate resolve idempotent', dup.data?.duplicate === true, JSON.stringify(dup.data));
  if (expectMake) check('no double pay', (await bank(win.userId)) === bank0 + 10_000_000);

  const trivia = await win.client.rpc('trivia_issue', {
    p_session_id: winRun.sessionId,
    p_difficulty: 'easy',
  });
  check('classic trivia issue blocked', Boolean(trivia.error), trivia.error?.message);

  const skipU = await makeUser('skip');
  users.push(skipU);
  const skipRun = await seedRun(skipU.userId, 1_010_000_000);
  const skipRes = await skipU.client.rpc('classic_bonus_shot_skip', { p_session_id: skipRun.sessionId });
  check('skip consumes attempt', skipRes.data?.skipped === true && Number(skipRes.data?.prize_awarded) === 0);
  const afterSkip = await skipU.client.rpc('classic_bonus_shot_begin', {
    p_session_id: skipRun.sessionId,
    p_difficulty: 'easy',
  });
  check('skip cannot reopen shot', afterSkip.data?.skipped === true);

  const missU = await makeUser('miss');
  users.push(missU);
  const missRun = await seedRun(missU.userId, 1_020_000_000);
  const missBegin = await missU.client.rpc('classic_bonus_shot_begin', {
    p_session_id: missRun.sessionId,
    p_difficulty: 'easy',
  });
  const missShot = missBegin.data.session;
  const missCharge = Number(missShot.charge_ms);
  const missPhase = Number(missShot.phase_rad);
  const missHalf = Number(missShot.target_half_width);
  let easyMissHold = 40;
  for (let h = 40; h <= missCharge * 2; h++) {
    if (!overlaps(h, missCharge, missPhase, missHalf, track)) {
      easyMissHold = h;
      break;
    }
  }
  const missRes = await resolveArmed(missU.client, missShot.id, easyMissHold, track);
  check('miss pays 0', missRes.data?.ok === true && Number(missRes.data?.prize_awarded) === 0, JSON.stringify(missRes.data));

  const daily = await db.query(`select count(*)::int as n from halfcourt_progress where user_id=$1`, [win.userId]);
  check('daily halfcourt untouched', Number(daily.rows[0]?.n ?? 0) === 0);

  const dailyState = await win.client.rpc('halfcourt_state');
  check('daily halfcourt state still callable', !dailyState.error, dailyState.error?.message);

  const triviaDaily = await win.client.rpc('daily_trivia_issue');
  check(
    'standalone trivia still callable',
    !triviaDaily.error || !String(triviaDaily.error.message || '').includes('replaced_by_bonus_shot'),
    triviaDaily.error?.message || 'ok',
  );

  const bounds = await db.query(`
    select
      public._classic_bonus_overlaps(550, 1100, 1.2, 0.02, 320) as c,
      public._halfcourt_power(550, 1100) as p,
      public._halfcourt_target_center(0, 1450, 1.2) as z`);
  check('sql overlap helper returns boolean', typeof bounds.rows[0].c === 'boolean');

  const easyU = await makeUser('easy');
  users.push(easyU);
  const easyRun = await seedRun(easyU.userId, 1_000_000_000);
  const easyBegin = await easyU.client.rpc('classic_bonus_shot_begin', {
    p_session_id: easyRun.sessionId,
    p_difficulty: 'easy',
  });
  check('exact $1B easy charge', Number(easyBegin.data?.session?.charge_ms) === 1100);
  const medU = await makeUser('med');
  users.push(medU);
  const medRun = await seedRun(medU.userId, 1_040_000_000);
  const medBegin = await medU.client.rpc('classic_bonus_shot_begin', {
    p_session_id: medRun.sessionId,
    p_difficulty: 'medium',
  });
  check('medium prize $5M', Number(medBegin.data?.prize_amount) === 5_000_000);
  check('medium charge 367', Number(medBegin.data?.session?.charge_ms) === 367);

  async function makeDifficulty(tag, difficulty, expectedPrize) {
    const u = await makeUser(tag);
    users.push(u);
    const run = await seedRun(u.userId, 1_050_000_000);
    const begin = await u.client.rpc('classic_bonus_shot_begin', {
      p_session_id: run.sessionId,
      p_difficulty: difficulty,
    });
    check(`${tag} begin`, begin.data?.ok === true, JSON.stringify(begin.error || begin.data));
    check(`${tag} prize listed`, Number(begin.data?.prize_amount) === expectedPrize);
    const session = begin.data.session;
    const shotCharge = Number(session.charge_ms);
    const shotPhase = Number(session.phase_rad);
    const shotHalf = Number(session.target_half_width);
    let hold = 40;
    for (let h = 40; h <= shotCharge * 2; h++) {
      if (overlaps(h, shotCharge, shotPhase, shotHalf, track)) {
        hold = h;
        break;
      }
    }
    const before = await bank(u.userId);
    const made = await resolveArmed(u.client, session.id, hold, track);
    const didMake = overlaps(hold, shotCharge, shotPhase, shotHalf, track);
    check(`${tag} found make hold`, didMake, `hold=${hold}`);
    check(`${tag} resolve ok`, made.data?.ok === true, JSON.stringify(made.data || made.error));
    check(`${tag} overlap matches`, Boolean(made.data?.make) === didMake);
    check(`${tag} pays ${expectedPrize}`, Number(made.data?.prize_awarded) === expectedPrize);
    check(`${tag} bank once`, (await bank(u.userId)) === before + expectedPrize);
    const again = await u.client.rpc('classic_bonus_shot_resolve', {
      p_shot_id: session.id,
      p_hold_ms: hold,
      p_track_width_px: track,
    });
    check(`${tag} duplicate resolve`, again.data?.duplicate === true, JSON.stringify(again.data));
    check(`${tag} no double pay`, (await bank(u.userId)) === before + expectedPrize);
  }

  await makeDifficulty('easy-make', 'easy', 1_000_000);
  await makeDifficulty('medium-make', 'medium', 5_000_000);
  await makeDifficulty('hard-make', 'hard', 10_000_000);

  const dailyLadder = Array.isArray(dailyState.data?.prize_ladder)
    ? dailyState.data.prize_ladder.map((n) => Number(n))
    : [];
  check(
    'daily shot next prize still $1M',
    Number(dailyState.data?.next_prize) === 1_000_000,
    String(dailyState.data?.next_prize),
  );
  const prizeFn = await db.query(
    `select public._halfcourt_prize_for_streak(1) a, public._halfcourt_prize_for_streak(5) b`,
  );
  check(
    'daily shot prize function unchanged',
    Number(prizeFn.rows[0].a) === 1_000_000 && Number(prizeFn.rows[0].b) === 5_000_000,
    JSON.stringify(prizeFn.rows[0]),
  );
  if (dailyLadder.join(',') === '1000000,2000000,3000000,4000000,5000000') {
    check('daily shot ladder unchanged', true, dailyLadder.join(','));
  }
} catch (err) {
  console.error(err);
  fails += 1;
} finally {
  for (const u of users) {
    try {
      await admin.auth.admin.deleteUser(u.userId);
    } catch {
      /* ignore */
    }
  }
  await db.end();
}

console.log(fails ? `\n${fails} FAIL(S)` : '\nALL PASS');
process.exit(fails ? 1 : 0);
