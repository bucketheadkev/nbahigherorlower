/**
 * Regression: hub dock stays hidden under splash/overlays and Home clears the dock once.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-hub-nav-layout.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const appSrc = readFileSync(resolve('components/tradeup/TradeUpApp.tsx'), 'utf8');
const navSrc = readFileSync(resolve('components/tradeup/MobileBottomNav.tsx'), 'utf8');
const homeSrc = readFileSync(resolve('components/tradeup/TradeUpHome.tsx'), 'utf8');
const homeV2 = readFileSync(resolve('app/home-v2.css'), 'utf8');
const homeRh7 = readFileSync(resolve('app/home-rh7.css'), 'utf8');

assert.match(appSrc, /navHiddenByScreen\s*=\s*showSplash/, 'splash hides dock via screen state');
assert.match(appSrc, /is-nav-hidden/, 'host uses is-nav-hidden');
assert.match(appSrc, /interactive=\{!navHidden\}/, 'nav interactive gated by occlusion');
assert.match(appSrc, /inert=\{navHidden \? true : undefined\}/, 'inert when dock is hidden');
assert.match(appSrc, /\.settings-drawer/, 'settings drawer occludes dock');
assert.match(appSrc, /\.settings-name-modal/, 'auth/name modals occlude dock');
assert.match(appSrc, /\.rh3-sheet/, 'modes sheet occludes dock');
assert.match(appSrc, /\.cc-sheet/, 'clipboard sheet occludes dock');
assert.match(appSrc, /\.hof-overlay/, 'hall of fame overlay occludes dock');
assert.match(appSrc, /\.ap\[role="dialog"\]/, 'account profile occludes dock');
assert.match(appSrc, /\.pp\[role="dialog"\]/, 'progression panel occludes dock');
assert.doesNotMatch(
  appSrc,
  /is-under-splash/,
  'splash occlusion is not the old pointer-events-only under-splash class',
);

assert.match(navSrc, /interactive\?: boolean/, 'MobileBottomNav accepts interactive');
assert.match(navSrc, /if \(!interactive\) return/, 'activate/taps ignored when not interactive');
assert.match(navSrc, /tabIndex=\{interactive \? undefined : -1\}/, 'hidden dock tabs are not tabbable');

assert.match(homeV2, /\.oneb-tabbar-host\.is-nav-hidden/, 'CSS hides is-nav-hidden host');
assert.match(homeV2, /body:has\(\.settings-drawer\) \.oneb-tabbar-host/, 'CSS settings hide');
assert.match(homeV2, /body:has\(\.settings-name-modal\) \.oneb-tabbar-host/, 'CSS modal hide');
assert.match(homeV2, /body:has\(\.rh3-sheet\) \.oneb-tabbar-host/, 'CSS modes hide');
assert.match(homeV2, /visibility:\s*hidden\s*!important/, 'hidden dock is not painted');
assert.match(homeV2, /pointer-events:\s*none\s*!important/, 'hidden dock ignores taps');

assert.match(
  homeRh7,
  /--rh7-tab-clear:\s*calc\(\s*var\(--home-tabbar-h,\s*calc\(3\.25rem \+ env\(safe-area-inset-bottom/,
  'Home clearance fallback is dock content + safe-area once',
);
assert.match(homeSrc, /--home-tabbar-h/, 'Home publishes measured dock height');
assert.match(homeSrc, /\[revealed, active\]/, 'Home remasures after splash / tab focus');
assert.match(
  homeSrc,
  /measured < Math\.max\(40,\s*Math\.round\(rect\.height\) - 2\)/,
  'Home rejects undersized dock measurements',
);

console.log('check-hub-nav-layout: ok');
