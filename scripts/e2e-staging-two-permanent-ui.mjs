#!/usr/bin/env node
/**
 * Staging UI (:3002) — two permanent accounts create/join/ready/match via real UI.
 * Requires staging-backed next server on 127.0.0.1:3002.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:3002';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadEnv() {
  const out = {};
  for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const env = loadEnv();
const url = env.STAGING_SUPABASE_URL;
const anon = env.STAGING_SUPABASE_ANON_KEY;
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY;
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url?.includes('wxifsgypdyrruxybcrcw') || !service || !dbUrl.includes('wxifsgypdyrruxybcrcw')) {
  console.error('staging env incomplete');
  process.exit(2);
}
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

async function makeCreds(tag) {
  const email = `ui_perm_${tag}_${Date.now()}@example.com`;
  const password = `UiPerm_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const name = tag === 'a' ? `PermHost${Date.now().toString(36).slice(-4)}` : `PermGuest${Date.now().toString(36).slice(-4)}`;
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [created.data.user.id, name],
  );
  return { email, password, id: created.data.user.id, name };
}

async function completeUsernameIfNeeded(page, preferredName) {
  const dialog = page.getByRole('dialog', { name: /Choose a username/i });
  if (!(await dialog.count())) return;
  const input = dialog.locator('input').first();
  await input.fill(preferredName);
  await dialog.getByRole('button', { name: /Save Username/i }).click();
  await sleep(1500);
}

async function login(page, email, password, preferredName) {
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error || !signed.data.session) throw new Error(signed.error?.message || 'signIn failed');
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
  await sleep(1800);
  await page.getByRole('button', { name: /tip off|swipe/i }).click({ timeout: 3000 }).catch(() => undefined);
  await sleep(500);
  await completeUsernameIfNeeded(page, preferredName);
}

async function open1v1(page) {
  await page.getByRole('button', { name: /^MODES$/i }).click({ timeout: 8000 });
  await sleep(600);
  await page.getByRole('button', { name: /1V1/i }).first().click({ timeout: 8000 });
  await sleep(1000);
}

async function main() {
  const hostCreds = await makeCreds('a');
  const guestCreds = await makeCreds('b');
  console.log(JSON.stringify({ hostId: hostCreds.id.slice(0, 8), guestId: guestCreds.id.slice(0, 8) }));

  const browser = await chromium.launch({ headless: true });
  const hostCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();

  try {
    await login(host, hostCreds.email, hostCreds.password, hostCreds.name);
    await login(guest, guestCreds.email, guestCreds.password, guestCreds.name);

    await open1v1(host);
    await host.getByRole('button', { name: /Create Lobby|Challenge a Friend/i }).first().click({ timeout: 10000 });
    await sleep(800);
    const hostInput = host.locator('input').first();
    if (await hostInput.count()) {
      await hostInput.fill(hostCreds.name);
      await sleep(300);
    }
    // Confirm create if a second CTA exists
    const createCta = host.getByRole('button', { name: /Create Lobby|Open room|Create room|Continue|Create/i });
    if (await createCta.count()) {
      await createCta.last().click({ timeout: 8000 }).catch(() => undefined);
    }
    // Wait until CREATING finishes and a lobby code appears
    let code = '';
    const createdAt = Date.now();
    while (Date.now() - createdAt < 30000) {
      const body = await host.locator('body').innerText();
      if (/CREATING/i.test(body)) {
        await sleep(500);
        continue;
      }
      if (await host.locator('.h2h-lobby__code').count()) {
        code = (await host.locator('.h2h-lobby__code').innerText()).trim().toUpperCase();
      } else {
        const m = body.match(/\b([A-Z0-9]{5,8})\b/);
        // Prefer codes that aren't common UI words
        if (m && !/CLASSIC|TRIVIA|READY|LOBBY|FRIEND|CREATE|INVITE/.test(m[1])) code = m[1];
      }
      if (code) break;
      await sleep(500);
    }
    if (!code) throw new Error(`no lobby code host=${(await host.locator('body').innerText()).slice(0, 400)}`);
    console.log(JSON.stringify({ step: 'created', code }));

    await open1v1(guest);
    await guest.getByRole('button', { name: /Join with Code/i }).first().click({ timeout: 10000 });
    await sleep(800);
    const inputs = guest.locator('input');
    const n = await inputs.count();
    if (n >= 2) {
      await inputs.nth(0).fill(guestCreds.name);
      await inputs.nth(1).fill(code);
    } else if (n === 1) {
      await inputs.nth(0).fill(code);
    }
    await guest.getByRole('button', { name: /Join lobby|Join|Enter/i }).last().click();
    const joinedAt = Date.now();
    while (Date.now() - joinedAt < 25000) {
      const body = await guest.locator('body').innerText();
      if (/READY|Opponent|Lobby|CODE/i.test(body)) break;
      await sleep(500);
    }

    const start = Date.now();
    let hostBody = '';
    let guestBody = '';
    while (Date.now() - start < 20000) {
      hostBody = await host.locator('body').innerText();
      guestBody = await guest.locator('body').innerText();
      if (/Application error|client-side exception/i.test(hostBody + guestBody)) {
        throw new Error('client crash');
      }
      if (/Opponent joined|READY UP|Cancel ready/i.test(hostBody) && /Opponent joined|READY UP|Cancel ready/i.test(guestBody)) break;
      await sleep(500);
    }
    if (!/Opponent joined|READY UP|Cancel ready/i.test(hostBody)) throw new Error(`host stuck: ${hostBody.slice(0, 400)}`);
    if (!/Opponent joined|READY UP|Cancel ready/i.test(guestBody)) throw new Error(`guest stuck: ${guestBody.slice(0, 400)}`);
    console.log(JSON.stringify({ step: 'mutual_recognition', ok: true }));

    await host.getByRole('button', { name: /^Ready up$/i }).click();
    await guest.getByRole('button', { name: /^Ready up$/i }).click();

    const matchStart = Date.now();
    while (Date.now() - matchStart < 25000) {
      hostBody = await host.locator('body').innerText();
      guestBody = await guest.locator('body').innerText();
      if (/TEAM ERA|YOUR TURN|spins first|Half court/i.test(hostBody) && /TEAM ERA|YOUR TURN|spins first|Half court/i.test(guestBody)) {
        console.log(JSON.stringify({ step: 'PASS_match_entered' }));
        return;
      }
      await sleep(500);
    }
    throw new Error(`match not entered host=${hostBody.slice(0, 300)} guest=${guestBody.slice(0, 300)}`);
  } catch (err) {
    console.error(JSON.stringify({
      FAIL: String(err?.message || err),
      host: (await host.locator('body').innerText().catch(() => '')).slice(0, 700),
      guest: (await guest.locator('body').innerText().catch(() => '')).slice(0, 700),
    }, null, 2));
    process.exitCode = 1;
  } finally {
    await browser.close();
    try {
      await admin.auth.admin.deleteUser(hostCreds.id);
      await admin.auth.admin.deleteUser(guestCreds.id);
    } catch {
      /* ignore */
    }
    await db.end().catch(() => undefined);
  }
}

await main();
