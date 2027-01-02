#!/usr/bin/env node
/**
 * Staging UI: two isolated Chrome sessions play private 1v1 matches.
 *   node scripts/staging-two-browser-full-matches.mjs
 */
import { chromium } from 'playwright';

const ORIGIN = 'http://127.0.0.1:3002';
const MATCHES = Number(process.argv[2] || 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function dismissGates(page) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const body = await page.locator('body').innerText().catch(() => '');
    const guestBtn = page.locator('button.account-progress-prompt__guest');
    if (await guestBtn.count()) {
      await guestBtn.first().evaluate((el) => el.click()).catch(() => undefined);
      await sleep(500);
      continue;
    }
    if (/LOADING/i.test(body) || /Swipe up to tip off/i.test(body)) {
      const tip = page.getByRole('button', { name: /Swipe up to tip off/i });
      if (await tip.count()) await tip.first().click({ timeout: 2000, force: true }).catch(() => undefined);
      await sleep(400);
      continue;
    }
    const skip = page.getByRole('button', { name: /not now|skip|later|tap to continue/i });
    if (await skip.count()) await skip.first().click({ timeout: 800, force: true }).catch(() => undefined);
    const level = page.getByText(/TAP TO CONTINUE|TAP ANYWHERE TO CLAIM/i);
    if (await level.count()) await level.first().click({ timeout: 800, force: true }).catch(() => undefined);
    const ready = (/PLAY/i.test(body) && /MODES/i.test(body))
      || /FIND OPPONENT|Create lobby|Join with code|Join the 1v1|PRIVATE ROOM|Waiting for friend|Back to 1V1/i.test(body);
    if (ready && !/SAVE YOUR PROGRESS/i.test(body)) {
      await sleep(900);
      const settled = await page.locator('body').innerText().catch(() => '');
      if (/SAVE YOUR PROGRESS/i.test(settled) || (await page.locator('button.account-progress-prompt__guest').count())) continue;
      if ((/PLAY/i.test(settled) && /MODES/i.test(settled))
        || /FIND OPPONENT|Create lobby|Join with code|Join the 1v1|PRIVATE ROOM|Waiting for friend|Back to 1V1/i.test(settled)) {
        return settled;
      }
    }
    await sleep(400);
  }
  const stuck = await page.locator('body').innerText().catch(() => '');
  throw new Error(`could not dismiss home gates: ${stuck.slice(0, 180)}`);
}

async function leaveResults(page) {
  for (let i = 0; i < 12; i += 1) {
    const claim = page.getByText(/TAP ANYWHERE TO CLAIM|TAP TO CONTINUE/i);
    if (await claim.count()) await claim.first().click({ timeout: 1000 }).catch(() => undefined);
    await clickIf(page, /Back to 1V1/i);
    const body = await page.locator('body').innerText().catch(() => '');
    if (/FIND OPPONENT|Play with friends|Create lobby|Join with code/i.test(body)) return;
    await sleep(400);
  }
}

async function openFriends(page) {
  await dismissGates(page);
  await leaveResults(page);
  const blocked = await page.locator('body').innerText().catch(() => '');
  if (/SAVE YOUR PROGRESS/i.test(blocked)) await dismissGates(page);
  const body = await page.locator('body').innerText().catch(() => '');
  if (/Create lobby|Join with code/i.test(body)) return;
  if (/Play with friends|FIND OPPONENT/i.test(body)) {
    await page.getByRole('button', { name: /Play with friends|FRIENDS/i }).first().click({ timeout: 8000 });
    await sleep(800);
    return;
  }
  const modes = page.getByRole('button', { name: /^MODES$/i });
  if (await modes.count()) await modes.first().click();
  await sleep(700);
  await page.getByRole('button', { name: /^1V1$/i }).first().click({ timeout: 8000 });
  await sleep(1000);
  const friends = page.getByRole('button', { name: /Play with friends|FRIENDS/i });
  await friends.first().click({ timeout: 8000 });
  await sleep(800);
}

async function clickIf(page, name) {
  const btn = page.getByRole('button', { name });
  if (await btn.count()) {
    await btn.first().click({ timeout: 2500 }).catch(() => undefined);
    return true;
  }
  return false;
}

async function createLobby(page, name) {
  await openFriends(page);
  await page.getByRole('button', { name: /Create lobby/i }).first().click({ timeout: 8000 });
  await sleep(400);
  const input = page.locator('input').first();
  if (await input.count()) await input.fill(name);
  await page.getByRole('button', { name: /Create room|Create lobby/i }).last().click({ timeout: 8000 });
  await page.waitForSelector('.h2h-lobby__code', { timeout: 20000 });
  return (await page.locator('.h2h-lobby__code').innerText()).trim().toUpperCase();
}

