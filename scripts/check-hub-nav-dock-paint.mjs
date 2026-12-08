/**
 * Rendering regression: tab labels with visibility:visible!important must not
 * paint through a hidden dock, and body::after must follow data-hub-dock.
 *
 * Loads the real home-v2.css rules (not a stub hide class string check).
 * Run: node scripts/check-hub-nav-dock-paint.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const homeV2 = readFileSync(resolve(root, 'app/home-v2.css'), 'utf8');
const themeNavy = readFileSync(resolve(root, 'app/theme-navy.css'), 'utf8');

assert.match(
  homeV2,
  /\.oneb-tabbar-host \.oneb-tabbar\.oneb-tabbar--penta \.oneb-tabbar__label[\s\S]*?visibility:\s*visible\s*!important/,
  'fixture requires the real label visibility:visible!important rule',
);

const fixtureCss = `
${homeV2}
${themeNavy}
html, body { margin: 0; height: 100%; background: #010814; }
.probe-settings {
  position: fixed; inset: 0; z-index: 120; background: rgba(0,20,60,0.92);
}
`;

function pageHtml({ hubDock, includeHost, includeSettings }) {
  return `<!doctype html>
<html data-platform="native" data-hub-dock="${hubDock}">
<head>
<meta charset="utf-8" />
<style>${fixtureCss}</style>
</head>
<body class="rh7">
  ${includeSettings ? '<div class="settings-drawer settings-drawer--screen probe-settings" role="dialog">Settings</div>' : ''}
  ${
    includeHost
      ? `<div class="oneb-tabbar-host">
    <nav class="oneb-tabbar oneb-tabbar--tri oneb-tabbar--penta oneb-tabbar--ios" aria-label="Main">
      <button type="button" class="oneb-tabbar__item is-active">
        <span class="oneb-tabbar__icon">•</span>
        <span class="oneb-tabbar__label">Home</span>
      </button>
      <button type="button" class="oneb-tabbar__item">
        <span class="oneb-tabbar__icon">•</span>
        <span class="oneb-tabbar__label">Shop</span>
      </button>
    </nav>
  </div>`
      : ''
  }
</body>
</html>`;
}

async function measure(page) {
  return page.evaluate(() => {
    const host = document.querySelector('.oneb-tabbar-host');
    const label = document.querySelector('.oneb-tabbar__label');
    const bodyAfter = getComputedStyle(document.body, '::after');
    const labelStyle = label ? getComputedStyle(label) : null;
    const hostStyle = host ? getComputedStyle(host) : null;
    const labelBox = label ? label.getBoundingClientRect() : null;
    return {
      hubDock: document.documentElement.dataset.hubDock || null,
      hostPresent: Boolean(host),
      hostDisplay: hostStyle?.display ?? null,
      labelPresent: Boolean(label),
      labelVisibility: labelStyle?.visibility ?? null,
      labelDisplay: labelStyle?.display ?? null,
      labelWidth: labelBox ? labelBox.width : 0,
      labelHeight: labelBox ? labelBox.height : 0,
      afterContent: bodyAfter.content,
      afterDisplay: bodyAfter.display,
      afterHeight: bodyAfter.height,
    };
  });
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

try {
  // 1) App contract when splash/settings hide the dock: host unmounted + data-hub-dock=hidden
  await page.setContent(pageHtml({ hubDock: 'hidden', includeHost: false, includeSettings: true }), {
    waitUntil: 'load',
  });
  const splashLike = await measure(page);
  assert.equal(splashLike.hubDock, 'hidden');
  assert.equal(splashLike.hostPresent, false, 'dock subtree absent while hidden');
  assert.equal(splashLike.labelPresent, false, 'no labels to paint while hidden');
  assert.ok(
    splashLike.afterContent === 'none' || splashLike.afterDisplay === 'none',
    `body::after gated off when hub-dock hidden (content=${splashLike.afterContent}, display=${splashLike.afterDisplay})`,
  );

  // 2) CSS backstop: even if a host leaked into the DOM with label visibility:visible!important,
  // data-hub-dock=hidden + display:none must collapse paint (labels cannot override display:none).
  await page.setContent(pageHtml({ hubDock: 'hidden', includeHost: true, includeSettings: true }), {
    waitUntil: 'load',
  });
  const leakedHost = await measure(page);
  assert.equal(leakedHost.hostDisplay, 'none', 'hidden hub-dock forces host display:none');
  assert.equal(leakedHost.labelVisibility, 'visible', 'label rule still wants visibility:visible');
  assert.ok(
    leakedHost.labelWidth === 0 && leakedHost.labelHeight === 0,
    `label must not paint through display:none parent (box ${leakedHost.labelWidth}x${leakedHost.labelHeight})`,
  );
  assert.ok(
    leakedHost.afterContent === 'none' || leakedHost.afterDisplay === 'none',
    'body::after stays off with settings + hidden dock',
  );

  // 3) Visible dock: labels paint, decoration can exist
  await page.setContent(pageHtml({ hubDock: 'visible', includeHost: true, includeSettings: false }), {
    waitUntil: 'load',
  });
  const visible = await measure(page);
  assert.notEqual(visible.hostDisplay, 'none');
  assert.ok(visible.labelWidth > 0 && visible.labelHeight > 0, 'labels paint when dock visible');
  assert.notEqual(visible.afterContent, 'none', 'body::after active when hub-dock visible');

  console.log('check-hub-nav-dock-paint: ok');
} finally {
  await browser.close();
}
