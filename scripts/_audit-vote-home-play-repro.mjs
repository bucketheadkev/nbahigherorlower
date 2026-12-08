/**
 * Focused regression: Home → Modes → Community Vote → Back → PLAY → Classic (×N).
 * Normal UI only — no hard-nav, no Escape-as-back, no tip-off shortcut, no force clicks.
 *
 *   node scripts/_audit-vote-home-play-repro.mjs
 *   VOTE_PLAY_LOOPS=8 node scripts/_audit-vote-home-play-repro.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:3002';
const STG = 'wxifsgypdyrruxybcrcw';
const LOOPS = Math.max(1, Number(process.env.VOTE_PLAY_LOOPS || 6));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|["']$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
if (!url.includes(STG) || !anon || !service) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const email = `vote.play.${Date.now()}@example.com`;
const password = `VotePlay_${Math.random().toString(36).slice(2)}9!`;
const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
const uid = created.data.user.id;

const outDir = path.join(ROOT, 'docs');
const consoleErrors = [];
const pageErrors = [];
const failedReqs = [];

/** Hub is interactive when intro is not capturing pointer events and PLAY is the top hit target. */
async function waitForHubReady(page, timeout = 35000) {
  const t0 = Date.now();
  await page.waitForSelector('.oneb-intro', { state: 'attached', timeout: 8000 }).catch(() => null);
  const remaining = Math.max(10000, timeout - (Date.now() - t0));
  await page.waitForFunction(
    () => {
      const nameModal = document.querySelector(
        '.settings-name-modal, .prr[role="dialog"], [aria-label="Choose a username"], [aria-label*="username" i][role="dialog"]',
      );
      if (nameModal) {
        const st = getComputedStyle(nameModal);
        if (st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0) return false;
      }
      const intro = document.querySelector('.oneb-intro');
      if (intro && !intro.classList.contains('is-exiting')) {
        const pe = getComputedStyle(intro).pointerEvents;
        if (pe !== 'none') return false;
      }
      const play = document.querySelector('button.rh9-cta--play');
      if (!play || play.disabled) return false;
      const st = getComputedStyle(play);
      if (st.visibility === 'hidden' || Number(st.opacity) < 0.85) return false;
      const r = play.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return false;
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!top) return false;
      return play === top || play.contains(top);
    },
    { timeout: remaining },
  );
}