async function joinLobby(page, name, code) {
  await openFriends(page);
  await page.getByRole('button', { name: /Join with code/i }).first().click({ timeout: 8000 });
  await sleep(400);
  const inputs = page.locator('input');
  const count = await inputs.count();
  if (count >= 2) {
    await inputs.nth(0).fill(name);
    await inputs.nth(1).fill(code);
  } else {
    await inputs.nth(0).fill(code);
  }
  await page.getByRole('button', { name: /Join lobby|Join/i }).last().click();
  await page.waitForSelector('.h2h-lobby__code', { timeout: 20000 });
}

function isResults(text) {
  return /Victory by|Defeat by|Dead heat|forfeited|Match results/i.test(text);
}

async function playTurn(page) {
  const body = await page.locator('body').innerText().catch(() => '');
  if (isResults(body)) return 'done';
  const keep = page.getByRole('button', { name: /Keep playing/i });
  if (await keep.count()) await keep.first().click({ timeout: 1000 }).catch(() => undefined);
  const spin = page.locator('button.cj__spin:not(.is-off)');
  if (await spin.count()) {
    await spin.first().click({ timeout: 1500 }).catch(() => undefined);
    const waitUntil = Date.now() + 18000;
    while (Date.now() < waitUntil) {
      if (await page.locator('.franchise-pick__list').count()) break;
      await sleep(200);
    }
  }
  const rows = page.locator('.franchise-pick__row:not(.is-disabled)');
  const n = await rows.count();
  for (let i = 0; i < n; i += 1) {
    await rows.nth(i).click({ timeout: 1500 }).catch(() => undefined);
    await sleep(180);
    const target = page.locator('.billion-court-dock__item.is-target').first();
    if (await target.count()) {
      await target.click({ timeout: 1500 }).catch(() => undefined);
      await sleep(220);
      return 'play';
    }
  }
  return 'play';
}

async function waitResults(page, ms = 360000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const text = await page.locator('body').innerText().catch(() => '');
    if (isResults(text)) return text;
    await playTurn(page);
    await sleep(350);
  }
  return page.locator('body').innerText();
}

