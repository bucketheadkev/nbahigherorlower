#!/usr/bin/env node
/**
 * Two isolated phone-sized browsers: capture every private 1v1 screen.
 *   node scripts/shot-h2h-flow.mjs [origin] [outDir]
 * Default origin is the staging-backed dev server on :3002.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ORIGIN = process.argv[2] || 'http://127.0.0.1:3002';
const OUT = path.resolve(process.argv[3] || 'tmp/h2h-shots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log('shot', name);
}

async function dismissGates(page) {
  for (let i = 0; i < 10; i++) {
    const guest = page.getByRole('button', { name: /continue as guest/i });
    if (await guest.count()) await guest.first().click({ timeout: 1500 }).catch(() => undefined);
    const tip = page.getByRole('button', { name: /tip off|swipe/i });
    if (await tip.count()) await tip.first().click({ timeout: 1500 }).catch(() => undefined);
    await sleep(500);
    if (await page.getByRole('button', { name: /^MODES$/i }).count()) {
      const body = await page.locator('body').innerText().catch(() => '');
      if (!/SAVE YOUR PROGRESS/i.test(body)) return;
    }
  }
}

async function open1v1(page) {
  await dismissGates(page);
  await page.getByRole('button', { name: /^MODES$/i }).first().click({ timeout: 8000 });
  await sleep(700);
  await page.getByRole('button', { name: /1V1/i }).first().click({ timeout: 8000 });
  await sleep(1200);
}

async function bodyText(page) {
  return page.locator('body').innerText().catch(() => '');
}

async function waitFor(page, re, ms = 20000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (re.test(await bodyText(page))) return true;
    await sleep(300);
  }
  return false;
}

const browser = await chromium.launch({ headless: true });
const ctxOpts = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const hostCtx = await browser.newContext(ctxOpts);
const guestCtx = await browser.newContext(ctxOpts);
const host = await hostCtx.newPage();
const guest = await guestCtx.newPage();
const errors = [];
/** Every spin each account reported to the server (its own Team / Era). */
const spins = new Map([
  [host, []],
  [guest, []],
]);
const leaks = [];
for (const [label, p] of [['host', host], ['guest', guest]]) {
  p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  p.on('request', (req) => {
    if (!req.url().includes('h2h_v2_spun')) return;
    try {
      const body = JSON.parse(req.postData() || '{}');
      if (body.spin) spins.get(p).push(body.spin);
    } catch {
      /* ignore */
    }
  });
}

const nick = (teamName) => teamName.trim().split(/\s+/).pop().toUpperCase();

/** The opponent panel on `page` must only ever show the other account's teams. */
async function watchPanel(page, other, ms, tag) {
  const t = Date.now();
  const seen = new Set();
  while (Date.now() - t < ms) {
    const label = await page
      .evaluate(() => {
        const reel = document.querySelector('.h2h-live__reel--team');
        if (!reel) return '';
        const hold = reel.querySelector('.h2h-live__cell.is-hold');
        const cells = reel.querySelectorAll('.h2h-live__cell');
        return (hold ?? cells[cells.length - 1])?.textContent?.trim() ?? '';
      })
      .catch(() => '');
    if (label) seen.add(label);
    await sleep(90);
  }
  const mine = spins.get(page).map((s) => nick(s.teamName));
  const theirs = new Set(spins.get(other).map((s) => nick(s.teamName)));
  for (const label of seen) {
    if (label === 'TEAM') continue;
    const tail = label.split(/\s+/).pop();
    if (mine.includes(tail) && !theirs.has(tail)) leaks.push(`${tag}: panel showed own team ${label}`);
  }
  console.log(`${tag} panel saw`, [...seen].join(', ') || '(none)');
}

