#!/usr/bin/env node
/**
 * Staging-only browser walk through Rivals: dock and Home, guest, the live ladder, rewards, every
 * claim, the reward dot, Bounty, and the layout on every current iPhone size.
 *
 *   node scripts/dev-staging.mjs                  (leave running, http://127.0.0.1:3002)
 *   node scripts/staging-rivals-browser-test.mjs [--small | --desktop] [--sizes] [--only=words] [--out=folder]
 *
 * Uses throwaway accounts and removes them. Finished days are made by giving a throwaway account's
 * group a past day of its own.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
const ORIGIN = 'http://127.0.0.1:3002';
const small = process.argv.includes('--small');
const desktop = process.argv.includes('--desktop');
const size = desktop ? 'desktop' : small ? 'small' : 'phone';
const OUT = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? path.join(ROOT, 'tmp-rivals-shots');
fs.mkdirSync(OUT, { recursive: true });
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = env.STAGING_SUPABASE_URL || '';
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}
const pg = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'))('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, env.STAGING_SUPABASE_SERVICE_ROLE_KEY, options);
const M = 1_000_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const users = [];
const problems = [];
let passed = 0;
let failed = 0;
const browser = await chromium.launch({ channel: 'chrome' });

/** The page shared between tests stays open when one of them fails. */
let keep = null;
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  try {
    const note = await fn();
    passed += 1;
    console.log(`PASS ${name}${note ? ` (${note})` : ''}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 9).join('\n     ')}`);
    for (const c of browser.contexts()) if (c !== keep) await c.close();
  }
}

