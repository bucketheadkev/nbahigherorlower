/** Subscribe, restore, manage. A developer's simulated purchase ends in the same server state. */

import {
  PRO_MONTHLY_PRODUCT,
  buyProduct,
  loadCoinProducts,
  openSubscriptionSettings,
  restoreOwnedPurchases,
  shopConfigured,
} from '@/lib/purchases';
import { isNativeApp } from '@/lib/platform/isNativeApp';
import { runDevAction, type ProState } from './api';
import { applyProState, refreshPro } from './store';

export type SubscribeResult = 'active' | 'cancelled' | 'pending' | 'unconfirmed' | 'unavailable' | 'web' | 'other_account' | 'failed';

export const PRO_PRICE = PRO_MONTHLY_PRODUCT.displayPrice;

export async function loadProPrice(): Promise<string> {
  const products = await loadCoinProducts();
  return products.find((p) => p.productId === PRO_MONTHLY_PRODUCT.productId)?.displayPrice ?? PRO_PRICE;
}

/** The server activates Pro when Apple confirms the purchase; this waits for that answer. */
export async function subscribe(accountId: string, state: ProState | null): Promise<SubscribeResult> {
  if (state?.dev_tools) {
    const res = await runDevAction('activate');
    if (res.ok) {
      applyProState(accountId, res.data);
      return 'active';
    }
    if (res.error !== 'already_active') return 'failed';
    return (await refreshPro(accountId))?.active ? 'active' : 'failed';
  }
  if (!shopConfigured()) return isNativeApp() ? 'unavailable' : 'web';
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
