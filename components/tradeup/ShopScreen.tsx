'use client';

import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useLocale } from '@/hooks/useLocale';
import { usePerkInventory } from '@/hooks/usePerkInventory';
import { useXpProfile } from '@/hooks/useXpProfile';
import {
  COIN_PACKS,
  PREMIUM_PRODUCT,
  WATCH_AD_COINS,
  buyProduct,
  getShopEntitlements,
  restoreOwnedPurchases,
  shopConfigured,
  syncPendingPurchases,
  type ShopCatalogProduct,
} from '@/lib/purchases';
import { playCoinDepositSound, playProOpenSound, playNavTickSound, playShopTapSound, warmUiTapSound } from '@/lib/tradeup/gameAudio';
import { requestOpenPro } from '@/lib/pro/open';
import { hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { ConfirmSpendSheet } from './ConfirmSpendSheet';
import { PERK_DEFS, type PerkId } from '@/lib/tradeup/perks';
import {
  PERK_BUNDLE_PRICE,
  PERK_BUNDLE_QTY,
  PERK_PACK_PRICE,
  PERK_PACK_QTY,
  STARTER_BUNDLE_PERK_QTY,
  addPerkCharges,
  buyPerkPack,
  buyUltimatePerkBundle,
  type PerkInventory,
} from '@/lib/tradeup/perkInventory';
import { RunCoinIcon } from './xp/RunCoinIcon';
import { ShopCoinPile } from './shop/ShopCoinPile';
import { ShopBubbles } from './shop/ShopBubbles';
import { ShopPerkIcon } from './shop/ShopPerkIcon';
import { SettingsLegalPage, type LegalPageId } from './SettingsLegalPage';

type ShopTab = 'coins' | 'perks';

const PACKS = [...COIN_PACKS];
const BEST_PACK_ID = PACKS.reduce((best, p) => ((p.coins ?? 0) > (best.coins ?? 0) ? p : best)).productId;

/*
 * Every box is one tap target: the click lives on the box, and the price button inside lets touches
 * through to it (.shop-tap in shop-v12.css). The button stays for keyboards and VoiceOver; its click bubbles up.
 */

/** Heavy coin piles — memoized so Perks↔Coins never rebuilds SVG trees. */
const ShopCoinsPanel = memo(function ShopCoinsPanel({
  busyId,
  onWatch,
  onPurchase,
}: {
  busyId: string | null;
  onWatch: () => void;
  onPurchase: (product: ShopCatalogProduct) => void;
}) {
  return (
    <section className="shop-panel shop-panel--coins" aria-label="Coin packs">
      <article className="shop-starter shop-tap" onClick={() => onPurchase(PREMIUM_PRODUCT)}>
        <span className="shop-starter__scene" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="shop-starter__hero" src="/images/shop/starter-hero.webp" alt="" draggable={false} />
          <span className="shop-starter__beams" />
          <span className="shop-starter__coin-glint" />
        </span>
        <span className="shop-starter__tag shop-starter__tag--left">Welcome Offer</span>
        <span className="shop-starter__tag shop-starter__tag--right">Best Deal</span>
        <h2 className="shop-starter__title">
          Starter <span>Bundle</span>
        </h2>
        <div className="shop-starter__loot">
          <div className="shop-starter__item">
            <span className="shop-starter__ico shop-starter__ico--ads" aria-hidden>
              <span className="shop-starter__ads-mark">ADS</span>
              <span className="shop-starter__ads-ban" />
            </span>
            <em>No Ads</em>
            <small>Ad-Free</small>
          </div>
          <div className="shop-starter__item">
            <span className="shop-starter__ico shop-starter__ico--coin" aria-hidden>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/shop/tier-2600.webp" alt="" draggable={false} />
            </span>
            <em>{(PREMIUM_PRODUCT.coins ?? 2500).toLocaleString('en-US')}</em>
            <small>Coins</small>
          </div>
          <div className="shop-starter__item">
            <ShopPerkIcon id="double_draft" size="sm" />
            <em>x{STARTER_BUNDLE_PERK_QTY}</em>
            <small>Double</small>
          </div>
          <div className="shop-starter__item">
            <ShopPerkIcon id="player_swap" size="sm" />
            <em>x{STARTER_BUNDLE_PERK_QTY}</em>
            <small>Swap</small>
          </div>
        </div>
        <button
          type="button"
          className="shop-buy shop-buy--wide"
          disabled={busyId != null}
        >
          {busyId === PREMIUM_PRODUCT.productId ? '…' : PREMIUM_PRODUCT.displayPrice}
        </button>
      </article>

      <div className="shop-coin-grid">
        <article className="shop-pack shop-pack--ad shop-tap" onClick={onWatch}>
          <div className="shop-pack__art">
            <ShopCoinPile coins={WATCH_AD_COINS} />
          </div>
          <strong className="shop-pack__qty">{WATCH_AD_COINS}</strong>
          <button
            type="button"
            className="shop-buy shop-buy--watch ui-tap"
            disabled={busyId != null}
          >
            <span className="shop-buy__label">
              <svg className="shop-buy__play" viewBox="0 0 12 12" aria-hidden>
                <path d="M3 1.6v8.8L10.4 6z" fill="currentColor" />
              </svg>
              Watch Ad
            </span>
          </button>
        </article>
        {PACKS.map((p) => {
          const amount = p.coins ?? 0;
          const isBest = p.productId === BEST_PACK_ID;
          return (
            <article
              key={p.productId}
              className={`shop-pack shop-tap${isBest ? ' shop-pack--best' : ''}`}
              onClick={() => onPurchase(p)}
            >
              {isBest ? <span className="shop-pack__badge">Best Value</span> : null}
              <div className="shop-pack__art">
                <ShopCoinPile coins={amount} />
              </div>
              <strong className="shop-pack__qty">{amount.toLocaleString('en-US')}</strong>
              <button
                type="button"
                className="shop-buy ui-tap"
                disabled={busyId != null}
              >
                {busyId === p.productId ? '…' : p.displayPrice}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
});

const ShopPerksPanel = memo(function ShopPerksPanel({
  busyId,
  coins,
  inv,
  onBuyPerk,
  onBuyBundle,
}: {
  busyId: string | null;
  coins: number;
  inv: PerkInventory;
  onBuyPerk: (id: PerkId) => void;
  onBuyBundle: () => void;
}) {
  return (
    <section className="shop-panel shop-panel--perks" aria-label="Perks">
      <div className="shop-owned">
        <p className="shop-owned__label">Your Perks</p>
        <ul className="shop-owned__row">
          {PERK_DEFS.map((perk) => (
            <li key={perk.id} className="shop-owned__item">
              <ShopPerkIcon id={perk.id} size="lg" />
              <span className="shop-owned__badge">{inv[perk.id]}</span>
              <em className="shop-owned__name">{perk.shopTitle}</em>
            </li>
          ))}
        </ul>
      </div>

      <article className="shop-ultimate shop-tap" onClick={onBuyBundle}>
        <span className="shop-ultimate__badge">Save ~59%</span>
        <h2 className="shop-ultimate__title">Ultimate Perks Bundle</h2>
        <p className="shop-ultimate__save">
          {PERK_BUNDLE_QTY} of each perk · normally 7,400 · now {PERK_BUNDLE_PRICE.toLocaleString('en-US')}
        </p>
        <div className="shop-ultimate__loot">
          {PERK_DEFS.map((perk, i) => (
            <div key={perk.id} className="shop-ultimate__slot">
              {i > 0 ? <span className="shop-ultimate__plus">+</span> : null}
              <div className="shop-ultimate__item">
                <ShopPerkIcon id={perk.id} size="md" />
                <em>{PERK_BUNDLE_QTY}</em>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="shop-buy shop-buy--wide shop-buy--coin"
          disabled={busyId != null || coins < PERK_BUNDLE_PRICE}
        >
          <RunCoinIcon size={22} />
          {busyId === 'perk:bundle' ? '…' : PERK_BUNDLE_PRICE.toLocaleString('en-US')}
        </button>
      </article>

      <div className="shop-perk-packs">
        {PERK_DEFS.map((perk) => {
          const price = PERK_PACK_PRICE[perk.id];
          return (
            <article
              key={perk.id}
              className={`shop-perk-pack shop-perk-pack--${perk.id} shop-tap`}
              onClick={() => onBuyPerk(perk.id)}
            >
              <strong className="shop-perk-pack__title">{perk.shopTitle}</strong>
              <ShopPerkIcon id={perk.id} size="lg" />
              <em className="shop-perk-pack__qty">x{PERK_PACK_QTY}</em>
              <button
                type="button"
                className="shop-buy shop-buy--coin"
                disabled={busyId != null || coins < price}
              >
                <RunCoinIcon size={18} glint={false} />
                {busyId === `perk:${perk.id}` ? '…' : price.toLocaleString('en-US')}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
});

/**
 * Premium Shop — reference storefront.
 * Memoized (no props) so hub tab changes on website don't rebuild coin SVGs.
 */
export const ShopScreen = memo(function ShopScreen({ active = true }: { active?: boolean }) {
  const { t } = useLocale();
  const { state: account } = useAccountAuth();
  const { coins } = useXpProfile();
  const inv = usePerkInventory();
  const permanent = account.status === 'permanent';
  const accountId = permanent ? account.profile.user_id : null;
  const [tab, setTab] = useState<ShopTab>('coins');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const configured = shopConfigured();
  /** Ignore the synthetic click after an already-handled pointerdown. */
  const tabHandledAt = useRef(0);
  const tabRef = useRef<ShopTab>(tab);
  tabRef.current = tab;
  /** Synchronous purchase lock — state alone can't stop two taps in the same frame. */
  const busyRef = useRef(false);
  /** Coin spends (perk packs / bundle) wait for an explicit confirm. */
  const [confirm, setConfirm] = useState<'bundle' | PerkId | null>(null);
  const [adsFocus, setAdsFocus] = useState(false);
  const [legal, setLegal] = useState<LegalPageId | null>(null);

  useEffect(() => {
    warmUiTapSound();
  }, []);

  // Home "No Ads" button lands on the Starter Bundle (includes Remove Ads).
  useEffect(() => {
    if (!active) return;
    let focus = false;
    try {
      focus = sessionStorage.getItem('oneb_shop_focus') === 'ads';
      if (focus) sessionStorage.removeItem('oneb_shop_focus');
    } catch {
      /* private mode */
    }
    if (!focus) {
      let coins = false;
      try {
        coins = sessionStorage.getItem('oneb_shop_focus') === 'coins';
        if (coins) sessionStorage.removeItem('oneb_shop_focus');
      } catch {
        /* private mode */
      }
      if (!coins) return;
      setTab('coins');
      tabRef.current = 'coins';
      const jump = window.setTimeout(() => {
        document.querySelector('.shop-coin-grid')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }, 80);
      return () => window.clearTimeout(jump);
    }
    setTab('coins');
    tabRef.current = 'coins';
    setAdsFocus(true);
    const id = window.setTimeout(() => {
      document.querySelector('.shop-starter')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
    const clear = window.setTimeout(() => setAdsFocus(false), 2400);
    return () => {
      window.clearTimeout(id);
      window.clearTimeout(clear);
    };
  }, [active]);

  const switchTab = useCallback((next: ShopTab) => {
    if (tabRef.current === next) return;
    tabRef.current = next;
    // Sound + haptic before paint so Perks→Coins never feels mute/laggy.
    playNavTickSound();
    hapticLight();
    setTab(next);
  }, []);

  const onTabPointerDown = useCallback(
    (next: ShopTab) => (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      tabHandledAt.current = performance.now();
      switchTab(next);
    },
    [switchTab],
  );

  const onTabClick = useCallback(
    (next: ShopTab) => () => {
      if (performance.now() - tabHandledAt.current < 450) return;
      switchTab(next);
    },
    [switchTab],
  );

  const watchAd = useCallback(() => {
    if (busyRef.current) return;
    playShopTapSound();
    setMessage(`Watch ads for ${WATCH_AD_COINS} coins — coming soon.`);
  }, []);

  useEffect(() => {
    if (!configured || !accountId) return;
    void syncPendingPurchases().then((n) => {
      if (n > 0) getShopEntitlements();
    });
  }, [configured, accountId]);

  /*
   * Needs real-iPhone StoreKit QA (sandbox account): buy each coin pack + Starter Bundle, cancel sheet,
   * interrupted/pending (Ask to Buy) purchase, Restore Purchases, receipt→server verify, and relaunch
   * with an unfinished transaction (syncPendingPurchases). busyRef guards double-taps.
   */
  const purchase = useCallback(
    async (product: ShopCatalogProduct) => {
      if (busyRef.current) return;
      playShopTapSound();
      setMessage(null);
      if (!configured) {
        setMessage('Purchases unlock on iOS once StoreKit is configured.');
        return;
      }
      if (!accountId) {
        setMessage('Sign in to buy.');
        return;
      }
      busyRef.current = true;
      hapticTap();
      setBusyId(product.productId);
      try {
        const result = await buyProduct(product.productId, accountId);
        if (result.ok) {
          if (product.productId === PREMIUM_PRODUCT.productId) {
            // addPerkCharges dispatches oneb:perk-inventory → usePerkInventory refreshes.
            addPerkCharges('double_draft', STARTER_BUNDLE_PERK_QTY);
            addPerkCharges('player_swap', STARTER_BUNDLE_PERK_QTY);
          }
          hapticSuccess();
          if (product.coins) playCoinDepositSound();
          setMessage('Purchase verified.');
        } else if (result.reason === 'cancelled') {
          setMessage(null);
        } else if (result.reason === 'unavailable') {
          setMessage('Store not available yet.');
        } else {
          setMessage('Could not verify purchase — nothing was charged.');
        }
      } finally {
        busyRef.current = false;
        setBusyId(null);
      }
    },
    [accountId, configured],
  );

  const buyPerk = useCallback(async (id: PerkId) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setMessage(null);
    setBusyId(`perk:${id}`);
    const hadCoins = coins >= PERK_PACK_PRICE[id];
    try {
      const ok = await buyPerkPack(id);
      if (ok) {
        hapticSuccess();
      } else {
        setMessage(hadCoins ? 'Purchase failed. Try again.' : 'Not enough coins.');
      }
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }, [coins]);

  const buyBundle = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setMessage(null);
    setBusyId('perk:bundle');
    const hadCoins = coins >= PERK_BUNDLE_PRICE;
    try {
      const ok = await buyUltimatePerkBundle();
      if (ok) {
        hapticSuccess();
      } else {
        setMessage(hadCoins ? 'Purchase failed. Try again.' : 'Not enough coins.');
      }
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }, [coins]);

  const askBuyPerk = useCallback((id: PerkId) => {
    if (busyRef.current) return;
    playShopTapSound();
    hapticTap();
    if (coins < PERK_PACK_PRICE[id]) {
      setMessage('Not enough coins.');
      return;
    }
    setMessage(null);
    setConfirm(id);
  }, [coins]);

  const askBuyBundle = useCallback(() => {
    if (busyRef.current) return;
    playShopTapSound();
    hapticTap();
    if (coins < PERK_BUNDLE_PRICE) {
      setMessage('Not enough coins.');
      return;
    }
    setMessage(null);
    setConfirm('bundle');
  }, [coins]);

  const confirmSpend = useCallback(() => {
    const pending = confirm;
    playShopTapSound();
    setConfirm(null);
    if (pending === 'bundle') buyBundle();
    else if (pending) buyPerk(pending);
  }, [confirm, buyBundle, buyPerk]);

  const restore = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    hapticLight();
    setMessage(null);
    setBusyId('restore');
    try {
      const result = accountId ? await restoreOwnedPurchases() : 'sign_in';
      setMessage(
        {
          restored: 'Purchases restored.',
          none: 'No earlier purchases found.',
          other_account: 'Those purchases belong to a different 1B Run account.',
          unavailable: 'Restore isn’t available right now.',
          sign_in: 'Sign in to restore purchases.',
        }[result],
      );
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }, [accountId]);

  const confirmCopy =
    confirm === 'bundle'
      ? {
          title: 'Ultimate Perks Bundle',
          copy: `Spend ${PERK_BUNDLE_PRICE.toLocaleString('en-US')} coins for ${PERK_BUNDLE_QTY} of each perk?`,
          label: `Spend ${PERK_BUNDLE_PRICE.toLocaleString('en-US')}`,
        }
      : confirm
        ? {
            title: PERK_DEFS.find((p) => p.id === confirm)?.shopTitle ?? 'Perk pack',
            copy: `Spend ${PERK_PACK_PRICE[confirm].toLocaleString('en-US')} coins for ${PERK_PACK_QTY} charges?`,
            label: `Spend ${PERK_PACK_PRICE[confirm].toLocaleString('en-US')}`,
          }
        : null;

  return (
    <div className="tradeup-shell tradeup-shell--hub shop-screen" aria-label={t('nav.shop')}>
      {active ? <ShopBubbles /> : null}

      <div className={`shop-ui${adsFocus ? ' is-ads-focus' : ''}`}>
        <div className="shop-tabs" role="tablist" aria-label="Shop sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'coins'}
            className={`shop-tabs__btn ui-tap${tab === 'coins' ? ' is-active' : ''}`}
            onPointerDown={onTabPointerDown('coins')}
            onClick={onTabClick('coins')}
          >
            {t('shop.coins')}
          </button>
          <span className="shop-tabs__rule" aria-hidden />
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'perks'}
            className={`shop-tabs__btn ui-tap${tab === 'perks' ? ' is-active' : ''}`}
            onPointerDown={onTabPointerDown('perks')}
            onClick={onTabClick('perks')}
          >
            {t('shop.perks')}
          </button>
          <span className="shop-tabs__rule" aria-hidden />
          <button
            type="button"
            className="shop-tabs__btn shop-tabs__btn--pro ui-tap"
            aria-haspopup="dialog"
            onClick={() => {
              hapticLight();
              playProOpenSound();
              requestOpenPro();
            }}
          >
            Pro
          </button>
        </div>

        {/* Tab visibility is CSS-only on the wrapper — panels are memoized and skip re-render. */}
        <div className={`shop-panels shop-panels--${tab}`}>
          <ShopCoinsPanel busyId={busyId} onWatch={watchAd} onPurchase={purchase} />
          <ShopPerksPanel
            busyId={busyId}
            coins={coins}
            inv={inv}
            onBuyPerk={askBuyPerk}
            onBuyBundle={askBuyBundle}
          />
        </div>

        <footer className="shop-ui__foot">
          <button
            type="button"
            className="shop-ui__restore"
            disabled={busyId != null}
            onClick={() => void restore()}
          >
            {busyId === 'restore' ? t('shop.restoring') : t('shop.restore')}
          </button>
          <div className="shop-ui__legal">
            <button type="button" className="shop-ui__legal-btn" onClick={() => setLegal('privacy')}>
              {t('settings.privacy')}
            </button>
            <button type="button" className="shop-ui__legal-btn" onClick={() => setLegal('terms')}>
              {t('settings.terms')}
            </button>
          </div>
          {message ? <p className="shop-ui__msg">{message}</p> : null}
        </footer>
      </div>
      {legal && typeof document !== 'undefined'
        ? createPortal(
            <SettingsLegalPage pageId={legal} onBack={() => setLegal(null)} />,
            document.body,
          )
        : null}

      <ConfirmSpendSheet
        open={confirmCopy != null}
        title={confirmCopy?.title ?? ''}
        copy={confirmCopy?.copy ?? ''}
        confirmLabel={confirmCopy?.label}
        onConfirm={confirmSpend}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
});
