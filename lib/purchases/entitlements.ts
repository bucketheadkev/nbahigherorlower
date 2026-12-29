/**
 * Local shop entitlements (remove ads, premium, Pro subscription window).
 *
 * Coin balances live in XP storage (`grantXpCoins`). Entitlement flags here are
 * device-local mirrors applied only after server-verified purchases — never from
 * a client-side “fake grant” or catalog lookup alone.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { grantXpCoins } from '@/lib/tradeup/xp/storage';

export const SHOP_ENTITLEMENTS_KEY = 'oneb_shop_entitlements_v1';
/** Fired on this window whenever the stored entitlements change. */
export const ENTITLEMENTS_CHANGED_EVENT = 'oneb:entitlements-changed';

export interface ShopEntitlements {
  /** Bought for good. Ad removal that comes with Pro is not stored here: it ends with Pro. */
  removeAds: boolean;
  premium: boolean;
  /** ISO-8601 string or epoch ms; Pro is active while this is in the future. */
  proActiveUntil: string | number | null;
}

export interface VerifiedPurchaseResult {
  productId?: string;
  /** Coins the server authorized for this transaction (may be 0). */
  coins?: number;
  /** Owned for good, never just because Pro is active. */
  removeAds?: boolean;
  premium?: boolean;
  /** ISO or ms; null clears Pro, omitted leaves it alone. */
  proActiveUntil?: string | number | null;
}

export type RestorePurchasesResult =
  | { ok: true; transactionIds: string[] }
  | { ok: false; reason: 'unavailable' | 'error' };

const EMPTY: ShopEntitlements = {
  removeAds: false,
  premium: false,
  proActiveUntil: null,
};

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function read(): ShopEntitlements {
  if (!canUseStorage()) return { ...EMPTY };
  try {
    const raw = window.localStorage.getItem(SHOP_ENTITLEMENTS_KEY);
    if (!raw) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<ShopEntitlements>;
    return {
      removeAds: parsed.removeAds === true,
      premium: parsed.premium === true,
      proActiveUntil:
        typeof parsed.proActiveUntil === 'string' || typeof parsed.proActiveUntil === 'number'
          ? parsed.proActiveUntil
          : null,
    };
  } catch {
    return { ...EMPTY };
  }
}

/** Counts local writes, so a slow server read can't overwrite a purchase that landed meanwhile. */
let writes = 0;

function write(next: ShopEntitlements): void {
  if (!canUseStorage()) return;
  writes += 1;
  try {
    window.localStorage.setItem(SHOP_ENTITLEMENTS_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / privacy */
  }
  window.dispatchEvent(new Event(ENTITLEMENTS_CHANGED_EVENT));
}

export function getShopEntitlements(): ShopEntitlements {
  return read();
}

export function hasRemoveAds(): boolean {
  return read().removeAds === true;
}

export function hasPremium(): boolean {
  return read().premium === true;
}

function proUntilMs(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function hasProActive(nowMs: number = Date.now()): boolean {
  const until = proUntilMs(read().proActiveUntil);
  return until != null && until > nowMs;
}

/** Forced ads are off for this player: Remove Ads, the Starter Bundle, or an active Pro period. */
export function hasAdFreeAccess(): boolean {
  return hasRemoveAds() || hasPremium() || hasProActive();
}

/**
 * Whether forced interstitial / rewarded prompts should be suppressed.
 *
 * Ads are not wired yet (no ad SDK in the app). Until an SDK is present this
 * always returns true. When an SDK exists, suppress only if the player has
 * remove-ads, premium, or an active Pro subscription.
 */
export function shouldSuppressForcedAds(): boolean {
  // No ad SDK shipped — treat as “nothing to show.”
  if (!hasAdSdk()) return true;
  return hasAdFreeAccess();
}

/** Best-effort: true only if a known ad bridge is registered. */
function hasAdSdk(): boolean {
  if (typeof window === 'undefined') return false;
  const plugins = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor
    ?.Plugins;
  if (!plugins) return false;
  return Boolean(plugins.OnebAds || plugins.AdMob || plugins.Ads);
}

/** The server's word on the membership, applied the moment any screen hears it. */
export function mirrorProUntil(until: string | null): void {
  const current = read();
  if (current.proActiveUntil !== until) write({ ...current, proActiveUntil: until });
}

/**
 * Apply a server-verified purchase. Call only after `iap-purchase` (or equivalent)
 * returns ok — never from StoreKit success alone or catalog amounts.
 */
export function applyVerifiedPurchase(result: VerifiedPurchaseResult): ShopEntitlements {
  const current = read();
  const next: ShopEntitlements = { ...current };

  if (result.removeAds === true) next.removeAds = true;
  if (result.premium === true) next.premium = true;
  if (result.proActiveUntil !== undefined) {
    next.proActiveUntil = result.proActiveUntil;
  }

  write(next);

  // Coins: optimistic local bump, then absolute sync from server ledger
  // (Edge Function already called coin_grant_iap after Apple verification).
  const coins = typeof result.coins === 'number' ? result.coins : 0;
  if (coins > 0) {
    grantXpCoins(coins, undefined, 'iap_grant');
  }
  void import('@/lib/tradeup/xp/cloudCoins')
    .then((m) => m.syncCloudCoinsIntoLocal())
    .catch(() => {});

  return next;
}

/**
 * Reads what this account owns from the server and mirrors it here, so a purchase survives a
 * reinstall or a new phone. The server's answer wins, which also carries refunds and expiry.
 * False when it could not be read; the local mirror is then left alone.
 */
export async function syncEntitlements(): Promise<boolean> {
  const before = writes;
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('get_my_entitlements');
    const row = data as {
      remove_ads?: unknown;
      remove_ads_lifetime?: unknown;
      premium?: unknown;
      pro_active_until?: unknown;
    } | null;
    if (error || typeof row?.remove_ads !== 'boolean') return false;
    if (writes !== before) return true;
    const next: ShopEntitlements = {
      // Before the Pro migration the server had one flag for both.
      removeAds: typeof row.remove_ads_lifetime === 'boolean' ? row.remove_ads_lifetime : row.remove_ads && !row.pro_active_until,
      premium: row.premium === true,
      proActiveUntil: typeof row.pro_active_until === 'string' ? row.pro_active_until : null,
    };
    if (JSON.stringify(next) !== JSON.stringify(read())) write(next);
    return true;
  } catch {
    return false;
  }
}

interface IapRestorePlugin {
  restorePurchases?(): Promise<unknown>;
  restore?(): Promise<unknown>;
}

/**
 * Asks the App Store what this Apple ID owns. Nothing is granted here: every transaction it
 * returns still has to be verified (restoreOwnedPurchases in coinPurchases.ts does both).
 */
export async function restorePurchases(): Promise<RestorePurchasesResult> {
  if (typeof window === 'undefined') return { ok: false, reason: 'unavailable' };
  const plugins = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor
    ?.Plugins;
  const store = (plugins?.OnebIapStore ?? plugins?.OnebKeyStore) as IapRestorePlugin | undefined;
  const restoreFn =
    store && typeof store.restorePurchases === 'function'
      ? store.restorePurchases.bind(store)
      : store && typeof store.restore === 'function'
        ? store.restore.bind(store)
        : null;
  if (!restoreFn) return { ok: false, reason: 'unavailable' };
  try {
    const res = (await restoreFn()) as { transactions?: { transactionId: string }[] } | undefined;
    return { ok: true, transactionIds: (res?.transactions ?? []).map((t) => t.transactionId) };
  } catch (err) {
    console.error('[iap] restore failed', err);
    return { ok: false, reason: 'error' };
  }
}
