/**
 * Regression: hub dock visibility + Home clearance contract.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-hub-nav-layout.ts
 *
 * Rendering of label CSS vs hide rules lives in check-hub-nav-dock-paint.mjs (Playwright).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const appSrc = readFileSync(resolve('components/tradeup/TradeUpApp.tsx'), 'utf8');
const homeSrc = readFileSync(resolve('components/tradeup/TradeUpHome.tsx'), 'utf8');
const homeV2 = readFileSync(resolve('app/home-v2.css'), 'utf8');
const homeRh7 = readFileSync(resolve('app/home-rh7.css'), 'utf8');
const themeNavy = readFileSync(resolve('app/theme-navy.css'), 'utf8');
const onebTheme = readFileSync(resolve('app/oneb-theme.css'), 'utf8');

assert.match(appSrc, /navHiddenByScreen\s*=\s*showSplash/, 'splash hides dock via screen state');
assert.match(appSrc, /dockVisible\s*=\s*showTabs\s*&&\s*!navHidden/, 'one dockVisible state');
assert.match(appSrc, /dataset\.hubDock\s*=\s*dockVisible \? 'visible' : 'hidden'/, 'html data-hub-dock synced');
assert.match(appSrc, /\{dockVisible \? \(/, 'dock subtree conditionally rendered');
assert.doesNotMatch(appSrc, /is-nav-hidden/, 'app unmounts dock instead of is-nav-hidden class');
assert.doesNotMatch(appSrc, /interactive=\{!navHidden\}/, 'app unmounts dock instead of interactive gate');
assert.doesNotMatch(appSrc, /inert=\{navHidden/, 'app unmounts dock instead of inert hide');
assert.match(appSrc, /\.settings-drawer/, 'settings drawer occludes dock');
assert.match(appSrc, /\.settings-name-modal/, 'auth/name modals occlude dock');
assert.match(appSrc, /\.rh3-sheet/, 'modes sheet occludes dock');

assert.match(
  homeV2,
  /html\[data-hub-dock=['"]hidden['"]\] \.oneb-tabbar-host[\s\S]*?display:\s*none\s*!important/,
  'CSS backstop uses display:none when hub-dock hidden',
);
assert.match(
  homeV2,
  /visibility:\s*visible\s*!important/,
  'label CSS still forces visibility:visible (the bug class of rule)',
);
assert.doesNotMatch(
  homeV2,
  /\.oneb-tabbar-host\.is-nav-hidden,\s*\nbody:has\(\.settings-drawer\)[\s\S]*?visibility:\s*hidden\s*!important/,
  'old visibility:hidden host hide path removed',
);
assert.match(
  homeV2,
  /html\[data-platform="native"\]\[data-hub-dock="visible"\] body::after/,
  'native dock decoration gated by data-hub-dock=visible',
);
assert.match(
  homeV2,
  /html\[data-platform="native"\]\[data-hub-dock="hidden"\] body::after/,
  'native dock decoration suppressed when hub-dock hidden',
);

assert.match(
  themeNavy,
  /html\[data-platform="native"\]\[data-hub-dock="visible"\] body::after/,
  'theme-navy decoration follows data-hub-dock',
);
assert.match(
  onebTheme,
  /html\[data-hub-dock=['"]hidden['"]\] \.oneb-tabbar-host[\s\S]*?display:\s*none\s*!important/,
  'oneb-theme display:none backstop',
);

assert.match(
  homeRh7,
  /--rh7-tab-clear:\s*calc\(\s*var\(--home-tabbar-h,\s*calc\(3\.25rem \+ env\(safe-area-inset-bottom/,
  'Home clearance fallback is dock content + safe-area once',
);
assert.match(homeSrc, /--home-tabbar-h/, 'Home publishes measured dock height');
assert.match(
  homeSrc,
  /Dock unmounts during splash\/overlays — keep last --home-tabbar-h/,
  'Home clearance survives dock unmount',
);
assert.match(homeSrc, /\[revealed, active\]/, 'Home remasures after splash / tab focus');

console.log('check-hub-nav-layout: ok');
