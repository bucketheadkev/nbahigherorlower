/**
 * Staging Franchise property — real purchases through the real Franchise UI.
 * Verified project: wxifsgypdyrruxybcrcw. Never targets production.
 *
 *   node scripts/dev-staging.mjs                      (serves :3002 against staging)
 *   node scripts/staging-franchise-property-e2e.mjs   [--origin https://<staging preview>]
 *
 * Disposable account: seeded bank, acquired via RPC, then every facility purchase goes through
 * the Franchise tab (tile → sheet → Upgrade). Records before/after videos of a facility stage
 * change and an arena-stage change, checks every registry asset, reload persistence, and phone
 * sizes. Deletes the account afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argOrigin = process.argv.indexOf('--origin');
const ORIGIN = (argOrigin > 0 ? process.argv[argOrigin + 1] : 'http://127.0.0.1:3002').replace(/\/$/, '');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
const OUT = path.join(ROOT, 'tmp/franchise-property-e2e');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const findings = [];
function note(id, status, detail = '') {
  findings.push({ id, status, detail });
  process.stdout.write(`${status}  ${id}${detail ? ` — ${String(detail).slice(0, 260)}` : ''}\n`);
}
const pass = (id, d) => note(id, 'PASS', d);
const fail = (id, d) => note(id, 'FAIL', d);
const check = (id, ok, d) => (ok ? pass : fail)(id, d);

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

const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/franchise-property/asset-registry.json'), 'utf8'));
const COSTS = { 1: 30_000_000, 2: 40_000_000, 3: 55_000_000, 4: 75_000_000, 5: 100_000_000 };
const INCOME = { 1: 1_500_000, 2: 1_750_000, 3: 2_000_000, 4: 2_250_000, 5: 2_500_000 };

const disposable = [];
const prodHits = [];

async function makeOwner() {
  const email = `frx-prop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}@example.com`;
  const password = `FrxProp_${Math.random().toString(36).slice(2)}9!A`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const uid = created.data.user.id;
  const u = { uid, email, password };
  disposable.push(u);
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, `fxp${Date.now().toString(36).slice(-6)}`],
  );
  await db.query(`select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`, [
    uid,
    3_000_000_000,
    `frx-prop-seed-${uid.slice(0, 8)}-${Date.now()}`,
  ]);
  await db.query(
    `insert into public.wall_of_fame (user_id, balance_at_induction) values ($1, 1000000000) on conflict (user_id) do nothing`,
    [uid],
  );
  await db.query(
    `insert into public.progression_claims (user_id, reward_key) values ($1, 'bank:4') on conflict do nothing`,
    [uid],
  );
  u.client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await u.client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return u;
}

async function bankOf(uid) {
  const r = await db.query(`select coalesce(balance,0)::text as b from public.bank_accounts where user_id=$1`, [uid]);
  return Number(r.rows[0]?.b ?? 0);
}

async function ownership(uid) {
  const r = await db.query(
    `select level, upgrades_purchased, upgrade_levels from public.tycoon_ownership where user_id=$1`,
    [uid],
  );
  return r.rows[0] ?? null;
}

async function cleanup() {
  process.stdout.write('\n--- cleanup ---\n');
  for (const u of disposable) {
    try {
      await db.query(`delete from public.tycoon_purchases where user_id=$1`, [u.uid]);
      await db.query(`delete from public.tycoon_ownership where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_ledger where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_accounts where user_id=$1`, [u.uid]);
      await db.query(`delete from public.progression_claims where user_id=$1`, [u.uid]);
      await db.query(`delete from public.wall_of_fame where user_id=$1`, [u.uid]);
      await db.query(`delete from public.profiles where user_id=$1`, [u.uid]);
      await admin.auth.admin.deleteUser(u.uid);
      pass('cleanup_account_deleted', u.uid.slice(0, 8));
    } catch (err) {
      fail('cleanup', err instanceof Error ? err.message : String(err));
    }
  }
}

async function newContext(browser, viewport, video) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    ...(video ? { recordVideo: { dir: OUT, size: viewport } } : {}),
  });
  await context.route(`**/*${PROD}*/**`, (route) => {
    prodHits.push(route.request().url());
    return route.abort();
  });
  return context;
}

async function ensureHub(page) {
  for (let i = 0; i < 100; i++) {
    await page.getByRole('button', { name: /continue as guest/i }).click({ timeout: 300 }).catch(() => {});
    await page.getByRole('button', { name: /^Close$/i }).click({ timeout: 300 }).catch(() => {});
    const ok = await page.evaluate(() => {
      const tip = [...document.querySelectorAll('button')].find((b) =>
        /tip off|swipe up/i.test(b.getAttribute('aria-label') || b.textContent || ''),
      );
      tip?.click();
      return (
        Boolean(document.querySelector('.oneb-tabbar')) &&
        [...document.querySelectorAll('button')].some((x) => x.getAttribute('aria-label') === 'Franchise')
      );
    });
    if (ok) return true;
    await sleep(400);
  }
  return false;
}

async function signIn(page, u) {
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email: u.email, password: u.password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  const storageKey = `sb-${STG}-auth-token`;
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.evaluate(({ k, s }) => localStorage.setItem(k, JSON.stringify(s)), { k: storageKey, s: signed.data.session });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1200);
  if (!(await ensureHub(page))) throw new Error('hub never ready');
}

async function openFranchise(page) {
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Franchise')?.click();
  });
  await page.waitForSelector('[data-franchise-property]', { timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const imgs = [...document.querySelectorAll('[data-franchise-property] img')];
      return imgs.length > 5 && imgs.every((i) => i.complete && i.naturalWidth > 0);
    },
    null,
    { timeout: 30_000 },
  );
  await sleep(1500);
  await dismissRewards(page);
}

async function propertyState(page) {
  return page.evaluate(() => {
    const host = document.querySelector('[data-franchise-property]');
    const imgs = [...(host?.querySelectorAll('img[data-layer-id]') ?? [])];
    return {
      arch: Number(host?.getAttribute('data-arch') ?? 0),
      scene: host?.getAttribute('data-scene') ?? '',
      build: host?.getAttribute('data-build') ?? '',
      layers: imgs.filter((i) => i.dataset.build !== 'retire').map((i) => i.dataset.layerId).sort(),
      broken: imgs.filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.getAttribute('src')),
      income: document.querySelector('.frx-fin__income')?.textContent?.trim() ?? '',
      bank: document.querySelector('.frx-fin__bank')?.getAttribute('aria-label') ?? '',
    };
  });
}

/** Seeded accounts get progression reward reveals; claim them like a player (tap through). */
async function dismissRewards(page) {
  for (let i = 0; i < 40; i++) {
    const open = await page.locator('.prr[role="dialog"]').count();
    if (!open) return;
    await page.locator('.prr[role="dialog"]').first().click({ timeout: 1500, force: true }).catch(() => {});
    await sleep(700);
  }
  if (await page.locator('.prr[role="dialog"]').count()) throw new Error('reward reveal would not dismiss');
}

