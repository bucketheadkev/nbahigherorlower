/**
 * Local: private 1v1 XP amounts + once-per-matchRef idempotency.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-h2h-xp.ts
 */
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  },
  dispatchEvent: () => true,
};

const { awardH2HMatchXp, h2hMatchXpForOutcome } = await import('../lib/tradeup/xp/award');
const { XP_COMPLETED_RUN } = await import('../lib/tradeup/xp/config');
const { getXpProfile, saveXpProfile } = await import('../lib/tradeup/xp/storage');

saveXpProfile({ version: 1, totalXp: 0, coins: 0, awardedRunRefs: [], welcomeGranted: false });

assert.equal(h2hMatchXpForOutcome('loss'), XP_COMPLETED_RUN);
assert.equal(h2hMatchXpForOutcome('tie'), XP_COMPLETED_RUN);
assert.equal(h2hMatchXpForOutcome('win'), XP_COMPLETED_RUN * 3);

const win = awardH2HMatchXp('h2h:audit:m1', 'win');
assert.equal(win.awarded, true);
assert.equal(win.xp, 150);
assert.equal(getXpProfile().totalXp, 150);

const dup = awardH2HMatchXp('h2h:audit:m1', 'win');
assert.equal(dup.awarded, false);
assert.equal(dup.reason, 'duplicate');
assert.equal(getXpProfile().totalXp, 150);

const loss = awardH2HMatchXp('h2h:audit:m2', 'loss');
assert.equal(loss.awarded, true);
assert.equal(loss.xp, 50);
assert.equal(getXpProfile().totalXp, 200);

const rematch = awardH2HMatchXp('h2h:audit:m3', 'win');
assert.equal(rematch.awarded, true);
assert.equal(rematch.xp, 150);
assert.equal(getXpProfile().totalXp, 350);

console.log('check-h2h-xp: ok');
