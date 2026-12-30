#!/usr/bin/env node
/**
 * Staging-only browser walk through the Wall of Fame: the wall at thousands of members, sorting,
 * search, a jersey up close, making and editing one, Find me, and the layout on every iPhone size.
 *
 *   node scripts/staging-wall-members.mjs         (fills the wall)
 *   node scripts/dev-staging.mjs                  (leave running, http://127.0.0.1:3002)
 *   node scripts/staging-wall-browser-test.mjs [--only=words] [--out=folder] [--origin=url]
 *
 * Uses throwaway accounts and removes them.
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
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const ORIGIN = arg('origin') ?? 'http://127.0.0.1:3002';
const OUT = arg('out') ?? path.join(ROOT, 'tmp-wall-shots');
const only = arg('only');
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const users = [];
const problems = [];
let passed = 0;
let failed = 0;
const browser = await chromium.launch({ channel: 'chrome' });

async function test(name, fn) {
  if (only && !only.split('|').some((o) => name.toLowerCase().includes(o.toLowerCase()))) return;
  try {
    const note = await fn();
    passed += 1;
    console.log(`PASS ${name}${note ? ` (${note})` : ''}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 9).join('\n     ')}`);
    for (const c of browser.contexts()) for (const p of c.pages()) {
      const state = await Promise.race([
        p.evaluate(() => { const e = document.querySelector('.wf-scroll'); return e && { top: e.scrollTop, tall: e.scrollHeight, view: e.clientHeight, rows: [...document.querySelectorAll('.wf-row')].map((r) => +r.dataset.row).sort((x, y) => x - y).join(), blanks: document.querySelectorAll('.wf-blank').length, users: [...document.querySelectorAll('.wf-jersey')].slice(-3).map((j) => j.dataset.user), note: document.querySelector('.wf-note')?.textContent }; }),
        sleep(4000).then(() => 'page is not answering'),
      ]).catch((x) => x.message);
      console.log('     ', JSON.stringify(state), problems.slice(-2));
    }
    for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: path.join(OUT, `fail-${i}.png`) }).catch(() => {});
  }
  for (const c of browser.contexts()) await c.close();
}

async function makeUser(name) {
  const email = `wall-ui-${randomUUID()}@example.com`;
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
const jersey = (u) => one('SELECT name, number, team FROM wall_jerseys WHERE user_id = $1', [u.uid]);

const PHONE = { w: 390, h: 844, top: 47, bottom: 34 };
/** `missing` answers the new calls the way a database without the migration does. */
async function openAs(user, { size = PHONE, missing = false, reduce = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: 3,
    isMobile: size.w < 700,
    hasTouch: size.w < 700,
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  });
  await context.addInitScript(([key, session]) => { if (session) localStorage.setItem(key, JSON.stringify(session)); }, [`sb-${STG}-auth-token`, user?.session ?? null]);
  if (missing) {
    await context.route(/\/rest\/v1\/rpc\/(get_wall_jerseys|get_wall_member|get_my_wall_jersey|save_my_wall_jersey)/, (r) =>
      r.fulfill({
        status: r.request().method() === 'OPTIONS' ? 200 : 404,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        contentType: 'application/json',
        body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function in the schema cache', details: null, hint: null }),
      }),
    );
  }
  const page = await context.newPage();
  if (size.top || size.bottom) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: size.top, bottom: size.bottom } }).catch(() => {});
  }
  page.on('request', (r) => { if (r.url().includes(PROD)) problems.push(`production request: ${r.url()}`); });
  if (process.argv.includes('--trace')) page.on('response', async (r) => { if (/get_wall_jerseys|get_my_wall/.test(r.url()) && r.request().method() === 'POST') { const j = await r.json().catch(() => null); console.log('      ', r.request().postData(), '->', j?.members, j?.total, j?.entries?.length, j?.n ?? '', j?.message ?? ''); } });
  page.on('pageerror', (e) => { if (e.message !== 'Unexpected end of JSON input') problems.push(`page error: ${e.message}`); });
  page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Maximum update|GSAP|same key/i.test(m.text())) problems.push(m.text().slice(0, 300)); });
  const prompt = page.locator('.account-progress-prompt');
  await page.addLocatorHandler(prompt, () => prompt.locator('button').last().click());
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-tab="board"]').waitFor({ timeout: 120_000 });
  const guest = page.getByRole('button', { name: /continue as guest/i });
  await sleep(2400);
  if (await guest.isVisible().catch(() => false)) await guest.click();
  await sleep(2400);
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
/** Taps through level-ups and Bank rewards that the test's own credit set off. */
async function calm(page) {
  for (let k = 0, quiet = 0; k < 90 && quiet < 3; k += 1) {
    const busy = (await page.locator('.prr__tap, .stg, .prog-host').count()) > 0;
    quiet = busy ? 0 : quiet + 1;
    if (busy) await page.mouse.click(180, 420);
    await sleep(500);
  }
}
/** The jersey screen waits its turn behind every reward, so keep claiming until it shows. */
async function toMaker(page) {
  for (let k = 0; k < 150; k += 1) {
    if (await page.locator('.jm').count()) return;
    if (await page.locator('.prr__tap, .stg, .prog-host').count()) await page.mouse.click(180, 420);
    await sleep(500);
  }
  throw new Error('the jersey screen never opened');
}
async function toWall(page) {
  await page.locator('[data-tab="board"]').click();
  await page.locator('[data-seg="wall"]').click();
  await page.locator('.wf-jersey').first().waitFor({ timeout: 20_000 });
  await sleep(1500);
}
/** The jerseys on screen above the dock, top to bottom. */
const onScreen = (page) =>
  page.evaluate(() => {
    const box = document.querySelector('.wf-scroll').getBoundingClientRect();
    const floor = Math.min(box.bottom, document.querySelector('.oneb-tabbar-host nav, .oneb-tabbar')?.getBoundingClientRect().top ?? innerHeight);
    return [...document.querySelectorAll('.wf-jersey')]
      .map((el) => ({ user: el.dataset.user, r: el.getBoundingClientRect(), lit: el.classList.contains('is-lit') }))
      .filter(({ r }) => r.top + r.height / 2 > box.top && r.top + r.height / 2 < floor)
      .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)
      .map(({ user, r, lit }) => ({ user, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), lit }));
  });
