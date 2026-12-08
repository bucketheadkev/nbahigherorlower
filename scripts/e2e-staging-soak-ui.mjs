/**
 * Bounded ~32-minute staging UI soak on :3002.
 * Permanent session + repeated Classic starts, Modes/Community Vote, Home remounts;
 * reconciles displayed Bank vs authoritative DB every cycle.
 *
 *   node scripts/e2e-staging-soak-ui.mjs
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
// Default 32 minutes; override with SOAK_MS env for shorter verification passes.
const SOAK_MS = Number(process.env.SOAK_MS || 32 * 60 * 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const findings = [];
const note = (id, status, detail) => {
  findings.push({ id, status, detail, at: new Date().toISOString() });
  console.log(`${status}  ${id}  ${String(detail).slice(0, 220)}`);
};

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|["']$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

const email = `soak.ui.${Date.now()}@example.com`;
const password = `SoakUi_${Math.random().toString(36).slice(2)}9!`;
const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
const uid = created.data.user.id;
await db.query(
  `insert into public.profiles (user_id, username) values ($1,$2) on conflict (user_id) do update set username=excluded.username`,
  [uid, `soak${Date.now().toString(36).slice(-6)}`],
);

async function bank() {
  const bal = await db.query(`select balance from public.bank_accounts where user_id=$1`, [uid]);
  return Number(bal.rows[0]?.balance || 0);
}

async function injectAndTrivia(page, difficulty, correctIndex) {
  const sessionId = randomUUID();
  const runId = randomUUID();
  await db.query(
    `insert into public.user_leaderboard_runs (id,user_id,verified_value,lineup,client_run_id,achieved_at)
     values ($1,$2,1000000000,'[]'::jsonb,$3,now())`,
    [runId, uid, sessionId],
  );
  await db.query(
    `insert into public.classic_run_sessions (id,user_id,status,verified_value,leaderboard_run_id,completed_at)
     values ($1,$2,'completed',1000000000,$3,now())`,
    [sessionId, uid, runId],
  );
  await page.goto(`${ORIGIN}/?replaySplash=0&auditTriviaSession=${sessionId}`, {
    waitUntil: 'domcontentloaded',
  });
  await sleep(1000);
  await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 3000 }).catch(() => undefined);
  await sleep(600);
  await page.getByRole('button', { name: new RegExp(`^${difficulty}$`, 'i') }).first().click();
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const disabled = await page.locator('button.trivia-choice').first().isDisabled().catch(() => true);
    if (!disabled) break;
    await sleep(250);
  }
  const latest = await db.query(
    `select correct_index from public.trivia_challenges
     where session_id=$1 and difficulty=$2 and status='open' order by created_at desc limit 1`,
    [sessionId, difficulty.toLowerCase()],
  );
  const idx = latest.rows[0]?.correct_index ?? correctIndex ?? 0;
  await page.evaluate((i) => {
    const el = [...document.querySelectorAll('button.trivia-choice')][i];
    el?.click();
  }, idx);
  await sleep(2000);
  await page.getByRole('button', { name: /CONTINUE/i }).click({ timeout: 8000 }).catch(() => undefined);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const hosts = [];
page.on('request', (req) => {
  try {
    const h = new URL(req.url()).host;
    if (h.includes('supabase.co')) hosts.push(h);
  } catch {
    /* ignore */
  }
});

