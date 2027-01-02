/**
 * $1B Trivia Run + Daily Engagement — staging apply + end-to-end RPC tests.
 * Refuses the production ref. Never prints credentials.
 *
 *   node scripts/staging-trivia-apply-and-test.mjs           # tests only
 *   node scripts/staging-trivia-apply-and-test.mjs --apply   # apply current Bank prize functions, then test
 *   Older trivia migrations are never reapplied; they would rewind Bank payouts.
 *
 * Tests run as the `authenticated` role inside one transaction that is always
 * rolled back, so no test users, ledger rows or sessions persist.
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

const MIGRATIONS = [
  path.join(root, 'supabase/migrations/20270106_2_trivia_run_bank_sync.sql'),
  path.join(root, 'supabase/migrations/20270106_1_prelaunch_fixes.sql'),
];
const SEED = path.join(root, 'supabase/seed/trivia_run_questions.sql');

if (APPLY) {
  for (const file of [...MIGRATIONS, SEED]) {
    const sql = fs.readFileSync(file, 'utf8');
    const t0 = Date.now();
    await client.query(sql);
    console.log(`applied ${path.relative(root, file)} (${Date.now() - t0} ms)`);
  }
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

async function asAdmin() {
  await client.query('RESET ROLE');
}

async function as(user) {
  await client.query('RESET ROLE');
  const claims = JSON.stringify({
    sub: user.id,
    role: 'authenticated',
    aud: 'authenticated',
    is_anonymous: Boolean(user.anon),
  });
  await client.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user.id]);
  await client.query(`SET LOCAL ROLE authenticated`);
}

async function rpc(user, fn, args = [], types = []) {
  await as(user);
  const params = args.map((_, i) => `$${i + 1}${types[i] ? `::${types[i]}` : ''}`).join(', ');
  const row = await one(`select public.${fn}(${params}) as r`, args);
  await asAdmin();
  return row.r;
}

async function rpcError(user, fn, args = [], types = []) {
  await client.query('SAVEPOINT sp');
  try {
    await rpc(user, fn, args, types);
    await client.query('RELEASE SAVEPOINT sp');
    return null;
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT sp');
    await asAdmin();
    return e.message;
  }
}

async function createUser(tag, { anon = false } = {}) {
  const id = randomUUID();
  await q(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_anonymous)
     values ($1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, crypt('TempTrivia9!', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), $3)`,
    [id, anon ? null : `trivia-e2e-${tag}-${Date.now()}@example.com`, anon],
  );
  return { id, anon, tag };
}

const balance = async (u) =>
  Number((await one(`select coalesce(balance,0) b from public.coin_accounts where user_id=$1`, [u.id]))?.b ?? 0);

async function setBalance(u, target) {
  const cur = await balance(u);
  if (cur !== target) {
    await q(`select public.coin_post($1, $2, 'admin_adjustment', $3, '{}'::jsonb)`, [
      u.id,
      target - cur,
      `trivia-e2e-adjust:${randomUUID()}`,
    ]);
  }
}

const session = (runId) => one(`select * from public.trivia_run_sessions where id=$1`, [runId]);
const correctOf = async (runId) => (await session(runId)).current_correct_index;
const wrongOf = (c) => (c + 1) % 4;

async function answerCorrect(u, runId) {
  return rpc(u, 'trivia_run_answer', [runId, await correctOf(runId)], ['uuid', 'integer']);
}

// ─────────────────────────────────────────────────────────────────────────────
try {
  console.log('\n== Schema ==');
  const counts = await q(
    `select difficulty, tier, count(*)::int n from public.trivia_run_questions where active group by 1,2 order by 1,2`,
  );
  check('question bank has 15 pools', counts.length === 15, JSON.stringify(counts));
  check('every pool has 100 questions', counts.every((r) => r.n === 100), JSON.stringify(counts));
  const bad = await one(
    `select count(*)::int n from public.trivia_run_questions
     where jsonb_array_length(choices) <> 4 or correct_index not between 0 and 3
        or (select count(distinct lower(x)) from jsonb_array_elements_text(choices) x) <> 4`,
  );
  check('all questions have 4 distinct choices', bad.n === 0, String(bad.n));

  await client.query('BEGIN');

  const u1 = await createUser('u1');
  const u2 = await createUser('u2');
  const u3 = await createUser('u3');
  const u4 = await createUser('u4');
  const u5 = await createUser('u5');
  const anonUser = await createUser('anon', { anon: true });
  await setBalance(u1, 2000);
  const bankBefore = await one(
    `select count(*)::int n from public.bank_ledger where user_id = any($1::uuid[])`,
    [[u1.id, u2.id, u3.id, u4.id, u5.id]],
  );

  console.log('\n== Access control ==');
  const anonErr = await rpcError(anonUser, 'trivia_run_begin', ['rookie'], ['text']);
  check('anonymous account cannot start a run', /permanent_account_required/.test(anonErr ?? ''), anonErr);
  await client.query('SAVEPOINT sp');
  let directRead = null;
  try {
    await as(u1);
    await q('select * from public.trivia_run_questions limit 1');
  } catch (e) {
    directRead = e.message;
  }
  await client.query('ROLLBACK TO SAVEPOINT sp');
  await asAdmin();
  check('authenticated cannot read the question bank directly', /permission denied/.test(directRead ?? ''), directRead);

  console.log('\n== Overview ==');
  const ov = await rpc(u1, 'trivia_run_overview');
  check(
    'rewards are $250K / $500K / $1M Bank',
    ov.difficulties.rookie.reward_bank === 250000 &&
      ov.difficulties.all_star.reward_bank === 500000 &&
      ov.difficulties.hall_of_fame.reward_bank === 1000000 &&
      ov.difficulties.rookie.reward_coins === 0,
    JSON.stringify(ov.difficulties),
  );
  check(
    'XP is 100 / 150 / 200',
    ov.difficulties.rookie.reward_xp === 100 &&
      ov.difficulties.all_star.reward_xp === 150 &&
      ov.difficulties.hall_of_fame.reward_xp === 200,
    JSON.stringify(ov.difficulties),
  );
  check('continues max 2 at 100 coins', ov.continues_max === 2 && ov.continue_coin_cost === 100);

  console.log('\n== Rookie run: progression, wrong + timeout continues, completion ==');
  let st = await rpc(u1, 'trivia_run_begin', ['rookie'], ['text']);
  const runA = st.run_id;
  check('run begins at step 0 with a question', st.step === 0 && st.question?.choices?.length === 4);
  check('client payload never contains the answer', !JSON.stringify(st).match(/correct_index"\s*:\s*\d/));
  const resumed = await rpc(u1, 'trivia_run_overview');
  check('open run is resumable from overview', resumed.active_run?.run_id === runA);

  const tiers = [];
  const startBal = await balance(u1);
  let continues = 0;
  while (st.step < 10 && st.status === 'open') {
    tiers.push(st.question.tier);
    if (st.step === 2 && continues === 0) {
      const w = await rpc(u1, 'trivia_run_answer', [runA, wrongOf(await correctOf(runA))], ['uuid', 'integer']);
      check('wrong answer -> awaiting continue', w.reason === 'wrong' && w.awaiting_continue === true);
      check('wrong answer reveals correct index', Number.isInteger(w.correct_index));
      check('ladder holds on wrong answer', w.ladder === 200000000, String(w.ladder));
      const ad = await rpc(u1, 'trivia_run_continue', [runA, 'ad'], ['uuid', 'text']);
      check('rewarded-ad continue is refused (not simulated)', ad.ok === false && ad.reason === 'ad_unavailable');
      st = await rpc(u1, 'trivia_run_continue', [runA, 'coins'], ['uuid', 'text']);
      continues += 1;
      check('coin continue charges 100', st.continued && (await balance(u1)) === startBal - 100);
      continue;
    }
    if (st.step === 5 && continues === 1) {
      const t = await rpc(u1, 'trivia_run_answer', [runA, -1], ['uuid', 'integer']);
      check('timeout (-1) -> awaiting continue', t.reason === 'timeout' && t.awaiting_continue === true);
      st = await rpc(u1, 'trivia_run_continue', [runA, 'coins'], ['uuid', 'text']);
      continues += 1;
      continue;
    }
    const before = st.step;
    st = await answerCorrect(u1, runA);
    if (st.step !== before + 1) {
      check(`correct answer advances step ${before}`, false, JSON.stringify(st));
      break;
    }
  }
  const expectedTiers = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5];
  const distinctTiers = [...new Set(tiers)];
  check('tiers climb 1 -> 5 over the run', JSON.stringify(distinctTiers) === '[1,2,3,4,5]', JSON.stringify(tiers));
  const tierByStep = (await session(runA)).used_question_ids.length;
  check('12 questions issued (10 + 2 replaced)', tierByStep === 12, String(tierByStep));
  const used = (await session(runA)).used_question_ids;
  check('no repeated question within the run', new Set(used).size === used.length);
  check('run completed', st.status === 'completed' && st.completed === true, st.status);
  check('ladder reached $1B', st.ladder === 1000000000, String(st.ladder));
  check('first clear pays $250K Bank and 0 coins', st.bank_awarded === 250000 && st.coins_awarded === 0 && st.reward_kind === 'full');
  check('first clear grants 100 XP', st.xp_granted === 100);
  check('coin balance = start - 200 continue cost', (await balance(u1)) === startBal - 200, String(await balance(u1)));
  void expectedTiers;

  const after = await rpc(u1, 'trivia_run_continue', [runA, 'coins'], ['uuid', 'text']);
  check('cannot continue a completed run', after.reason === 'not_awaiting_continue');
  const reAnswer = await rpc(u1, 'trivia_run_answer', [runA, 0], ['uuid', 'integer']);
  check('cannot answer a completed run', reAnswer.ok === false && reAnswer.reason === 'not_open');
  const ledgerA = await one(
    `select count(*)::int n, coalesce(sum(amount),0)::bigint s from public.bank_ledger where user_id=$1 and source_ref=$2 and kind='trivia_run'`,
    [u1.id, `trivia_run:${runA}`],
  );
  check('exactly one Bank reward ledger row', ledgerA.n === 1 && Number(ledgerA.s) === 250000, JSON.stringify(ledgerA));
  const xpAgain = await one(`select public._xp_grant($1, 100, 'trivia_run', $2) x`, [u1.id, `trivia_run:${runA}`]);
  check('XP grant ref is idempotent', xpAgain.x === 0);

  console.log('\n== Replay economy + rotation ==');
  const seenBefore = new Set((await q(`select question_id from public.trivia_run_seen where user_id=$1`, [u1.id])).map((r) => r.question_id));
  st = await rpc(u1, 'trivia_run_begin', ['rookie'], ['text']);
  const runB = st.run_id;
  check('later clears still pay the full Bank prize', st.full_reward_available === true);
  while (st.status === 'open') st = await answerCorrect(u1, runB);
  const usedB = (await session(runB)).used_question_ids;
  check('later run uses only unseen questions', usedB.every((id) => !seenBefore.has(id)), usedB.filter((id) => seenBefore.has(id)).join(','));
  check('later clear still pays $250K Bank', st.bank_awarded === 250000 && st.coins_awarded === 0 && st.reward_kind === 'full');
  check('later clear still grants 100 XP', st.xp_granted === 100, String(st.xp_granted));

  st = await rpc(u1, 'trivia_run_begin', ['all_star'], ['text']);
  const runStar = st.run_id;
  while (st.status === 'open') st = await answerCorrect(u1, runStar);
  check('All-Star clear pays $500K Bank and 150 XP', st.bank_awarded === 500000 && st.xp_granted === 150 && st.coins_awarded === 0);

  st = await rpc(u1, 'trivia_run_begin', ['hall_of_fame'], ['text']);
  const runHof = st.run_id;
  while (st.status === 'open') st = await answerCorrect(u1, runHof);
  check('Hall of Fame clear pays $1M Bank and 200 XP', st.bank_awarded === 1000000 && st.xp_granted === 200 && st.coins_awarded === 0);
  const dupBank = await one(
    `select count(*)::int n from public.bank_ledger where user_id=$1 and source_ref=$2 and kind='trivia_run'`,
    [u1.id, `trivia_run:${runHof}`],
  );
  check('Hall of Fame Bank prize posted once', dupBank.n === 1);

  console.log('\n== Continue limits ==');
  st = await rpc(u1, 'trivia_run_begin', ['all_star'], ['text']);
  const runC = st.run_id;
  for (let i = 0; i < 2; i += 1) {
    await rpc(u1, 'trivia_run_answer', [runC, wrongOf(await correctOf(runC))], ['uuid', 'integer']);
    st = await rpc(u1, 'trivia_run_continue', [runC, 'coins'], ['uuid', 'text']);
  }
  check('two continues used', st.continues_used === 2);
  await q(`update public.trivia_run_sessions set current_expires_at = now() - interval '10 seconds' where id=$1`, [runC]);
  const late = await answerCorrect(u1, runC);
  check('late answer (past grace) counts as timeout', late.reason === 'timeout');
  check('third miss fails the run', late.failed === true && late.status === 'failed');
  const third = await rpc(u1, 'trivia_run_continue', [runC, 'coins'], ['uuid', 'text']);
  check('no third continue', third.ok === false);

  await setBalance(u2, 50);
  st = await rpc(u2, 'trivia_run_begin', ['hall_of_fame'], ['text']);
  const runD = st.run_id;
  check('hall of fame timer is 25s', st.question.timer_seconds === 25);
  await rpc(u2, 'trivia_run_answer', [runD, wrongOf(await correctOf(runD))], ['uuid', 'integer']);
  const poor = await rpc(u2, 'trivia_run_continue', [runD, 'coins'], ['uuid', 'text']);
  check('insufficient coins blocks continue', poor.reason === 'insufficient_coins' && (await balance(u2)) === 50);
  const foreign = await rpcError(u1, 'trivia_run_answer', [runD, 0], ['uuid', 'integer']);
  check("cannot answer another player's run", /run_not_found/.test(foreign ?? ''), foreign);
  const ab = await rpc(u2, 'trivia_run_abandon', [runD], ['uuid']);
  check('abandon while awaiting continue -> failed', ab.status === 'failed');

  st = await rpc(u2, 'trivia_run_begin', ['rookie'], ['text']);
  const runE = st.run_id;
  await rpc(u2, 'trivia_run_begin', ['rookie'], ['text']);
  check('starting a new run abandons the open one', (await session(runE)).status === 'abandoned');

  console.log('\n== Daily start cap ==');
  await q(`update public.game_feature_config set trivia_run = trivia_run || '{"daily_start_cap": 3}'::jsonb where id='default'`);
  const capErr = await rpcError(u1, 'trivia_run_begin', ['rookie'], ['text']);
  check('start cap blocks a 4th run today', /trivia_run_daily_cap/.test(capErr ?? ''), capErr);
  await q(`update public.game_feature_config set trivia_run = trivia_run || '{"daily_start_cap": 30}'::jsonb where id='default'`);

  console.log('\n== Daily login streak ==');
  let ds = await rpc(u3, 'daily_engagement_state');
  check('fresh streak is day 0, claim day 1 for 15', ds.streak_day === 0 && ds.login.next_day === 1 && ds.login.coins === 15);
  const bal3 = await balance(u3);
  const c1 = await rpc(u3, 'daily_claim_login');
  check('day 1 claim pays 15 coins + 10 XP', c1.ok && c1.day === 1 && c1.coins === 15 && c1.xp_granted === 10);
  const c2 = await rpc(u3, 'daily_claim_login');
  check('second claim same day is refused', c2.ok === false && c2.reason === 'already_claimed');
  check('balance credited exactly once', (await balance(u3)) === bal3 + 15);

  await rpc(u4, 'daily_engagement_state');
  await q(`update public.daily_engagement set streak_day=6, last_login_claim_date=public._daily_utc_today()-1 where user_id=$1`, [u4.id]);
  ds = await rpc(u4, 'daily_engagement_state');
  check('consecutive streak offers day 7 (190 coins)', ds.login.next_day === 7 && ds.login.coins === 190);
  const c7 = await rpc(u4, 'daily_claim_login');
  check('day 7 claim pays 190 + 50 XP', c7.day === 7 && c7.coins === 190 && c7.xp_granted === 50);

  await rpc(u5, 'daily_engagement_state');
  await q(`update public.daily_engagement set streak_day=7, last_login_claim_date=public._daily_utc_today()-1 where user_id=$1`, [u5.id]);
  ds = await rpc(u5, 'daily_engagement_state');
  check('after day 7 the streak cycles to day 1', ds.login.next_day === 1);
  await q(`update public.daily_engagement set streak_day=4, last_login_claim_date=public._daily_utc_today()-3 where user_id=$1`, [u5.id]);
  ds = await rpc(u5, 'daily_engagement_state');
  check('missed day breaks the streak', ds.streak_day === 0 && ds.login.next_day === 1);

  console.log('\n== Daily challenges ==');
  ds = await rpc(u1, 'daily_engagement_state');
  const ch = Object.fromEntries(ds.challenges.map((c) => [c.kind, c]));
  check('trivia clear progress counted', ch.trivia_clear.progress === 1);
  check('trivia correct progress counted (5/5)', ch.trivia_correct.progress === 5);
  const k1 = await rpc(u1, 'daily_claim_challenge', ['trivia_clear'], ['text']);
  check('trivia clear claim pays 65 coins', k1.ok && k1.coins === 65);
  const k2 = await rpc(u1, 'daily_claim_challenge', ['trivia_clear'], ['text']);
  check('duplicate challenge claim refused', k2.ok === false && k2.reason === 'already_claimed');
  const k3 = await rpc(u1, 'daily_claim_challenge', ['classic'], ['text']);
  check('incomplete classic challenge refused', k3.ok === false && k3.reason === 'incomplete');
  const k4 = await rpc(u3, 'daily_claim_challenge', ['trivia_correct'], ['text']);
  check('incomplete trivia_correct refused', k4.ok === false && k4.reason === 'incomplete');

  console.log('\n== Daily reset ==');
  await q(
    `update public.daily_engagement
     set progress_date = public._daily_utc_today() - 1,
         claimed = jsonb_build_object('trivia_clear', (public._daily_utc_today() - 1)::text)
     where user_id=$1`,
    [u1.id],
  );
  ds = await rpc(u1, 'daily_engagement_state');
  const chR = Object.fromEntries(ds.challenges.map((c) => [c.kind, c]));
  check('progress resets on a new UTC day', chR.trivia_clear.progress === 0 && chR.trivia_correct.progress === 0);
  check("yesterday's claims no longer count", chR.trivia_clear.claimed === false);
  check('resets_at is the next Pacific midnight', /T0[78]:00:00/.test(new Date(ds.resets_at).toISOString()));

  console.log('\n== Daily NBA trivia ==');
  const i1 = await rpc(u1, 'daily_trivia_issue');
  const i2 = await rpc(u2, 'daily_trivia_issue');
  check('same question for every player', i1.prompt === i2.prompt && JSON.stringify(i1.choices) === JSON.stringify(i2.choices));
  check('answer hidden while open', i1.correct_index === null && i1.status === 'open');
  const sched = await one(`select correct_index from public.daily_trivia_schedule where question_date = public._daily_utc_today()`);
  const bal1 = await balance(u1);
  const a1 = await rpc(u1, 'daily_trivia_answer', [sched.correct_index], ['integer']);
  check('correct daily answer pays 40 coins + 30 XP', a1.correct && a1.coins === 40 && a1.xp_granted === 30);
  check('daily coins credited once', (await balance(u1)) === bal1 + 40);
  const a1b = await rpc(u1, 'daily_trivia_answer', [sched.correct_index], ['integer']);
  check('second daily answer refused', a1b.ok === false && a1b.reason === 'already_answered');
  const i1b = await rpc(u1, 'daily_trivia_issue');
  check('re-issue after answering reveals answer, no new attempt', i1b.status === 'correct' && i1b.correct_index === sched.correct_index);
  const a2 = await rpc(u2, 'daily_trivia_answer', [wrongOf(sched.correct_index)], ['integer']);
  check('wrong daily answer pays nothing', a2.correct === false && a2.coins === 0 && a2.status === 'incorrect');
  await rpc(u3, 'daily_trivia_issue');
  await q(`update public.daily_trivia_attempts set expires_at = now() - interval '10 seconds' where user_id=$1`, [u3.id]);
  const a3 = await rpc(u3, 'daily_trivia_answer', [sched.correct_index], ['integer']);
  check('expired daily answer pays nothing', a3.status === 'expired' && a3.coins === 0);
  const noStart = await rpcError(u4, 'daily_trivia_answer', [0], ['integer']);
  check('cannot answer without starting the clock', /daily_trivia_not_started/.test(noStart ?? ''), noStart);

  console.log('\n== Bank isolation ==');
  const bankAfter = await one(
    `select count(*)::int n from public.bank_ledger where user_id = any($1::uuid[])`,
    [[u1.id, u2.id, u3.id, u4.id, u5.id]],
  );
  check('Trivia Run Bank payouts were recorded', bankAfter.n > bankBefore.n);
  const kinds = await q(
    `select distinct kind from public.coin_ledger where user_id = any($1::uuid[]) order by 1`,
    [[u1.id, u2.id, u3.id, u4.id, u5.id]],
  );
  console.log('   coin kinds used:', kinds.map((r) => r.kind).join(', '));
} catch (e) {
  fail += 1;
  console.error('ERROR', e.message);
} finally {
  await client.query('ROLLBACK').catch(() => {});
  await client.end();
}

console.log(`\n${pass} passed, ${fail} failed (test data rolled back)`);
process.exit(fail ? 1 : 0);
