/**
 * Regression: hub tab destinations are stable ids, not visual indices.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-hub-nav-destinations.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const navSrc = readFileSync(resolve('components/tradeup/MobileBottomNav.tsx'), 'utf8');
const appSrc = readFileSync(resolve('components/tradeup/TradeUpApp.tsx'), 'utf8');

const expectedOrder = ['runs', 'board', 'home', 'wall', 'shop'] as const;

for (const id of expectedOrder) {
  assert.match(navSrc, new RegExp(`id: '${id}'`), `TABS declares ${id}`);
  assert.match(navSrc, new RegExp(`data-tab=\\{tab\\.id\\}`), 'buttons expose data-tab from id');
}

assert.match(navSrc, /parseTabId\(e\.currentTarget\.dataset\.tab\)/, 'activate reads data-tab, not index');
assert.match(navSrc, /onChangeRef\.current\(tab\)/, 'destination applied synchronously');
assert.doesNotMatch(navSrc, /requestAnimationFrame\(\(\) => onChange/, 'no deferred onChange race');
// Dock unmounts while splash/overlays own the screen; interactive remains a hard off-switch.

assert.match(appSrc, /hubTab === 'board'[\s\S]*LeaderboardScreen/, 'board → Leaderboard');
assert.match(appSrc, /hubTab === 'shop'[\s\S]*ShopScreen/, 'shop → Shop');
assert.match(appSrc, /hubTab === 'runs'[\s\S]*MyRunsScreen/, 'runs → My Runs');
assert.match(appSrc, /hubTab === 'wall'[\s\S]*WallOfFamePage/, 'wall → Wall of Fame');

const tabIndexBlock = navSrc.slice(navSrc.indexOf('TAB_INDEX'), navSrc.indexOf('parseTabId'));
assert.match(tabIndexBlock, /runs:\s*0/);
assert.match(tabIndexBlock, /board:\s*1/);
assert.match(tabIndexBlock, /home:\s*2/);
assert.match(tabIndexBlock, /wall:\s*3/);
assert.match(tabIndexBlock, /shop:\s*4/);

console.log('check-hub-nav-destinations: ok');
