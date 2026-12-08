/**
 * Focused regression: soak +$6M / +$10M Easy windows were legitimate level_reward bank
 * claims (L5=$5M, L15=$10M) + Easy trivia — not duplicate trivia awards.
 * Isolated staging account; ledger id-window reconciliation; labeled XP seed setup.
 *
 *   node scripts/e2e-staging-trivia-level-bank-regression.mjs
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|["']$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || !dbUrl.includes(STG)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

const email = `lvl.bank.${Date.now()}@example.com`;
const password = `LvlBank_${Math.random().toString(36).slice(2)}9!`;
const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
const uid = created.data.user.id;
await db.query(
  `insert into public.profiles (user_id, username) values ($1,$2) on conflict (user_id) do update set username=excluded.username`,
  [uid, `lb${Date.now().toString(36).slice(-6)}`],
);

async function bank() {
  const r = await db.query(`select coalesce(balance,0)::bigint as b from public.bank_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b || 0);
}

async function maxLedgerId() {
  const r = await db.query(`select coalesce(max(id),0)::bigint as id from public.bank_ledger where user_id=$1`, [uid]);
  return Number(r.rows[0]?.id || 0);
}

async function ledgerAfterId(afterId) {
  const r = await db.query(
    `select id, kind, source_ref, amount, created_at
     from public.bank_ledger
     where user_id=$1 and id > $2
     order by id asc`,
    [uid, afterId],
  );
  return r.rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    ref: row.source_ref,
    amount: Number(row.amount),
    at: row.created_at,
  }));
}

async function dismissOverlays(page) {
  for (let i = 0; i < 16; i++) {
    const plu = page.locator('.plu[role="dialog"]').first();
    const prr = page.locator('.prr[role="dialog"]').first();
    const pluVis = await plu.isVisible().catch(() => false);
    const prrVis = await prr.isVisible().catch(() => false);
    if (!pluVis && !prrVis) return;
    if (pluVis) await plu.click({ force: true, timeout: 2000 }).catch(() => undefined);
    if (prrVis) {
      await page.waitForSelector('.prr.is-ready, .prr.is-claimed, .prr.is-error', { timeout: 3000 }).catch(() => null);
      await prr.click({ force: true, timeout: 2000 }).catch(() => undefined);
    }
    await sleep(700);
  }
}

async function waitIntroClear(page) {
  await page.waitForSelector('.oneb-intro', { state: 'attached', timeout: 8000 }).catch(() => null);
  await page.waitForFunction(() => {
    const intro = document.querySelector('.oneb-intro');
    return !intro || intro.classList.contains('is-exiting') || getComputedStyle(intro).pointerEvents === 'none';
  }, { timeout: 35000 });
}

async function injectEasyTrivia(page) {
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
  await page.goto(`${ORIGIN}/?replaySplash=0&auditTriviaSession=${sessionId}`, { waitUntil: 'domcontentloaded' });
  await waitIntroClear(page);
  await page.getByRole('button', { name: /Easy/i }).first().click({ timeout: 12000 });
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const disabled = await page.locator('button.trivia-choice').first().isDisabled().catch(() => true);
    if (!disabled) break;
    await sleep(250);
  }
  const latest = await db.query(
    `select correct_index from public.trivia_challenges
     where session_id=$1 and difficulty='easy' and status='open' order by created_at desc limit 1`,
    [sessionId],
  );
  const idx = latest.rows[0]?.correct_index ?? 0;
  await page.evaluate((i) => [...document.querySelectorAll('button.trivia-choice')][i]?.click(), idx);
  await page.waitForFunction(() => {
    const cont = document.querySelector('button.trivia-page__continue');
    return (cont && !cont.disabled && /continue/i.test(cont.textContent || '')) || !document.querySelector('.trivia-page');
  }, { timeout: 25000 });
  await page.evaluate(() => {
    const cont = document.querySelector('button.trivia-page__continue');
    if (cont && !cont.disabled) cont.click();
  });
  await dismissOverlays(page);
  return sessionId;
}

const browser = await chromium.launch({ headless: true });
const page = await (
  await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
).newPage();

const report = { uid: uid.slice(0, 8), events: [] };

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
  await waitIntroClear(page);
  await page.getByRole('button', { name: /continue as guest/i }).click({ timeout: 2000 }).catch(() => undefined);

  // Seed XP just past level thresholds so one Easy + overlay claim can hit L5 ($5M) then L15 ($10M).
  // Setup assistance: direct xp_grant_ledger insert (not gameplay XP).
  async function seedXp(total) {
    await db.query(`delete from public.xp_grant_ledger where user_id=$1`, [uid]);
    // xp_grant_ledger_xp_check: each row 1..1000. Setup assistance only.
    let left = Math.max(1, Math.floor(total));
    let i = 0;
    while (left > 0) {
      const chunk = Math.min(1000, left);
      await db.query(
        `insert into public.xp_grant_ledger (user_id, source_ref, kind, xp, created_at)
         values ($1,$2,'classic_run',$3,now())
         on conflict (user_id, source_ref) do nothing`,
        [uid, `audit-seed-xp-${Date.now()}-${i}`, chunk],
      );
      left -= chunk;
      i += 1;
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitIntroClear(page);
    await dismissOverlays(page);
  }

  // XP curve: sum xpToAdvance(1..n-1). Level 5 needs sum(1..4); level 15 needs sum(1..14).
  const xpTo = (level) => {
    let t = 0;
    for (let L = 1; L < level; L++) t += Math.round(100 * Math.pow(1.18, L - 1));
    return t + 5; // tiny buffer past threshold
  };

  for (const target of [
    { label: 'L5', xp: xpTo(5), expectLevelBank: 5_000_000 },
    { label: 'L15', xp: xpTo(15), expectLevelBank: 10_000_000 },
  ]) {
    await seedXp(target.xp);
    // Claim any pending level coins-only rewards first without bank (L3 etc.) so L5/L15 are next.
    await dismissOverlays(page);
    const ledgerMark = await maxLedgerId();
    const before = await bank();
    const sessionId = await injectEasyTrivia(page);
    await sleep(800);
    await dismissOverlays(page);
    const after = await bank();
    const rows = await ledgerAfterId(ledgerMark);
    const byKind = {};
    for (const r of rows) byKind[r.kind] = (byKind[r.kind] || 0) + r.amount;
    const expectedFromRows = rows.reduce((s, r) => s + r.amount, 0);
    const triviaPaid = rows.filter((r) => r.kind === 'trivia_bonus').reduce((s, r) => s + r.amount, 0);
    const levelBankPaid = rows.filter((r) => r.kind === 'level_reward').reduce((s, r) => s + r.amount, 0);
    const event = {
      label: target.label,
      setup: `xp_grant_ledger seed to ~level ${target.label}`,
      sessionId,
      before,
      after,
      gained: after - before,
      expectedFromRows,
      match: after - before === expectedFromRows,
      byKind,
      rows: rows.map((r) => ({ kind: r.kind, ref: r.ref, amount: r.amount })),
      triviaPaid,
      levelBankPaid,
      shaped:
        triviaPaid === 1_000_000 && levelBankPaid === target.expectLevelBank
          ? `easy_1m_plus_${target.label.toLowerCase()}_${target.expectLevelBank}`
          : levelBankPaid === target.expectLevelBank && triviaPaid === 0
            ? `level_only_${target.expectLevelBank}`
            : triviaPaid === 1_000_000 && levelBankPaid === 0
              ? 'easy_only'
              : 'other',
    };
    report.events.push(event);
    console.log(JSON.stringify(event, null, 2));
  }

  const l5 = report.events.find((e) => e.label === 'L5');
  const l15 = report.events.find((e) => e.label === 'L15');
  const soak6 = l5 && l5.gained === 6_000_000 && l5.match;
  const soak10 =
    l15 &&
    (l15.gained === 10_000_000 || l15.gained === 11_000_000) &&
    l15.match &&
    (l15.levelBankPaid === 10_000_000 || l15.byKind?.level_reward === 10_000_000);
  report.soakAnalogy = { plus6m: !!soak6, plus10mFamily: !!soak10 };
  report.harnessNote =
    'SOAK_TRIVIA must authorize trivia_bonus + level_reward (+ bank_milestone); matching balance jumps alone is insufficient';
  const allMatch = report.events.every((e) => e.match);
  const shapesOk =
    !!soak6 &&
    !!soak10 &&
    (l5?.shaped === 'easy_1m_plus_l5_5000000' || l5?.shaped === 'level_only_5000000') &&
    (l15?.shaped?.startsWith('easy_1m_plus_l15') ||
      l15?.shaped === 'level_only_10000000' ||
      l15?.shaped === 'easy_1m_plus_l15_10000000');
  report.result =
    allMatch && shapesOk
      ? 'PASS_legitimate_level_bank'
      : allMatch
        ? 'FAIL_shape_not_soak_analogy'
        : 'FAIL_mismatch';
} catch (e) {
  report.result = 'ERROR';
  report.error = String(e?.message || e).slice(0, 400);
} finally {
  await browser.close().catch(() => undefined);
  try {
    await admin.auth.admin.deleteUser(uid);
  } catch {
    /* ignore */
  }
  await db.end();
}

const out = path.join(ROOT, 'docs/_audit_trivia_level_bank_regression.json');
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ result: report.result, out, soakAnalogy: report.soakAnalogy, events: report.events.length }, null, 2));
process.exit(report.result.startsWith('PASS') ? 0 : 1);