async function probe(page) {
  return page.evaluate(() => {
    const play = [...document.querySelectorAll('button')].find((b) =>
      /^PLAY$/i.test((b.textContent || '').trim()),
    );
    const rect = play?.getBoundingClientRect();
    let topAtPlay = null;
    if (rect) {
      const el = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      topAtPlay = el
        ? {
            tag: el.tagName,
            cls: String(el.className).slice(0, 90),
            text: (el.textContent || '').trim().slice(0, 40),
          }
        : null;
    }
    const intro = document.querySelector('.oneb-intro');
    return {
      bodyHead: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 220),
      hasPlay: !!play,
      playDisabled: play ? play.disabled : null,
      playReceivesHit:
        !!play &&
        !!topAtPlay &&
        (play === document.elementFromPoint(
          play.getBoundingClientRect().left + play.getBoundingClientRect().width / 2,
          play.getBoundingClientRect().top + play.getBoundingClientRect().height / 2,
        ) ||
          play.contains(
            document.elementFromPoint(
              play.getBoundingClientRect().left + play.getBoundingClientRect().width / 2,
              play.getBoundingClientRect().top + play.getBoundingClientRect().height / 2,
            ),
          )),
      topAtPlay,
      introBlocking: !!(intro && !intro.classList.contains('is-exiting') && getComputedStyle(intro).pointerEvents !== 'none'),
      dialog: document.querySelector('[role="dialog"]')
        ? {
            label:
              document.querySelector('[role="dialog"]')?.getAttribute('aria-label') ||
              document.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby'),
            cls: String(document.querySelector('[role="dialog"]')?.className || '').slice(0, 80),
          }
        : null,
      voting: /Community Vote|decade|1970/i.test(document.body.innerText || ''),
      classic: /\bSPIN\b|\bPICKS\b/i.test(document.body.innerText || ''),
      hub: !!play && /CHASE/i.test(document.body.innerText || ''),
    };
  });
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
page.on('requestfailed', (req) => {
  const u = req.url();
  if (/supabase\.co|\/api\//.test(u)) failedReqs.push({ url: u.slice(0, 160), err: req.failure()?.errorText });
});

const report = { loops: LOOPS, results: [], consoleErrors, pageErrors, failedReqs };

try {
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  const projectRef = new URL(url).hostname.split('.')[0];
  await page.goto(`${ORIGIN}/?replaySplash=0`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ storageKey, session }) => localStorage.setItem(storageKey, JSON.stringify(session)),
    { storageKey: `sb-${projectRef}-auth-token`, session: signed.data.session },
  );
  await page.reload({ waitUntil: 'domcontentloaded' });

  // Username gate (blocks Modes until saved)
  const userBox = page.getByRole('textbox', { name: /username/i });
  try {
    await userBox.first().waitFor({ state: 'visible', timeout: 12000 });
    await userBox.first().fill(`vp${Date.now().toString(36).slice(-6)}`);
    await page.getByRole('button', { name: /Save Username/i }).click({ timeout: 8000 });
  } catch {
    /* already named or guest path */
  }
  await page.getByRole('button', { name: /continue as guest/i }).click({ timeout: 2500 }).catch(() => undefined);

  // Claim any progression reward overlay that can cover PLAY/MODES.
  for (let i = 0; i < 6; i++) {
    const reward = page.locator('.prr[role="dialog"]').first();
    if (!(await reward.isVisible().catch(() => false))) break;
    await reward.click({ timeout: 2000 }).catch(() => undefined);
    await sleep(400);
  }
  await waitForHubReady(page);
  report.bootProbe = await probe(page);
  console.log('BOOT', JSON.stringify(report.bootProbe));

  for (let i = 1; i <= LOOPS; i++) {
    const row = { i, status: 'FAIL', probes: {} };
    try {
      for (let i = 0; i < 4; i++) {
        const reward = page.locator('.prr[role="dialog"]').first();
        if (!(await reward.isVisible().catch(() => false))) break;
        await reward.click({ timeout: 2000 }).catch(() => undefined);
        await sleep(400);
      }
      await waitForHubReady(page);
      row.probes.hub = await probe(page);

      await page.getByRole('button', { name: /^MODES$/i }).click({ timeout: 8000 });
      await page.getByRole('button', { name: /Community Vote/i }).first().waitFor({ state: 'visible', timeout: 5000 });
      await page.getByRole('button', { name: /Community Vote/i }).first().click();
      await page.getByRole('button', { name: /^Back$/i }).first().waitFor({ state: 'visible', timeout: 10000 });
      row.probes.onVote = await probe(page);

      await page.getByRole('button', { name: /^Back$/i }).first().click();
      await waitForHubReady(page);
      row.probes.afterBack = await probe(page);

      const playBtn = page.getByRole('button', { name: /^PLAY$/i });
      await playBtn.waitFor({ state: 'visible', timeout: 8000 });
      if (!(await playBtn.isEnabled())) throw new Error('PLAY disabled');
      await page.evaluate(() => {
        window.__playClicks = 0;
        const play = [...document.querySelectorAll('button')].find((b) =>
          /^PLAY$/i.test((b.textContent || '').trim()),
        );
        play?.addEventListener('click', () => {
          window.__playClicks += 1;
        }, true);
      });
      await playBtn.click({ timeout: 8000 });
      row.playClicks = await page.evaluate(() => window.__playClicks || 0);

      await page.waitForFunction(
        () => /\bSPIN\b|\bPICKS\b/i.test(document.body.innerText || ''),
        { timeout: 12000 },
      );
      row.probes.afterPlay = await probe(page);
      row.status = row.probes.afterPlay.classic && row.playClicks > 0 ? 'PASS' : 'FAIL';

      // Return via Classic Home/Back control
      const homeBack = page.getByRole('button', { name: /Home|Back to home|^Back$/i }).first();
      await homeBack.click({ timeout: 8000 });
      await waitForHubReady(page);
    } catch (e) {
      row.status = 'FAIL';
      row.error = String(e?.message || e).slice(0, 400);
      row.probes.fail = await probe(page).catch(() => null);
      await page
        .screenshot({ path: path.join(outDir, `_audit_vote_home_play_fail_${i}.png`), fullPage: true })
        .catch(() => undefined);
      // Soft recover for next loop without hard-nav if possible
      await page.keyboard.press('Escape').catch(() => undefined);
      const recoverBack = page.getByRole('button', { name: /Home|Back to home|^Back$/i }).first();
      if (await recoverBack.isVisible().catch(() => false)) {
        await recoverBack.click({ timeout: 3000 }).catch(() => undefined);
      }
      await waitForHubReady(page).catch(() => undefined);
    }
    report.results.push(row);
    console.log(`${row.status}  VOTE_HOME_PLAY_${i}  clicks=${row.playClicks ?? 0}  ${row.error || ''}`.trim());
  }

  report.passCount = report.results.filter((r) => r.status === 'PASS').length;
  report.failCount = report.results.filter((r) => r.status !== 'PASS').length;
  report.result = report.failCount === 0 ? 'PASS' : 'FAIL';
} catch (e) {
  report.result = 'ERROR';
  report.error = String(e?.message || e);
} finally {
  await browser.close().catch(() => undefined);
  try {
    await admin.auth.admin.deleteUser(uid);
  } catch {
    /* ignore */
  }
}

const outPath = path.join(outDir, '_audit_vote_home_play_repro.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ result: report.result, passCount: report.passCount, failCount: report.failCount, outPath }, null, 2));
process.exit(report.result === 'PASS' ? 0 : 1);