const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
});
const opts = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const host = await (await browser.newContext(opts)).newPage();
const guest = await (await browser.newContext(opts)).newPage();
const summary = [];
try {
  await Promise.all([
    host.goto(ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60000 }),
    guest.goto(ORIGIN, { waitUntil: 'domcontentloaded', timeout: 60000 }),
  ]);
  await Promise.all([dismissGates(host), dismissGates(guest)]);

  for (let n = 1; n <= MATCHES; n += 1) {
    const code = await createLobby(host, `Host${n}`);
    await joinLobby(guest, `G${n}`, code);
    await host.getByRole('button', { name: /ready/i }).first().click({ timeout: 12000 });
    await guest.getByRole('button', { name: /ready/i }).first().click({ timeout: 12000 });
    const [hostText, guestText] = await Promise.all([waitResults(host, 360000), waitResults(guest, 360000)]);
    const hostWin = /Victory by/i.test(hostText);
    const guestWin = /Victory by/i.test(guestText);
    const playedOut = !/forfeited/i.test(hostText + guestText);
    const consistent = playedOut && isResults(hostText) && isResults(guestText) && (hostWin !== guestWin || /Dead heat/i.test(hostText + guestText));
    summary.push({
      match: n,
      code,
      hostWin,
      guestWin,
      consistent,
      hostSnippet: hostText.slice(0, 180),
      guestSnippet: guestText.slice(0, 180),
    });
    console.log(JSON.stringify(summary[summary.length - 1]));
    if (!consistent) throw new Error(`match ${n} inconsistent`);
    if (n === 1) {
      for (let i = 0; i < 8; i += 1) {
        const tap = host.getByText(/TAP TO CONTINUE/i);
        if (await tap.count()) await tap.first().click({ timeout: 1500 }).catch(() => undefined);
        else break;
        await sleep(400);
      }
      const rematchBtn = host.locator('button.vx-cta').filter({ hasText: /Rematch/i });
      await rematchBtn.first().click({ timeout: 8000 });
      const goneUntil = Date.now() + 30000;
      let leftResults = false;
      while (Date.now() < goneUntil) {
        const ht = await host.locator('body').innerText().catch(() => '');
        const gt = await guest.locator('body').innerText().catch(() => '');
        if (!isResults(ht) && !isResults(gt)) {
          leftResults = true;
          break;
        }
        await sleep(400);
      }
      if (!leftResults) throw new Error('rematch did not leave the previous results');
      const [rh, rg] = await Promise.all([waitResults(host, 360000), waitResults(guest, 360000)]);
      const rematchOk = isResults(rh) && isResults(rg) && !/forfeited/i.test(rh + rg)
        && ( /Victory by/i.test(rh) !== /Victory by/i.test(rg) || /Dead heat/i.test(rh + rg) );
      console.log(JSON.stringify({ rematch: rematchOk, leftResults, host: rh.slice(0, 120), guest: rg.slice(0, 120) }));
      if (!rematchOk) throw new Error('rematch did not finish a new match');
    }
    await leaveResults(host);
    await leaveResults(guest);
    await sleep(800);
  }

  const invite = await (await browser.newContext(opts)).newPage();
  const inviteCode = await createLobby(host, 'InviteHost');
  await invite.goto(`${ORIGIN}/join/${inviteCode}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(2500);
  await dismissGates(invite);
  const joinInvite = invite.getByRole('button', { name: /Join the 1v1|Join/i });
  if (await joinInvite.count()) await joinInvite.first().click({ timeout: 8000 }).catch(() => undefined);
  await sleep(1500);
  await dismissGates(invite);
  const nameInput = invite.locator('input').first();
  if (await nameInput.count()) await nameInput.fill('InviteGuest').catch(() => undefined);
  const joinRoom = invite.getByRole('button', { name: /Join lobby|Join the 1v1|Join/i });
  if (await joinRoom.count()) await joinRoom.last().click({ timeout: 8000 }).catch(() => undefined);
  await sleep(2500);
  const inviteBody = await invite.locator('body').innerText();
  const inviteJoined = /PRIVATE ROOM|NOT READY|READY|Waiting for friend|InviteHost/i.test(inviteBody)
    && inviteBody.toUpperCase().includes(inviteCode);
  console.log(JSON.stringify({
    inviteCode,
    inviteJoined,
    inviteSnippet: inviteBody.slice(0, 240),
  }));
  const leaveLobby = async (page) => {
    const leave = page.getByRole('button', { name: /Leave lobby|LEAVE LOBBY/i });
    if (await leave.count()) await leave.first().click({ timeout: 4000 }).catch(() => undefined);
    await sleep(600);
  };
  await leaveLobby(host);
  await leaveLobby(invite);
  await leaveResults(host);
  await leaveResults(guest);
  const forfeitCode = await createLobby(host, 'ForfeitHost');
  await joinLobby(guest, 'ForfeitGuest', forfeitCode);
  await host.getByRole('button', { name: /ready/i }).first().click({ timeout: 12000 });
  await guest.getByRole('button', { name: /ready/i }).first().click({ timeout: 12000 });
  const spinUntil = Date.now() + 45000;
  while (Date.now() < spinUntil) {
    if (await guest.locator('button.cj__spin').count()) break;
    await sleep(300);
  }
  const back = guest.locator('button.tu-back');
  if (await back.count()) await back.first().click({ timeout: 4000 });
  await sleep(500);
  await guest.getByRole('button', { name: /^Forfeit$/i }).first().click({ timeout: 8000 });
  const fhEnd = Date.now() + 20000;
  let fh = '';
  while (Date.now() < fhEnd) {
    fh = await host.locator('body').innerText().catch(() => '');
    if (/forfeited/i.test(fh)) break;
    await sleep(300);
  }
  const fg = await guest.locator('body').innerText().catch(() => '');
  const forfeitOk = /forfeited/i.test(fh) && (/forfeited/i.test(fg) || /FIND OPPONENT|FRIENDS/i.test(fg));
  console.log(JSON.stringify({ forfeit: forfeitOk, host: fh.slice(0, 120), guest: fg.slice(0, 120) }));
  const failed = summary.filter((m) => !m.consistent).length;
  if (failed || !forfeitOk || !inviteJoined) process.exitCode = 1;
} catch (err) {
  console.log(JSON.stringify({
    error: err.message,
    host: (await host.locator('body').innerText().catch(() => '')).slice(0, 500),
    guest: (await guest.locator('body').innerText().catch(() => '')).slice(0, 500),
    summary,
  }));
  process.exitCode = 1;
} finally {
  await browser.close();
}
