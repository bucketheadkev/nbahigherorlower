/**
 * Staging Franchise Tycoon — real UI + Bank reconciliation E2E.
 * Verified project: wxifsgypdyrruxybcrcw
 *
 * Prerequisites:
 *   - node scripts/dev-staging.mjs  (serves http://127.0.0.1:3002 against staging)
 *
 *   node scripts/staging-franchise-bank-ui-e2e.mjs
 *
 * Temporarily enables earnings, uses disposable accounts, restores flags, deletes users.
 * Never targets production. Does not use ?franchisePreview fixtures as evidence.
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

const LEVELS = [
  { level: 1, cost: 1_000_000_000, passive: 100_000, classic: 1_000_000, arena: 'arena-basic.png' },
  { level: 2, cost: 100_000_000, passive: 150_000, classic: 2_000_000, arena: 'arena-basic.png' },
  { level: 3, cost: 250_000_000, passive: 250_000, classic: 3_000_000, arena: 'arena-premium.png' },
  { level: 4, cost: 500_000_000, passive: 400_000, classic: 5_000_000, arena: 'arena-premium.png' },
  { level: 5, cost: 1_000_000_000, passive: 650_000, classic: 8_000_000, arena: 'arena-premium.png' },
  { level: 6, cost: 2_000_000_000, passive: 1_000_000, classic: 12_000_000, arena: 'arena-elite.png' },
  { level: 7, cost: 5_000_000_000, passive: 1_500_000, classic: 20_000_000, arena: 'arena-elite.png' },
];

const findings = [];
function note(id, status, detail = '') {
  findings.push({ id, status, detail });
  process.stdout.write(`${status}  ${id}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}\n`);
}
const pass = (id, detail) => note(id, 'PASS', detail);
const fail = (id, detail) => note(id, 'FAIL', detail);
const check = (id, ok, detail) => (ok ? pass : fail)(id, detail);

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging credentials must target wxifsgypdyrruxybcrcw only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

const disposable = [];
let priorFlags = null;

async function makeUser(tag) {
  const email = `frx-ui-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}@example.com`;
  const password = `FrxUi_${Math.random().toString(36).slice(2)}9!A`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const uid = created.data.user.id;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  const uname = `fx${tag}${Date.now().toString(36).slice(-5)}`;
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, uname],
  );
  const u = { uid, email, password, client, tag, uname };
  disposable.push(u);
  return u;
}

async function bankOf(uid) {
  const r = await db.query(`select coalesce(balance,0)::text as b from public.bank_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}

async function bankPost(uid, amount, ref) {
  await db.query(`select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`, [
    uid,
    amount,
    ref,
  ]);
}

async function seedEligible(uid, cash = 12_000_000_000) {
  await bankPost(uid, cash, `frx-ui-seed-${uid.slice(0, 8)}-${Date.now()}`);
  await db.query(
    `insert into public.wall_of_fame (user_id, balance_at_induction) values ($1, 1000000000)
     on conflict (user_id) do nothing`,
    [uid],
  );
  await db.query(
    `insert into public.progression_claims (user_id, reward_key) values ($1, 'bank:4')
     on conflict do nothing`,
    [uid],
  );
}

async function tycoonBank(client) {
  const { data, error } = await client.rpc('tycoon_get_state');
  if (error) throw new Error(error.message);
  return {
    balance: Number(data?.bank?.balance ?? 0),
    peak: Number(data?.bank?.peak ?? 0),
    level: data?.owned?.level == null ? null : Number(data.owned.level),
    collectible: Number(data?.earnings?.collectible ?? 0),
    raw: data,
  };
}

async function myBankRpc(client) {
  const { data, error } = await client.rpc('get_my_bank_balance');
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

async function reconcileTriplet(label, uid, client) {
  const ledger = await bankOf(uid);
  const tycoon = await tycoonBank(client);
  const mine = await myBankRpc(client);
  const ok = ledger === tycoon.balance && ledger === mine;
  check(
    `bank_reconcile_${label}`,
    ok,
    `ledger=${ledger} tycoon=${tycoon.balance} get_my=${mine}`,
  );
  return { ledger, tycoon: tycoon.balance, mine, ok };
}

async function waitReconcile(label, uid, client, delaysMs) {
  for (const ms of delaysMs) {
    if (ms > 0) await sleep(ms);
    await reconcileTriplet(`${label}_${ms}ms`, uid, client);
  }
}

async function insertClassicRun(uid, value) {
  const id = randomUUID();
  await db.query(
    `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1,$2,$3,'[]'::jsonb,$4,now())`,
    [id, uid, value, `ui-${id}`],
  );
  return id;
}

async function cleanup() {
  process.stdout.write('\n--- cleanup ---\n');
  try {
    if (priorFlags) {
      await db.query(
        `update public.tycoon_settings
         set passive_enabled = $1,
             classic_bonus_enabled = $2,
             passive_activated_at = $3,
             classic_bonus_activated_at = $4,
             updated_at = now()
         where id`,
        [
          priorFlags.passive_enabled,
          priorFlags.classic_bonus_enabled,
          priorFlags.passive_activated_at,
          priorFlags.classic_bonus_activated_at,
        ],
      );
      const restored = (
        await db.query(`select passive_enabled, classic_bonus_enabled from public.tycoon_settings where id`)
      ).rows[0];
      check(
        'flags_restored_off',
        restored.passive_enabled === false && restored.classic_bonus_enabled === false,
        JSON.stringify(restored),
      );
    }
  } catch (err) {
    fail('flags_restore', err instanceof Error ? err.message : String(err));
  }
  for (const u of disposable) {
    try {
      await db.query(`delete from public.user_leaderboard_runs where user_id=$1`, [u.uid]);
      await db.query(`delete from public.tycoon_purchases where user_id=$1`, [u.uid]);
      await db.query(`delete from public.tycoon_ownership where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_ledger where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_accounts where user_id=$1`, [u.uid]);
      await db.query(`delete from public.progression_claims where user_id=$1`, [u.uid]);
      await db.query(`delete from public.wall_of_fame where user_id=$1`, [u.uid]);
      await db.query(`delete from public.profiles where user_id=$1`, [u.uid]);
      await admin.auth.admin.deleteUser(u.uid);
    } catch (err) {
      fail(`cleanup_${u.tag}`, err instanceof Error ? err.message : String(err));
    }
  }
}

async function ensureHub(page) {
  for (let i = 0; i < 100; i++) {
    await page.getByRole('button', { name: /continue as guest/i }).click({ timeout: 500 }).catch(() => {});
    await page.getByRole('button', { name: /^Close$/i }).click({ timeout: 400 }).catch(() => {});
    await page.evaluate(() => {
      const tip = [...document.querySelectorAll('button')].find((b) =>
        /tip off|swipe up/i.test(b.getAttribute('aria-label') || b.textContent || ''),
      );
      tip?.click();
    });
    const state = await page.evaluate(() => {
      const dock = document.documentElement.dataset.hubDock || '';
      const tabbar = Boolean(document.querySelector('.oneb-tabbar'));
      const franchise = Boolean(
        [...document.querySelectorAll('button')].find(
          (x) =>
            x.getAttribute('aria-label') === 'Franchise' ||
            /^Franchise$/i.test(x.textContent?.trim() || ''),
        ),
      );
      return { dock, tabbar, franchise };
    });
    if (state.franchise && state.tabbar) return true;
    await sleep(400);
  }
  const diag = await page.evaluate(() => ({
    dock: document.documentElement.dataset.hubDock,
    body: (document.body.innerText || '').slice(0, 400),
    labels: [...document.querySelectorAll('button')]
      .slice(0, 30)
      .map((b) => b.getAttribute('aria-label') || b.textContent?.trim())
      .filter(Boolean),
  }));
  console.log('ensureHub_diag', JSON.stringify(diag));
  return false;
}

async function openFranchise(page) {
  const ready = await ensureHub(page);
  check('ui_hub_ready', ready);
  if (!ready) throw new Error('Franchise tab never appeared (splash/dock?)');
  const clicked = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(
      (x) => x.getAttribute('aria-label') === 'Franchise' || x.textContent?.trim() === 'Franchise',
    );
    if (!b) return false;
    b.click();
    return true;
  });
  if (!clicked) throw new Error('Franchise tab button not found');
  await page.waitForSelector('[data-franchise-screen]', { state: 'attached', timeout: 20_000 });
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-franchise-screen]')
        ?.closest('.hub-pane')
        ?.classList.contains('is-active'),
    null,
    { timeout: 10_000 },
  );
  const preview = await page.locator('.frx-previewtag').count();
  check('ui_not_simulated_preview', preview === 0);
}

async function readFranchiseBankLabel(page) {
  const label = await page.locator('.frx-bank').getAttribute('aria-label');
  const m = label?.match(/Bank\s+\$(.+)$/);
  if (!m) return null;
  return Number(String(m[1]).replace(/,/g, ''));
}

async function clickTab(page, name) {
  const ok = await page.evaluate((label) => {
    const b = [...document.querySelectorAll('button')].find(
      (x) => x.getAttribute('aria-label') === label || x.textContent?.trim() === label,
    );
    if (!b) return false;
    b.click();
    return true;
  }, name);
  if (!ok) throw new Error(`tab ${name} not found`);
  await sleep(700);
}

async function readHomeBank(page) {
  await clickTab(page, 'Home');
  await sleep(500);
  const text =
    (await page.locator('.rh9-vault__value, .rh7-bank__value').first().textContent().catch(() => null)) ||
    '';
  const digits = text.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : null;
}

async function signIn(page, email, password) {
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
  await sleep(1500);
  const userBox = page.getByRole('textbox', { name: /username/i });
  if (await userBox.count()) {
    await userBox.first().fill(`p${Date.now().toString(36).slice(-7)}`);
    await page.getByRole('button', { name: /Save Username/i }).click({ timeout: 8_000 }).catch(() => {});
    await sleep(1000);
  }
  await ensureHub(page);
  // Confirm the injected session resolved to a permanent account (not Guest).
  const chip = await page.getByRole('button', { name: /Open profile/i }).first().innerText().catch(() => '');
  if (/Guest/i.test(chip)) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await sleep(1500);
    await ensureHub(page);
  }
}

try {
  // Preview fail-closed unit (release builds)
  const previewSrc = fs.readFileSync(path.join(ROOT, 'hooks/useTycoonFranchisePreview.ts'), 'utf8');
  check(
    'preview_fail_closed_production',
    previewSrc.includes("process.env.NODE_ENV === 'production'") &&
      previewSrc.includes("NEXT_PUBLIC_VERCEL_ENV === 'production'"),
  );

  // Staging server up?
  let serverOk = false;
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(ORIGIN);
      if (res.ok) {
        serverOk = true;
        break;
      }
    } catch {
      /* retry */
    }
    await sleep(500);
  }
  check('staging_dev_server_3002', serverOk, ORIGIN);
  if (!serverOk) {
    throw new Error('Start staging UI first: node scripts/dev-staging.mjs');
  }

  priorFlags = (
    await db.query(
      `select passive_enabled, classic_bonus_enabled, passive_activated_at, classic_bonus_activated_at
       from public.tycoon_settings where id`,
    )
  ).rows[0];
  check(
    'flags_off_before',
    priorFlags.passive_enabled === false && priorFlags.classic_bonus_enabled === false,
    JSON.stringify(priorFlags),
  );
  await db.query(`select public.tycoon_admin_set_earnings(true, true)`);
  const enabled = (
    await db.query(`select passive_enabled, classic_bonus_enabled from public.tycoon_settings where id`)
  ).rows[0];
  check('earnings_enabled', enabled.passive_enabled && enabled.classic_bonus_enabled);

  // -------------------------------------------------------------------------
  // Guest UI
  // -------------------------------------------------------------------------
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await openFranchise(page);
  await page.waitForSelector('.frx-pitch__line, .frx-buy, .frx-btn', { timeout: 10_000 }).catch(() => {});
  await sleep(800);
  const guestCopy = await page.locator('.frx').innerText();
  check(
    'ui_guest_or_locked_visible',
    /own a franchise|create account|to go|buy franchise/i.test(guestCopy),
    guestCopy.slice(0, 160),
  );

  // -------------------------------------------------------------------------
  // Locked permanent (< $1B peak)
  // -------------------------------------------------------------------------
  const locked = await makeUser('lock');
  await bankPost(locked.uid, 400_000_000, `frx-lock-${Date.now()}`);
  await signIn(page, locked.email, locked.password);
  await openFranchise(page);
  await sleep(1200);
  const buyCount = await page.getByRole('button', { name: /^Buy franchise$/i }).count();
  const lockedStrip = await page.locator('.frx-buy__locked').count();
  const createAccount = await page.getByRole('button', { name: /Create account to own/i }).count();
  const pitch = await page.locator('.frx-pitch__line').textContent().catch(() => '');
  check('ui_locked_below_1b', /own a franchise/i.test(pitch || ''), pitch);
  check(
    'ui_locked_no_buy',
    buyCount === 0 && (lockedStrip === 1 || createAccount === 1),
    `buy=${buyCount} locked=${lockedStrip} create=${createAccount}`,
  );

  // -------------------------------------------------------------------------
  // Purchase-ready at exactly $1B (+ cushion for upgrades later)
  // -------------------------------------------------------------------------
  const owner = await makeUser('own');
  await seedEligible(owner.uid, 12_000_000_000);
  // Exact peak path: also verify eligibility at peak==1B with a second disposable.
  const exact = await makeUser('exact');
  await bankPost(exact.uid, 1_000_000_000, `frx-exact-${Date.now()}`);
  await db.query(
    `insert into public.wall_of_fame (user_id, balance_at_induction) values ($1, 1000000000)
     on conflict (user_id) do nothing`,
    [exact.uid],
  );
  const exactState = await tycoonBank(exact.client);
  check('rpc_eligible_at_exactly_1b', exactState.raw?.eligible === true && exactState.balance === 1_000_000_000);

  await signIn(page, owner.email, owner.password);
  await openFranchise(page);
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.frx button')].some(
        (x) => x.textContent?.trim() === 'Buy franchise' && !x.disabled,
      ),
    null,
    { timeout: 20_000 },
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.frx button')].find(
        (x) => x.textContent?.trim() === 'Buy franchise',
      );
      b?.click();
    });
    const opened = await page
      .waitForSelector('.frx-sheet', { timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    if (opened) break;
    if (attempt === 2) throw new Error('Buy franchise sheet never opened');
  }
  await page.locator('.frx-idform__input').fill('Staging Harbor');
  await page.locator('.frx-swatches').nth(0).locator('button').nth(1).click();
  await page.locator('.frx-swatches').nth(1).locator('button').nth(0).click();
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.frx-sheet button')].find(
      (x) => x.textContent?.trim() === 'Continue',
    );
    b?.click();
  });
  await sleep(400);
  const confirmText = await page.locator('.frx-sheet').innerText();
  check(
    'ui_purchase_confirm_shows_1b',
    /[-−]\$?1[,.]?000[,.]?000[,.]?000|[-−]\$1B/i.test(confirmText),
    confirmText.slice(0, 160),
  );
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.frx-sheet button')].find((x) =>
      /^Buy/i.test(x.textContent?.trim() || ''),
    );
    b?.click();
  });
  await page.waitForSelector('.frx-cele', { timeout: 20_000 });
  const cele = await page.locator('.frx-cele__kicker').textContent();
  check('ui_acquire_celebration', /franchise acquired/i.test(cele || ''));
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.frx-cele button')].find(
      (x) => x.textContent?.trim() === 'Continue',
    );
    b?.click();
  });
  await page.waitForSelector('.frx-cele', { state: 'detached', timeout: 10_000 }).catch(() => {});
  await sleep(800);

  const afterBuy = await reconcileTriplet('after_purchase_0ms', owner.uid, owner.client);
  const frxBank0 = await readFranchiseBankLabel(page);
  check(
    'ui_franchise_bank_matches_server_after_buy',
    frxBank0 != null && frxBank0 === afterBuy.ledger,
    `ui=${frxBank0} ledger=${afterBuy.ledger}`,
  );
  const homeBank0 = await readHomeBank(page);
  check(
    'ui_home_bank_matches_server_after_buy',
    homeBank0 != null && homeBank0 === afterBuy.ledger,
    `home=${homeBank0} ledger=${afterBuy.ledger}`,
  );
  await openFranchise(page);
  // Immediate + 15s + 60s total (45s after the 15s mark).
  await waitReconcile('after_purchase', owner.uid, owner.client, [15_000, 45_000]);

  // Remount: reload and re-check
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ensureHub(page);
  await openFranchise(page);
  const remount = await reconcileTriplet('after_remount', owner.uid, owner.client);
  const frxRemount = await readFranchiseBankLabel(page);
  check(
    'ui_franchise_bank_after_remount',
    frxRemount != null && frxRemount === remount.ledger,
    `ui=${frxRemount} ledger=${remount.ledger}`,
  );

  // Arena L1
  const arena1 = await page.locator('.frx-stage__img').getAttribute('src');
  check('ui_arena_l1_basic', (arena1 || '').includes('arena-basic.png'), arena1);

  // -------------------------------------------------------------------------
  // Climb all 7 levels via UI (confirm sheets) + arena checks
  // -------------------------------------------------------------------------
  for (let lvl = 2; lvl <= 7; lvl++) {
    const def = LEVELS[lvl - 1];
    await page.locator('.frx').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await sleep(400);
    const opened = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.frx-up button, .frx button')].find(
        (x) => x.textContent?.trim() === 'Upgrade',
      );
      if (!b || b.disabled) return false;
      b.click();
      return true;
    });
    if (!opened) {
      fail(`ui_upgrade_btn_l${lvl}`, 'missing or disabled');
      break;
    }
    await page.waitForSelector('.frx-sheet', { timeout: 8_000 });
    // Rapid double-tap on confirm (duplicate-tap lock must keep a single upgrade).
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.frx-sheet button')].find((x) =>
        /^Upgrade ·/i.test(x.textContent?.trim() || ''),
      );
      b?.click();
      b?.click();
    });
    await page.waitForSelector('.frx-cele', { timeout: 20_000 });
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.frx-cele button')].find(
        (x) => x.textContent?.trim() === 'Continue',
      );
      b?.click();
    });
    await page.waitForSelector('.frx-cele', { state: 'detached', timeout: 10_000 }).catch(() => {});
    await sleep(700);
    const st = await tycoonBank(owner.client);
    check(`ui_level_${lvl}`, st.level === lvl, `level=${st.level}`);
    const arena = await page.locator('.frx-stage__img').getAttribute('src');
    check(`ui_arena_l${lvl}`, (arena || '').includes(def.arena), arena);
    await reconcileTriplet(`after_upgrade_l${lvl}`, owner.uid, owner.client);
  }
  check('ui_max_level_card', (await page.locator('.frx-max').count()) === 1);

  // WoF / milestones preserved
  const wof = await db.query(`select count(*)::int n from public.wall_of_fame where user_id=$1`, [owner.uid]);
  const mile = await db.query(
    `select count(*)::int n from public.progression_claims where user_id=$1 and reward_key='bank:4'`,
    [owner.uid],
  );
  check('wof_preserved', Number(wof.rows[0].n) === 1);
  check('milestone_preserved', Number(mile.rows[0].n) === 1);

  // -------------------------------------------------------------------------
  // Live earnings + collect (arbitrary intervals) + rapid Collect
  // -------------------------------------------------------------------------
  const earner = await makeUser('earn');
  await seedEligible(earner.uid, 2_500_000_000);
  await earner.client.rpc('tycoon_purchase', {
    p_request_id: `buy-e-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Earn Club',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  // Backdate purchase + accrual 3h (get_state accrue clamps to purchased_at).
  await db.query(`update public.tycoon_settings set passive_activated_at = now() - interval '4 hours' where id`);
  await db.query(
    `update public.tycoon_ownership
     set purchased_at = now() - interval '3 hours',
         upgraded_at = now() - interval '3 hours',
         income_accrual_started_at = now() - interval '3 hours',
         income_last_settled_at = now() - interval '3 hours',
         income_accrued = 0,
         income_carry_units = 0,
         income_rate_snapshot = 100000,
         passive_per_hour = 100000
     where user_id=$1`,
    [earner.uid],
  );

  await signIn(page, earner.email, earner.password);
  await openFranchise(page);
  await sleep(1500);
  const liveText1 = await page.locator('.frx-earn__amount').textContent();
  await sleep(2500);
  const liveText2 = await page.locator('.frx-earn__amount').textContent();
  const n1 = Number((liveText1 || '0').replace(/[^0-9]/g, ''));
  const n2 = Number((liveText2 || '0').replace(/[^0-9]/g, ''));
  check('ui_live_earnings_nondecreasing', n2 >= n1 && n1 >= 200_000, `${n1} → ${n2}`);

  const balBeforeCollect = await bankOf(earner.uid);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.frx button')].find(
      (x) => x.textContent?.trim() === 'Collect',
    );
    b?.click();
    b?.click();
    b?.click();
  });
  await sleep(2000);
  const balAfterCollect = await bankOf(earner.uid);
  const passiveN = await db.query(
    `select count(*)::int n, coalesce(sum(amount),0)::text s
     from public.bank_ledger where user_id=$1 and kind='tycoon_passive'`,
    [earner.uid],
  );
  check(
    'ui_collect_single_credit',
    Number(passiveN.rows[0].n) === 1 && balAfterCollect > balBeforeCollect,
    `n=${passiveN.rows[0].n} Δ=${balAfterCollect - balBeforeCollect}`,
  );
  await reconcileTriplet('after_collect_0ms', earner.uid, earner.client);
  const frxAfterCollect = await readFranchiseBankLabel(page);
  check(
    'ui_franchise_bank_after_collect',
    frxAfterCollect != null && frxAfterCollect === balAfterCollect,
    `ui=${frxAfterCollect} ledger=${balAfterCollect}`,
  );
  const homeAfterCollect = await readHomeBank(page);
  check(
    'ui_home_bank_after_collect',
    homeAfterCollect != null && homeAfterCollect === balAfterCollect,
    `home=${homeAfterCollect} ledger=${balAfterCollect}`,
  );
  await openFranchise(page);
  await waitReconcile('after_collect', earner.uid, earner.client, [15_000, 45_000]);

  // Offline / 24h cap — pin a fully elapsed window (accrued already at the cap).
  // Accrual start is greatest(purchased_at, passive_activated_at), so both must be old.
  await db.query(`update public.tycoon_settings set passive_activated_at = now() - interval '40 hours' where id`);
  await db.query(
    `update public.tycoon_ownership
     set purchased_at = now() - interval '40 hours',
         upgraded_at = now() - interval '40 hours',
         income_accrual_started_at = now() - interval '30 hours',
         income_last_settled_at = now() - interval '6 hours',
         income_accrued = 2400000,
         income_carry_units = 0,
         income_rate_snapshot = 100000,
         passive_per_hour = 100000
     where user_id=$1`,
    [earner.uid],
  );
  const capRpc = await tycoonBank(earner.client);
  check(
    'rpc_24h_cap_state',
    Number(capRpc.raw?.earnings?.collectible) === 2_400_000 && capRpc.raw?.earnings?.capped === true,
    JSON.stringify(capRpc.raw?.earnings),
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openFranchise(page);
  await sleep(1500);
  const cappedStatus = await page.locator('.frx-earn__status').textContent();
  check('ui_24h_cap_status', /24h limit reached/i.test(cappedStatus || ''), cappedStatus);
  const cappedAmt = Number(
    ((await page.locator('.frx-earn__amount').textContent()) || '0').replace(/[^0-9]/g, ''),
  );
  check('ui_24h_cap_amount', cappedAmt === 2_400_000, String(cappedAmt));

  // -------------------------------------------------------------------------
  // Classic bonuses + 5-run daily limit (RPC / DB — same triggers Classic UI hits)
  // -------------------------------------------------------------------------
  await db.query(
    `update public.tycoon_ownership set classic_bonus_day=null, classic_bonus_used=0 where user_id=$1`,
    [owner.uid],
  );
  const bonusAmt = 20_000_000; // L7
  for (let i = 1; i <= 5; i++) {
    const value = i === 1 ? 500_000_000 : i === 2 ? 1_000_000_000 : i === 3 ? 1_008_000_000 : 400_000_000 + i;
    await insertClassicRun(owner.uid, value);
  }
  const used = await db.query(`select classic_bonus_used from public.tycoon_ownership where user_id=$1`, [
    owner.uid,
  ]);
  const bonusRows = await db.query(
    `select count(*)::int n from public.bank_ledger where user_id=$1 and kind='tycoon_classic_bonus'`,
    [owner.uid],
  );
  check(
    'classic_five_bonuses',
    Number(used.rows[0].classic_bonus_used) === 5 && Number(bonusRows.rows[0].n) === 5,
    `used=${used.rows[0].classic_bonus_used} n=${bonusRows.rows[0].n}`,
  );
  const sixth = await insertClassicRun(owner.uid, 600_000_000);
  const sixthBonus = await db.query(
    `select count(*)::int n from public.bank_ledger
     where user_id=$1 and kind='tycoon_classic_bonus' and source_ref=$2`,
    [owner.uid, sixth],
  );
  check('classic_sixth_blocked', Number(sixthBonus.rows[0].n) === 0);

  // Isolation: earner must not receive owner's classic bonuses
  const isolBonus = await db.query(
    `select count(*)::int n from public.bank_ledger where user_id=$1 and kind='tycoon_classic_bonus'`,
    [earner.uid],
  );
  check('account_isolation_classic', Number(isolBonus.rows[0].n) === 0);

  // Account switch: sign in as locked user — must not show owner's franchise
  await signIn(page, locked.email, locked.password);
  await openFranchise(page);
  await page.waitForSelector('.frx-buy__locked, .frx-pitch__line', { timeout: 10_000 }).catch(() => {});
  await sleep(1000);
  const switchText = await page.locator('.frx').innerText();
  check('account_switch_no_owner_name', !/Staging Harbor/i.test(switchText), switchText.slice(0, 120));
  check(
    'account_switch_locked_ui',
    (await page.locator('.frx-buy__locked').count()) === 1 ||
      (await page.getByRole('button', { name: /Create account to own/i }).count()) === 1,
    switchText.slice(0, 120),
  );

  // Tab switch refresh
  await signIn(page, earner.email, earner.password);
  await openFranchise(page);
  await clickTab(page, 'Home');
  await clickTab(page, 'Franchise');
  await page.waitForSelector('[data-franchise-screen]');
  check('tab_switch_franchise_still_mounted', (await page.locator('.frx-earn').count()) === 1);

  // Failed transaction: upgrade without funds
  const broke = await makeUser('broke');
  await seedEligible(broke.uid, 1_050_000_000);
  await broke.client.rpc('tycoon_purchase', {
    p_request_id: `buy-broke-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Broke FC',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  const balBroke = await bankOf(broke.uid);
  const upFail = await broke.client.rpc('tycoon_upgrade', {
    p_request_id: `up-fail-${randomUUID()}`.slice(0, 80),
    p_to_level: 2,
  });
  check('upgrade_insufficient_funds', !!upFail.error, upFail.error?.message);
  check('failed_upgrade_no_balance_drop', (await bankOf(broke.uid)) === balBroke);

  await browser.close();
} catch (err) {
  fail('suite_crash', err instanceof Error ? err.stack || err.message : String(err));
} finally {
  await cleanup();
  await db.end().catch(() => {});
}

const failed = findings.filter((f) => f.status === 'FAIL').length;
const passed = findings.filter((f) => f.status === 'PASS').length;
process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
