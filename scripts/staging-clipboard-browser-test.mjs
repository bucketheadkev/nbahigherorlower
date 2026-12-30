#!/usr/bin/env node
/**
 * Staging-only browser check of the Coach's Clipboard and the Modes sheet: every daily state, the
 * open and close animations, and the layout on every iPhone size.
 *
 *   node scripts/dev-staging.mjs                  (leave running, http://127.0.0.1:3002)
 *   node scripts/staging-clipboard-browser-test.mjs [--only=words] [--out=folder] [--look]
 *
 * One throwaway account, removed at the end. The daily numbers are answered by this script, so no
 * reward is ever really claimed.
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
const OUT = arg('out') ?? path.join(ROOT, 'tmp-clip-shots');
const only = arg('only');
const look = process.argv.includes('--look');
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
const problems = [];
const users = [];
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
    for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: path.join(OUT, 'fail.png') }).catch(() => {});
  }
  for (const c of browser.contexts()) await c.close();
}

async function makeUser(name) {
  const email = `clip-ui-${randomUUID()}@example.com`;
  const password = `T${randomUUID()}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  users.push(uid);
  await db.query('INSERT INTO public.profiles (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username', [uid, name]);
  const client = createClient(url, env.STAGING_SUPABASE_ANON_KEY, options);
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { uid, session: signed.data.session };
}

/* ---------- The day, as the server would describe it ---------- */

const COINS = [25, 50, 75, 100, 150, 300, 500];
const XP = [10, 12, 15, 18, 22, 28, 50];
const soon = () => new Date(Date.now() + 8.4 * 3600_000).toISOString();
const daily = ({ streak = 3, claimable = true, plays = [0, 0, 0], claimed = false, trivia = 'unissued' } = {}) => ({
  utc_today: '2026-12-29', server_now: new Date().toISOString(), resets_at: soon(), streak_day: streak,
  login: { claimable, next_day: claimable ? streak + 1 : Math.min(7, streak + 1), coins: COINS[streak] ?? 25, xp: XP[streak] ?? 10, rewards_coins: COINS, rewards_xp: XP, login_total: streak },
  challenges: [['classic', 1, 75, 40], ['trivia_clear', 1, 100, 60], ['trivia_correct', 5, 75, 40]].map(([kind, goal, coins, xp], i) => ({ kind, goal, progress: plays[i], claimed, coins, xp })),
  daily_trivia: { status: trivia, coins: 50, xp: 25, seconds: 30 },
});
const shotDay = ({ streak = 4, result = null, free = true, retries = 2, prize = 5_000_000 } = {}) => ({
  ok: true, pacific_day: '2026-12-29', server_now: new Date().toISOString(), resets_at: soon(), participation_streak: streak, display_streak: streak,
  next_prize: prize, prize_ladder: [1, 2, 3, 4, 5, 6, 7].map((n) => n * 1_000_000), free_attempt_remaining: free, second_chance_remaining: retries, second_chance_coins: 100,
  ad_second_chance_available: false, made_today: result === 'make', last_result: result, last_prize_awarded: result === 'make' ? prize : 0, difficulty: {}, open_session: null,
});
const question = {
  question_date: '2026-12-29', category: 'Finals', prompt: 'Which player won Finals MVP in his first season with a new team after being traded in the summer of 2018?',
  choices: ['Kawhi Leonard', 'Giannis Antetokounmpo', 'Shai Gilgeous-Alexander', 'Karl-Anthony Towns'], status: 'open', seconds_left: 30, choice_index: null, correct_index: null, coins: 50, xp: 25,
};
const STATES = {
  fresh: { day: daily({ streak: 0 }), shot: shotDay({ streak: 0, prize: 1_000_000 }) },
  midway: { day: daily({ claimable: false, streak: 4, plays: [1, 0, 3] }), shot: shotDay({ result: 'miss', free: false }) },
  ready: { day: daily({ streak: 6, plays: [1, 1, 5] }), shot: shotDay({ streak: 11, prize: 12_000_000 }) },
  done: { day: daily({ claimable: false, streak: 7, plays: [1, 1, 5], claimed: true, trivia: 'correct' }), shot: shotDay({ result: 'make', free: false, retries: 0, streak: 12, prize: 12_000_000 }) },
  spent: { day: daily({ claimable: false, streak: 5, plays: [1, 1, 4], trivia: 'incorrect' }), shot: shotDay({ result: 'miss', free: false, retries: 0 }) },
};