async function makeUser(name) {
  const email = `rivals-ui-${randomUUID()}@example.com`;
  const password = `T${randomUUID()}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  users.push(uid);
  await db.query('INSERT INTO public.profiles (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username', [uid, name]);
  const client = createClient(url, env.STAGING_SUPABASE_ANON_KEY, options);
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { uid, name, client, session: signed.data.session };
}

const credit = (u, amount) => db.query(`SELECT bank_post($1, $2, 'halfcourt_shot', $3)`, [u.uid, amount, randomUUID()]);
const bank = async (u) => Number((await one('SELECT coalesce((SELECT balance FROM bank_accounts WHERE user_id = $1), 0) AS b', [u.uid])).b);

/** A finished day on record for this player, settled by the real settlement function. */
async function finishedDay(u, daysAgo, place, coins = null) {
  await db.query('BEGIN');
  // Counts back from before any recent day that was cut short by hand for phone testing.
  const d = await one(`SELECT (coalesce((SELECT min(day) FROM rivals_days WHERE day >= _rivals_day_of(now()) - 30 AND day < _rivals_day_of(now())
    AND (starts_at <> _rivals_start_of(day) OR ends_at <> _rivals_start_of(day + 1))), _rivals_day_of(now())) - $1::int)::text AS day`, [daysAgo]);
  await db.query(`INSERT INTO rivals_days (day, starts_at, ends_at, config, settled_at)
    SELECT $1::date, _rivals_start_of($1), _rivals_start_of($1::date + 1), config, NULL FROM rivals_config ON CONFLICT (day) DO UPDATE SET settled_at = NULL, config = excluded.config`, [d.day]);
  const before = (await one('SELECT config FROM rivals_config')).config;
  if (coins != null && place <= 3) await db.query('UPDATE rivals_days SET config = jsonb_set(config, $2::text[], $3::jsonb) WHERE day = $1', [d.day, `{rewards,${place - 1},coins,bps}`, coins ? '10000' : '0']);
  const ref = randomUUID();
  await db.query(`SELECT bank_post($1, $2, 'halfcourt_shot', $3)`, [u.uid, 24 * M, ref]);
  await db.query(`UPDATE bank_ledger SET created_at = _rivals_start_of($2) + interval '9 hours' WHERE user_id = $1 AND source_ref = $3`, [u.uid, d.day, ref]);
  const g = (await one('SELECT _rivals_enter($1, $2, _rivals_start_of($2) + interval \'9 hours\') AS g', [u.uid, d.day])).g;
  const { rows } = await db.query('SELECT seat FROM rivals_entries WHERE group_id = $1 AND user_id IS NULL ORDER BY seat', [g]);
  for (const [i, r] of rows.entries()) {
    const total = i < place - 1 ? (24 + place - i) * M : Math.max(0, 22 - i) * M;
    await db.query('UPDATE rivals_entries SET ticks = $3, gains = $4 WHERE group_id = $1 AND seat = $2', [g, r.seat, total ? [7200] : [], total ? [total] : []]);
  }
  await db.query('SELECT _rivals_settle_group($1, now())', [g]);
  await db.query('UPDATE rivals_days SET config = $2, settled_at = now() WHERE day = $1', [d.day, before]);
  await db.query('COMMIT');
  return one('SELECT day::text, rank, bank_reward::bigint AS bank, xp_reward AS xp, coin_reward::bigint AS coins FROM rivals_results WHERE user_id = $1 AND day = $2', [u.uid, d.day]);
}

/** `missing` answers every Rivals call the way a database without the migration does. */
async function openAs(user, missing = false, query = '') {
  const context = await browser.newContext(
    desktop
      ? { viewport: { width: 1280, height: 860 } }
      : { reducedMotion: query ? 'reduce' : 'no-preference', viewport: small ? { width: 375, height: 667 } : { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  );
  await context.addInitScript(([key, session]) => { if (session) localStorage.setItem(key, JSON.stringify(session)); }, [`sb-${STG}-auth-token`, user?.session ?? null]);
  if (missing) {
    await context.route(/\/rest\/v1\/rpc\/rivals_/, (r) =>
      r.fulfill({
        status: r.request().method() === 'OPTIONS' ? 200 : 404,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        contentType: 'application/json',
        body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function in the schema cache', details: null, hint: null }),
      }),
    );
  }
  const page = await context.newPage();
  page.on('request', (r) => { if (r.url().includes(PROD)) problems.push(`production request: ${r.url()}`); });
  // The dev server can answer a cold request with half a manifest; that is not the app.
  page.on('pageerror', (e) => { if (e.message !== 'Unexpected end of JSON input') problems.push(`page error: ${e.message}`); });
  page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Maximum update|GSAP/i.test(m.text())) problems.push(m.text().slice(0, 300)); });
  const prompt = page.locator('.account-progress-prompt');
  await page.addLocatorHandler(prompt, () => prompt.locator('button').last().click());
  const prr = page.locator('.prr__tap');
  await page.addLocatorHandler(prr, async () => {
    // Level rewards queue up behind each other; every one takes a tap.
    for (let k = 0; k < 40 && (await prr.count()) > 0; k += 1) {
      await page.mouse.click(180, 420);
      await sleep(700);
    }
  });
  await page.goto(`${ORIGIN}/?replaySplash=0${query}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-tab="rivals"]').waitFor({ timeout: 120_000 });
  const guest = page.getByRole('button', { name: /continue as guest/i });
  await sleep(2600);
  if (await guest.isVisible().catch(() => false)) await guest.click();
  await sleep(3800);
  return page;
}
const shot = async (page, name) => {
  await page.screenshot({ path: path.join(OUT, `${size}-${name}.png`) });
};
const xp = async (u) => Number((await one('SELECT xp_total_for($1) AS x', [u.uid])).x);
const coinsOf = async (u) => Number((await one('SELECT coalesce((SELECT balance FROM coin_accounts WHERE user_id = $1), 0) AS b', [u.uid])).b);
const poke = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const dot = (page) => page.locator('[data-tab="rivals"] .oneb-tabbar__dot');
/** Taps through any level-up that the last reward set off. */
const calm = async (page) => {
  for (let k = 0, quiet = 0; k < 60 && quiet < 4; k += 1) {
    const busy = (await page.locator('.stg:not(.rc)').count()) > 0;
    quiet = busy ? 0 : quiet + 1;
    if (busy) await page.mouse.click(180, 420);
    await sleep(600);
  }
};
const toRivals = async (page) => {
  await page.locator('[data-tab="rivals"]').click();
  await page.locator('.rv-time').waitFor({ timeout: 20_000 });
  await sleep(1700);
};
/** Nothing cut off or overlapping sideways. */
const fits = async (page) => {
  const wide = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.rv *, .rvs *, .rc *')) {
      if (el.closest('.rv-bg, [class*="rays"], .rv-emblem__glint, .rv-row__mark, canvas, .rc-stage, .rc-flash, .rc-wave')) continue;
      const r = el.getBoundingClientRect();
      if (r.width && (r.left < -1 || r.right > innerWidth + 1)) out.push(`${el.className} ${Math.round(r.left)}-${Math.round(r.right)}`);
      if (/rv-stat|rv-time|rv-bar|rv-row$|rv-row |rv-btn|rvs-prize|rvs-bonus|rc-pill|rc-loot|rc-hint/.test(String(el.className)) && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'hidden') out.push(`${el.className} text overflows`);
    }
    return out;
  });
  assert.deepEqual(wide, []);
};

