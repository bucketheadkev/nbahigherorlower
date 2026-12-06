/**
 * Guest perk purchase persistence + account isolation (no network).
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-perk-purchase-persistence.ts
 */
import assert from 'node:assert/strict';

const store = new Map<string, string>();
class FakeCustomEvent {
  type: string;
  constructor(type: string) {
    this.type = type;
  }
}
(globalThis as { CustomEvent?: unknown }).CustomEvent = FakeCustomEvent;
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
  CustomEvent: FakeCustomEvent,
};
(globalThis as { localStorage?: unknown }).localStorage = (
  globalThis as { window: { localStorage: Storage } }
).window.localStorage;

const xp = await import('../lib/tradeup/xp/storage');
const perks = await import('../lib/tradeup/perkInventory');

store.clear();
xp.detachXpProfileToGuest();
xp.saveXpProfile({
  version: 1,
  totalXp: 0,
  coins: 10_000,
  awardedRunRefs: [],
  welcomeGranted: true,
});

// --- Guest: every individual pack ---
assert.equal(await perks.buyPerkPack('double_draft'), true, 'guest buy double_draft');
assert.equal(xp.getXpCoins(), 10_000 - 500, 'guest coins after double_draft');
assert.equal(perks.getPerkStock('double_draft'), 5);

assert.equal(await perks.buyPerkPack('xray'), true, 'guest buy xray');
assert.equal(xp.getXpCoins(), 10_000 - 500 - 600, 'guest coins after xray');
assert.equal(perks.getPerkStock('xray'), 5);

assert.equal(await perks.buyPerkPack('player_swap'), true, 'guest buy player_swap');
assert.equal(xp.getXpCoins(), 10_000 - 500 - 600 - 750, 'guest coins after player_swap');
assert.equal(perks.getPerkStock('player_swap'), 5);

// Persist across "refresh" (re-import / re-read storage)
assert.equal(perks.getPerkInventory().double_draft, 5);
assert.equal(xp.getXpCoins(), 8150);

// Insufficient coins
xp.saveXpProfile({ ...xp.getXpProfile(), coins: 100 });
assert.equal(await perks.buyPerkPack('double_draft'), false, 'reject insufficient');
assert.equal(perks.getPerkStock('double_draft'), 5, 'no free grant on insufficient');
assert.equal(xp.getXpCoins(), 100, 'no charge on insufficient');

// Ultimate bundle
xp.saveXpProfile({ ...xp.getXpProfile(), coins: 3000 });
assert.equal(await perks.buyUltimatePerkBundle(), true, 'guest buy bundle');
assert.equal(xp.getXpCoins(), 0);
assert.equal(perks.getPerkStock('double_draft'), 15);
assert.equal(perks.getPerkStock('xray'), 15);
assert.equal(perks.getPerkStock('player_swap'), 15);

// Double-buy while in-flight is blocked by module lock; sequential insufficient after spend
assert.equal(await perks.buyUltimatePerkBundle(), false, 'reject second bundle with 0 coins');
assert.equal(perks.getPerkStock('double_draft'), 15, 'no duplicate grant');

// --- Account isolation: guest inventory must not bleed into registered A ---
const guestInv = { ...perks.getPerkInventory() };
xp.prepareLocalXpForAccountBind();
xp.bindXpProfileOwner('user-a');
xp.saveXpProfile({
  version: 1,
  totalXp: 0,
  coins: 5000,
  awardedRunRefs: [],
  welcomeGranted: true,
});
assert.deepEqual(perks.getPerkInventory(), perks.EMPTY_PERK_INVENTORY, 'A starts with empty perk cache');

// Simulate A local grant (guest path only used when not permanent — here no session so local)
assert.equal(await perks.buyPerkPack('xray'), true);
assert.equal(perks.getPerkStock('xray'), 5);
assert.equal(xp.getXpCoins(), 4400);

xp.bindXpProfileOwner('user-b');
assert.deepEqual(perks.getPerkInventory(), perks.EMPTY_PERK_INVENTORY, 'B does not inherit A perks');

xp.bindXpProfileOwner('user-a');
assert.equal(perks.getPerkStock('xray'), 5, 'A perks restored');

xp.detachXpProfileToGuest();
assert.deepEqual(perks.getPerkInventory(), guestInv, 'guest perks restored after sign-out');

console.log('PASS  perk purchase persistence + isolation');