async function upgradeSpend(uid) {
  const r = await db.query(
    `select kind, coalesce(sum(amount),0)::text s, count(*)::int n from public.bank_ledger where user_id=$1 group by kind`,
    [uid],
  );
  return r.rows;
}

/** Tile → sheet → Upgrade. Returns timing of the build as observed in the DOM. */
async function buyThroughUi(page, category, label, shots = []) {
  await dismissRewards(page);
  const tile = page.locator(`.frx-tile:has(img[src$="/icons/${category}.webp"])`);
  await tile.waitFor({ timeout: 10_000 });
  await tile.click({ force: true });
  const opened = await page.waitForSelector('.frx-sheet', { timeout: 8_000 }).then(() => true, () => false);
  if (!opened) {
    const diag = await page.evaluate((cat) => {
      const t = document.querySelector(`.frx-tile:has(img[src$="/icons/${cat}.webp"])`);
      const r = t.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const chain = [];
      for (let n = hit; n && chain.length < 6; n = n.parentElement) chain.push(`${n.tagName.toLowerCase()}.${[...n.classList].join('.')}`);
      return { rect: [r.left, r.top, r.width, r.height].map(Math.round), disabled: t.disabled, hitIsTile: t.contains(hit), chain, vh: innerHeight };
    }, category);
    await page.screenshot({ path: path.join(OUT, `${label}-no-sheet.png`) });
    throw new Error(`sheet did not open: ${JSON.stringify(diag)}`);
  }
  const confirm = page.locator('.frx-sheet button', { hasText: /^Upgrade ·/ });
  await confirm.waitFor({ timeout: 8_000 });
  await sleep(350);
  const t0 = Date.now();
  await confirm.click({ force: true });
  await page.waitForSelector('.frx-sheet', { state: 'detached', timeout: 20_000 });
  const started = await page
    .waitForFunction(() => document.querySelector('[data-franchise-property]')?.getAttribute('data-build'), null, {
      timeout: 15_000,
    })
    .then(() => Date.now())
    .catch(() => null);
  const kind = await page.evaluate(() => document.querySelector('[data-franchise-property]')?.getAttribute('data-build') ?? '');
  await page.evaluate(() => {
    const host = document.querySelector('[data-franchise-property]');
    const frx = document.querySelector('.frx');
    const s = { tops: [], scroll: [], doc: [] };
    window.__frxSamples = s;
    const tick = () => {
      s.tops.push(Math.round(host.getBoundingClientRect().top));
      s.scroll.push(frx?.scrollTop ?? 0);
      s.doc.push(document.scrollingElement?.scrollTop ?? 0);
      if (host.getAttribute('data-build')) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (const at of shots) {
    const wait = started ? started + at.ms - Date.now() : 0;
    if (wait > 0) await sleep(wait);
    await page.locator('[data-franchise-property]').screenshot({ path: path.join(OUT, `${label}-${at.name}.png`) });
  }
  await page.waitForFunction(() => !document.querySelector('[data-franchise-property]')?.getAttribute('data-build'), null, {
    timeout: 15_000,
  });
  const ended = Date.now();
  const s = await page.evaluate(() => window.__frxSamples);
  const spread = (a) => (a.length ? Math.max(...a) - Math.min(...a) : 0);
  const stable = { frames: s.tops.length, topShift: spread(s.tops), scrollShift: spread(s.scroll), docShift: spread(s.doc) };
  check(`${label}_layout_stable_during_build`, stable.frames > 10 && stable.topShift <= 1 && stable.scrollShift <= 1 && stable.docShift <= 1, JSON.stringify(stable));
  return { kind, rpcToStartMs: started ? started - t0 : null, buildMs: started ? ended - started : null };
}

const BUILD_MS = { detail: 650, stage: 1900, evolution: 3400 };
let expectedSpend = 0;
let expectedIncome = 0;

try {
  let serverOk = false;
  for (let i = 0; i < 30 && !serverOk; i++) {
    serverOk = await fetch(ORIGIN).then((r) => r.ok).catch(() => false);
    if (!serverOk) await sleep(1000);
  }
  check('server_up', serverOk, ORIGIN);
  if (!serverOk) throw new Error('server not reachable');

  // Every registry asset is served.
  const files = [...new Set(registry.assets.map((a) => a.file))];
  const bad = [];
  for (let i = 0; i < files.length; i += 16) {
    const batch = files.slice(i, i + 16);
    const res = await Promise.all(
      batch.map((f) =>
        fetch(`${ORIGIN}${f}`).then(
          async (r) => ({ f, ok: r.ok && /image\/webp/.test(r.headers.get('content-type') || ''), n: (await r.arrayBuffer()).byteLength }),
          () => ({ f, ok: false, n: 0 }),
        ),
      ),
    );
    for (const r of res) if (!r.ok || r.n < 100) bad.push(r.f);
  }
  check('registry_assets_all_load', bad.length === 0, `${files.length - bad.length}/${files.length} webp 200${bad.length ? ` · bad: ${bad.slice(0, 5).join(', ')}` : ''}`);

  const owner = await makeOwner();
  const buy = await owner.client.rpc('tycoon_purchase', {
    p_request_id: `buy-prop-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Staging Property',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  check('acquire_franchise_rpc', !buy.error && buy.data?.owned, buy.error?.message);
  const bank0 = await bankOf(owner.uid);
  const daily0 = Number((await owner.client.rpc('tycoon_get_state')).data?.earnings?.daily_income);

  const browser = await chromium.launch({ headless: true });
  const phone = { width: 390, height: 844 };

  // --- First purchase + detail purchases (plain context) ---
  let ctx = await newContext(browser, phone, false);
  let page = await ctx.newPage();
  const consoleErrors = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await signIn(page, owner);
  await openFranchise(page);
  const empty = await propertyState(page);
  check('owner_property_renders_l1_empty_lot', empty.arch === 1 && empty.layers.some((l) => l === 'ext.parking.lot.s0'), `arch=${empty.arch} layers=${empty.layers.length}`);
  await page.screenshot({ path: path.join(OUT, '01-owner-empty-lot.png') });

  const first = await buyThroughUi(page, 'parking', '02-first-purchase', [
    { name: 'dust', ms: 300 },
    { name: 'scaffold', ms: 900 },
    { name: 'reveal', ms: 1500 },
  ]);
  expectedSpend += COSTS[1];
  expectedIncome += INCOME[1];
  const afterFirst = await propertyState(page);
  check('first_purchase_stage_build', first.kind === 'stage', JSON.stringify(first));
  check('first_purchase_parking_s1_visible', afterFirst.layers.includes('ext.parking.lot.s1') && !afterFirst.layers.includes('ext.parking.lot.s0'));
  check('first_purchase_build_timing', first.buildMs != null && first.buildMs >= BUILD_MS.stage * 0.9 && first.buildMs <= BUILD_MS.stage + 2200, `${first.buildMs}ms (stage ${BUILD_MS.stage} + chip)`);
  await page.screenshot({ path: path.join(OUT, '02-first-purchase-after.png') });

  for (const lvl of [2, 3]) {
    const r = await buyThroughUi(page, 'parking', `03-parking-l${lvl}`, lvl === 2 ? [{ name: 'pop', ms: 350 }] : []);
    expectedSpend += COSTS[lvl];
    expectedIncome += INCOME[lvl];
    check(`parking_l${lvl}_quick_highlight`, r.kind === 'detail' && r.buildMs != null && r.buildMs <= 2600, JSON.stringify(r));
  }
  const afterDetail = await propertyState(page);
  check('detail_props_visible', afterDetail.layers.filter((l) => l.startsWith('prop.parked-car@parking')).length === 2, afterDetail.layers.filter((l) => l.startsWith('prop.')).join(','));
  await ctx.close();

  // --- Recorded: facility stage change (Parking 3 → 4, paved lot → expanded lot) ---
  ctx = await newContext(browser, phone, true);
  page = await ctx.newPage();
  await signIn(page, owner);
  await openFranchise(page);
  await sleep(1200);
  const facilityVideo = page.video();
  const stage2 = await buyThroughUi(page, 'parking', '04-parking-stage2', [
    { name: 'scaffold', ms: 800 },
    { name: 'reveal', ms: 1500 },
  ]);
  expectedSpend += COSTS[4];
  expectedIncome += INCOME[4];
  await sleep(1500);
  const afterStage2 = await propertyState(page);
  check('facility_upgrade_visibly_changes', stage2.kind === 'stage' && afterStage2.layers.includes('ext.parking.lot.s2') && !afterStage2.layers.includes('ext.parking.lot.s1'), JSON.stringify(stage2));
  await ctx.close();
  const facilityVideoPath = path.join(OUT, 'facility-upgrade-parking-stage2.webm');
  fs.renameSync(await facilityVideo.path(), facilityVideoPath);

  // --- Recorded: arena-stage change (5th upgrade → Community Center), facilities stay ---
  ctx = await newContext(browser, phone, true);
  page = await ctx.newPage();
  await signIn(page, owner);
  await openFranchise(page);
  await sleep(1200);
  const arenaVideo = page.video();
  const before5 = await propertyState(page);
  const evo = await buyThroughUi(page, 'concessions', '05-arena-change', [
    { name: 'scaffold', ms: 900 },
    { name: 'reveal', ms: 2300 },
    { name: 'banner', ms: 2900 },
  ]);
  expectedSpend += COSTS[1];
  expectedIncome += INCOME[1];
  await sleep(1500);
  const after5 = await propertyState(page);
  check('arena_stage_change_evolution', evo.kind === 'evolution' && before5.arch === 1 && after5.arch === 2, `${before5.arch}→${after5.arch} ${JSON.stringify(evo)}`);
  check('arena_evolution_timing', evo.buildMs != null && evo.buildMs >= BUILD_MS.evolution * 0.9 && evo.buildMs <= BUILD_MS.evolution + 2600, `${evo.buildMs}ms`);
  check(
    'prior_facilities_persist_through_arena_change',
    after5.layers.includes('ext.parking.lot.s2') &&
      after5.layers.filter((l) => l.startsWith('prop.parked-car@parking')).length === 0 &&
      after5.layers.includes('ext.concessions.food.s1') &&
      after5.layers.includes('arch.a02.shell_back'),
    after5.layers.filter((l) => /^(ext|arch)\./.test(l)).join(','),
  );
  await ctx.close();
  const arenaVideoPath = path.join(OUT, 'arena-change-community-center.webm');
  fs.renameSync(await arenaVideo.path(), arenaVideoPath);

  // --- Server truth: prices, income, levels unchanged by the renderer ---
  const own = await ownership(owner.uid);
  const bank1 = await bankOf(owner.uid);
  check('server_levels', own && own.upgrade_levels?.parking === 4 && own.upgrade_levels?.concessions === 1 && Number(own.upgrades_purchased) === 5 && Number(own.level) === 2, JSON.stringify(own));
  const kinds = await upgradeSpend(owner.uid);
  const up = kinds.find((k) => /upgrade/i.test(k.kind));
  check('prices_preserved', up && -Number(up.s) === expectedSpend && up.n === 5, `ledger ${JSON.stringify(kinds)} expected upgrade spend ${expectedSpend}`);
  const credits = kinds.filter((k) => !/upgrade|acquire|admin_adjustment/i.test(k.kind)).reduce((s, k) => s + Number(k.s), 0);
  check('balance_reconciles', bank0 - bank1 + credits === expectedSpend, `bank Δ ${bank0 - bank1}, reward credits during test ${credits}`);
  const st = await owner.client.rpc('tycoon_get_state');
  const daily = Number(st.data?.earnings?.daily_income);
  check('income_preserved', daily - daily0 === expectedIncome, `daily ${daily0} → ${daily}, +${daily - daily0} expected +${expectedIncome}`);

  // --- Reload + phone sizes ---
  for (const vp of [
    { width: 375, height: 667 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
  ]) {
    ctx = await newContext(browser, vp, false);
    page = await ctx.newPage();
    await signIn(page, owner);
    await openFranchise(page);
    const s = await propertyState(page);
    check(`reload_${vp.width}x${vp.height}_same_property`, s.scene === after5.scene && s.arch === 2 && s.broken.length === 0, `scene ${s.scene} vs ${after5.scene}`);
    const m = await page.evaluate(() => {
      const frx = document.querySelector('.frx');
      const prop = document.querySelector('[data-franchise-property]')?.getBoundingClientRect();
      const tiles = [...document.querySelectorAll('.frx-grid--v2 .frx-tile')].map((t) => t.getBoundingClientRect());
      const dock = document.querySelector('.oneb-tabbar')?.getBoundingClientRect();
      const icons = [...document.querySelectorAll('.frx-grid--v2 .frx-tile__art img')].map((i) => ({
        natural: i.naturalWidth,
        shown: i.getBoundingClientRect().width,
      }));
      const lastTile = tiles[tiles.length - 1];
      return {
        overflow: frx ? frx.scrollHeight - frx.clientHeight : -1,
        propH: Math.round(prop?.height ?? 0),
        propW: Math.round(prop?.width ?? 0),
        tiles: tiles.length,
        minTileH: Math.round(Math.min(...tiles.map((t) => t.height))),
        lastTileBottom: Math.round(lastTile?.bottom ?? 0),
        dockTop: Math.round(dock?.top ?? 99999),
        iconRatio: Math.min(...icons.map((i) => i.natural / (i.shown * 3))),
      };
    });
    const artH = Math.floor((2000 * vp.width) / 3000);
    check(`layout_${vp.width}x${vp.height}`, m.overflow <= 1 && m.tiles === 10 && m.minTileH >= 38 && m.lastTileBottom <= m.dockTop + 1 && m.propH >= Math.min(artH * 0.6, 150), JSON.stringify(m));
    check(`icons_sharp_${vp.width}x${vp.height}`, m.iconRatio >= 1, `natural/(css×3) min ${m.iconRatio.toFixed(2)}`);
    await page.screenshot({ path: path.join(OUT, `06-reload-${vp.width}x${vp.height}.png`) });
    await ctx.close();
  }

  // FULL_MOTION_BOOT_SCRIPT (lib/tradeup/motionPreference.ts) fails to parse on every page; unrelated to Franchise.
  const known = /Missing catch or finally after try/;
  const ownErrors = consoleErrors.filter((e) => !known.test(e));
  check('no_console_errors', ownErrors.length === 0, ownErrors.slice(0, 3).join(' | ') || `${consoleErrors.length} known boot-script error(s) only`);
  check('no_production_requests', prodHits.length === 0, prodHits.slice(0, 3).join(', '));
  console.log(`\nvideos:\n  ${facilityVideoPath}\n  ${arenaVideoPath}\nshots: ${OUT}`);
  await browser.close();
} catch (err) {
  fail('suite_crash', err instanceof Error ? err.stack || err.message : String(err));
} finally {
  await cleanup();
  await db.end().catch(() => {});
}

const failed = findings.filter((f) => f.status === 'FAIL').length;
process.stdout.write(`\n${findings.length - failed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
