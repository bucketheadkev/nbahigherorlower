/**
 * Buying and restoring the permanent Remove Ads product.
 *
 * Nothing new is sold or stored here: it is REMOVE_ADS_PRODUCT through `buyProduct`, and the
 * entitlement only ever arrives from the server-verified path in entitlements.ts.
 */

import { REMOVE_ADS_PRODUCT } from './catalog';
import { buyProduct, loadCoinProducts, shopConfigured, syncPendingPurchases } from './coinPurchases';
import { hasAdFreeAccess, hasPremium, hasProActive, hasRemoveAds, restorePurchases, syncEntitlements } from './entitlements';

export type RemoveAdsResult =
  | 'unlocked'
  | 'cancelled'
  /** Ask to Buy: waiting on a parent. */
  | 'pending'
  /** Paid, but our server hasn't confirmed it yet. */
  | 'unconfirmed'
  /** An active Pro period already covers it, so nothing is sold. */
  | 'membership'
  | 'unavailable'
  | 'failed';

export type RestoreRemoveAdsResult = 'unlocked' | 'membership' | 'none' | 'unavailable';

/** Owned for good. The server also reports remove_ads during a Pro period, and that one ends. */
export function ownsNoAds(): boolean {
  return hasPremium() || (hasRemoveAds() && !hasProActive());
}

let inFlight: Promise<RemoveAdsResult> | null = null;
let unconfirmed = false;

/** The purchase already running, if any: a reopened screen joins it instead of starting another. */
export function removeAdsInFlight(): Promise<RemoveAdsResult> | null {
  return inFlight;
}

export function buyRemoveAds(accountId: string): Promise<RemoveAdsResult> {
  inFlight ??= run(accountId).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function run(accountId: string): Promise<RemoveAdsResult> {
  if (ownsNoAds()) return 'unlocked';
  if (hasAdFreeAccess()) return 'membership';
  if (!shopConfigured()) return 'unavailable';

  // A payment that was never confirmed is settled first, never paid for again.
  await syncPendingPurchases();
  if (ownsNoAds()) return 'unlocked';
  if (unconfirmed) return 'unconfirmed';

  const res = await buyProduct(REMOVE_ADS_PRODUCT.productId, accountId);
  if (ownsNoAds()) {
    unconfirmed = false;
    return 'unlocked';
  }
  if (res.ok || res.reason === 'verify_failed') {
    unconfirmed = true;
    return 'unconfirmed';
  }
  return res.reason === 'error' ? 'failed' : res.reason;
}

/** Needs a signed-in account: that is what the purchase is recorded against. */
export async function restoreRemoveAds(): Promise<RestoreRemoveAdsResult> {
  const store = await restorePurchases();
  if (store.ok) await syncPendingPurchases();
  const synced = await syncEntitlements();
  if (ownsNoAds()) return 'unlocked';
  if (hasAdFreeAccess()) return 'membership';
  return synced ? 'none' : 'unavailable';
}

/** The App Store's localized price, or the catalog price where there is no App Store. */
export async function loadRemoveAdsPrice(): Promise<string> {
  const products = await loadCoinProducts();
  return products.find((p) => p.productId === REMOVE_ADS_PRODUCT.productId)?.displayPrice ?? REMOVE_ADS_PRODUCT.displayPrice;
}
