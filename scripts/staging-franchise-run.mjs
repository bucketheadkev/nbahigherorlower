#!/usr/bin/env node
/**
 * Staging only: one throwaway account plays Franchise in a real browser from Home to the claimed reward,
 * with screenshots at iPhone sizes, then checks what the server charged and paid.
 *
 *   node scripts/staging-franchise-run.mjs [outDir] [width] [height]
 *
 * --insets=47,34 gives the page an iPhone's safe areas (top, bottom).
 * --finish=champion plants a season that ends that way (by re-rolling the stored seed until it does),
 * so every ending can be looked at.
 * --broke buys the dearest of everything, so the last signings are made with almost nothing left.
 * --flaky drops one playoff request, which must recover by itself. The account and its run are removed at the end.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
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
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const out = path.resolve(args[0] ?? 'tmp-franchise-qa');
const size = { width: Number(args[1] ?? 390), height: Number(args[2] ?? 844) };
const SITE = flag('site') ?? 'http://127.0.0.1:3002';
const want = flag('finish');
const broke = process.argv.includes('--broke');
const flaky = process.argv.includes('--flaky');
fs.mkdirSync(out, { recursive: true });

const pg = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'))('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
const val = async (sql, a = []) => Object.values((await db.query(sql, a)).rows[0] ?? { x: null })[0];
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, env.STAGING_SUPABASE_SERVICE_ROLE_KEY, options);

const email = `franchise-test-${randomUUID()}@example.com`;
const password = `T${randomUUID()}9!`;
const made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
if (made.error) throw made.error;
const uid = made.data.user.id;
await db.query('INSERT INTO public.profiles (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username', [uid, `fran_${uid.slice(0, 6)}`]);
await db.query("SELECT coin_post($1, 500, 'welcome', 'franchise-qa')", [uid]).catch(async () => {
  await db.query('INSERT INTO coin_accounts (user_id, balance) VALUES ($1, 500) ON CONFLICT (user_id) DO UPDATE SET balance = 500', [uid]);
});
const client = createClient(url, env.STAGING_SUPABASE_ANON_KEY, options);
const signed = await client.auth.signInWithPassword({ email, password });
if (signed.error) throw signed.error;

const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await context.addInitScript(
  ([key, session]) => {
    localStorage.setItem(key, session);
    localStorage.setItem('1brun_account_prompt_seen_v1', '1');
    const heard = [];
    window.__franHeard = heard;
    const note = (seconds) => heard.push({ t: Math.round(performance.now()), d: Math.round((seconds || 0) * 1000) });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      note(this.buffer?.duration);
      return start.apply(this, args);
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      note(this.duration);
      return play.apply(this, args);
    };
  },
  [`sb-${STG}-auth-token`, JSON.stringify(signed.data.session)],
);
const page = await context.newPage();
const insets = flag('insets')?.split(',').map(Number);
if (insets) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: insets[0], topMax: insets[0], bottom: insets[1], bottomMax: insets[1] } });
}
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
let n = 0;
let begun = false;
const shot = async (name) => {
  n += 1;
  const file = path.join(out, `${String(n).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file });
  // Nothing may spill sideways or hide text under the fold of a fixed screen.
  const wide = await page.evaluate(() => {
    const root = document.querySelector('.fg') ?? document.querySelector('.fh');
    return root ? root.scrollWidth - root.clientWidth : 0;
  });
  if (wide > 1) console.log(`  OVERFLOW ${name}: ${wide}px`);
  // No control may sit under the notch or the home indicator, or run off the screen.
  const bad = await page.evaluate(([top, bottom]) => {
    const root = document.querySelector('.fg-ask') ?? document.querySelector('.fg .fp') ?? document.querySelector('.fg');
    if (!root) return [];
    const scrolls = (e) => e.closest('.fs-body, .fp-list, .fr-scroll');
    return [...root.querySelectorAll('button')]
      .filter((e) => e.offsetParent && !scrolls(e) && !e.classList.contains('fb') && getComputedStyle(e).opacity !== '0')
      .map((e) => ({ r: e.getBoundingClientRect(), t: (e.getAttribute('aria-label') || e.innerText).slice(0, 30) }))
      .filter(({ r }) => r.top < top - 1 || r.bottom > innerHeight - bottom + 1 || r.left < -1 || r.right > innerWidth + 1)
      .map(({ r, t }) => `${t} [${Math.round(r.top)}-${Math.round(r.bottom)}]`);
  }, insets ?? [0, 0]);
  if (bad.length) console.log(`  OFF SCREEN ${name}: ${bad.join(', ')}`);
};
const tap = (name, scope = page) => scope.getByRole('button', { name }).first().click({ timeout: 20000 });
const pause = (ms) => page.waitForTimeout(ms);
const coins = async () => Number(await val('SELECT balance FROM coin_accounts WHERE user_id = $1', [uid]));
const bank = async () => Number(await val('SELECT coalesce((SELECT balance FROM bank_accounts WHERE user_id = $1), 0)', [uid]));

/** Everything the draft says about money, held against the run's own row. */
const money = (t) => {
  const m = t.replace(/,/g, '').match(/\$([\d.]+)([BMK]?)/);
  return Number(m[1]) * ({ B: 1e9, M: 1e6, K: 1e3 }[m[2]] ?? 1);
};
const books = async (where) => {
  const { rows } = await db.query(`SELECT r.budget_left::float8 AS left, r.arena, r.coach, r.config, r.roster,
    (SELECT coalesce(sum(p.price), 0)::float8 FROM jsonb_each_text(r.roster) x JOIN fran_players p ON p.player_id::text = x.value) AS players
    FROM fran_runs r WHERE r.user_id = $1 ORDER BY r.created_at DESC LIMIT 1`, [uid]);
  const r = rows[0];
  const spent = 100e6 + r.config.arenas.find((a) => a.id === r.arena).price + r.config.coaches.find((c) => c.id === r.coach).price + r.players;
  assert.equal(r.left, 1e9 - spent, `${where}: $1B less everything bought is what is left`);
  const open = 5 - Object.keys(r.roster).length;
  await page.waitForFunction((left) => Number(document.querySelector('.fg-budget > span')?.textContent.replace(/\D/g, '')) === left, r.left, { timeout: 5000 }).catch(() => {});
  assert.equal(money(await page.locator('.fg-budget > span').innerText()), r.left, `${where}: the balance on screen`);
  if (!open) return r.left;
  const held = (open - 1) * 12e6;
  assert.equal(money(await page.locator('.fd-sums .is-max').innerText()), r.left - held, `${where}: the most he can sign for`);
  assert.equal(money(await page.locator('.fd-sums .is-held').innerText()), held, `${where}: held for the other spots`);
  assert.equal(await page.locator('.fd-five button').count(), 5, `${where}: five spots in the bar`);
  assert.equal(await page.locator('.fd-five .is-open').count() + (await page.locator('.fd-five .is-pending').count()), open, `${where}: open spots`);
  const cut = await page.locator('.fd-five .fg-fit').evaluateAll((els) => els.filter((e) => e.firstElementChild.getBoundingClientRect().width > e.clientWidth + 1).map((e) => e.textContent));
  assert.deepEqual(cut, [], `${where}: every surname fits`);
  return r.left;
};

