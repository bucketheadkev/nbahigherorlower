/**
 * Guest Coach clipboard claim path (no network).
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-guest-daily-claim.ts
 */
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { CustomEvent?: unknown }).CustomEvent = class {
  type: string;
  constructor(type: string) {
    this.type = type;
  }
};
(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  },
  dispatchEvent: () => true,
};
(globalThis as { localStorage?: unknown }).localStorage = (
  globalThis as { window: { localStorage: Storage } }
).window.localStorage;

const xp = await import('../lib/tradeup/xp/storage');
const daily = await import('../lib/tradeup/triviaRun/guestDaily');

store.clear();
xp.detachXpProfileToGuest();
xp.saveXpProfile({
  version: 1,
  totalXp: 0,
  coins: 100,
  awardedRunRefs: [],
  welcomeGranted: true,
});

const before = daily.guestDailyState();
assert.equal(before.login.claimable, true, 'login claimable on fresh guest day');
assert.equal(before.login.next_day, 1);

const claim = daily.guestClaimLogin();
assert.equal(claim.ok, true, 'guest login claim succeeds');
if (claim.ok) {
  assert.equal(claim.coins, 25);
  assert.equal(claim.xp, 10);
  assert.equal(claim.day, 1);
  assert.equal(claim.state.login.claimable, false);
}
assert.equal(xp.getXpCoins(), 125, 'guest coins credited');
assert.ok(xp.getXpProfile().totalXp >= 10, 'guest XP credited');

const again = daily.guestClaimLogin();
assert.equal(again.ok, false, 'no double claim');
if (!again.ok) assert.equal(again.error, 'already_claimed');

const incomplete = daily.guestClaimChallenge('classic');
assert.equal(incomplete.ok, false);
if (!incomplete.ok) assert.equal(incomplete.error, 'incomplete');

daily.guestNoteClassicComplete();
daily.guestNoteTriviaProgress({ clears: 1, correct: 5 });
const ready = daily.guestDailyState();
assert.ok(ready.challenges.every((c) => c.progress >= c.goal), 'all three plays cleared');

const claimed = daily.guestClaimChallenge('classic');
assert.equal(claimed.ok, true);
if (claimed.ok) {
  assert.equal(claimed.coins, 200, 'full three-play bundle');
  assert.ok(claimed.state.challenges.every((c) => c.claimed), 'all plays marked claimed');
}

const dup = daily.guestClaimChallenge('classic');
assert.equal(dup.ok, false);

console.log('PASS  guest daily claim');
