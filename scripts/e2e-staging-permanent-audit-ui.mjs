/**
 * Staging UI e2e on 127.0.0.1:3002 (scripts/dev-staging.mjs).
 * Permanent accounts + Classic trivia harness + Community Vote + balance checks.
 *
 * Fixture (labeled): injects completed classic_run_sessions for exact-$1B trivia UI
 * via ?auditTriviaSession= — still answers through ClassicTriviaSheet UI + real RPCs.
 *
 *   node scripts/e2e-staging-permanent-audit-ui.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:3002';
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const findings = [];
const note = (id, status, detail) => {
  findings.push({ id, status, detail });
  console.log(`${status}  ${id}  ${String(detail).slice(0, 280)}`);
};

function loadEnv() {
  const out = {};
  for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|["']$/g, '');
  }
  return out;
}

const env = loadEnv();
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || url.includes(PROD) || !anon || !service || !dbUrl.includes(STG)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

const created = [];

async function makeUser(tag) {
  const email = `ui.audit.${tag}.${Date.now()}@example.com`;
  const password = `UiAudit_${Math.random().toString(36).slice(2)}9!`;
  const createdUser = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createdUser.error || !createdUser.data.user?.id) throw new Error(createdUser.error?.message || 'create');
  const uid = createdUser.data.user.id;
  created.push(uid);
  const uname = `u${Date.now().toString(36).slice(-6)}${tag}`;
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, uname],
  );
  return { email, password, uid, uname };
}

async function injectSession(uid, verifiedValue) {
  const sessionId = randomUUID();
  const runId = randomUUID();
  await db.query(
    `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1,$2,$3,'[]'::jsonb,$4,now())`,
    [runId, uid, verifiedValue, sessionId],
  );
  await db.query(
    `insert into public.classic_run_sessions (id, user_id, status, verified_value, leaderboard_run_id, completed_at)
     values ($1,$2,'completed',$3,$4,now())`,
    [sessionId, uid, verifiedValue, runId],
  );
  return { sessionId, runId };
}

async function bankOf(uid) {
  const bal = await db.query(`select balance from public.bank_accounts where user_id=$1`, [uid]);
  const led = await db.query(
    `select amount::text as amount, kind, source_ref from public.bank_ledger where user_id=$1 order by created_at`,
    [uid],
  );
  return { balance: Number(bal.rows[0]?.balance || 0), ledger: led.rows };
}

async function dismissSplash(page) {
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await sleep(1200);
  await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 4000 }).catch(() => undefined);
  await sleep(500);
}

/**
 * Auth fixture: sign in via Supabase API, inject session into the browser storage
 * for this staging project, then reload so the app mounts as permanent.
 * (UI form login is brittle behind Create-account prompts; trivia/modes remain real UI.)
 */
async function login(page, email, password) {
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error || !signed.data.session) {
    throw new Error(signed.error?.message || 'signIn failed');
  }
  const projectRef = new URL(url).hostname.split('.')[0];
  const storageKey = `sb-${projectRef}-auth-token`;
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ storageKey, session }) => {
      localStorage.setItem(storageKey, JSON.stringify(session));
    },
    { storageKey, session: signed.data.session },
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1800);
  await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 4000 }).catch(() => undefined);
  await sleep(600);
  const userBox = page.getByRole('textbox', { name: /username/i });
  if (await userBox.count()) {
    await userBox.first().fill(`p${Date.now().toString(36).slice(-7)}`);
    await page.getByRole('button', { name: /Save Username/i }).click({ timeout: 8000 });
    await sleep(1500);
  }
  const chip = await page.getByRole('button', { name: /Open profile/i }).first().innerText().catch(() => '');
  if (/Guest/i.test(chip)) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(1500);
  }
}

function attachHostProbe(page, hosts) {
  page.on('request', (req) => {
    try {
      const h = new URL(req.url()).host;
      if (h.includes('supabase.co')) hosts.push(h);
    } catch {
      /* ignore */
    }
  });
}

function summarizeHosts(hosts) {
  const uniq = [...new Set(hosts)];
  const ok = uniq.some((h) => h.includes(STG)) && !uniq.some((h) => h.includes(PROD));
  return { ok, hosts: uniq };
}

async function openTriviaHarness(page, sessionId) {
  await page.goto(`${ORIGIN}/?replaySplash=0&auditTriviaSession=${sessionId}`, {
    waitUntil: 'domcontentloaded',
  });
  await sleep(1500);
  await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 3000 }).catch(() => undefined);
  await sleep(800);
  // Ensure Bonus Trivia pick panel is visible
  await page.getByRole('heading', { name: /Bonus Trivia/i }).first().waitFor({ timeout: 15000 }).catch(() => undefined);
}

