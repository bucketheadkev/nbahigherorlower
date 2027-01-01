/** Subscribe, restore, manage. A developer's simulated purchase ends in the same server state. */

import {
  PRO_MONTHLY_PRODUCT,
  buyProduct,
  loadCoinProducts,
  openSubscriptionSettings,
  restoreOwnedPurchases,
  shopConfigured,
  syncPendingPurchases,
} from '@/lib/purchases';
import { isNativeApp } from '@/lib/platform/isNativeApp';
import { runDevAction, type ProState } from './api';
import { applyProState, refreshPro } from './store';

export type SubscribeResult = 'active' | 'cancelled' | 'pending' | 'unconfirmed' | 'unavailable' | 'web' | 'other_account' | 'failed';

export const PRO_PRICE = PRO_MONTHLY_PRODUCT.displayPrice;

/** The App Store's price for Pro. Null on the website, and until Pro exists in App Store Connect. */
export async function loadStorePrice(): Promise<string | null> {
  const products = await loadCoinProducts();
  return products.find((p) => p.productId === PRO_MONTHLY_PRODUCT.productId)?.displayPrice ?? null;
}

/** The server activates Pro when Apple confirms the purchase; this waits for that answer. */
export async function subscribe(accountId: string, known: ProState | null): Promise<SubscribeResult> {
  // Without an answer about this account there is no telling a member or a tester from anyone else.
  const state = known ?? (await refreshPro(accountId));
  if (!state) return 'failed';
  if (state.active) return 'active';
  // A tester gets simulated Pro until the App Store can sell the real one on this device.
  if (state.dev_tools && !(await loadStorePrice())) {
    const res = await runDevAction('activate');
    if (res.ok) {
      applyProState(accountId, res.data);
      return 'active';
    }
    if (res.error !== 'already_active') return 'failed';
    return (await refreshPro(accountId))?.active ? 'active' : 'failed';
  }
  if (!shopConfigured()) return isNativeApp() ? 'unavailable' : 'web';
  // A payment that was never confirmed is settled first, never paid for again.
  if ((await syncPendingPurchases()) > 0 && (await refreshPro(accountId))?.active) return 'active';
  const bought = await buyProduct(PRO_MONTHLY_PRODUCT.productId, accountId);
  if (bought.ok) return (await refreshPro(accountId))?.active ? 'active' : 'unconfirmed';
  switch (bought.reason) {
    case 'cancelled':
    case 'pending':
    case 'unavailable':
    case 'other_account':
      return bought.reason;
    case 'verify_failed':
      return 'unconfirmed';
    default:
      return 'failed';
  }
}

export async function restorePro(accountId: string): Promise<'active' | 'none' | 'other_account' | 'unavailable'> {
  const restored = await restoreOwnedPurchases();
  const state = await refreshPro(accountId);
  if (state?.active) return 'active';
  return restored === 'restored' ? 'none' : restored;
}

/** Apple's own subscription page; the website can only point there. */
export async function manageSubscription(): Promise<void> {
  if (await openSubscriptionSettings()) return;
  window.open('https://apps.apple.com/account/subscriptions', '_blank', 'noopener');
}
