/**
 * Local XP / Bank isolation checks (no network).
 *   npm run check:xp-isolation
 */
import assert from 'node:assert/strict';

const store = new Map<string, string>();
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
const bank = await import('../lib/tradeup/bank');

store.clear();

// --- Guest earns XP + Bank ---
xp.saveXpProfile({
  version: 1,
  totalXp: 5000,
  coins: 80,
  awardedRunRefs: ['guest-run'],
  welcomeGranted: true,
});
assert.ok(xp.getXpProgress().level > 1, 'guest has elevated level');
assert.ok(bank.appendLocalLedger({ ref: 'guest-roll', amount: 745_000_000, kind: 'classic_run_bonus' }));
assert.equal(bank.getBankBalance(), 745_000_000, 'guest bank shows its own rollover');

// --- Bind registered A: must not inherit guest XP/Bank ---
xp.prepareLocalXpForAccountBind();
xp.bindXpProfileOwner('user-a');
assert.equal(xp.getXpProfile().totalXp, 0, 'new account A starts at 0 XP');
assert.equal(xp.getXpProgress().level, 1, 'new account A starts at level 1');
assert.equal(xp.getXpProfile().coins, 0, 'new account A starts at 0 coins');
assert.equal(bank.getBankBalance(), 0, 'account A local bank starts empty (server is SST)');

xp.saveXpProfile({
  version: 1,
  totalXp: 1200,
  coins: 40,
  awardedRunRefs: ['a-run'],
  welcomeGranted: true,
});
assert.ok(bank.appendLocalLedger({ ref: 'a-trivia', amount: 25_000_000, kind: 'trivia_bonus' }));
assert.equal(bank.getBankBalance(), 25_000_000, 'account A device bank is its own');
const levelA = xp.getXpProgress().level;

// --- Switch to registered B ---
xp.bindXpProfileOwner('user-b');
assert.equal(xp.getXpProfile().totalXp, 0, 'account B does not inherit A');
assert.equal(xp.getXpProgress().level, 1, 'account B starts at level 1');
assert.equal(bank.getBankBalance(), 0, 'account B does not inherit A bank');
assert.ok(bank.appendLocalLedger({ ref: 'b-roll', amount: 10_000_000, kind: 'classic_run_bonus' }));
assert.equal(bank.getBankBalance(), 10_000_000);

// --- Back to A ---
xp.bindXpProfileOwner('user-a');
assert.equal(xp.getXpProfile().totalXp, 1200, 'returning to A restores XP');
assert.equal(xp.getXpProgress().level, levelA, 'returning to A restores level');
assert.equal(bank.getBankBalance(), 25_000_000, 'returning to A restores A bank only');

// --- Sign out → guest: prior guest $745M must still be there, without A/B money ---
xp.detachXpProfileToGuest();
assert.equal(xp.getActiveXpOwner(), 'guest');
assert.equal(xp.getXpProfile().totalXp, 5000, 'guest bucket preserved');
assert.equal(bank.getBankBalance(), 745_000_000, 'guest bank preserved; no registered bleed');

assert.equal(bank.challengeReward('elite-company'), 0, 'achievement cash disabled');
assert.equal(bank.challengeReward('hit-1b'), 0, 'hit-1b cash disabled');

console.log('xp-account-isolation: ALL PASS');