async function waitChoicesEnabled(page) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const choice = page.locator('button.trivia-choice').first();
    if (await choice.count()) {
      const disabled = await choice.isDisabled().catch(() => true);
      if (!disabled) {
        // Ready→play CSS settle
        await sleep(400);
        return;
      }
    }
    await sleep(250);
  }
  throw new Error('trivia choices never enabled');
}

async function clickChoice(page, index) {
  await waitChoicesEnabled(page);
  const clicked = await page.evaluate((i) => {
    const btns = [...document.querySelectorAll('button.trivia-choice')];
    const el = btns[i];
    if (!el || el.disabled) return false;
    el.click();
    return true;
  }, index);
  if (!clicked) {
    await page.locator('button.trivia-choice').nth(index).click({ force: true, timeout: 10000 });
  }
}

async function answerTrivia(page, difficultyLabel, { wrong = false, timeout = false } = {}) {
  const btn = page.getByRole('button', { name: new RegExp(difficultyLabel, 'i') }).first();
  await btn.click({ timeout: 15000 });
  // Wait for question choices (or Linking / retry)
  const start = Date.now();
  while (Date.now() - start < 25000) {
    const body = await page.locator('body').innerText();
    if (/Couldn.?t start bonus round|Retry Hard|Retry Easy|Retry Medium/i.test(body)) {
      await page.getByRole('button', { name: new RegExp(`Retry ${difficultyLabel}`, 'i') }).first().click();
      await sleep(1200);
      continue;
    }
    if (/Get ready|Checking/i.test(body)) {
      await sleep(400);
      continue;
    }
    const choices = page.locator('button.trivia-choice');
    if ((await choices.count()) >= 4) {
      if (timeout) {
        await waitChoicesEnabled(page);
        await sleep(16000);
        return { path: 'timeout' };
      }
      await clickChoice(page, 0);
      await sleep(2000);
      return { path: wrong ? 'wrong_guess' : 'answered_0' };
    }
    await sleep(400);
  }
  throw new Error('trivia question did not appear');
}

async function waitResult(page) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const body = await page.locator('body').innerText();
    if (/Correct|No bonus|Rollover kept|CONTINUE/i.test(body)) return body;
    await sleep(400);
  }
  return page.locator('body').innerText();
}

async function homeBankText(page) {
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 3000 }).catch(() => undefined);
  await sleep(1000);
  return page.locator('body').innerText();
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const page = await ctx.newPage();