const PHONE = { w: 390, h: 844, top: 47, bottom: 34 };
async function openHome(user, { size = PHONE, state = STATES.fresh, reduce = false, fail = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: size.w, height: size.h }, deviceScaleFactor: 2, isMobile: size.w < 700, hasTouch: size.w < 700, reducedMotion: reduce ? 'reduce' : 'no-preference',
  });
  await context.addInitScript(([key, session]) => { if (session) localStorage.setItem(key, JSON.stringify(session)); }, [`sb-${STG}-auth-token`, user?.session ?? null]);
  const live = { day: structuredClone(state.day), shot: structuredClone(state.shot), calls: [] };
  const answers = {
    daily_engagement_state: () => (fail ? null : live.day),
    halfcourt_state: () => live.shot,
    daily_claim_login: () => {
      const day = live.day.login.next_day;
      live.day = { ...live.day, streak_day: day, login: { ...live.day.login, claimable: false } };
      return { ok: true, coins: COINS[day - 1], xp_granted: 0, day, state: live.day };
    },
    daily_claim_challenge: (body) => {
      live.day = { ...live.day, challenges: live.day.challenges.map((c) => (c.kind === body.p_kind ? { ...c, claimed: true } : c)) };
      return { ok: true, coins: 75, xp_granted: 0, state: live.day };
    },
    daily_trivia_issue: () => {
      const status = live.day.daily_trivia.status;
      if (status === 'unissued' || status === 'open') { live.day.daily_trivia.status = 'open'; return question; }
      return { ...question, status, seconds_left: 0, choice_index: status === 'correct' ? 0 : 2, correct_index: 0 };
    },
    daily_trivia_answer: (body) => {
      const correct = body.p_choice_index === 0;
      live.day.daily_trivia.status = correct ? 'correct' : 'incorrect';
      return { ok: true, correct, status: live.day.daily_trivia.status, correct_index: 0, coins: correct ? 50 : 0, xp_granted: 0 };
    },
  };
  await context.route(/\/rest\/v1\/rpc\/(daily_|halfcourt_state)/, async (route) => {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const name = request.url().split('/').pop().split('?')[0];
    live.calls.push(name);
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(answers[name]?.(request.postDataJSON() ?? {}) ?? null) });
  });
  const page = await context.newPage();
  if (size.top || size.bottom) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: size.top, bottom: size.bottom } }).catch(() => {});
  }
  page.on('request', (r) => { if (r.url().includes(PROD)) problems.push(`production request: ${r.url()}`); });
  page.on('pageerror', (e) => { if (e.message !== 'Unexpected end of JSON input') problems.push(`page error: ${e.message}`); });
  page.on('console', (m) => { if (m.type() === 'error' && /React|hydrat|Maximum update|GSAP|same key/i.test(m.text())) problems.push(m.text().slice(0, 300)); });
  const prompt = page.locator('.account-progress-prompt');
  await page.addLocatorHandler(prompt, () => prompt.locator('button').last().click());
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-tab="board"]').waitFor({ timeout: 120_000 });
  const guest = page.getByRole('button', { name: /continue as guest/i });
  await sleep(2400);
  if (await guest.isVisible().catch(() => false)) await guest.click();
  await sleep(1800);
  for (let k = 0, quiet = 0; k < 40 && quiet < 3; k += 1) {
    const busy = (await page.locator('.prr__tap, .stg, .prog-host').count()) > 0;
    quiet = busy ? 0 : quiet + 1;
    if (busy) await page.mouse.click(size.w / 2, size.h / 2);
    await sleep(400);
  }
  return { page, live };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
