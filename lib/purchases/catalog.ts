/**
 * Shop IAP catalog (display prices + product id placeholders).
 * Live App Store prices come from StoreKit when the native bridge is present;
 * these strings are catalog / UI fallbacks only — never treat them as a grant signal.
 */

export type ShopProductKind = 'coins' | 'remove_ads' | 'premium' | 'pro_monthly';

export interface ShopCatalogProduct {
  productId: string;
  kind: ShopProductKind;
  /** Catalog display price (USD string). Prefer StoreKit `displayPrice` when available. */
  displayPrice: string;
  /** Coins granted on a verified purchase (packs) or as a one-time / renewal bonus. */
  coins?: number;
  /** Human label for UI (optional). */
  title: string;
  /** Permanent unlock vs auto-renewing subscription. */
  billing: 'consumable' | 'non_consumable' | 'subscription';
}

/** Rewarded-ad placeholder — UI only until an ad SDK is wired. */
export const WATCH_AD_COINS = 50;

/** Coin packs: price → coin amount. ($0.99 pack removed.) */
export const COIN_PACKS: readonly ShopCatalogProduct[] = [
  {
    productId: 'com.1brun.coins.600',
    kind: 'coins',
    displayPrice: '$2.99',
    coins: 600,
    title: '600 Coins',
    billing: 'consumable',
  },
  {
    productId: 'com.1brun.coins.1200',
    kind: 'coins',
    displayPrice: '$4.99',
    coins: 1200,
    title: '1,200 Coins',
    billing: 'consumable',
  },
  {
    productId: 'com.1brun.coins.2600',
    kind: 'coins',
    displayPrice: '$9.99',
    coins: 2600,
    title: '2,600 Coins',
    billing: 'consumable',
  },
  {
    productId: 'com.1brun.coins.6000',
    kind: 'coins',
    displayPrice: '$19.99',
    coins: 6000,
    title: '6,000 Coins',
    billing: 'consumable',
  },
  {
    productId: 'com.1brun.coins.17000',
    kind: 'coins',
    displayPrice: '$49.99',
    coins: 30000,
    title: '30,000 Coins',
    billing: 'consumable',
  },
] as const;

/** Permanent remove-ads unlock. */
export const REMOVE_ADS_PRODUCT: ShopCatalogProduct = {
  productId: 'com.1brun.removeads',
  kind: 'remove_ads',
  displayPrice: '$6.99',
  title: 'Remove Ads',
  billing: 'non_consumable',
};

/**
 * Premium / Starter Bundle: permanent. Entitlement flags premium (multiplayer access may
 * already exist elsewhere — this only records the purchase flag). Includes 2,500 coins on
 * verified buy (plus Double Draft / Player Swap charges granted by the Shop UI).
 */
export const PREMIUM_PRODUCT: ShopCatalogProduct = {
  productId: 'com.1brun.premium',
  kind: 'premium',
  displayPrice: '$9.99',
  coins: 2500,
  title: 'Premium',
  billing: 'non_consumable',
};

/** 1B Run Pro. The server posts its one-time welcome coins; renewals add none. */
export const PRO_MONTHLY_PRODUCT: ShopCatalogProduct = {
  productId: 'com.1brun.pro.monthly',
  kind: 'pro_monthly',
  displayPrice: '$4.99',
  title: '1B Run Pro',
  billing: 'subscription',
};

export const SHOP_CATALOG: readonly ShopCatalogProduct[] = [
  ...COIN_PACKS,
  REMOVE_ADS_PRODUCT,
  PREMIUM_PRODUCT,
  PRO_MONTHLY_PRODUCT,
];

const BY_ID = new Map(SHOP_CATALOG.map((p) => [p.productId, p]));

export function shopProductById(productId: string): ShopCatalogProduct | undefined {
  return BY_ID.get(productId);
}

export function coinPacks(): readonly ShopCatalogProduct[] {
  return COIN_PACKS;
}