let failed = false;
try {
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.locator('.home-tile--hub').waitFor({ timeout: 90000 });
  await page.waitForFunction(() => !/LOADING/i.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
  await pause(9000);
  await page.locator('.home-tile--hub').click();
  await page.locator('.ph-back').waitFor({ timeout: 60000 });
  await pause(1500);
  await shot('player-hub');
  await page.locator('.ph-back').click();
  await pause(3000);
  await shot('home');
  await page.locator('[data-tab="franchise"]').click();
  await page.locator('.fh-career').waitFor({ timeout: 60000 });
  await pause(2200);
  await shot('landing');
  await page.locator('.fh-help').click();
  await pause(500);
  await shot('how');
  await page.getByRole('tab', { name: 'Rewards' }).last().click();
  await pause(500);
  await shot('rewards');
  await page.locator('.fgs .rvs-top button').click();

  const before = await coins();
  const bankBefore = await bank();
  await tap(/Build Franchise/);
  await page.locator('.fb').waitFor({ timeout: 30000 });
  await pause(1900);
  await shot('budget');
  assert.equal(await coins(), before - 25, 'entry charged once');
  await page.locator('.fs-teams').first().waitFor();
  assert.equal(await page.locator('.fs-conf').count(), 2, 'East and West are separate');
  assert.deepEqual(
    await page.locator('.fs-conf').evaluateAll((cs) => cs.map((c) => [c.querySelectorAll('.fs-teams button').length, new Set([...c.querySelectorAll('.fs-teams button')].map((b) => Math.round(b.getBoundingClientRect().left))).size])),
    [[15, 5], [15, 5]],
    'five columns of fifteen teams each',
  );
  await shot('teams');
  await tap('Chicago Bulls');
  await pause(700);
  await shot('team');
  const budget = async () => Number(await page.locator('.fg-budget > span').innerText().then((t) => t.replace(/\D/g, '')));
  await tap('Buy team $100M');
  await page.locator('.fs-arena').first().waitFor();
  await pause(1100);
  assert.equal(await budget(), 900_000_000, 'the team costs $100M');
  assert.match((await page.locator('.fs-arena').allInnerTexts()).join(' '), /\$25M[\s\S]*\$50M[\s\S]*\$75M/);
  await page.locator('.fs-arena.is-premium').click();
  await pause(1000);
  await shot('arena');
  if (broke) {
    await page.locator('.fs-arena').nth(2).click();
    await pause(500);
  }
  await tap(/^Build arena/);
  await page.locator('.fs-coach').first().waitFor();
  const prices = (await page.locator('.fs-coach').allInnerTexts()).map(money);
  await page.locator('.fs-coach').nth(broke ? prices.indexOf(Math.max(...prices)) : 3).click();
  await pause(1000);
  await shot('coach');
  await tap(/^Hire coach/);
  await page.locator('.fd').waitFor();
  await pause(1100);
  assert.equal(await budget(), broke ? 750_000_000 : 800_000_000, 'what is left is the roster budget');
  await books('before the first spin');
  await shot('draft-empty');

  // Leave and come back: the franchise must be exactly where it was.
  await page.locator('.fd .fg-x').click();
  await pause(900);
  await shot('landing-resume');
  await tap(/Resume Franchise/);
  await page.locator('.fd').waitFor();

  for (let i = 0; i < 5; i += 1) {
    if (broke && i === 4) {
      // No real roll needs replacing, so the last one is labelled as replaced to see how that reads.
      await page.route('**/rpc/fran_spin*', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        if (body.run?.spin) body.run.spin.replaced = body.run.spin.team === 'UTA' ? 'MIN' : 'UTA';
        await route.fulfill({ response: res, json: body });
      });
    }
    await page.locator('.fd .cj__spin').click();
    if (i < 2) {
      await pause(750);
      await shot('spin');
      await page.locator('.fd .cj.is-landed').first().waitFor({ timeout: 20000 });
      await pause(420);
      await shot('spin-landed');
    }
    const onBoard = i < 2 ? await page.locator('.fd .drum__plate').innerText() : null;
    await page.locator('.fp').waitFor({ timeout: 20000 });
    if (onBoard) assert.equal((await page.locator('.fp-head h2').innerText()).toUpperCase(), onBoard.toUpperCase(), 'the drum stops on the team whose players open');
    await books(`spin ${i + 1}`);
    const order = await page.locator('.fp-list li > button').evaluateAll((els) => els.map((e) => e.disabled));
    assert.ok(order.indexOf(true) < 0 || !order.slice(order.indexOf(true)).includes(false), 'players he can sign come first');
    await pause(450);
    if (i === 1) await shot('players');
    if (i === 2) {
      await tap(/^Reroll \(/);
      await page.locator('.fp').waitFor({ state: 'detached' });
      await page.locator('.fp').waitFor({ timeout: 20000 });
      await pause(400);
      await books('after a reroll');
    }
    // Spend evenly: the best player at or under what each open spot can afford.
    const left = Number(await page.locator('.fg-budget > span').innerText().then((t) => t.replace(/\D/g, '')));
    const target = (left / (5 - i)) * 1.12;
    const rows = await page.locator('.fp-list button:not([disabled])').evaluateAll((els) =>
      els.map((e, k) => {
        const t = e.querySelector('.fp-price').textContent.replace(/[^0-9.BM]/g, '');
        return { k, price: parseFloat(t) * (t.endsWith('B') ? 1e9 : 1e6), ovr: Number(e.querySelector('.fp-ovr').textContent.replace(/\D/g, '')) };
      }),
    );
    assert.ok(rows.length, 'every team offered has someone he can sign');
    const max = money(await page.locator('.fd-sums .is-max').innerText());
    assert.ok(rows.every((r) => r.price <= max), 'nobody offered costs more than the maximum');
    const fit = broke ? rows.sort((a, b) => b.price - a.price)[0] : (rows.filter((r) => r.price <= target).sort((a, b) => b.ovr - a.ovr)[0] ?? rows[rows.length - 1]);
    await page.locator('.fp-list button:not([disabled])').nth(fit.k).click();
    await pause(350);
    // Looking is free: the balance stays, and the line above the button says what it would become.
    const now = await books(`looking at a player, pick ${i + 1}`);
    assert.equal(money(await page.locator('.fp-after dd').first().innerText()), now - fit.price, 'the preview is the balance less his price');
    assert.equal(await page.locator('.fd-five .is-pending').count(), 1, 'he is shown in the spot he would take');
    const sign = page.getByRole('button', { name: /^Sign at/ });
    assert.equal(money(await sign.innerText()), fit.price, 'the button charges his price');
    if (i === 1 || i === 4) await shot(`deal-${i}`);
    if (i === 1) {
      await page.getByRole('button', { name: 'Ratings' }).click();
      await pause(900);
      await shot('deal-ratings');
    }
    // Two fast taps are one signing.
    await sign.evaluate((b) => (b.click(), b.click()));
    await page.locator('.fp').waitFor({ state: 'detached', timeout: 20000 });
    if (i < 2) {
      await pause(350);
      await shot('signed');
      await pause(2000);
    }
    await pause(450);
    console.log(`  pick ${i + 1}: $${fit.price / 1e6}M, $${(await books(`signing ${i + 1}`)) / 1e6}M left`);
    if (i === 3) {
      await pause(900);
      await shot('draft-half');
      await page.locator('.fd-five button:not(.is-open)').first().click();
      await pause(350);
      await shot('draft-move');
      await tap('Done');
      await page.locator('.fd-ovr').click();
      await pause(900);
      await shot('strength');
      await page.locator('.fd-ovr').click();
      // The longest surnames there are, for a look, on this throwaway run only.
      const row = (await db.query('SELECT id, roster FROM fran_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [uid])).rows[0];
      const longest = {};
      const used = new Set();
      for (const slot of Object.keys(row.roster)) {
        const star = (await db.query("SELECT player_id, person FROM fran_players WHERE $1 = ANY (eligible) ORDER BY length(regexp_replace(name, '^\\S+ ', '')) DESC LIMIT 30", [slot])).rows.find((p) => !used.has(p.person));
        used.add(star.person);
        longest[slot] = star.player_id;
      }
      const reopen = async () => {
        await page.reload();
        await page.locator('[data-tab="franchise"]').click({ timeout: 90000 });
        await tap(/Resume Franchise/);
        await page.locator('.fd-five').waitFor();
        await pause(1200);
      };
      await db.query('UPDATE fran_runs SET roster = $2 WHERE id = $1', [row.id, JSON.stringify(longest)]);
      await reopen();
      await shot('long-names');
      const spill = await page.locator('.fd-five .fg-fit').evaluateAll((els) => els.filter((e) => e.firstElementChild.getBoundingClientRect().width > e.clientWidth + 1).map((e) => e.textContent));
      assert.deepEqual(spill, [], 'the longest surnames fit');
      await db.query('UPDATE fran_runs SET roster = $2 WHERE id = $1', [row.id, JSON.stringify(row.roster)]);
      await reopen();
    }
  }
  await page.locator('.fc').waitFor();
  await pause(1300);
  await shot('lineup');
  assert.equal(await page.locator('.fd .cj__spin, .fd .drum__plate, .fd-stage').count(), 0, 'no spinner once all five are signed');
  assert.equal(await page.locator('.fc-five button').count(), 5);
  await page.locator('.fc-five button').first().click();
  await pause(350);
  await shot('lineup-move');
  await page.locator('.fc-five button').first().click();

  const runId = await val('SELECT id FROM fran_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [uid]);
  if (want) {
    // A title needs a great team; this one is handed stars, on this throwaway run only.
    if (['champion', 'finals', 'cf'].includes(want)) {
      const taken = new Set();
      const roster = {};
      for (const slot of ['PG', 'SG', 'SF', 'PF', 'C']) {
        const pos = slot;
        const { rows } = await db.query('SELECT player_id, person FROM fran_players WHERE $1 = ANY (eligible) AND price < 180000000 ORDER BY price DESC LIMIT 40', [pos]);
        const star = rows.find((r) => !taken.has(r.person));
        taken.add(star.person);
        roster[slot] = star.player_id;
      }
      await db.query('UPDATE fran_runs SET roster = $2 WHERE id = $1', [runId, JSON.stringify(roster)]);
    }
    for (let i = 0; i < 400; i += 1) {
      await db.query('UPDATE fran_runs SET seed = $2 WHERE id = $1', [runId, String(1000 + i * 7919)]);
      const got = await val('SELECT _fran_season(team, arena, coach, roster, config, seed) ->> $2 FROM fran_runs WHERE id = $1', [runId, 'result']);
      if (got === want) break;
    }
  }
  const t0 = Date.now();
  await tap('Simulate season');
  assert.equal(await page.locator('.fg-ask').count(), 0, 'the season starts without a roster confirmation');
  await page.locator('.fl').waitFor({ timeout: 60000 });
  console.log(`  season simulated and shown in ${Date.now() - t0} ms`);
  // Watch every frame: in order, never touching, and nothing drawn outside its own row.
  await page.evaluate(() => {
    const seen = (window.__board = { frames: 0, moves: 0, bad: [] });
    const box = document.querySelector('.fl-list');
    let was = '';
    const look = () => {
      if (!box.isConnected) return;
      const at = [...box.querySelectorAll('.fl-row')]
        .map((r) => ({ id: r.dataset.team, b: r.getBoundingClientRect(), clip: getComputedStyle(r).overflow, seed: Number(r.querySelector('em').textContent), w: Number(r.querySelectorAll('b')[0].textContent), l: Number(r.querySelectorAll('b')[1].textContent) }))
        .sort((a, b) => a.b.top - b.b.top);
      seen.frames += 1;
      const order = at.map((r) => r.id).join();
      if (was && order !== was) seen.moves += 1;
      was = order;
      at.forEach((r, i) => {
        if (r.clip !== 'hidden') seen.bad.push('row contents can spill');
        if (r.seed !== i + 1) seen.bad.push(`seed ${r.seed} sits at ${i + 1}`);
        if (i && r.b.top < at[i - 1].b.bottom + 0.5) seen.bad.push(`row ${i + 1} touches row ${i}`);
        if (i && r.w / Math.max(1, r.w + r.l) > at[i - 1].w / Math.max(1, at[i - 1].w + at[i - 1].l) + 1e-9) seen.bad.push(`row ${i + 1} has a better record than row ${i}`);
      });
      requestAnimationFrame(look);
    };
    look();
  });
  for (const [ms, name] of [[4200, 'season-early'], [5000, 'season-mid']]) {
    await pause(ms);
    await shot(name);
  }
  await page.locator('.fl.is-done').waitFor({ timeout: 30000 });
  await pause(800);
  await shot('season-final');
  const board = await page.evaluate(() => window.__board);
  console.log(`  standings: ${board.moves} changes of order, ${board.frames} frames, ${board.bad.length} faults`);
  assert.deepEqual([...new Set(board.bad)].slice(0, 5), [], 'the standings are in order and apart on every frame');
  assert.ok(board.moves >= 8, 'the order changes all season long');
  const table = await page.locator('.fl-row').evaluateAll((rows) =>
    rows
      .map((row) => ({
        seed: Number(row.querySelector('em')?.textContent),
        w: Number(row.querySelectorAll('b')[0]?.textContent),
        l: Number(row.querySelectorAll('b')[1]?.textContent),
        top: row.getBoundingClientRect().top,
      }))
      .sort((a, b) => a.top - b.top),
  );
  assert.equal(table.length, 15, 'fifteen teams stay on the board');
  assert.deepEqual(table.map((r) => r.seed), Array.from({ length: 15 }, (_, i) => i + 1), 'seeds read 1 to 15');
  for (let i = 1; i < table.length; i += 1) {
    assert.ok(table[i - 1].w >= table[i].w, `seed ${i} is not below a team with more wins`);
  }
  assert.equal(await page.locator('.fd-bench, .fl-key').count(), 0, 'bench and the old legend stay off the season board');
  assert.match(await page.locator('.fl-cut.is-out').innerText(), /ELIMINATED/i);
  assert.doesNotMatch(await page.locator('.fl-mine').innerText(), /undefined/);
  assert.match(await page.locator('.fl-cols').innerText(), /seed/i);
  const near = (s, ms) => Math.abs(s.d - ms) <= 12;
  const seasonSounds = await page.evaluate(() => window.__franHeard ?? []);
  const gameish = seasonSounds.filter((s) => near(s, 360) || near(s, 320));
  assert.ok(gameish.length >= 8, `regular-season games made a sound (${gameish.length})`);
  for (let i = 1; i < gameish.length; i += 1) {
    assert.ok(gameish[i].t - gameish[i - 1].t >= 400, 'game sounds did not pile on top of each other');
  }
  await page.evaluate(() => {
    window.__franHeard.length = 0;
  });
  await tap('Season recap');
  await pause(1700);
  await shot('recap');
  assert.equal(await page.locator('.fg-tile path').count(), 0, 'no shields');
  await page.locator('.fr-more summary').click();
  await page.locator('.fr-scroll').evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await pause(300);
  await shot('recap-stats');
  assert.equal(await page.getByRole('button', { name: /begin playoffs/i }).count(), 0, 'the recap does not begin the playoffs');
  if (flaky) {
    let dropped = false;
    await page.route('**/rpc/fran_advance*', (route) => {
      if (dropped || !begun) return route.continue();
      dropped = true;
      console.log('  dropped one playoff request');
      return route.abort();
    });
  }
  await tap(/^(View bracket|Start play-in|View season results)$/);

  let begins = 0;
  for (let guard = 0; guard < 16; guard += 1) {
    await page.locator('.fe, .ft, .fk, .fv, .fy-games.is-playin').first().waitFor({ timeout: 30000 });
    await pause(900);
    if (await page.locator('.fe').count()) break;
    if (await page.locator('.ft').count()) {
      await pause(1600);
      await shot('title-rise');
      await pause(2400);
      await shot('title-words');
      await page.getByRole('button', { name: 'See your rewards' }).waitFor({ timeout: 20000 });
      await shot('title-full');
      await tap('See your rewards');
      await page.locator('.fe').waitFor();
      continue;
    }
    if (await page.locator('.fy-games.is-playin').count()) {
      await pause(1200);
      await shot('playin');
      await page.locator('.fy-verdict').waitFor({ timeout: 40000 });
      await shot('playin-over');
      assert.equal(await page.locator('.fy .fg-go').count(), 0, 'the play-in moves on by itself');
      await page.locator('.fy-games.is-playin').waitFor({ state: 'detached', timeout: 8000 });
    } else if (await page.locator('.fk').count()) {
      await shot('bracket');
      const begin = page.getByRole('button', { name: /^begin playoffs$/i });
      if (await begin.count()) {
        begins += 1;
        begun = true;
        await begin.click();
      } else {
        assert.equal(await page.locator('.fk .fg-go').count(), 0, 'later brackets advance by themselves');
      }
      await page.locator('.fv').waitFor({ timeout: 30000 });
    } else if (await page.locator('.fv').count()) {
      await pause(2600);
      await shot('series');
      const skip = page.getByRole('button', { name: 'Skip to the result' });
      if (await skip.count()) await skip.click().catch(() => {});
      await page.locator('.fv.is-won, .fv.is-lost').waitFor({ timeout: 60000 });
      await pause(500);
      await shot('series-over');
      assert.equal(await page.locator('.fv .fg-go').count(), 0, 'a finished series moves on by itself');
      await page.locator('.fv').waitFor({ state: 'detached', timeout: 8000 });
    }
  }
  await pause(1300);
  await shot('finish');
  assert.ok(begins <= 1, 'Begin Playoffs is pressed once at most');
  // Coming back before claiming lands on the same page.
  await page.locator('.fe > .fg-x').click();
  await pause(900);
  await tap(/Resume Franchise/);
  await page.locator('.fe').waitFor();
  await pause(900);
  const result = (await db.query('SELECT result, reward FROM fran_runs WHERE id = $1', [runId])).rows[0];
  const beforeClaim = await coins();
  await tap('Claim rewards');
  await pause(1100);
  await shot('claiming');
  await page.getByRole('button', { name: /Build another|Get coins/ }).waitFor({ timeout: 20000 });
  await pause(2200);
  await shot('claimed');
  await page.locator('.fe .fr-scroll').evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await pause(300);
  await shot('finish-low');
  assert.equal(await coins(), beforeClaim + Number(result.reward.coins), 'coins paid once');
  assert.equal(await bank(), bankBefore + Number(result.reward.bank), 'Bank Money paid once');
  const again = await client.rpc('fran_claim', { p_run: runId });
  assert.equal(again.error, null);
  assert.equal(await coins(), beforeClaim + Number(result.reward.coins), 'a second claim pays nothing');
  assert.equal(await bank(), bankBefore + Number(result.reward.bank), 'a second claim pays nothing');
  const heard = await page.evaluate(() => window.__franHeard ?? []);
  const crowns = heard.filter((s) => near(s, 6400));
  const rounds = [1500, 2100, 3000].map((ms) => heard.filter((s) => near(s, ms)).length);
  const wonRounds = { r2: 1, cf: 2, finals: 3, champion: 3 }[result.result] ?? 0;
  if (result.result === 'champion') assert.equal(crowns.length, 1, 'the title sting played once');
  else assert.equal(crowns.length, 0, 'a season that fell short did not play the title sting');
  // The game's own defeat sound is as long as the second cue, and is heard once in any run that ends in a loss.
  if (!['champion', 'miss'].includes(result.result)) rounds[1] -= 1;
  assert.deepEqual(rounds, [0, 1, 2].map((i) => (i < wonRounds ? 1 : 0)), 'each series won played its own sound once, and a loss its own');
  console.log(`  sounds after the season: ${heard.length}, series wins ${rounds.join('/')}, title ${crowns.length}`);
  console.log(`PASS ${result.result}: charged 25, paid ${JSON.stringify(result.reward)}`);
  await tap(/Build another/);
  await page.locator('.fb, .fs').first().waitFor({ timeout: 20000 });
  assert.equal(await coins(), beforeClaim + Number(result.reward.coins) - 25, 'the next franchise is charged once');
  console.log('PASS build another');
} catch (e) {
  failed = true;
  console.log(`FAIL ${e.message.split('\n').slice(0, 6).join('\n')}`);
  await shot('FAILED').catch(() => {});
} finally {
  const seen = [...new Set(errors)].filter((e) => !/favicon|Failed to load resource/.test(e));
  if (seen.length) console.log(`  page errors:\n    ${seen.slice(0, 8).join('\n    ')}`);
  await browser.close();
  await admin.auth.admin.deleteUser(uid);
  await db.end();
}
process.exit(failed ? 1 : 0);
