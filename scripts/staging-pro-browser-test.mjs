#!/usr/bin/env node
/**
 * Staging-only browser walk through the dock, Home, 1B RUN PRO, Player Hub, Bounty and run submissions
 * as a guest, a nonmember, a developer member and a challenger.
 *
 *   node scripts/dev-staging.mjs                 (leave running, http://127.0.0.1:3002)
 *   node scripts/staging-pro-browser-test.mjs [--desktop | --small] [--extras] [--out=folder]
 *
 * --extras runs the shorter second walk: a 10x vote, replacing and withdrawing a submission, and a
 * $1B Classic run that is submitted from its results.
 *
 * Seeds throwaway accounts with verified runs, uses the app the way a player would, and removes
 * everything afterwards. It replaces any challenge currently live on staging.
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
const desktop = process.argv.includes('--desktop');
const small = process.argv.includes('--small');
const extras = process.argv.includes('--extras');
const guestRun = process.argv.includes('--guest');
const size = desktop ? 'desktop' : small ? 'small' : 'phone';
const OUT = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? path.join(ROOT, 'tmp-pro-shots');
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
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, env.STAGING_SUPABASE_SERVICE_ROLE_KEY, options);
const SLOTS = ['PG', 'SG', 'SF', 'PF', 'C'];
const users = [];
const started = new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const pass = (s) => {
  passed += 1;
  console.log(`PASS ${s}`);
};
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const person = (id) => id.toLowerCase().replace(/^hist_[^_]+_[^_]+_/, '');

async function makeUser(tag) {
  const email = `pro-ui-${randomUUID()}@example.com`;
  const password = `T${randomUUID()}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  users.push(uid);
  const name = `${tag}${uid.slice(0, 4)}`;
  await db.query('INSERT INTO public.profiles (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username', [uid, name]);
  const client = createClient(url, env.STAGING_SUPABASE_ANON_KEY, options);
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return {
    uid,
    name,
    session: signed.data.session,
    call: async (fn, args) => {
      const { data, error } = await client.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data;
    },
  };
}

async function seats(team, era) {
  return (
    await db.query('SELECT player_id, slot, value::float8 AS value FROM _btp_board_values($1::jsonb) ORDER BY value DESC', [
      JSON.stringify([{ boards: [{ team, era }] }]),
    ])
  ).rows;
}

async function strongBoards() {
  const { rows } = await db.query(`
    SELECT lower(p.team_id) AS team, p.era, p.player_id, s.slot, classic_seat_value(p.player_id, s.slot)::float8 AS value
    FROM franchise_player_pool p CROSS JOIN LATERAL unnest(p.eligible) s(slot) ORDER BY value DESC NULLS LAST LIMIT 900`);
  const used = new Set();
  const boards = new Set();
  return SLOTS.map((slot) => {
    const top = rows.find((r) => r.slot === slot && !used.has(person(r.player_id)) && !boards.has(r.team + r.era));
    used.add(person(top.player_id));
    boards.add(top.team + top.era);
    return top;
  });
}

const aim = async (session, board) => {
  await db.query('UPDATE classic_run_sessions SET spin_team = $2, spin_era = $3 WHERE id = $1', [session, board.team, board.era]);
  await db.query(
    `UPDATE classic_run_actions a SET result = a.result || jsonb_build_object('spin_team', upper($2::text), 'spin_era', $3::text)
     WHERE a.session_id = $1 AND (a.result ->> 'spin_seq')::int = (SELECT spin_seq FROM classic_run_sessions WHERE id = $1)
       AND a.kind IN ('spin', 'reroll_team', 'reroll_era')`,
    [session, board.team, board.era],
  );
};

/** A finished, server-verified Classic run on chosen boards. Round 2 used its free team reroll. */
async function playRun(u, boards, weaken) {
  const session = await u.call('classic_run_begin');
  for (const [i, board] of boards.entries()) {
    await u.call('classic_spin', { p_session: session, p_action_id: `spin_${randomUUID()}` });
    await aim(session, { team: 'det', era: board.era });
    if (i === 1) {
      await u.call('classic_boost_reroll', { p_session: session, p_kind: 'reroll_team', p_action_id: `rr_${randomUUID()}` });
    }
    await aim(session, board);
    const fits = (await seats(board.team, board.era)).filter((v) => v.slot === board.slot);
    await u.call('classic_pick_commit', {
      p_session: session,
      p_player_id: fits[weaken === i ? 1 : 0].player_id,
      p_slot: board.slot,
      p_action_id: `pick_${randomUUID()}`,
    });
  }
  const res = await u.call('classic_run_submit', { p_session: session });
  return { session, value: Number(res.verified_value) };
}

/* ---------- Browser ---------- */

const browser = await chromium.launch({ channel: 'chrome' });
const problems = [];