try {
  await host.goto(ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await guest.goto(ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(2500);

  await open1v1(host);
  await shot(host, '01-hub');
  await host.getByRole('button', { name: /Challenge a Friend/i }).click({ timeout: 8000 });
  await sleep(600);
  await shot(host, '02-create');
  await host.locator('input').first().fill('Kev');
  await host.getByRole('button', { name: /Create room/i }).click();
  await host.waitForSelector('.h2h-lobby__code', { timeout: 20000 });
  await sleep(800);
  const code = (await host.locator('.h2h-lobby__code').innerText()).trim();
  await shot(host, '03-lobby-waiting');

  await open1v1(guest);
  await guest.getByRole('button', { name: /Join with Code/i }).click({ timeout: 8000 });
  await sleep(500);
  await guest.locator('input').nth(0).fill('Dih');
  await guest.locator('input').nth(1).fill(code);
  await shot(guest, '04-join');
  await guest.getByRole('button', { name: /Join match/i }).click();
  await guest.waitForSelector('.h2h-lobby__code', { timeout: 20000 });
  await host.waitForSelector('.h2h-lobby__seat--opp.is-filled', { timeout: 20000 });
  await sleep(600);
  await shot(host, '05-lobby-joined-host');
  await shot(guest, '05-lobby-joined-guest');

  await host.getByRole('button', { name: /^Ready up$/i }).click();
  await sleep(600);
  await shot(host, '06-lobby-host-ready');
  await guest.getByRole('button', { name: /^Ready up$/i }).click();
  await sleep(900);
  await shot(host, '07-vs-host');
  await sleep(700);
  await shot(guest, '07-vs-guest');
  await sleep(3200);
  await shot(host, '08-match-host');
  await shot(guest, '08-match-guest');

  // Whoever has the turn spins once so the other sees a live opponent spin.
  const hostTurn = /You spin first|YOUR TURN/i.test(await bodyText(host));
  const actor = hostTurn ? host : guest;
  const watcher = hostTurn ? guest : host;
  const takeTurn = async (who, other, tag, full, reroll) => {
    const spin = who.locator('button.cj__spin:not([disabled])');
    await spin.first().waitFor({ timeout: 20000 });
    await sleep(400);
    await spin.first().click({ timeout: 5000 });
    await sleep(700);
    if (full) {
      await shot(who, `${tag}-a-actor-spinning`);
      await shot(other, `${tag}-a-watch-on-clock`);
    }
    await sleep(2700);
    if (full) await shot(other, `${tag}-b-watch-reels`);
    await sleep(900);
    if (full) {
      await shot(other, `${tag}-c-watch-reels-landed`);
      await shot(who, `${tag}-c-actor-sheet`);
    }
    if (reroll) {
      const btn = who.getByRole('button', { name: /Reroll Team/i });
      if (await btn.count()) {
        await btn.first().click({ timeout: 5000 }).catch(() => undefined);
        await watchPanel(other, who, 2600, `${tag}-reroll-watch`);
        if (full) await shot(other, `${tag}-c2-watch-after-reroll`);
      } else {
        console.log(`${tag}: no reroll button`);
      }
    }
    const row = who.locator('.ap-row:not(.is-disabled)').first();
    await row.click({ timeout: 8000 });
    await sleep(500);
    const seat = who.locator('.draft-hub-court__slot.is-target').first();
    await seat.click({ timeout: 8000 });
    // Hand-off window: the actor's own panel must never flash the actor's spin.
    await watchPanel(who, other, 900, `${tag}-handoff`);
    if (full) {
      await shot(other, `${tag}-d-watch-reveal`);
      await shot(who, `${tag}-d-actor-after-pick`);
    }
    await watchPanel(who, other, 2400, `${tag}-after`);
    if (full) await shot(other, `${tag}-e-watch-after-reveal`);
  };
  for (let i = 0; i < 10; i++) {
    const [who, other] = i % 2 === 0 ? [actor, watcher] : [watcher, actor];
    await takeTurn(who, other, String(9 + i).padStart(2, '0'), i < 2 || i === 9, i === 0 || i === 1);
  }

  await host.waitForSelector('.h2h-results', { timeout: 20000 });
  await sleep(2600);
  await shot(host, '20-results-host-rows');
  await shot(guest, '20-results-guest-rows');
  await sleep(4600);
  await shot(host, '20b-results-host-count');
  await sleep(2600);
  await shot(host, '21-results-host-final');
  await shot(guest, '21-results-guest-final');

  const rematch = host.getByRole('button', { name: /^Rematch$/i });
  if (await rematch.count()) {
    await rematch.first().click({ timeout: 5000 });
    await sleep(2500);
    await shot(host, '22-rematch-host');
    await shot(guest, '22-rematch-guest');
  } else {
    console.log('no rematch button for host');
  }
} catch (err) {
  console.error('FAIL', err?.message || err);
  await shot(host, 'zz-host-fail').catch(() => undefined);
  await shot(guest, 'zz-guest-fail').catch(() => undefined);
  process.exitCode = 1;
} finally {
  if (errors.length) console.log('pageerrors', errors.slice(0, 6));
  console.log('spins host', spins.get(host).map((s) => `${nick(s.teamName)} ${s.era}`).join(' | '));
  console.log('spins guest', spins.get(guest).map((s) => `${nick(s.teamName)} ${s.era}`).join(' | '));
  if (leaks.length) {
    console.log('SPIN LEAKS', leaks);
    process.exitCode = 1;
  } else {
    console.log('no spin leaks');
  }
  await browser.close();
}