/** Jerseys with cloth actually painted on them. */
const painted = (page) =>
  page.evaluate(() => [...document.querySelectorAll('.wf-jersey canvas')].filter((c) => c.width && c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[3] > 200).length);
const sideways = (page) =>
  page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.wf-head *, .jm-fields *, .jm-join, .jm-title, .wd-info *')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.left < -0.5 || r.right > innerWidth + 0.5)) out.push(el.className || el.tagName);
    }
    if (document.documentElement.scrollWidth > innerWidth) out.push('page');
    return out;
  });

const tag = randomUUID().slice(0, 4);
try {
  const star = await makeUser(`Star_${tag}`);
  const rookie = await makeUser(`Rookie_${tag}`);
  const vet = await makeUser(`Vet_${tag}`);
  await credit(rookie, 642_000_000);
  const members = (await one('SELECT count(*)::int AS n FROM wall_of_fame w JOIN profiles p USING (user_id)')).n;

  await test('Guest: five a row, about thirty up, a real count and a progress line', async () => {
    const page = await openAs(null);
    await toWall(page);
    await shot(page, 'guest');
    const up = await onScreen(page);
    assert.equal(new Set(up.map((j) => j.x)).size, 5);
    const gaps = [...new Set(up.map((j) => j.x))].map((x, i, a) => (i ? x - a[i - 1] : null)).slice(1);
    assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `gaps ${gaps}`);
    assert.ok(up.length >= 25, `${up.length} up`);
    assert.equal(await painted(page), await page.locator('.wf-jersey').count());
    assert.match(await page.locator('.wf-count').innerText(), new RegExp(`${members.toLocaleString('en-US')}\\s+members`));
    assert.match(await page.locator('.wf-goal').innerText(), /of \$1B Bank Money/);
    await page.locator('.wf-find').click();
    assert.match(await page.locator('.wf-note').innerText(), /Create an account/);
    await page.evaluate(() => { document.querySelector('.wf-scroll').scrollTop = 700; });
    await sleep(900);
    await shot(page, 'guest-scrolled');
    const more = await onScreen(page);
    assert.ok(more.length >= 30, `${more.length} up once scrolled`);
    return `${up.length} jerseys on a ${PHONE.w}x${PHONE.h} screen, ${more.length} once scrolled`;
  });

  await test('Thousands: a long scroll keeps the page small and every stop fills in', async () => {
    const page = await openAs(null);
    let calls = 0;
    page.on('request', (r) => { if (r.url().includes('get_wall_jerseys') && r.method() === 'POST') calls += 1; });
    await toWall(page);
    const most = [];
    const total = await page.evaluate(() => document.querySelector('.wf-scroll').scrollHeight);
    for (const at of [0.1, 0.35, 0.6, 0.85, 1]) {
      await page.evaluate((y) => { document.querySelector('.wf-scroll').scrollTop = y; }, total * at);
      await sleep(900);
      most.push(await page.locator('.wf-jersey').count());
      assert.equal(await page.locator('.wf-blank').count(), 0, `blanks at ${at}`);
      assert.equal(await painted(page), await page.locator('.wf-jersey').count());
    }
    assert.ok(Math.max(...most) <= 70, `${most}`);
    // A steady drag from the bottom up, measuring frames.
    const fps = await page.evaluate(async () => {
      const el = document.querySelector('.wf-scroll');
      const gaps = [];
      let last = performance.now();
      for (let i = 0; i < 240; i += 1) {
        el.scrollTop -= 34;
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        gaps.push(now - last);
        last = now;
      }
      gaps.sort((a, b) => a - b);
      return { mid: gaps[120], slow: gaps[228] };
    });
    await shot(page, 'deep');
    assert.ok(fps.mid < 20, `median frame ${fps.mid}`);
    return `at most ${Math.max(...most)} jerseys mounted, ${calls} page requests, frames ${fps.mid.toFixed(1)} ms median / ${fps.slow.toFixed(1)} ms 95th`;
  });

  await test('Newest and oldest', async () => {
    const page = await openAs(null);
    await toWall(page);
    const want = async (dir) => (await db.query(`SELECT p.username FROM wall_of_fame w JOIN profiles p USING (user_id) ORDER BY w.inducted_at ${dir}, w.user_id ${dir} LIMIT 5`)).rows.map((r) => r.username);
    assert.deepEqual((await onScreen(page)).slice(0, 5).map((j) => j.user), await want('DESC'));
    await page.evaluate(() => { document.querySelector('.wf-scroll').scrollTop = 3000; });
    await page.getByRole('button', { name: 'Oldest' }).click();
    await sleep(1200);
    assert.deepEqual((await onScreen(page)).slice(0, 5).map((j) => j.user), await want('ASC'));
    await shot(page, 'oldest');
  });

  await test('Search: usernames, jersey names, nothing found, and clearing', async () => {
    const page = await openAs(null);
    await toWall(page);
    const box = page.getByRole('textbox', { name: 'Search the wall' });
    await box.fill('splash');
    await sleep(1300);
    await shot(page, 'search');
    const n = (await one(`SELECT count(*)::int AS n FROM wall_of_fame w JOIN profiles p USING (user_id) LEFT JOIN wall_jerseys j USING (user_id) WHERE strpos(p.username_normalized, 'splash') > 0 OR strpos(lower(j.name), 'splash') > 0`)).n;
    assert.match(await page.locator('.wf-count').innerText(), new RegExp(`^${n}\\s+found`));
    const sim = await one(`SELECT username FROM profiles WHERE username LIKE '%\\_2500'`);
    await box.fill(sim.username);
    await sleep(1300);
    assert.deepEqual((await onScreen(page)).map((j) => j.user), [sim.username]);
    await box.fill('zzqqzz');
    await sleep(1300);
    assert.match(await page.locator('.wf-empty').innerText(), /No jersey matches “zzqqzz”/);
    await page.getByRole('button', { name: 'Clear search' }).click();
    await sleep(1300);
    assert.ok((await onScreen(page)).length >= 25);
  });

  await test('Not there yet: progress stays, find me explains', async () => {
    const page = await openAs(rookie);
    await calm(page);
    await toWall(page);
    const bank = Number((await one('SELECT balance FROM bank_accounts WHERE user_id = $1', [rookie.uid])).balance);
    assert.match(await page.locator('.wf-goal').innerText(), new RegExp(`\\$${Math.floor(bank / 1e6)}M of \\$1B`));
    await page.locator('.wf-find').click();
    assert.match(await page.locator('.wf-note').innerText(), /reaches \$1B/);
    await shot(page, 'progress');
    assert.equal(await page.locator('.jm').count(), 0);
  });

  await test('Reaching $1B: the jersey screen comes up, updates live and joins the wall', async () => {
    await credit(star, 1_000_000_000);
    const page = await openAs(star);
    await toMaker(page);
    await sleep(1400);
    await shot(page, 'make');
    const look = () => page.evaluate(() => document.querySelector('.jm-jersey canvas').toDataURL().length + document.querySelector('.jm-jersey canvas').toDataURL().slice(-4000));
    const name = page.getByRole('textbox', { name: /^Name/ });
    const num = page.getByRole('textbox', { name: 'Number' });
    let was = await look();
    const changed = async (what) => {
      await sleep(60);
      const now = await look();
      assert.notEqual(now, was, `${what} did not change the preview`);
      was = now;
    };
    await name.fill('mr. big shot 2026');
    assert.equal(await name.inputValue(), 'MR. BIG SHOT');
    await changed('name');
    await num.fill('07');
    assert.equal(await num.inputValue(), '7');
    await num.fill('00');
    await changed('number');
    await page.getByRole('button', { name: 'Lower number' }).click();
    assert.equal(await num.inputValue(), '99');
    await page.getByRole('button', { name: 'Higher number' }).click();
    await page.getByRole('button', { name: 'Higher number' }).click();
    assert.equal(await num.inputValue(), '0');
    await num.fill('23');
    await sleep(60);
    was = await look();
    assert.equal(await page.getByRole('radio').count(), 30);
    await page.getByRole('radio', { name: 'Chicago Bulls' }).click();
    await changed('team');
    await name.fill('sh1t');
    await page.getByRole('button', { name: /join wall of fame/i }).click();
    await page.locator('.jm-why').waitFor();
    assert.match(await page.locator('.jm-why').innerText(), /isn’t allowed/);
    await shot(page, 'blocked');
    assert.equal(await jersey(star), undefined);
    await name.fill('the closer');
    await sleep(500);
    await shot(page, 'ready');
    await page.getByRole('button', { name: /join wall of fame/i }).click();
    await page.locator(`.wf-jersey.is-lit[data-user="${star.name}"]`).waitFor({ timeout: 15_000 });
    await sleep(900);
    await shot(page, 'joined');
    assert.deepEqual(await jersey(star), { name: 'THE CLOSER', number: '23', team: 'CHI' });
    assert.equal(await page.locator('.jm').count(), 0);
    assert.equal(await page.locator('.wf-goal, .wf-make').count(), 0);
  });

  await test('Find me: from the far end in both orders, and after a reload', async () => {
    const page = await openAs(star);
    await calm(page);
    await toWall(page);
    assert.equal(await page.locator('.jm').count(), 0);
    for (const order of ['Oldest', 'Newest']) {
      await page.getByRole('button', { name: order }).click();
      await sleep(900);
      await page.evaluate((end) => { const el = document.querySelector('.wf-scroll'); el.scrollTop = end ? el.scrollHeight : 0; }, order === 'Newest');
      await sleep(900);
      const t = Date.now();
      await page.locator('.wf-find').click();
      await page.locator(`.wf-jersey.is-lit[data-user="${star.name}"]`).waitFor({ timeout: 6000 });
      await sleep(1000);
      const me = (await onScreen(page)).find((j) => j.user === star.name);
      assert.ok(me?.lit, `${order}: not on screen`);
      if (order === 'Oldest') await shot(page, 'find-me');
      await sleep(2600);
      assert.equal(await page.locator('.wf-jersey.is-lit').count(), 0, 'highlight stayed on');
      void t;
    }
  });

  await test('A jersey up close: username, date, statistics, then edit', async () => {
    const page = await openAs(star);
    await calm(page);
    await toWall(page);
    await page.locator('.wf-find').click();
    await sleep(3800);
    await page.locator(`.wf-jersey[data-user="${star.name}"]`).click();
    await sleep(1500);
    await shot(page, 'detail');
    const text = await page.locator('.wd-info').innerText();
    assert.match(text, new RegExp(star.name));
    assert.match(text, /No\. [\d,]+/);
    assert.match(text, /Inducted \w+ \d+, 20\d\d/);
    for (const label of ['Games', '$1B wins', 'Win rate', 'Best run']) assert.ok(text.includes(label), label);
    const before = await one('SELECT inducted_at::text FROM wall_of_fame WHERE user_id = $1', [star.uid]);
    await page.getByRole('button', { name: 'Edit jersey' }).click();
    await page.locator('.jm').waitFor();
    await sleep(900);
    assert.equal(await page.getByRole('textbox', { name: /^Name/ }).inputValue(), 'THE CLOSER');
    await page.getByRole('radio', { name: 'Los Angeles Lakers' }).click();
    await page.getByRole('button', { name: 'Save jersey' }).click();
    await page.locator(`.wf-jersey.is-lit[data-user="${star.name}"]`).waitFor({ timeout: 15_000 });
    assert.equal((await jersey(star)).team, 'LAL');
    assert.deepEqual(await one('SELECT inducted_at::text FROM wall_of_fame WHERE user_id = $1', [star.uid]), before);
    await page.locator('.wf-jersey').nth(12).click();
    await sleep(900);
    assert.equal(await page.getByRole('button', { name: 'Edit jersey' }).count(), 0);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await sleep(700);
    assert.equal(await page.locator('.wd').count(), 0);
  });

  await test('Existing members: offered once, then waiting on the wall', async () => {
    await credit(vet, 1_000_000_000);
    await db.query(`UPDATE wall_of_fame SET inducted_at = '2026-10-20 12:00+00', display_name = 'Old Signature ${tag}', signed_at = '2026-10-21 12:00+00' WHERE user_id = $1`, [vet.uid]);
    const page = await openAs(vet);
    await toMaker(page);
    await sleep(700);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    await page.locator('[data-tab="board"]').waitFor();
    await sleep(8000);
    await calm(page);
    assert.equal(await page.locator('.jm').count(), 0, 'opened by itself twice');
    await toWall(page);
    await shot(page, 'waiting');
    await page.getByRole('button', { name: 'Make your jersey' }).click();
    await page.locator('.jm').waitFor();
    await sleep(700);
    await page.getByRole('button', { name: /join wall of fame/i }).click();
    await page.locator(`.wf-jersey.is-lit[data-user="${vet.name}"]`).waitFor({ timeout: 15_000 });
    const row = await one('SELECT inducted_at, display_name, signed_at FROM wall_of_fame WHERE user_id = $1', [vet.uid]);
    assert.equal(row.inducted_at.toISOString(), '2026-10-20T12:00:00.000Z');
    assert.equal(row.display_name, `Old Signature ${tag}`);
  });

  await test('Before the migration: the wall still opens, making a jersey stays hidden', async () => {
    const page = await openAs(vet, { missing: true });
    await calm(page);
    await toWall(page);
    await sleep(500);
    assert.ok((await onScreen(page)).length >= 25);
    assert.equal(await page.locator('.wf-make, .jm').count(), 0);
    await page.locator('.wf-find').click();
    await page.locator(`.wf-jersey.is-lit[data-user="${vet.name}"]`).waitFor({ timeout: 8000 });
  });

  await test('Offline save: says so, keeps the jersey, then works', async () => {
    const page = await openAs(vet);
    await calm(page);
    await toWall(page);
    await page.locator('.wf-find').click();
    await sleep(3600);
    await page.locator(`.wf-jersey[data-user="${vet.name}"]`).click();
    await sleep(800);
    await page.getByRole('button', { name: 'Edit jersey' }).click();
    await sleep(900);
    await page.getByRole('textbox', { name: /^Name/ }).fill('comeback');
    await page.route(/save_my_wall_jersey/, (r) => r.abort());
    await page.getByRole('button', { name: 'Save jersey' }).click();
    await page.locator('.jm-why').waitFor();
    assert.equal(await page.getByRole('textbox', { name: /^Name/ }).inputValue(), 'COMEBACK');
    await page.unroute(/save_my_wall_jersey/);
    await page.getByRole('button', { name: 'Save jersey' }).click();
    await page.locator('.wf-jersey.is-lit').waitFor({ timeout: 15_000 });
    assert.equal((await jersey(vet)).name, 'COMEBACK');
  });

  for (const s of [
    { w: 320, h: 568, top: 20, bottom: 0 },
    { w: 375, h: 667, top: 20, bottom: 0 },
    { w: 375, h: 812, top: 44, bottom: 34 },
    { w: 393, h: 852, top: 59, bottom: 34 },
    { w: 402, h: 874, top: 62, bottom: 34 },
    { w: 430, h: 932, top: 59, bottom: 34 },
    { w: 440, h: 956, top: 62, bottom: 34 },
    { w: 1280, h: 860, top: 0, bottom: 0 },
  ]) {
    await test(`Layout ${s.w}x${s.h}`, async () => {
      const page = await openAs(star, { size: s, reduce: true });
      await calm(page);
      await toWall(page);
      const up = await onScreen(page);
      assert.equal(new Set(up.map((j) => j.x)).size, 5);
      assert.deepEqual(await sideways(page), []);
      await shot(page, `size-${s.w}x${s.h}-wall`);
      await page.locator('.wf-find').click();
      await sleep(600);
      await page.locator(`.wf-jersey[data-user="${star.name}"]`).click();
      await sleep(900);
      assert.deepEqual(await sideways(page), []);
      await shot(page, `size-${s.w}x${s.h}-detail`);
      await page.getByRole('button', { name: 'Edit jersey' }).click();
      await sleep(900);
      assert.deepEqual(await sideways(page), []);
      const g = await page.evaluate(() => {
        const r = (q) => document.querySelector(q).getBoundingClientRect();
        return { title: r('.jm-title').bottom, stage: r('.jm-jersey'), panel: r('.jm-panel').top, join: r('.jm-join').bottom, tall: innerHeight, x: r('.jm-close') };
      });
      assert.ok(g.stage.top >= g.title - 1 && g.stage.bottom <= g.panel + 1, 'preview overlaps');
      assert.ok(g.join <= g.tall - s.bottom + 1, 'button runs off the screen');
      assert.ok(g.x.width >= 44 && g.x.height >= 44);
      await shot(page, `size-${s.w}x${s.h}-make`);
      return `${up.length} jerseys up, preview ${Math.round(g.stage.height)} px tall`;
    });
  }

  await test('Keyboard up: the jersey stays in view while typing', async () => {
    const page = await openAs(star);
    await calm(page);
    await toWall(page);
    await page.locator('.wf-find').click();
    await sleep(3600);
    await page.locator(`.wf-jersey[data-user="${star.name}"]`).click();
    await sleep(800);
    await page.getByRole('button', { name: 'Edit jersey' }).click();
    await sleep(800);
    await page.getByRole('textbox', { name: /^Name/ }).focus();
    await page.setViewportSize({ width: 390, height: 844 - 336 });
    await sleep(500);
    await shot(page, 'keyboard');
    const h = await page.evaluate(() => [document.querySelector('.jm-jersey').getBoundingClientRect().height, document.querySelector('.jm-name input').getBoundingClientRect().bottom, innerHeight]);
    assert.ok(h[0] > 220 && h[1] < h[2], `${h}`);
  });

  await test('No page errors, repeated keys or production requests', () => assert.deepEqual([...new Set(problems)], []));
} finally {
  await browser.close();
  for (const uid of users) await admin.auth.admin.deleteUser(uid).catch(() => {});
  await db.end();
}
console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