async function openAs(user) {
  const context = await browser.newContext(
    desktop
      ? { viewport: { width: 1280, height: 860 } }
      : { viewport: small ? { width: 375, height: 667 } : { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  );
  await context.addInitScript(
    ([key, session]) => {
      if (session) localStorage.setItem(key, JSON.stringify(session));
    },
    [`sb-${STG}-auth-token`, user?.session ?? null],
  );
  const page = await context.newPage();
  if (size === 'phone') {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
  }
  page.on('request', (r) => {
    if (r.url().includes(PROD)) problems.push(`production request: ${r.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && /React|hydrat|Maximum update/i.test(m.text())) problems.push(m.text().slice(0, 300));
  });
  // Guests get a sign-up prompt at some point after Home settles: decline it like a player would.
  const prompt = page.locator('.account-progress-prompt');
  await page.addLocatorHandler(prompt, () => prompt.locator('button').last().click({ timeout: 3000 }).catch(() => {}));
  // Seeded runs earn level rewards; claim them when they appear.
  await page.addLocatorHandler(page.locator('.prr__tap'), async () => {
    await page.locator('.prr__tap').first().click({ timeout: 3000 }).catch(() => {});
    await sleep(900);
  });
  // A level-up plays over the results once the deposit lands; tap through it.
  const levelUp = page.locator('.plu').first();
  await page.addLocatorHandler(levelUp, async () => {
    await page.mouse.click(180, 560);
    await sleep(900);
  }, { noWaitAfter: true });
  await home(page);
  return page;
}

async function home(page) {
  // The dev server occasionally serves a half-written chunk while compiling; one reload settles it.
  for (let i = 0; ; i += 1) {
    await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
    try {
      await page.locator('.home-tile').first().waitFor({ timeout: 45_000 });
      break;
    } catch (err) {
      if (i === 2) throw err;
      problems.splice(0, problems.length, ...problems.filter((p) => !/end of JSON input/.test(p)));
    }
  }
  const guest = page.getByRole('button', { name: /continue as guest/i });
  await sleep(2600);
  if (await guest.isVisible().catch(() => false)) await guest.click();
  // The Home intro (logo, READY) plays out before the screen is at rest.
  await sleep(4200);
  for (let i = 0; i < 8 && (await page.locator('.prr__tap').count()); i += 1) {
    await page.locator('.prr__tap').first().click({ timeout: 3000, noWaitAfter: true }).catch(() => {});
    await sleep(1200);
  }
}

const shot = async (page, name) => {
  const file = path.join(OUT, `${size}-${name}.png`);
  await page.screenshot({ path: file });
  console.log(`     ${file}`);
};
const openPro = async (page) => {
  await page.locator('.home-tile--pro').click();
  await page.locator('.pm h1').waitFor();
  await sleep(1300);
};
const closePro = async (page) => {
  await page.locator('.pm .pm-icon').click();
  await page.locator('.pm').waitFor({ state: 'detached' });
};
const pillCoins = async (page) => Number((await page.locator('.pm .coin-bal').getAttribute('aria-label')).replace(/\D/g, ''));
const dev = async (page, action) => {
  const box = page.locator('.pm-dev');
  if (!(await box.evaluate((el) => el.open))) await box.locator('summary').click();
  await box.locator(`[data-dev="${action}"]`).click();
  await box.locator('[role="status"]', { hasText: 'done' }).waitFor({ timeout: 15_000 });
};

/** Spins, takes the free reroll when offered, and seats the best player for each round. */
async function draft(page, boards, { onRound } = {}) {
  for (const [i, board] of boards.entries()) {
    await page.locator('button.cj__spin:not(.is-off)').click({ timeout: 20_000 });
    await page.locator('.ap-row').first().waitFor({ timeout: 15_000 });
    await sleep(500);
    await onRound?.(i, 'landed');
    const reroll = page.locator('.ap-reroll--team:not([disabled])');
    if (i === 1) {
      await reroll.click();
      await page.locator('.ap-row').first().waitFor({ state: 'detached' });
      await page.locator('.ap-row').first().waitFor({ timeout: 15_000 });
      await sleep(500);
      assert.equal(await reroll.count(), 0, 'the free reroll is used once');
    } else {
      assert.equal(await page.locator('.ap-reroll:not([disabled])').count(), 0, 'no reroll the original run did not take');
    }
    const best = (await seats(board.team, board.era)).find((s) => s.slot === board.slot);
    await page.locator(`[data-draft-player-id="${best.player_id}"]`).click();
    await sleep(350);
    await onRound?.(i, 'selected');
    await page.locator(`[data-draft-slot="${board.slot}"]`).first().click();
    await sleep(1500);
  }
}

const tab = async (page, id, ready) => {
  if (id === 'cups') {
    // Bounty opens from Home, not the dock.
    await page.locator('[data-tab="home"]').click();
    await page.locator('.home-tile--bounty').click();
  } else await page.locator('[data-tab="' + id + '"]').click();
  if (ready) await page.locator(ready).first().waitFor({ timeout: 40_000 });
  await sleep(1300);
};
const fits = (page, sel) => page.locator(sel).evaluate((el) => el.scrollHeight - el.clientHeight);
const pending = async (uid) => (await db.query("SELECT session_id FROM btp_submissions WHERE user_id = $1 AND status = 'pending'", [uid])).rows;

async function extraWalk() {
  const member = await makeUser('Marcus');
  await db.query("INSERT INTO staff_roles (user_id, role) VALUES ($1, 'developer')", [member.uid]);
  await member.call('pro_dev_action', { p_action: 'activate' });
  const boards = await strongBoards();
  const [first, second] = [await playRun(member, boards, 0), await playRun(member, boards, 1)];
  const page = await openAs(member);

  await page.evaluate(() => window.dispatchEvent(new Event('oneb:open-my-runs')));
  await page.locator('.myrun__summary').nth(1).waitFor();
  const submitRow = async (n) => {
    const row = page.locator('.myrun').nth(n);
    if (!(await row.locator('.runsub').count())) await row.locator('.myrun__summary').click();
    await row.locator('.runsub .pm-btn').click();
    await page.locator('.rs.is-preview .pm-cta').waitFor();
    await sleep(700);
  };
  await submitRow(0);
  await page.locator('.rs .pm-cta').click();
  await page.locator('.rs.is-done').waitFor();
  await page.locator('.rs .pm-icon').click();
  await page.locator('.rs').waitFor({ state: 'detached' });
  await page.locator('.runsub .is-live').waitFor();
  const before = await pending(member.uid);
  assert.equal(before.length, 1);
  await submitRow(1);
  assert.match(await page.locator('.rs .pm-foot').innerText(), /Replaces your/);
  await shot(page, '30-replace');
  await page.locator('.rs .pm-cta').click();
  await page.locator('.rs.is-done').waitFor();
  const after = await pending(member.uid);
  assert.equal(after.length, 1, 'one pending submission');
  assert.notEqual(after[0].session_id, before[0].session_id);
  assert.deepEqual(new Set([before[0].session_id, after[0].session_id]), new Set([first.session, second.session]));
  await page.locator('.rs .pm-icon').click();
  await page.locator('.rs').waitFor({ state: 'detached' });
  await tab(page, 'home');
  await openPro(page);
  await page.locator('.pm-subs button', { hasText: 'Withdraw' }).click();
  await page.locator('.pm-subs button', { hasText: 'Withdraw' }).waitFor({ state: 'detached' });
  assert.equal((await pending(member.uid)).length, 0);
  await closePro(page);
  pass('submit and replace from My Runs, withdraw from the dashboard');

  await tab(page, 'players', '.cv-btn--raise');
  assert.match(await page.locator('.ph-power.is-on').innerText(), /10×/);
  await page.locator('.cv-btn--raise').first().click();
  await sleep(2500);
  const vote = await one('SELECT * FROM community_votes WHERE user_id = $1', [member.uid]);
  assert.equal(Number(vote?.weight), 10);
  await shot(page, '32-voted');
  await db.query(`UPDATE community_vote_tallies SET raise_count = greatest(0, raise_count - CASE WHEN $3 = 1 THEN 10 ELSE 0 END),
    lower_count = greatest(0, lower_count - CASE WHEN $3 = -1 THEN 10 ELSE 0 END) WHERE week_start = $1 AND player_id = $2`, [vote.week_start, vote.player_id, vote.direction]);
  pass('one member vote counts ten');

  // A $1B Classic run: the server's spins are steered to strong boards, everything else is the real flow.
  let round = -1;
  await page.route('**/rpc/classic_spin', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    round += 1;
    const board = boards[Math.min(round, 4)];
    const session = JSON.parse(route.request().postData()).p_session;
    await aim(session, board);
    await route.fulfill({ response: res, json: { ...json, spin_team: board.team.toUpperCase(), spin_era: board.era } });
  });
  await tab(page, 'home');
  await page.getByRole('button', { name: /^play$/i }).first().click();
  await page.locator('button.cj__spin:not(.is-off)').waitFor({ timeout: 40_000 });
  await sleep(1000);
  for (const board of boards) {
    await page.locator('button.cj__spin:not(.is-off)').click({ timeout: 20_000 });
    await page.locator('.ap-row:not(.is-disabled)').first().waitFor({ timeout: 20_000 });
    await sleep(700);
    const best = (await seats(board.team, board.era)).find((x) => x.slot === board.slot);
    await page.locator('[data-draft-player-id="' + best.player_id + '"]').click();
    await sleep(400);
    await page.locator('[data-draft-slot="' + board.slot + '"]').first().click();
    await sleep(1700);
  }
  await page.getByRole('button', { name: /^continue$/i }).click({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Skip bonus shot' }).click({ timeout: 30_000 });
  await page.locator('.rcp__submit').waitFor({ timeout: 30_000 });
  // The balance on screen ends up at exactly what the ledger holds, run bonus included.
  await page.waitForFunction(() => document.querySelector('.rcp.is-banked'), null, { timeout: 15_000 });
  await sleep(2500);
  const ledger = Number((await one('SELECT balance FROM bank_accounts WHERE user_id = $1', [member.uid])).balance);
  assert.equal(Number((await page.locator('.rcp__bank-num strong').innerText()).replace(/\D/g, '')), ledger, 'results balance matches the ledger');
  await shot(page, '34-classic-result');
  await page.locator('.rcp__submit').click();
  await page.locator('.rs.is-preview .pm-cta').waitFor();
  await sleep(900);
  await shot(page, '35-submit-from-results');
  await page.locator('.rs .pm-cta').click();
  await page.locator('.rs.is-done').waitFor();
  const done = await one('SELECT id, status, verified_value FROM classic_run_sessions WHERE user_id = $1 ORDER BY started_at DESC LIMIT 1', [member.uid]);
  assert.equal(done.status, 'completed');
  assert.ok(Number(done.verified_value) >= 1e9);
  assert.equal((await pending(member.uid))[0].session_id, done.id);
  pass('Classic plays through and a $1B run is submitted from its results');
  await page.context().close();
}

/** A guest's Classic run: spins stay on the device, land promptly and reach the results. */
async function guestWalk() {
  const page = await openAs(null);
  await page.getByRole('button', { name: /^play$/i }).first().click();
  for (let i = 0; i < 5; i += 1) {
    await page.locator('button.cj__spin:not(.is-off)').click({ timeout: 40_000 });
    const from = Date.now();
    await page.locator('.ap-row:not(.is-disabled)').first().waitFor({ timeout: 20_000 });
    assert.ok(Date.now() - from < 6500, 'the reels land without waiting on a server');
    await sleep(700);
    await page.locator('.ap-row:not(.is-disabled)').first().click();
    await sleep(400);
    await page.locator('[data-draft-slot].is-empty.is-target').first().click();
    await sleep(1700);
  }
  // Under $1B the run goes straight to its results; over it there is a Continue and a bonus shot first.
  const next = page.getByRole('button', { name: /^(continue|skip bonus shot)$/i });
  for (let i = 0; i < 60 && !(await page.getByRole('button', { name: /run it back|build another/i }).count()); i += 1) {
    if (await next.first().isVisible().catch(() => false)) await next.first().click({ timeout: 3000 }).catch(() => {});
    await sleep(1000);
  }
  await page.getByRole('button', { name: /run it back|build another/i }).first().waitFor({ timeout: 5000 });
  await sleep(2000);
  assert.equal(await page.locator('.rcp__submit').count(), 0, 'a guest run is not offered for submission');
  await shot(page, '36-guest-result');
  pass('a guest plays Classic through to the results');
  await page.context().close();
}

await db.connect();
try {
  if (extras || guestRun) {
    await (guestRun ? guestWalk() : extraWalk());
    assert.deepEqual([...new Set(problems)], []);
    console.log('\n' + passed + ' groups passed');
    throw null;
  }
  const [member, player] = [await makeUser('Marcus'), await makeUser('Dre')];
  await db.query("INSERT INTO staff_roles (user_id, role) VALUES ($1, 'developer'), ($1, 'admin')", [member.uid]);
  const boards = await strongBoards();
  const run = await playRun(member, boards, 0);
  await playRun(player, boards, 0);
  await member.call('pro_dev_action', { p_action: 'btp_clear' });
  console.log('     seeded a ' + run.value.toLocaleString('en-US') + ' run');

  // --- Guest ----------------------------------------------------------------
  let page = await openAs(null);
  const box = (sel) => page.locator(sel).first().boundingBox();
  const [daily, pro, noAds] = [await box('.home-tile--daily'), await box('.home-tile--pro'), await box('.noads-entry')];
  for (const b of [pro, noAds]) assert.deepEqual([b.width, b.height].map(Math.round), [daily.width, daily.height].map(Math.round), 'matching tiles');
  assert.ok(Math.abs(pro.y - daily.y) < 1 && pro.x > daily.x + 150, 'Daily left, Pro right');
  assert.ok(Math.abs(noAds.x - pro.x) < 1 && noAds.y >= pro.y + pro.height, 'No Ads directly below Pro');
  const bounty = await box('.home-tile--bounty');
  assert.ok(Math.abs(bounty.x - daily.x) < 1 && Math.abs(bounty.y - noAds.y) < 2, 'Bounty directly below Daily, level with No Ads');
  const logo = await box('.rh9-logo');
  if (!desktop) assert.ok(logo.x >= daily.x + daily.width - 1 && logo.x + logo.width <= pro.x + 4, 'the wordmark clears both tiles');
  assert.deepEqual(await page.locator('[data-tab]').evaluateAll((els) => els.map((e) => e.innerText.trim().toUpperCase())), ['PLAYER HUB', 'LEADERBOARD', 'HOME', 'RIVALS', 'SHOP']);
  await shot(page, '01-home');
  pass('dock order and Home tiles');

  await openPro(page);
  await shot(page, '02-offer');
  if (!desktop) assert.ok((await fits(page, '.pm-scroll')) <= 1, 'every benefit shows without scrolling');
  assert.match(await page.locator('.pm .pm-cta').innerText(), /UNLOCK PRO[\s\S]*\$4\.99[\s\S]*month/i);
  assert.match(await page.locator('.pm-foot').innerText(), /Renews monthly[\s\S]*Restore Purchases[\s\S]*Terms[\s\S]*Privacy/);
  const yellow = await page.locator('.pm').evaluate((el) =>
    [...el.querySelectorAll('*')].filter((n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())).filter((n) => {
      const [r, g, b] = getComputedStyle(n).color.match(/[\d.]+/g).map(Number);
      return r > 190 && g > 130 && b < 130;
    }).length);
  assert.equal(yellow, 0, 'no yellow text');
  await page.locator('.pm .pm-cta').click();
  await page.locator('.account-sheet__card').waitFor();
  await sleep(500);
  await shot(page, '03-guest-subscribe');
  pass('the offer fits, has its price and renewal terms, and asks a guest for an account first');
  await home(page);

  await page.locator('.vault-bank, .rh9-vault__bank, [data-bank-bar]').first().click();
  await page.locator('.hub-seg [data-seg="wall"][aria-selected="true"]:visible').waitFor();
  await sleep(1800);
  await shot(page, '04-wall-of-fame');
  await page.locator('.hub-seg [data-seg="board"]:visible').click();
  await sleep(1800);
  await shot(page, '05-leaderboard');
  pass('the Bank Money bar opens Wall of Fame inside Leaderboard');

  await tab(page, 'cups', '.cu-main:not(.is-empty)');
  assert.match(await page.locator('.cu').innerText(), /Next Bounty In[\s\S]*\$50M[\s\S]*Submit Your Run[\s\S]*\$100M/i);
  await shot(page, '06-cups-waiting');
  await page.locator('.cu-pro').click();
  await page.locator('.pm').waitFor();
  pass('Bounty shows both opportunities while it waits for a lineup');
  await page.context().close();

  // --- Nonmember --------------------------------------------------------------
  page = await openAs(player);
  await tab(page, 'shop', '.shop-tabs__btn--pro');
  await page.locator('.shop-tabs__btn--pro').click();
  await page.locator('.pm.is-offer h1').waitFor();
  await sleep(900);
  await page.locator('.pm .pm-cta').click();
  await page.locator('.pm-foot .is-note', { hasText: 'iPhone app' }).waitFor();
  assert.equal(await page.locator('.pm-dev').count(), 0, 'no developer controls for players');
  await closePro(page);
  pass('the Shop tab opens the same offer; the website cannot charge');

  await tab(page, 'players', '.cv-btn--raise');
  await shot(page, '07-vote');
  await page.locator('.cv-btn--raise').first().click();
  await sleep(2200);
  const vote = await one('SELECT * FROM community_votes WHERE user_id = $1', [player.uid]);
  assert.equal(Number(vote?.weight), 1, 'a player votes once');
  await db.query('UPDATE community_vote_tallies SET raise_count = greatest(0, raise_count - 1) WHERE week_start = $1 AND player_id = $2', [vote.week_start, vote.player_id]);
  await page.locator('.ph-power').click();
  await page.locator('.pm.is-offer').waitFor();
  await sleep(500);
  await closePro(page);
  await page.locator('.hub-seg [data-seg="request"]').click();
  await page.locator('.rq-dock .pm-btn').click();
  await page.locator('.fo-form').waitFor();
  await sleep(500);
  await shot(page, '08-request-form');
  const fill = async (name) => {
    await page.locator('.fo-form input').first().fill(name);
    await page.locator('.fo-form select').nth(0).selectOption('CHI');
    await page.locator('.fo-form select').nth(1).selectOption('1990s');
    await page.locator('.fo-pos button', { hasText: 'SF' }).click();
    await page.locator('.fo-money input').fill('140');
    await page.locator('.fo-form textarea').fill('Two-time finals starter.');
  };
  await fill('Testy McTestface');
  await page.locator('.fo-form button[type="submit"]').click();
  await page.locator('.pm.is-offer').waitFor();
  await sleep(700);
  await closePro(page);
  assert.equal(await page.locator('.fo-form input').first().inputValue(), 'Testy McTestface', 'the draft survives the offer');
  assert.equal((await one('SELECT count(*)::int AS n FROM front_office_requests WHERE user_id = $1', [player.uid])).n, 0);
  pass('Player Hub: one vote each, the request form is open to try, sending needs Pro');

  await page.evaluate(() => window.dispatchEvent(new Event('oneb:open-my-runs')));
  await page.locator('.myrun__summary').first().click();
  await page.locator('.runsub .pm-btn').waitFor();
  await sleep(500);
  await shot(page, '09-my-runs');
  await page.locator('.runsub .pm-btn').click();
  await page.locator('.rs.is-preview .lt li').nth(4).waitFor();
  await sleep(900);
  await shot(page, '10-submit-preview');
  await page.locator('.rs .pm-cta').click();
  await page.locator('.pm.is-run .lt li').nth(4).waitFor();
  assert.match(await page.locator('.po-run h2').innerText(), /Your lineup could\s+earn you \$100M/i);
  await sleep(1500);
  await shot(page, '11-offer-lineup');
  await closePro(page);
  assert.equal(await page.locator('.rs.is-preview .lt li').count(), 5, 'the lineup is still chosen');
  assert.equal((await pending(player.uid)).length, 0);
  pass('a nonmember previews a run and gets the offer built around it');
  await page.context().close();

  // --- Member -----------------------------------------------------------------
  page = await openAs(member);
  await tab(page, 'cups', '.cu-main:not(.is-empty)');
  // Not a member yet: the card opens the offer. A run chosen from the sheet carries into it.
  await page.locator('.cu-pro').click();
  await page.locator('.pm.is-offer').waitFor();
  await sleep(700);
  await closePro(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('oneb:open-submit-run', { detail: null })));
  await page.locator('.rs-list button').first().click();
  await page.locator('.rs.is-preview .pm-cta').click();
  await page.locator('.pm.is-run').waitFor();
  await sleep(700);
  const before = await pillCoins(page);
  await page.locator('.pm .pm-cta').click();
  await page.locator('.pm-ready').waitFor({ timeout: 15_000 });
  await sleep(3200);
  assert.equal(await pillCoins(page), before + 1000);
  await shot(page, '12-joined-with-lineup');
  await page.locator('.pm-ready .pm-btn').click();
  await page.locator('.rs.is-top.is-preview .pm-cta').click();
  await page.locator('.rs.is-done').waitFor();
  await sleep(600);
  await shot(page, '13-in-the-draw');
  assert.equal((await pending(member.uid))[0].session_id, run.session);
  await page.locator('.rs .pm-icon').click();
  await page.locator('.rs').waitFor({ state: 'detached' });
  pass('subscribing keeps the chosen lineup, pays 1,000 coins once and submits in two taps');

  if (!(await page.locator('.pm').count())) await openPro(page);
  await page.locator('.pm-scroll').evaluate((el) => el.scrollTo(0, 0));
  await sleep(500);
  await shot(page, '14-dashboard');
  await page.locator('.pm-daily__btn').click();
  await page.locator('.pm-daily.is-claimed').waitFor();
  await sleep(1500);
  assert.equal(await pillCoins(page), before + 1100);
  assert.match(await page.locator('.pm-daily time').innerText(), /^\d\d:\d\d:\d\d$/);
  await shot(page, '15-collected');
  await closePro(page);
  await tab(page, 'home');
  assert.equal(await page.locator('.noads-entry').count(), 0, 'No Ads leaves Home while subscribed');
  assert.match(await page.locator('body').innerText(), new RegExp((before + 1100).toLocaleString('en-US')));
  await shot(page, '16-home-member');
  pass('100 daily coins, reset countdown, No Ads hidden, Home balance in step');

  await openPro(page);
  await page.locator('.pm-card[aria-label="Player requests"] .pm-btn').click();
  await page.locator('.ph[data-section="request"]').waitFor();
  await sleep(600);
  if (!(await page.locator('.fo-form').count())) await page.locator('.rq-dock .pm-btn').click();
  await page.locator('.fo-form').waitFor();
  await page.locator('.fo-form button[type="submit"]').click();
  await page.locator('.fo-note.is-bad').waitFor();
  await fill('Testy McTestface');
  await page.locator('.fo-form button[type="submit"]').click();
  await page.locator('.rq-sent').waitFor();
  await page.locator('.rq-list li', { hasText: 'Testy McTestface' }).waitFor();
  await sleep(500);
  await shot(page, '17-request-sent');

  const staff = await page.context().newPage();
  await staff.goto(ORIGIN + '/admin/front-office', { waitUntil: 'domcontentloaded' });
  const row = staff.locator('.foa-row', { hasText: 'Testy McTestface' });
  await row.waitFor({ timeout: 60_000 });
  await row.locator('input').fill('Added to the next data release.');
  await staff.screenshot({ path: path.join(OUT, size + '-18-admin.png') });
  await row.locator('.pm-btn--blue').click();
  await row.waitFor({ state: 'detached' });
  await staff.close();

  const viewer = await openAs(player);
  await tab(viewer, 'players', '.hub-seg');
  await viewer.locator('.hub-seg [data-seg="request"]').click();
  await viewer.locator('.rq-list li', { hasText: 'Testy McTestface' }).waitFor();
  assert.match(await viewer.locator('.rq-list').innerText(), /\$140M[\s\S]*Approved[\s\S]*next data release/);
  await shot(viewer, '19-requests-public');
  await viewer.context().close();
  pass('requests: validation, submission, admin approval, and everyone sees the decision');

  await tab(page, 'home');
  await openPro(page);
  await dev(page, 'btp_feature_mine');
  await page.locator('.pm-tag.is-live').waitFor();
  await page.locator('.pm-scroll').evaluate((el) => el.scrollTo(0, 120));
  await sleep(300);
  await shot(page, '20-dashboard-live');
  await page.locator('.pm-card[aria-label="Run submissions"] .pm-btn', { hasText: 'Bounty' }).click();
  await page.locator('.cu-main.is-live').waitFor({ timeout: 30_000 });
  await sleep(1200);
  assert.equal(await page.locator('.cu .btp-cta').count(), 0, 'no self-challenge');
  await shot(page, '21-own-challenge');
  await page.context().close();
  pass('the member’s run goes live and they cannot challenge it');

  // --- Challenger ---------------------------------------------------------------
  page = await openAs(player);
  await tab(page, 'cups', '.cu-main.is-live .btp-cta');
  const text = await page.locator('.cu').innerText();
  assert.match(text, /Live Bounty[\s\S]*\$50M[\s\S]*First to beat this lineup wins[\s\S]*Play Now[\s\S]*Submit Your Run[\s\S]*\$100M/i);
  assert.equal(await page.locator('.btp-lineup').count(), 0, 'what the picks are worth stays hidden');
  assert.equal(await page.locator('.cu-five li:not(.is-unknown) .aj.is-filled').count(), 5, 'the featured five are on the jerseys');
  if (!desktop) {
    const dock = await page.locator('.oneb-tabbar').boundingBox();
    const cta = await page.locator('.cu-pro').boundingBox();
    assert.ok(cta.y + cta.height <= dock.y, 'both actions are visible without scrolling');
  }
  await shot(page, '22-cups-live');
  await page.locator('.cu .btp-cta').click();
  await page.locator('button.cj__spin').waitFor({ timeout: 40_000 });
  await sleep(1200);
  await shot(page, '23-draft');
  await draft(page, boards, {
    onRound: async (i, step) => {
      if (i === 1 && step === 'landed') await shot(page, '24-draft-reroll');
      if (i === 3 && step === 'landed') {
        // Leaving and coming back resumes on the same board with the same picks.
        await page.locator('.tu-back').click();
        await page.locator('.cu .btp-cta', { hasText: /resume/i }).click({ timeout: 20_000 });
        await page.locator('.ap-row').first().waitFor({ timeout: 20_000 });
        assert.match(await page.locator('.cjs__count').innerText(), /3\s*\/\s*5/);
        await sleep(700);
      }
    },
  });
  await page.locator('.btp--result').waitFor({ timeout: 15_000 });
  await page.locator('.btp-outcome').waitFor({ timeout: 25_000 });
  await sleep(3400);
  assert.match(await page.locator('.btp-outcome').innerText(), /You beat the Pro/i);
  await page.locator('.btp-scroll').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await sleep(300);
  await shot(page, '25-won');
  assert.equal((await one('SELECT count(*)::int AS n FROM bank_ledger WHERE user_id = $1 AND amount = 50000000', [player.uid])).n, 1, 'paid once');
  assert.equal((await one('SELECT count(*)::int AS n FROM bank_ledger WHERE user_id = $1 AND amount = 100000000', [member.uid])).n, 0, 'one prize per competition');
  await page.locator('.btp-foot .btp-cta').click();
  await page.locator('.cu-fold summary', { hasText: 'Last Result' }).click({ timeout: 20_000 });
  await page.locator('.btp-lineup').first().waitFor({ timeout: 20_000 });
  await sleep(1200);
  assert.equal(await page.locator('.btp-lineup').count(), 2, 'winner and original lineups are revealed');
  await shot(page, '26-cups-won');
  await page.locator('.cu-scroll').evaluate((el) => el.scrollTo(0, 420));
  await sleep(300);
  await shot(page, '27-final-lineups');
  await tab(page, 'home');
  const banked = Number((await one('SELECT balance FROM bank_accounts WHERE user_id = $1', [player.uid])).balance).toLocaleString('en-US');
  await page.waitForFunction((n) => document.body.innerText.includes(n), banked, { timeout: 8000 });
  await shot(page, '28-home-after-win');
  await page.context().close();
  pass('a challenger plays the same boards, wins $50M once, and both lineups are revealed');

  // --- Losing, defending, expiring -------------------------------------------------
  const run2 = await playRun(member, boards, 1);
  await member.call('btp_submit_run', { p_session: run2.session });
  page = await openAs(member);
  await openPro(page);
  await page.locator('.pm-tag', { hasText: 'Beaten by ' + player.name }).waitFor();
  await dev(page, 'btp_feature_mine');
  await sleep(500);

  const comp = (await player.call('btp_state')).competition;
  let a = await player.call('btp_attempt_begin', { p_competition: comp.id });
  for (const [i, board] of boards.entries()) {
    if (i === 4) break;
    a = await player.call('btp_attempt_spin', { p_attempt: a.id });
    if (a.reroll) a = await player.call('btp_attempt_reroll', { p_attempt: a.id, p_kind: a.reroll });
    const options = (await seats(board.team, board.era)).filter((x) => x.slot === board.slot);
    a = await player.call('btp_attempt_pick', { p_attempt: a.id, p_player_id: options.at(-1).player_id, p_slot: board.slot });
  }
  const weak = await openAs(player);
  await tab(weak, 'cups', '.cu-main.is-live .btp-cta');
  await weak.locator('.cu .btp-cta', { hasText: /resume/i }).click({ timeout: 30_000 });
  await weak.locator('button.cj__spin:not(.is-off)').click({ timeout: 30_000 });
  await weak.locator('.ap-row').first().waitFor({ timeout: 15_000 });
  await sleep(500);
  const last = (await seats(boards[4].team, boards[4].era)).filter((x) => x.slot === 'C').at(-1);
  await weak.locator('[data-draft-player-id="' + last.player_id + '"]').click();
  await sleep(350);
  await weak.locator('[data-draft-slot="C"]').first().click();
  await weak.locator('.btp-outcome').waitFor({ timeout: 30_000 });
  await sleep(900);
  await shot(weak, '29-short');
  assert.match(await weak.locator('.btp-outcome').innerText(), /short of/);
  assert.match(await weak.locator('.btp-foot').innerText(), /2 attempts left/);
  await weak.context().close();
  pass('a short lineup shows the gap and the attempts left');

  await dev(page, 'btp_expire');
  await page.locator('.pm-tag.is-won', { hasText: '$100,000,000' }).waitFor();
  assert.equal((await one('SELECT count(*)::int AS n FROM bank_ledger WHERE user_id = $1 AND amount = 100000000', [member.uid])).n, 1);
  await dev(page, 'expire');
  await page.locator('.pm .pm-cta').waitFor();
  await sleep(700);
  assert.equal(await page.locator('.pm-daily').count(), 0);
  await closePro(page);
  await page.locator('.noads-entry').waitFor();
  await tab(page, 'players', '.ph-power');
  assert.equal(await page.locator('.ph-power.is-on').count(), 0, 'votes count once again');
  pass('an undefeated run pays $100M once; expiry returns the offer, No Ads and one vote');
  await page.context().close();

  assert.deepEqual([...new Set(problems)], []);
  pass('no page errors and no production traffic');
  console.log('\n' + passed + ' groups passed');
} catch (err) {
  if (err) console.error('\nFAILED', err);
  console.error([...new Set(problems)].slice(0, 6));
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: path.join(OUT, `failed-${i}.png`) }).catch(() => {});
  if (err) process.exitCode = 1;
} finally {
  await browser.close();
  await db.query(`UPDATE btp_competitions SET status = 'void' WHERE status = 'live' AND created_at >= $1`, [started]);
  await db.query('DELETE FROM btp_competitions WHERE created_at >= $1 AND (pro_user_id = ANY ($2) OR winner_user_id = ANY ($2) OR pro_user_id IS NULL)', [started, users]);
  await db.query('DELETE FROM pro_welcome_claims WHERE user_id = ANY ($1)', [users]);
  for (const uid of users) await admin.auth.admin.deleteUser(uid);
  await db.end();
}