const openClipboard = async (page) => {
  await page.locator('.home-tile--daily').click();
  await page.locator('.cc-sheet').waitFor({ timeout: 15_000 });
  await sleep(1300);
};
const SIZES = [[320, 568, 20, 0], [375, 667, 20, 0], [375, 812, 44, 34], [390, 844, 47, 34], [393, 852, 59, 34], [402, 874, 62, 34], [430, 932, 59, 34], [440, 956, 62, 34], [1280, 860, 0, 0]].map(([w, h, top, bottom]) => ({ w, h, top, bottom }));
/** Runs `act` and records where `sel` is on every frame until it is gone or `ms` has passed. */
const film = async (page, sel, ms, act) => {
  await page.evaluate(([s, max]) => {
    const t0 = performance.now();
    window.__film = [];
    const tick = () => {
      const el = document.querySelector(s);
      window.__film.push({ t: Math.round(performance.now() - t0), y: el ? Math.round(el.getBoundingClientRect().top) : null });
      if (performance.now() - t0 < max) requestAnimationFrame(tick);
    };
    tick();
  }, [sel, ms]);
  await act();
  await sleep(ms + 150);
  return page.evaluate(() => window.__film);
};
/** Everything that is drawn stays inside the paper and off its neighbours. */
const layout = (page) => page.evaluate(() => {
  const bad = [];
  const paper = document.querySelector('.cc-paper');
  const p = paper.getBoundingClientRect();
  const parts = [...document.querySelectorAll('.cc-head, .cc-shot, .cc-paper .cc-sec')].map((el) => [el.className, el.getBoundingClientRect()]).filter(([, r]) => r.height > 0);
  parts.forEach(([name, r], i) => {
    if (r.left < p.left - 1 || r.right > p.right + 1) bad.push(`${name} leaves the paper`);
    const next = parts[i + 1];
    if (next && next[1].top - r.bottom < 8) bad.push(`${name} is ${Math.round(next[1].top - r.bottom)}px from ${next[0]}`);
  });
  if (document.querySelector('.cc-board').getBoundingClientRect().bottom > innerHeight) bad.push('board leaves the screen');
  if (paper.scrollWidth > paper.clientWidth + 1) bad.push('paper scrolls sideways');
  for (const row of document.querySelectorAll('.cc-sec__row, .cc-head, .cc-qotd__row, .cc-shot__foot, .cc-shot__top, .cc-play')) {
    const kids = [...row.children].map((k) => k.getBoundingClientRect());
    for (let i = 1; i < kids.length; i += 1) if (kids[i].left < kids[i - 1].right - 1) bad.push(`${row.className}: items overlap`);
    if (kids.length && kids.at(-1).right > row.getBoundingClientRect().right + 9) bad.push(`${row.className}: too wide`);
  }
  for (const el of document.querySelectorAll('.cc-sheet *')) {
    const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (text && parseFloat(getComputedStyle(el).fontSize) < 14) bad.push(`${el.className}: small text`);
  }
  return { bad, scroll: paper.scrollHeight - paper.clientHeight, board: Math.round((document.querySelector('.cc-board').getBoundingClientRect().height / innerHeight) * 100) };
});