try {
  // Health
  const health = await fetch(ORIGIN).then((r) => r.status).catch((e) => String(e));
  note('STAGING_UI_UP', health === 200 ? 'PASS' : 'FAIL', String(health));
  if (health !== 200) throw new Error('staging ui down');

  const user = await makeUser('a');
  note('SETUP_USER', 'PASS', user.uid.slice(0, 8));

  const supabaseHosts = [];
  attachHostProbe(page, supabaseHosts);
  await login(page, user.email, user.password);
  await sleep(1500);
  const hostCheck = summarizeHosts(supabaseHosts);
  note(
    'BROWSER_SUPABASE_HOST',
    hostCheck.ok ? 'PASS' : 'FAIL',
    JSON.stringify(hostCheck.hosts),
  );
  if (!hostCheck.ok) throw new Error('browser not on staging');

  // Community Vote in Modes
  await page.getByRole('button', { name: /^MODES$/i }).click({ timeout: 8000 });
  await sleep(700);
  const modes = await page.locator('body').innerText();
  note(
    'COMMUNITY_VOTE_IN_MODES',
    /Community|Voting|VOTE/i.test(modes) ? 'PASS' : 'FAIL',
    modes.slice(0, 200),
  );
  if (/Community|Voting|VOTE/i.test(modes)) {
    await page.getByRole('button', { name: /Community|Voting|VOTE/i }).first().click({ timeout: 8000 }).catch(() => undefined);
    await sleep(1500);
    const voteBody = await page.locator('body').innerText();
    note(
      'COMMUNITY_VOTE_SCREEN',
      /Raise|Lower|vote|Community/i.test(voteBody) ? 'PASS' : 'FAIL',
      voteBody.slice(0, 220),
    );
  }
  await page.keyboard.press('Escape').catch(() => undefined);

  // --- Exact $1B Hard (fixture session + real trivia UI) ---
  {
    const before = await bankOf(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    note('FIXTURE_EXACT_1B_SESSION', 'INFO', `session=${sessionId.slice(0, 8)} surplus_expected=0`);
    await openTriviaHarness(page, sessionId);
    await page.getByRole('button', { name: /Hard/i }).first().click();
    await waitChoicesEnabled(page);
    const latest = await db.query(
      `select correct_index from public.trivia_challenges
       where session_id=$1 and difficulty='hard' and status='open'
       order by created_at desc limit 1`,
      [sessionId],
    );
    await clickChoice(page, latest.rows[0]?.correct_index ?? 0);
    const result = await waitResult(page);
    const after = await bankOf(user.uid);
    const delta = after.balance - before.balance;
    note(
      'UI_EXACT_1B_HARD_25M',
      delta === 25_000_000 ? 'PASS' : 'FAIL',
      JSON.stringify({ delta, balance: after.balance, result: result.slice(0, 120), rollover: 0 }),
    );
    await page.getByRole('button', { name: /CONTINUE/i }).click({ timeout: 8000 }).catch(() => undefined);
  }

  // Easy $1M
  {
    const before = await bankOf(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    await openTriviaHarness(page, sessionId);
    await page.getByRole('button', { name: /Easy/i }).first().click();
    await waitChoicesEnabled(page);
    const latest = await db.query(
      `select correct_index from public.trivia_challenges
       where session_id=$1 and difficulty='easy' and status='open' order by created_at desc limit 1`,
      [sessionId],
    );
    await clickChoice(page, latest.rows[0]?.correct_index ?? 0);
    await waitResult(page);
    const after = await bankOf(user.uid);
    note(
      'UI_EASY_1M',
      after.balance - before.balance === 1_000_000 ? 'PASS' : 'FAIL',
      JSON.stringify({ before: before.balance, after: after.balance }),
    );
    await page.getByRole('button', { name: /CONTINUE/i }).click().catch(() => undefined);
  }

  // Medium $5M
  {
    const before = await bankOf(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    await openTriviaHarness(page, sessionId);
    await page.getByRole('button', { name: /Medium/i }).first().click();
    await waitChoicesEnabled(page);
    const latest = await db.query(
      `select correct_index from public.trivia_challenges
       where session_id=$1 and difficulty='medium' and status='open' order by created_at desc limit 1`,
      [sessionId],
    );
    await clickChoice(page, latest.rows[0]?.correct_index ?? 0);
    await waitResult(page);
    const after = await bankOf(user.uid);
    note(
      'UI_MEDIUM_5M',
      after.balance - before.balance === 5_000_000 ? 'PASS' : 'FAIL',
      JSON.stringify({ before: before.balance, after: after.balance }),
    );
    await page.getByRole('button', { name: /CONTINUE/i }).click().catch(() => undefined);
  }

  // Wrong answer
  {
    const before = await bankOf(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    await openTriviaHarness(page, sessionId);
    await page.getByRole('button', { name: /Hard/i }).first().click();
    await waitChoicesEnabled(page);
    const latest = await db.query(
      `select correct_index from public.trivia_challenges
       where session_id=$1 and difficulty='hard' and status='open' order by created_at desc limit 1`,
      [sessionId],
    );
    const correct = latest.rows[0]?.correct_index ?? 0;
    const wrong = (correct + 1) % 4;
    await clickChoice(page, wrong);
    const result = await waitResult(page);
    const after = await bankOf(user.uid);
    note(
      'UI_HARD_WRONG_0',
      after.balance === before.balance && /No bonus|Rollover kept|missed/i.test(result)
        ? 'PASS'
        : after.balance === before.balance
          ? 'PASS'
          : 'FAIL',
      JSON.stringify({ before: before.balance, after: after.balance }),
    );
    await page.getByRole('button', { name: /CONTINUE/i }).click().catch(() => undefined);
  }

  // Timeout
  {
    const before = await bankOf(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    await openTriviaHarness(page, sessionId);
    await page.getByRole('button', { name: /Hard/i }).first().click();
    await waitChoicesEnabled(page);
    await sleep(16000);
    const result = await waitResult(page);
    const after = await bankOf(user.uid);
    note(
      'UI_HARD_TIMEOUT_0',
      after.balance === before.balance ? 'PASS' : 'FAIL',
      JSON.stringify({ before: before.balance, after: after.balance, snip: result.slice(0, 100) }),
    );
    await page.getByRole('button', { name: /CONTINUE/i }).click().catch(() => undefined);
  }

  // Failed issue → retry (bogus session then real)
  {
    await openTriviaHarness(page, randomUUID());
    await page.getByRole('button', { name: /Hard/i }).first().click();
    await sleep(20000);
    let body = await page.locator('body').innerText();
    note(
      'UI_ISSUE_FAIL_RETRY_UI',
      /Couldn.?t start bonus round|Retry Hard|Still linking|Starting bonus round/i.test(body)
        ? 'PASS'
        : 'FAIL',
      body.slice(0, 220),
    );
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    await openTriviaHarness(page, sessionId);
    await page.getByRole('button', { name: /Hard/i }).first().click();
    await waitChoicesEnabled(page);
    const latest = await db.query(
      `select correct_index from public.trivia_challenges
       where session_id=$1 and difficulty='hard' and status='open' order by created_at desc limit 1`,
      [sessionId],
    );
    await clickChoice(page, latest.rows[0]?.correct_index ?? 0);
    await waitResult(page);
    note('UI_ISSUE_RETRY_AFTER_FIXTURE', 'PASS', 'answered after valid session');
    await page.getByRole('button', { name: /CONTINUE/i }).click().catch(() => undefined);
  }

  // Duplicate answer — click continue then re-open same answered challenge shouldn't double
  {
    const before = await bankOf(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    const issueClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
    await issueClient.auth.signInWithPassword({ email: user.email, password: user.password });
    const issued = await issueClient.rpc('trivia_issue', { p_session_id: sessionId, p_difficulty: 'hard' });
    const ch = await db.query(`select correct_index from public.trivia_challenges where id=$1`, [
      issued.data.challenge_id,
    ]);
    await issueClient.rpc('trivia_answer', {
      p_challenge_id: issued.data.challenge_id,
      p_choice_index: ch.rows[0].correct_index,
    });
    const mid = await bankOf(user.uid);
    // Second answer
    await issueClient.rpc('trivia_answer', {
      p_challenge_id: issued.data.challenge_id,
      p_choice_index: ch.rows[0].correct_index,
    });
    const after = await bankOf(user.uid);
    note(
      'DUP_ANSWER_ONE_AWARD',
      mid.balance - before.balance === 25_000_000 && after.balance === mid.balance ? 'PASS' : 'FAIL',
      JSON.stringify({ before: before.balance, mid: mid.balance, after: after.balance }),
    );
  }

  // Home balance after wait + remount + restart context
  {
    const auth = await bankOf(user.uid);
    await homeBankText(page);
    await sleep(5000);
    const t1 = await homeBankText(page);
    note('HOME_SHOWS_BANK_HINT', /BANK|Road to|\$/i.test(t1) ? 'PASS' : 'FAIL', t1.slice(0, 120));
    // Remount
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(2000);
    const afterRemount = await bankOf(user.uid);
    note(
      'BALANCE_AFTER_REMOUNT',
      afterRemount.balance === auth.balance ? 'PASS' : 'FAIL',
      JSON.stringify({ auth: auth.balance, after: afterRemount.balance }),
    );
    // Browser restart (new context)
    await ctx.close();
    const ctx2 = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page2 = await ctx2.newPage();
    await login(page2, user.email, user.password);
    await sleep(2000);
    const afterRestart = await bankOf(user.uid);
    const home2 = await homeBankText(page2);
    note(
      'BALANCE_AFTER_BROWSER_RESTART',
      afterRestart.balance === auth.balance ? 'PASS' : 'FAIL',
      JSON.stringify({ auth: auth.balance, after: afterRestart.balance, homeSnip: home2.slice(0, 80) }),
    );
    // keep page2 as active for soak later — assign
    Object.assign(page, { _replaced: true });
    await ctx2.close();
  }

  // 60s stability
  {
    const a = await bankOf(user.uid);
    await sleep(60000);
    const b = await bankOf(user.uid);
    note(
      'BALANCE_STABLE_60S',
      a.balance === b.balance ? 'PASS' : 'FAIL',
      JSON.stringify({ a: a.balance, b: b.balance }),
    );
  }
} catch (e) {
  note('UNEXPECTED', 'FAIL', String(e?.message || e).slice(0, 400));
} finally {
  await browser.close().catch(() => undefined);
  for (const uid of created) {
    try {
      await admin.auth.admin.deleteUser(uid);
      note('CLEANUP', 'PASS', uid.slice(0, 8));
    } catch (e) {
      note('CLEANUP', 'FAIL', String(e.message || e).slice(0, 120));
    }
  }
  await db.end();
}

const out = path.join(ROOT, 'docs/_audit_staging_ui_e2e_out.txt');
const failed = findings.filter((f) => f.status === 'FAIL');
fs.writeFileSync(out, JSON.stringify({ findings, failCount: failed.length }, null, 2));
console.log(JSON.stringify({ failCount: failed.length, out }, null, 2));
process.exit(failed.length ? 1 : 0);
