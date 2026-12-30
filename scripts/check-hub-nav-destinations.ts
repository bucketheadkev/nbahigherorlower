/**
 * Regression: hub tab destinations are stable ids, not visual indices.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-hub-nav-destinations.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const navSrc = readFileSync(resolve('components/tradeup/MobileBottomNav.tsx'), 'utf8');
const appSrc = readFileSync(resolve('components/tradeup/TradeUpApp.tsx'), 'utf8');

const expectedOrder = ['players', 'board', 'home', 'rivals', 'shop'] as const;

for (const id of expectedOrder) {
  assert.match(navSrc, new RegExp(`id: '${id}'`), `TABS declares ${id}`);
  assert.match(navSrc, new RegExp(`data-tab=\\{tab\\.id\\}`), 'buttons expose data-tab from id');
}

assert.match(navSrc, /parseTabId\(e\.currentTarget\.dataset\.tab\)/, 'activate reads data-tab, not index');
assert.match(navSrc, /onChangeRef\.current\(tab\)/, 'destination applied synchronously');
assert.doesNotMatch(navSrc, /requestAnimationFrame\(\(\) => onChange/, 'no deferred onChange race');
// Dock unmounts while splash/overlays own the screen; interactive remains a hard off-switch.

assert.match(appSrc, /hubTab === 'board'[\s\S]*LeaderboardHub/, 'board → Leaderboard and Wall of Fame');
assert.match(appSrc, /hubTab === 'shop'[\s\S]*ShopScreen/, 'shop → Shop');
assert.match(appSrc, /hubTab === 'players'[\s\S]*PlayerHubScreen/, 'players → Player Hub');
assert.match(appSrc, /hubTab === 'rivals'[\s\S]*RivalsScreen/, 'rivals → Rivals');
assert.match(appSrc, /hubTab === 'cups'[\s\S]*CashCupsScreen/, 'cups → Bounty');
assert.match(appSrc, /onOpenBounty=\{handleOpenCups\}/, 'Bounty opens from Home');
assert.match(appSrc, /onOpenMyRuns=\{handleOpenMyRuns\}/, 'My Runs stays reachable from Profile');
assert.match(appSrc, /hubTab === 'runs'[\s\S]*MyRunsScreen/, 'runs → My Runs');

const tabs = navSrc.slice(navSrc.indexOf('const TABS'));
const order = [...tabs.slice(0, tabs.indexOf('];')).matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
assert.deepEqual(order, [...expectedOrder], 'dock order');

console.log('check-hub-nav-destinations: ok');