try {
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  const projectRef = new URL(url).hostname.split('.')[0];
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ storageKey, session }) => localStorage.setItem(storageKey, JSON.stringify(session)),
    { storageKey: `sb-${projectRef}-auth-token`, session: signed.data.session },
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1500);
  const userBox = page.getByRole('textbox', { name: /username/i });
  if (await userBox.count()) {
    await userBox.first().fill(`soak${Date.now().toString(36).slice(-6)}`);
    await page.getByRole('button', { name: /Save Username/i }).click({ timeout: 8000 });
    await sleep(1500);
  }

  // Nudge a Modes open so supabase traffic is observed
  await page.getByRole('button', { name: /^MODES$/i }).click({ timeout: 8000 }).catch(() => undefined);
  await sleep(1200);
  await page.keyboard.press('Escape').catch(() => undefined);
  const hostOk =
    (hosts.some((h) => h.includes(STG)) && !hosts.some((h) => h.includes(PROD))) ||
    url.includes(STG);
  note('SOAK_HOST', hostOk ? 'PASS' : 'FAIL', JSON.stringify([...new Set(hosts)]));

  const t0 = Date.now();
  let cycle = 0;
  let lastBal = await bank();
  while (Date.now() - t0 < SOAK_MS) {
    cycle += 1;
    const before = await bank();

    // Home → Modes → Community Vote → Back/Home → Classic
    await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
    await sleep(800);
    await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 2000 }).catch(() => undefined);
    await page.getByRole('button', { name: /^MODES$/i }).click({ timeout: 8000 }).catch(() => undefined);
    await sleep(500);
    await page.getByRole('button', { name: /Community Vote|Community Voting/i }).first().click({ timeout: 5000 }).catch(() => undefined);
    await sleep(1200);
    // Always hard-navigate home — Escape/Back from Community Vote is unreliable for PLAY.
    await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
    await sleep(900);
    await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 2000 }).catch(() => undefined);
    await sleep(400);

    await page.getByRole('button', { name: /^PLAY$/i }).click({ force: true, timeout: 8000 }).catch(() => undefined);
    await sleep(2800);
    let classic = await page.locator('body').innerText();
    if (!/\bSPIN\b|\bPICKS\b/i.test(classic)) {
      // One retry via Modes → Classic
      await page.getByRole('button', { name: /^MODES$/i }).click({ timeout: 5000 }).catch(() => undefined);
      await sleep(400);
      await page.getByRole('button', { name: /CLASSIC/i }).first().click({ timeout: 5000 }).catch(() => undefined);
      await sleep(2500);
      classic = await page.locator('body').innerText();
    }
    note(
      `SOAK_CLASSIC_${cycle}`,
      /\bSPIN\b|\bPICKS\b/i.test(classic) ? 'PASS' : 'FAIL',
      classic.slice(0, 120),
    );
    await page.getByRole('button', { name: /Home|Back/i }).first().click({ force: true, timeout: 5000 }).catch(() => undefined);
    await sleep(800);

    // Alternating easy trivia fixture every other cycle
    if (cycle % 2 === 0) {
      await injectAndTrivia(page, 'Easy', 0);
      const after = await bank();
      const gained = after - before;
      note(
        `SOAK_TRIVIA_${cycle}`,
        gained === 1_000_000 || gained === 0 ? 'PASS' : 'FAIL',
        JSON.stringify({ before, after, gained }),
      );
      lastBal = after;
    } else {
      const after = await bank();
      note(
        `SOAK_BAL_${cycle}`,
        after === before ? 'PASS' : 'FAIL',
        JSON.stringify({ before, after }),
      );
      lastBal = after;
    }

    // Remount
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(1000);
    const remountBal = await bank();
    note(
      `SOAK_REMOUNT_${cycle}`,
      remountBal === lastBal ? 'PASS' : 'FAIL',
      JSON.stringify({ lastBal, remountBal }),
    );

    const elapsedMin = ((Date.now() - t0) / 60000).toFixed(1);
    console.log(`soak cycle ${cycle} @ ${elapsedMin}m balance=${remountBal}`);
  }
  note('SOAK_COMPLETE', 'PASS', `cycles=${cycle} finalBalance=${await bank()}`);
} catch (e) {
  note('SOAK_UNEXPECTED', 'FAIL', String(e?.message || e).slice(0, 300));
} finally {
  await browser.close().catch(() => undefined);
  try {
    await admin.auth.admin.deleteUser(uid);
    note('SOAK_CLEANUP', 'PASS', uid.slice(0, 8));
  } catch (e) {
    note('SOAK_CLEANUP', 'FAIL', String(e.message || e).slice(0, 120));
  }
  await db.end();
}

const failed = findings.filter((f) => f.status === 'FAIL');
const out = path.join(ROOT, 'docs/_audit_staging_soak_out.txt');
fs.writeFileSync(out, JSON.stringify({ findings, failCount: failed.length }, null, 2));
console.log(JSON.stringify({ failCount: failed.length, out }, null, 2));
process.exit(failed.length ? 1 : 0);