try {
  const tag = Math.random().toString(36).slice(2, 5);
  const kev = await makeUser(`Kev_${tag}`);
  const ace = await makeUser(`Ace_${tag}`);
  const mid = await makeUser(`Mid_${tag}`);

  await test('guest sees the clock, the prizes and how to join', async () => {
    const page = await openAs(null);
    assert.equal(await dot(page).count(), 0);
    await toRivals(page);
    await page.getByRole('heading', { name: 'Get in today’s race' }).waitFor();
    assert.equal(await page.locator('.rv-test').count(), 0);
    await fits(page);
    await shot(page, 'guest');
    await page.locator('.rv-guest .rv-btn').click();
    await page.locator('.settings-name-modal, [role="dialog"]').first().waitFor();
    await page.context().close();
  });

  const page = await openAs(kev);
  keep = page.context();
  await test('the dock reads Player Hub, Leaderboard, Home, Rivals, Shop and Bounty sits under Daily', async () => {
    const tabs = await page.locator('.oneb-tabbar__label').evaluateAll((els) => els.map((e) => e.textContent.trim()));
    assert.deepEqual(tabs, ['Player Hub', 'Leaderboard', 'Home', 'Rivals', 'Shop']);
    const at = (sel) => page.locator(sel).boundingBox();
    const [daily, bounty, pro, ads] = [await at('.home-tile--daily'), await at('.home-tile--bounty'), await at('.home-tile--pro'), await at('.noads-entry')];
    assert.equal(bounty.x, daily.x);
    assert.deepEqual([bounty.width, bounty.height], [daily.width, daily.height]);
    assert.ok(Math.abs(bounty.y - ads.y) < 2, `Bounty ${bounty.y}, No Ads ${ads.y}`);
    assert.equal(daily.y, pro.y);
    await shot(page, 'home');
    await page.locator('.home-tile--bounty').click();
    await page.getByRole('heading', { name: 'Bounty', exact: true }).waitFor();
    await sleep(1400);
    assert.ok(!/cash cup/i.test(await page.locator('.hub-pane.is-active').innerText()));
    await shot(page, 'bounty');
    await page.locator('.cu-back').click();
    await sleep(700);
    assert.equal(await page.locator('.hub-shell').getAttribute('data-hub-tab'), 'home');
  });

  await test('a new player lands on one list from 1 to 40 with a running clock', async () => {
    await page.locator('[data-tab="rivals"]').click();
    await page.locator('.rv-list').waitFor({ timeout: 20_000 });
    await sleep(430);
    await shot(page, 'arrival');
    await sleep(1700);
    const ranks = await page.locator('.rv-list .rv-row__rank').evaluateAll((els) => els.map((e) => Number(e.textContent)));
    assert.deepEqual(ranks, Array.from({ length: 40 }, (_, k) => k + 1));
    const heights = await page.locator('.rv-list .rv-row').evaluateAll((els) => [...new Set(els.map((e) => e.offsetHeight))]);
    assert.equal(heights.length, 1, `row heights ${heights}`);
    assert.equal(await page.locator('.rv :is(.rv-podium, .rv-stand)').count(), 0);
    assert.equal(await page.locator('.rv-list .rv-row__case').count(), 10);
    const t1 = await page.locator('.rv-time').innerText();
    await sleep(1300);
    assert.notEqual(await page.locator('.rv-time').innerText(), t1);
    assert.ok(!/%/.test(await page.locator('.rv').innerText()), 'odds on the main screen');
    await fits(page);
    await shot(page, 'board-new');
  });

  await test('earning money moves the player up while they watch', async () => {
    const g = (await one('SELECT group_id AS g FROM rivals_entries WHERE user_id = $1', [kev.uid])).g;
    const { rows } = await db.query('SELECT seat FROM rivals_entries WHERE group_id = $1 AND user_id IS NULL ORDER BY seat', [g]);
    const totals = [31, 24, 19, 16, 14, 12, 11, 9, 8, 7, 7, 6, 5, 5, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1];
    for (const [k, r] of rows.entries()) await db.query('UPDATE rivals_entries SET ticks = $3, gains = $4 WHERE group_id = $1 AND seat = $2', [g, r.seat, totals[k] ? [1 + k] : [], totals[k] ? [totals[k] * M] : []]);
    await credit(kev, 5 * M);
    await poke(page);
    const rank = (n) => page.waitForFunction((want) => document.querySelector('.rv-stat b span')?.textContent === String(want), n, { timeout: 15_000 });
    await rank(15);
    await sleep(1200);
    assert.match(await page.locator('.rv-pin').innerText(), /\$2M behind 10th/);
    await page.locator('.rv-scroll').evaluate((el) => el.scrollTo(0, 0));
    await sleep(400);
    assert.match(await page.locator('.rv-pin').getAttribute('class'), /is-below/);
    await shot(page, 'pinned-below');
    await page.locator('.rv-pin').click();
    await sleep(900);
    assert.doesNotMatch(await page.locator('.rv-pin').getAttribute('class'), /is-(above|below)/);
    await page.locator('.rv-scroll').evaluate((el) => el.scrollTo(0, 9999));
    await sleep(400);
    assert.match(await page.locator('.rv-pin').getAttribute('class'), /is-above/);
    await fits(page);
    await shot(page, 'pinned-above');
    await page.locator('.rv-scroll').evaluate((el) => el.scrollTo(0, 60));
    await credit(kev, 12 * M);
    await poke(page);
    await rank(4);
    await sleep(380);
    await shot(page, 'rank-moving');
    await sleep(1300);
    assert.equal(await page.locator('.rv-list .rv-row.is-me .rv-shift.is-up').innerText(), '11');
    assert.ok((await page.locator('.rv-list .rv-shift.is-down').count()) >= 10);
    assert.equal(await page.locator('.rv-list .rv-row.is-me .rv-row__money').innerText(), '$17M');
    const tops = await page.locator('.rv-list .rv-row').evaluateAll((els) => els.map((e) => [Number(e.querySelector('.rv-row__rank').textContent), e.getBoundingClientRect().top]));
    for (let k = 1; k < tops.length; k += 1) assert.ok(tops[k][0] === tops[k - 1][0] + 1 && tops[k][1] > tops[k - 1][1]);
    await page.locator('.rv-scroll').evaluate((el) => el.scrollTo(0, 0));
    await sleep(300);
    const edges = await page.locator('.rv-list .rv-row__money').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));
    assert.equal(new Set(edges).size, 1, `amounts out of line: ${[...new Set(edges)]}`);
    await fits(page);
    await shot(page, 'board');
    await credit(kev, 20 * M);
    await poke(page);
    await rank(1);
    await sleep(1500);
    assert.match(await page.locator('.rv-list .rv-row.is-me').innerText(), /Leading by \$6M/);
    await shot(page, 'leading');
  });

  await test('Rewards explains every place, and keeps the odds one tap away', async () => {
    await page.locator('.rv-corner--rewards').click();
    await page.locator('.rvs').waitFor();
    await sleep(600);
    const text = (await page.locator('.rvs-body').innerText()).replace(/\s+/g, ' ');
    for (const t of ['1st', '$8M–$25M', '+1,000 XP', '2nd', '$4M–$7M', '+750 XP', '3rd', '$1M–$3M', '+500 XP', '4th–10th', '$250K–$750K', '+250 XP', '1,000 bonus coins', '11th–40th win no reward']) assert.ok(text.includes(t), `missing ${t} in ${text}`);
    assert.ok(!/%/.test(text), 'odds shown before they are asked for');
    assert.equal(await page.locator('[data-hub-dock-host]').count(), 0);
    await fits(page);
    await shot(page, 'rewards');
    await page.locator('.rvs-odds summary').click();
    const odds = (await page.locator('.rvs-odds').innerText()).replace(/\s+/g, ' ');
    for (const t of ['$8M to $14M 90%', '$15M to $25M 10%', '1st: 1,000 bonus coins 1%', '2nd: 1,000 bonus coins 1%', '3rd: 1,000 bonus coins 1%']) assert.ok(odds.includes(t), `missing ${t} in ${odds}`);
    await page.locator('.rvs-body').evaluate((el) => el.scrollTo(0, 9999));
    await sleep(200);
    await fits(page);
    await shot(page, 'odds');
    await page.getByRole('tab', { name: 'Rules' }).click();
    await sleep(500);
    assert.match(await page.locator('.rvs-body').innerText(), /simulated competitors/);
    await page.locator('.rvs-top button').click();
    await page.locator('.rvs').waitFor({ state: 'detached' });
  });

  await test('every neighbouring tab still opens', async () => {
    for (const [tab, sel] of [['players', '.hub-pane.is-active'], ['board', '.wb-screen--board'], ['shop', '.shop-screen'], ['home', '.home-tile--daily']]) {
      await page.locator(`[data-tab="${tab}"]`).click();
      await page.locator(tab === 'players' ? sel : `:is(${sel})`).first().waitFor({ timeout: 15_000 });
      await sleep(900);
      if (tab === 'board') await shot(page, 'tab-board');
    }
  });

  await test('testing controls preview every place and the bonus without paying', async () => {
    const was = [await bank(kev), await xp(kev), await coinsOf(kev)];
    await toRivals(page);
    await page.locator('.rv-test summary').click();
    for (const place of [1, 2, 3, 4, 10]) {
      await page.locator(`[data-test-rank="${place}"]`).click();
      await page.locator('[data-test="preview"]').click();
      await page.locator('.rc.is-ready').waitFor({ timeout: 15_000 });
      await sleep(700);
      await fits(page);
      await shot(page, `case-${place}`);
      await page.locator('.rc').click({ position: { x: 30, y: 300 } });
      await page.locator('.rc.is-done').waitFor({ timeout: 25_000 });
      assert.equal(await page.locator('.rc-loot').count(), 2);
      await page.locator('.rc-go').click();
      await page.locator('.rc').waitFor({ state: 'detached' });
    }
    await page.locator('[data-test-rank="1"]').click();
    await page.locator('.rv-test input').check();
    await page.locator('[data-test="preview"]').click();
    await sleep(900);
    await shot(page, 'reveal-1-count');
    await page.locator('.rc.is-ready').waitFor({ timeout: 15_000 });
    await sleep(900);
    await page.locator('.rc-hint').click({ force: true });
    await sleep(430);
    await shot(page, 'reveal-2-charge');
    await page.locator('.rc.is-reveal').waitFor();
    await sleep(140);
    await shot(page, 'reveal-3-burst');
    await sleep(1150);
    await shot(page, 'reveal-4-bank');
    await sleep(1500);
    await shot(page, 'reveal-5-xp');
    await sleep(1250);
    await shot(page, 'reveal-6-dark');
    await sleep(1150);
    await shot(page, 'reveal-7-gold');
    await sleep(900);
    await shot(page, 'reveal-8-bonus');
    await sleep(2300);
    await shot(page, 'reveal-9-flying');
    await page.locator('.rc.is-done').waitFor({ timeout: 20_000 });
    await sleep(500);
    assert.equal(await page.locator('.rc-loot').count(), 3);
    // A Bank in the billions still fits beside five-figure coins.
    const pills = page.locator('.rc-pill b');
    await pills.evaluateAll((els, t) => els.forEach((el, k) => { el.firstChild.nodeValue = t[k]; }), ['$12,345,678,901', '1,234,567', '12,345']);
    await fits(page);
    await shot(page, 'reveal-10-done');
    await page.locator('.rc-go').click();
    await page.locator('[data-test="shuffle"]').click();
    await sleep(500);
    await page.locator('.rv-scroll').evaluate((el) => el.scrollTo(0, 120));
    assert.deepEqual([await bank(kev), await xp(kev), await coinsOf(kev)], was, 'a preview paid something');
  });
  await page.context().close();

  await test('first place with the bonus: dot on the dock, claim, balances, dot gone, nothing twice', async () => {
    const r = await finishedDay(ace, 1, 1, true);
    assert.deepEqual([r.rank, Number(r.coins), Number(r.xp)], [1, 1000, 1000]);
    const p = await openAs(ace);
    await dot(p).waitFor({ timeout: 20_000 });
    // A new account's welcome coins arrive on Home first.
    const was = [await bank(ace), await xp(ace), await coinsOf(ace)];
    assert.equal(await p.locator('.rc').count(), 0, 'the claim opened outside Rivals');
    assert.match(await p.locator('[data-tab="rivals"]').getAttribute('aria-label'), /reward ready/);
    await shot(p, 'dot');
    await p.locator('[data-tab="rivals"]').click();
    await p.locator('.rc.is-ready').waitFor({ timeout: 20_000 });
    assert.deepEqual([await bank(ace), await xp(ace), await coinsOf(ace)], was, 'paid before the tap');
    // Offline first: the case stays shut and the prize stays put.
    await p.context().setOffline(true);
    await p.locator('.rc-hint').click({ force: true });
    await p.locator('.rc.is-failed').waitFor({ timeout: 20_000 });
    await fits(p);
    await shot(p, 'claim-offline');
    await p.context().setOffline(false);
    await p.locator('.rc-hint').click({ force: true });
    await p.locator('.rc.is-done').waitFor({ timeout: 30_000 });
    await sleep(400);
    // Level-up and milestone rewards are collected by the same tap and shown in the same totals.
    const lv = await one('SELECT coalesce(sum(bank), 0) AS bank, coalesce(sum(coins), 0) AS coins FROM progression_claims WHERE user_id = $1', [ace.uid]);
    const now = [was[0] + Number(r.bank) + Number(lv.bank), was[1] + 1000, was[2] + 1000 + Number(lv.coins)];
    assert.deepEqual([await bank(ace), await xp(ace), await coinsOf(ace)], now);
    assert.equal(await p.locator('.rc-pill.is-bank b').innerText(), `$${now[0].toLocaleString('en-US')}`);
    assert.equal(await p.locator('.rc-pill.is-xp b').innerText(), now[1].toLocaleString('en-US'));
    assert.equal(await p.locator('.rc-pill.is-coins b').innerText(), now[2].toLocaleString('en-US'));
    await p.locator('.rc-go').click();
    await p.locator('.rc').waitFor({ state: 'detached' });
    await sleep(3000);
    assert.equal(await p.locator('.prog-host').count(), 0, 'a second reward screen followed the claim');
    await shot(p, 'after-claim');
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.locator('[data-tab="rivals"]').waitFor({ timeout: 60_000 });
    await sleep(6000);
    await calm(p);
    assert.equal(await dot(p).count(), 0, 'the dot came back');
    await toRivals(p);
    assert.equal(await p.locator('.rc').count(), 0, 'shown twice');
    await p.locator('.rv-corner--rewards').click();
    await p.getByRole('tab', { name: 'Results' }).click();
    await sleep(500);
    assert.match((await p.locator('.rvs-results').innerText()).replace(/\s+/g, ' '), /1st .*\+1,000 XP .*\+1,000 coins/);
    await fits(p);
    await shot(p, 'results');
    await p.context().close();
    return `won $${Number(r.bank) / M}M`;
  });

  await test('two unclaimed days survive a restart, open oldest first, and 14th gets nothing', async () => {
    const seventh = await finishedDay(mid, 3, 7);
    const second = await finishedDay(mid, 2, 2, false);
    const none = await finishedDay(mid, 1, 14);
    assert.deepEqual([none.rank, Number(none.bank), Number(none.xp)], [14, 0, 0]);
    const was = [await bank(mid), await xp(mid)];
    const p = await openAs(mid);
    await dot(p).waitFor({ timeout: 20_000 });
    await p.locator('[data-tab="rivals"]').click();
    await p.locator('.rc.is-ready').waitFor({ timeout: 20_000 });
    assert.equal(await p.locator('.rc-rank strong').innerText(), '7');
    await p.locator('.rc-later').click();
    await p.locator('.rc').waitFor({ state: 'detached' });
    await sleep(900);
    assert.equal(await p.locator('.rc').count(), 0, 'Later was ignored');
    assert.equal(await dot(p).count(), 1);
    assert.match(await p.locator('.rv-waiting').innerText(), /claim your reward/i);
    await fits(p);
    await shot(p, 'later');
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.locator('[data-tab="rivals"]').waitFor({ timeout: 60_000 });
    await sleep(6500);
    await p.locator('[data-tab="rivals"]').click();
    for (const [rank, more] of [[7, 'Next reward'], [2, 'Continue']]) {
      await p.locator('.rc.is-ready').waitFor({ timeout: 20_000 });
      assert.equal(await p.locator('.rc-rank strong').innerText(), String(rank));
      await p.locator('.rc').click({ position: { x: 40, y: 260 } });
      await p.locator('.rc.is-done').waitFor({ timeout: 25_000 });
      assert.equal(await dot(p).count(), 0, 'dock visible over a claim');
      assert.equal((await p.locator('.rc-go').innerText()).toLowerCase(), more.toLowerCase());
      await p.locator('.rc-go').click();
      await sleep(200);
    }
    await sleep(1500);
    assert.equal(await p.locator('.rc').count(), 0);
    assert.equal(await dot(p).count(), 0);
    const lv = await one('SELECT coalesce(sum(bank), 0) AS bank FROM progression_claims WHERE user_id = $1', [mid.uid]);
    assert.deepEqual([await bank(mid), await xp(mid)], [was[0] + Number(seventh.bank) + Number(second.bank) + Number(lv.bank), was[1] + 1000]);
    await p.context().close();
  });

  await test('reduced motion shows the same claim without the ride', async () => {
    await finishedDay(mid, 4, 3, true);
    const p = await openAs(mid, false, '&motion=reduce');
    await p.locator('[data-tab="rivals"]').click();
    await p.locator('.rc.is-ready').waitFor({ timeout: 20_000 });
    await p.locator('.rc-hint').click({ force: true });
    await p.locator('.rc.is-done').waitFor({ timeout: 10_000 });
    await fits(p);
    await shot(p, 'reduced');
    await p.context().close();
  });

  await test('before the database update, guests and players see that Rivals opens soon', async () => {
    for (const user of [null, mid]) {
      const p = await openAs(user, true);
      await p.locator('[data-tab="rivals"]').click();
      await p.getByRole('heading', { name: 'Rivals opens soon' }).waitFor({ timeout: 20_000 });
      assert.equal(await p.locator('.rc').count(), 0);
      await sleep(600);
      if (user) await shot(p, 'soon');
      await p.context().close();
    }
  });

  if (process.argv.includes('--sizes')) {
    await test('Home, the ladder, rewards and the bonus claim fit every iPhone size', async () => {
      const p = await openAs(kev);
      const cdp = await p.context().newCDPSession(p);
      for (const [w, h, top, bottom] of [[320, 568, 20, 0], [375, 667, 20, 0], [375, 812, 50, 34], [390, 844, 47, 34], [393, 852, 59, 34], [402, 874, 62, 34], [430, 932, 59, 34], [440, 956, 62, 34]]) {
        await p.setViewportSize({ width: w, height: h });
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom, left: 0, right: 0 } });
        const save = (name) => p.screenshot({ path: path.join(OUT, `size-${w}x${h}-${name}.png`) });
        await p.locator('[data-tab="home"]').click();
        await sleep(1300);
        await save('home');
        await toRivals(p);
        await p.locator('.rv-scroll').evaluate((el) => el.scrollTo(0, 0));
        await sleep(300);
        await fits(p);
        await save('rivals');
        const gap = await p.evaluate(() => {
          const money = document.querySelector('.rv-stat.is-money > span');
          const was = money.textContent;
          money.textContent = '$888.8M';
          money.parentElement.style.setProperty('--chars', '7');
          const range = document.createRange();
          range.selectNodeContents(money);
          const left = range.getBoundingClientRect().left - document.querySelector('.rv-time > b i:last-child').getBoundingClientRect().right;
          money.textContent = was;
          money.parentElement.style.setProperty('--chars', '6');
          return left;
        });
        assert.ok(gap >= 2, `${w}x${h}: the money is ${gap}px from the clock`);
        await p.locator('.rv-corner--rewards').click();
        await sleep(700);
        await fits(p);
        await save('rewards');
        await p.locator('.rvs-top button').click();
        await sleep(400);
        await p.locator('.rv-test').evaluate((el) => { el.open = true; });
        await p.locator('.rv-test input').check();
        await p.locator('[data-test="preview"]').click();
        await p.locator('.rc.is-ready').waitFor({ timeout: 15_000 });
        await sleep(700);
        await fits(p);
        await save('case');
        const lap = await p.evaluate(() => {
          const r = (q) => document.querySelector(q).getBoundingClientRect();
          return { of: r('.rc-of').bottom, body: r('.rc-case').top + r('.rc-case').height * 0.4, pills: r('.rc-kicker').top };
        });
        assert.ok(lap.of <= lap.body + 4, `${w}x${h}: the placement touches the case ${JSON.stringify(lap)}`);
        await p.locator('.rc-hint').click({ force: true });
        await p.locator('.rc.is-done').waitFor({ timeout: 30_000 });
        await sleep(400);
        await fits(p);
        await save('claimed');
        const end = await p.evaluate(() => {
          const r = (q) => document.querySelector(q).getBoundingClientRect();
          const loot = [...document.querySelectorAll('.rc-loot')].map((e) => e.getBoundingClientRect());
          return { pills: r('.rc-pills').bottom, first: loot[0].top, last: loot[2].bottom, lid: r('.rc-case').top, foot: r('.rc-go').top, floor: r('.rc-case').bottom };
        });
        assert.ok(end.pills <= end.first + 1 && end.last <= end.lid + 14 && end.floor <= end.foot, `${w}x${h}: ${JSON.stringify(end)}`);
        await p.locator('.rc-go').click();
        await sleep(400);
      }
      await p.context().close();
    });
  }

  await test('no production requests, page errors or React warnings', async () => assert.deepEqual([...new Set(problems)], []));
} finally {
  await browser.close();
  const { rows } = await db.query('SELECT DISTINCT group_id FROM rivals_entries WHERE user_id = ANY($1::uuid[])', [users]);
  await db.query('DELETE FROM rivals_groups WHERE id = ANY($1::bigint[])', [rows.map((r) => r.group_id)]);
  for (const id of users) await admin.auth.admin.deleteUser(id);
  await db.end();
}
console.log(`\n${passed} passed, ${failed} failed   ${OUT}`);
process.exit(failed ? 1 : 0);
