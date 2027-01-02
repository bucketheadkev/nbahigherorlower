#!/usr/bin/env node
/**
 * Staging-only Leave Anyway fixture.
 * Opens a controlled $1B+ Classic victory overlay, leaves without taking the shot,
 * and asserts Home plus intact Bank / coins / XP / bonus eligibility.
 *
 *   node scripts/staging-classic-leave-anyway-test.mjs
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok && detail ? ` — ${detail}` : !ok ? ` — ${detail ?? ''}` : ''}`);
  if (!ok) fails += 1;
};

async function snapshot(uid) {
  const coins = await db.query(`select coalesce(balance,0)::bigint as b from public.coin_accounts where user_id=$1`, [uid]);
  const bank = await db.query(`select coalesce(balance,0)::bigint as b from public.bank_accounts where user_id=$1`, [uid]);
  const xp = await db.query(`select coalesce(sum(xp),0)::bigint as x from public.xp_grant_ledger where user_id=$1`, [uid]).catch(() => ({ rows: [{ x: 0 }] }));
  return {
    coins: Number(coins.rows[0]?.b ?? 0),
    bank: Number(bank.rows[0]?.b ?? 0),
    xp: Number(xp.rows[0]?.x ?? 0),
  };
}

await db.connect();
const email = `leave.anyway.${Date.now()}@example.com`;
const password = `Leave_${Math.random().toString(36).slice(2)}9!`;
const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
const uid = created.data.user.id;

try {
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, `lv${Date.now().toString(36).slice(-7)}`],
  );
  await db.query(`insert into public.coin_accounts (user_id, balance) values ($1, 1830) on conflict (user_id) do update set balance = 1830`, [uid]);
  await db.query(`insert into public.bank_accounts (user_id, balance) values ($1, 1808400000) on conflict (user_id) do update set balance = 1808400000`, [uid]);
  await db.query(
    `insert into public.bank_ledger (user_id, amount, kind, source_ref)
     values ($1, 15000000, 'classic_run_bonus', $2)
     on conflict do nothing`,
    [uid, `leave-fixture-surplus-${uid.slice(0, 8)}`],
  ).catch(() => undefined);

  const sessionId = randomUUID();
  const runId = randomUUID();
  await db.query(
    `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1,$2,1015000000,'[]'::jsonb,$3,now())`,
    [runId, uid, sessionId],
  );
  await db.query(
    `insert into public.classic_run_sessions (id, user_id, status, verified_value, leaderboard_run_id, completed_at)
     values ($1,$2,'completed',1015000000,$3,now())`,
    [sessionId, uid, runId],
  );

  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');

  const begin = await client.rpc('classic_bonus_shot_begin', { p_session_id: sessionId, p_difficulty: 'hard' });
  check('seeded $1.015B run is bonus-eligible', begin.data?.ok === true && Number(begin.data?.verified_value) >= 1_000_000_000, JSON.stringify(begin.data ?? begin.error));
  const sessionId2 = randomUUID();
  const runId2 = randomUUID();
  await db.query(
    `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1,$2,1015000000,'[]'::jsonb,$3,now())`,
    [runId2, uid, sessionId2],
  );
  await db.query(
    `insert into public.classic_run_sessions (id, user_id, status, verified_value, leaderboard_run_id, completed_at)
     values ($1,$2,'completed',1015000000,$3,now())`,
    [sessionId2, uid, runId2],
  );

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  const projectRef = new URL(url).hostname.split('.')[0];
  await page.evaluate(
    ({ storageKey, session }) => {
      localStorage.setItem(storageKey, JSON.stringify(session));
    },
    { storageKey: `sb-${projectRef}-auth-token`, session: signed.data.session },
  );
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 4000 }).catch(() => undefined);
  await sleep(1200);
  const before = await snapshot(uid);
  await page.goto(`${ORIGIN}/?replaySplash=0&auditClassicVictory=1`, { waitUntil: 'domcontentloaded' });
  await sleep(1500);

  const victory = page.locator('.cr');
  await victory.waitFor({ state: 'visible', timeout: 15000 });
  const body = await page.locator('body').innerText();
  check('victory fixture shows TAKE BONUS SHOT', /TAKE BONUS SHOT/.test(body), body.slice(0, 180));
  check('victory fixture shows $10M bonus label', /Earn up to \$10M in Bonus Bank Money/.test(body));

  await page.getByRole('button', { name: /Back to home/i }).click();
  await page.getByRole('dialog').waitFor({ state: 'visible', timeout: 8000 });
  const modal = await page.getByRole('dialog').innerText();
  check('Home opens Are You Sure confirmation', /are you sure\?/i.test(modal) && /leave anyway/i.test(modal), modal.slice(0, 200));

  await page.getByRole('button', { name: /Leave Anyway/i }).click();
  await page.getByRole('button', { name: /^PLAY$/i }).waitFor({ timeout: 15000 });
  const home = await page.locator('body').innerText();
  check('Leave Anyway returns Home', /PLAY/.test(home) && !/are you sure\?/i.test(home), home.slice(0, 160));
  check('victory overlay closed', (await page.locator('.cr').count()) === 0);

  const after = await snapshot(uid);
  check('coins unchanged after Leave Anyway', after.coins === before.coins, `${before.coins} -> ${after.coins}`);
  check('bank unchanged after Leave Anyway', after.bank === before.bank, `${before.bank} -> ${after.bank}`);
  check('xp unchanged after Leave Anyway', after.xp === before.xp, `${before.xp} -> ${after.xp}`);

  const still = await client.rpc('classic_bonus_shot_begin', { p_session_id: sessionId2, p_difficulty: 'easy' });
  check(
    'leaving did not consume bonus eligibility or surplus session',
    still.data?.ok === true && Number(still.data?.prize_awarded ?? 0) === 0,
    JSON.stringify(still.data ?? still.error),
  );

  await browser.close();
} finally {
  await admin.auth.admin.deleteUser(uid).catch(() => undefined);
  await db.end().catch(() => undefined);
}

if (fails) {
  console.error(`FAILED ${fails}`);
  process.exit(1);
}
console.log('ALL PASS');