try {
  const user = await makeUser(`Coach_${randomUUID().slice(0, 4)}`);

  if (look) {
    for (const name of Object.keys(STATES)) {
      await test(`look ${name}`, async () => {
        const { page } = await openHome(user, { state: STATES[name] });
        await openClipboard(page);
        await shot(page, `look-${name}`);
      });
    }
  } else {
    for (const size of SIZES) {
      await test(`size ${size.w}x${size.h}`, async () => {
        const notes = [];
        const { page } = await openHome(user, { size, state: STATES.ready });
        await openClipboard(page);
        const { bad, scroll, board } = await layout(page);
        await shot(page, `size-${size.w}x${size.h}`);
        assert.deepEqual(bad, []);
        if (size.h >= 812) assert.ok(scroll <= 1, `has to scroll ${scroll}px`);
        notes.push(`board ${board}% of the height`, scroll > 1 ? `scrolls ${scroll}px` : 'fits');
        await page.locator('.cc-qotd .cc-btn').click();
        await page.locator('.cc-qotd.is-focus').waitFor();
        await sleep(700);
        await shot(page, `question-${size.w}x${size.h}`);
        const q = await layout(page);
        assert.deepEqual(q.bad, []);
        assert.ok(q.scroll <= 1, `question scrolls ${q.scroll}px`);
        return notes.join(', ');
      });
    }

    await test('clipboard swings up and drops away', async () => {
      const { page } = await openHome(user);
      const rise = (await film(page, '.cc-board', 1000, () => page.locator('.home-tile--daily').click())).filter((f) => f.y != null);
      assert.ok(rise[0].y > 500, `starts at ${rise[0].y}`);
      const rest = rise.at(-1).y;
      assert.ok(new Set(rise.map((f) => f.y)).size > 10, 'moves smoothly');
      const ways = [['X', () => page.locator('.cc-head__close').click()], ['outside', () => page.mouse.click(4, 20)], ['Escape', () => page.keyboard.press('Escape')]];
      for (const [name, act] of ways) {
        if (!(await page.locator('.cc-sheet').count())) await openClipboard(page);
        const fall = await film(page, '.cc-board', 900, act);
        const seen = fall.filter((f) => f.y != null);
        assert.ok(seen.at(-1).y > 600, `${name}: last seen at ${seen.at(-1).y}`);
        assert.ok(new Set(seen.map((f) => f.y)).size > 8, `${name}: jumps`);
        assert.equal(fall.at(-1).y, null, `${name}: still there`);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.hubDock), 'visible', `${name}: dock`);
      }
      return `rests at ${rest}px`;
    });

    await test('clipboard motion pictures', async () => {
      const { page } = await openHome(user, { state: STATES.midway });
      const freeze = (ms) => page.evaluate((t) => document.getAnimations().forEach((a) => { if (a.effect?.target?.closest?.('.cc-sheet, .rh3-sheet')) { a.pause(); a.currentTime = t; } }), ms);
      await page.locator('.home-tile--daily').click();
      await page.locator('.cc-sheet').waitFor();
      for (const ms of [90, 200, 330, 620]) { await freeze(ms); await shot(page, `in-${ms}`); }
    });

    await test('Modes slides down', async () => {
      const { page } = await openHome(user);
      const ways = [['X', () => page.locator('.rh3-sheet__close').click()], ['outside', () => page.mouse.click(195, 60)], ['Escape', () => page.keyboard.press('Escape')]];
      for (const [name, act] of ways) {
        await page.getByRole('button', { name: /modes/i }).first().click();
        await page.locator('.rh3-sheet__panel').waitFor();
        await sleep(700);
        const fall = await film(page, '.rh3-sheet__panel', 800, act);
        const seen = fall.filter((f) => f.y != null);
        assert.ok(seen.at(-1).y > 760, `${name}: last seen at ${seen.at(-1).y}`);
        assert.ok(new Set(seen.map((f) => f.y)).size > 7, `${name}: jumps`);
        assert.equal(fall.at(-1).y, null, `${name}: still there`);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.hubDock), 'visible', `${name}: dock`);
      }
      await page.getByRole('button', { name: /modes/i }).first().click();
      await sleep(600);
      await page.locator('.rh3-mode--trivia').click();
      await sleep(900);
      assert.equal(await page.locator('.rh3-sheet').count(), 0);
    });

    await test('Modes lists the playable modes', async () => {
      const { page } = await openHome(user);
      await page.getByRole('button', { name: /modes/i }).first().click();
      await sleep(900);
      await shot(page, 'modes');
      const names = await page.locator('.rh3-mode strong').allInnerTexts();
      assert.equal(names.length, 4, names.join(', '));
      assert.ok(!names.some((n) => /vote|beat the pro/i.test(n)), names.join(', '));
      await page.locator('.rh3-mode', { hasText: /^Bounty$/i }).click();
      await page.locator('.cu-title', { hasText: 'Bounty' }).waitFor({ timeout: 15_000 });
      await sleep(600);
      await page.locator('[data-tab="players"]').click();
      await page.locator('.ph .cv').waitFor({ timeout: 15_000 });
      return names.join(', ');
    });

    await test('opening again while it leaves', async () => {
      const { page } = await openHome(user);
      await openClipboard(page);
      await page.locator('.cc-head__close').click();
      await sleep(120);
      await page.evaluate(() => document.querySelector('.home-tile--daily').click());
      await sleep(1000);
      assert.equal(await page.locator('.cc-sheet:not([data-closing])').count(), 1);
    });

    await test('claims', async () => {
      const { page, live } = await openHome(user, { state: STATES.ready });
      await openClipboard(page);
      await page.getByRole('button', { name: 'Claim 500 coins' }).click();
      await page.locator('.cc-toast').waitFor();
      await shot(page, 'claimed-toast');
      assert.equal(await page.locator('.cc-day.is-done').count(), 7);
      await page.getByRole('button', { name: 'Claim 250 coins' }).click();
      await page.waitForFunction(() => document.querySelectorAll('.cc-claimed').length === 2, null, { timeout: 8000 });
      const count = (n) => live.calls.filter((c) => c === n).length;
      assert.equal(count('daily_claim_login'), 1);
      return `${count('daily_claim_challenge')} play claims`;
    });

    await test('question', async () => {
      for (const [choice, words] of [[0, 'Nailed it'], [2, 'It was Kawhi Leonard']]) {
        const { page } = await openHome(user);
        await openClipboard(page);
        await page.locator('.cc-qotd .cc-btn').click();
        await sleep(600);
        await page.locator('.cc-ans').nth(choice).click();
        await page.locator('.cc-qotd__verdict').waitFor();
        await sleep(300);
        await shot(page, `answer-${choice}`);
        await page.locator('.cc-qotd__result', { hasText: words }).waitFor({ timeout: 6000 });
        await page.context().close();
      }
    });

    await test('Daily Shot button opens the shot', async () => {
      const { page } = await openHome(user);
      await openClipboard(page);
      const box = await page.locator('.cc-shot__card').boundingBox();
      await page.locator('.cc-shot__card').click();
      await page.locator('.hc-shot').waitFor({ timeout: 10_000 });
      return `${Math.round(box.width)}x${Math.round(box.height)}`;
    });

    await test('a play starts its mode', async () => {
      const { page } = await openHome(user);
      await openClipboard(page);
      await page.locator('.cc-play', { hasText: 'Trivia win' }).click();
      await sleep(1500);
      assert.equal(await page.locator('.cc-sheet').count(), 0);
      assert.equal(await page.locator('.home-tile--daily').count(), 0, 'left Home');
    });

    await test('guest', async () => {
      const { page } = await openHome(null);
      const ask = page.locator('.account-progress-prompt__guest');
      if (await ask.waitFor({ timeout: 8000 }).then(() => true, () => false)) await ask.click();
      await sleep(600);
      await openClipboard(page);
      await shot(page, 'guest');
      assert.deepEqual((await layout(page)).bad, []);
      await page.locator('.cc-shot__card').click();
      await sleep(900);
      assert.equal(await page.locator('.cc-sheet').count(), 0);
      await shot(page, 'guest-sign-in');
    });

    await test('reduced motion', async () => {
      const { page } = await openHome(user, { reduce: true });
      await page.evaluate(() => document.documentElement.removeAttribute('data-full-motion'));
      await page.locator('.home-tile--daily').click();
      await page.locator('.cc-sheet').waitFor();
      assert.equal(await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.cc-sheet')).length), 0);
      await page.locator('.cc-head__close').click();
      await sleep(600);
      assert.equal(await page.locator('.cc-sheet').count(), 0);
    });

    await test('server unreachable', async () => {
      const { page } = await openHome(user, { fail: true });
      await openClipboard(page);
      await shot(page, 'unreachable');
      assert.match(await page.locator('.cc-gate').innerText(), /Couldn’t load/);
    });
  }
} finally {
  for (const uid of users) await admin.auth.admin.deleteUser(uid).catch(() => {});
  await browser.close();
  await db.end();
}
if (problems.length) console.log([...new Set(problems)].join('\n'));
console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
