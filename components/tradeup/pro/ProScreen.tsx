'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import {
  loadStorePrice,
  manageSubscription,
  PRO_PRICE,
  restorePro,
  subscribe,
  type SubscribeResult,
} from '@/lib/pro/membership';
import { chosenRun } from '@/lib/pro/open';
import { refreshPro, usePro } from '@/lib/pro/store';
import { playCoinDepositSound, playRewardAppearSound, playRewardClaimSound, playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSlam, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { SettingsLegalPage } from '../SettingsLegalPage';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { holdCoinBalance, releaseCoinBalance } from '@/lib/tradeup/xp/coinFlight';
import { CoinBalance } from '../xp/CoinBalance';
import { GOLD, PRO_ART } from './art';
import { ProDashboard } from './ProDashboard';
import { ProDevTools } from './ProDevTools';
import { ProOffer } from './ProOffer';
import { ProWord } from './ProWord';

gsap.registerPlugin(useGSAP);

const APPLE_EULA = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';

const SUBSCRIBE_NOTE: Partial<Record<SubscribeResult, string>> = {
  pending: 'Waiting for approval. Pro starts once it’s approved.',
  unconfirmed: 'Your payment is still being confirmed. Tap again to check. You won’t be charged twice.',
  unavailable: 'The App Store isn’t available right now. Please try again later.',
  web: 'Subscribe in the 1B Run iPhone app. Sign in with this account and Pro works here too.',
  other_account: 'This Apple subscription belongs to another 1B Run account. Sign in to that account to use it.',
  failed: 'That didn’t go through. Check your connection and try again.',
};

const RESTORE_NOTE = {
  active: null,
  none: 'No active Pro membership was found for this Apple ID.',
  other_account: SUBSCRIBE_NOTE.other_account!,
  unavailable: 'We couldn’t check your purchases. Please try again in the iPhone app.',
} as const;

const day = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' }).format(new Date(iso));

/** The membership offer for everyone else, and the dashboard for members. */
export function ProScreen({ forRun = false, onClose }: { forRun?: boolean; onClose: () => void }) {
  const { state: account, setState: setAccount } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.profile.user_id : null;
  const { state, error } = usePro(accountId);
  const member = state?.active === true;

  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const leaving = useRef(false);
  const alive = useRef(true);
  const busyRef = useRef(false);
  const [reduce] = useState(() => getPrefersReducedMotion());
  const [run] = useState(() => (forRun ? chosenRun() : null));
  const [storePrice, setStorePrice] = useState<string | null>(null);
  const price = storePrice ?? PRO_PRICE;
  const [busy, setBusy] = useState<'buy' | 'restore' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [auth, setAuth] = useState<'signup' | 'login' | null>(null);
  const [privacy, setPrivacy] = useState(false);
  const [terms, setTerms] = useState(false);
  /** Just joined on this visit: play the arrival, and say so if the welcome coins came with it. */
  const [joined, setJoined] = useState<null | { welcome: boolean }>(null);

  useEffect(() => holdInterruptions(), []);
  useEffect(() => {
    alive.current = true;
    root.current?.focus({ preventScroll: true });
    void loadStorePrice().then((p) => {
      if (alive.current) setStorePrice(p);
    });
    return () => {
      alive.current = false;
    };
  }, []);

  const close = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    playUiBackSound();
    hapticLight();
    if (reduce || !root.current) {
      onClose();
      return;
    }
    gsap.to(root.current, { opacity: 0, duration: 0.24, ease: 'power2.in', onComplete: onClose });
  }, [onClose, reduce]);

  /** Openers close this screen themselves; the run sheet opens over it. */
  const go = (open: () => void) => () => {
    hapticTap();
    playUiConfirmSound();
    open();
  };

  useEffect(() => {
    if (auth || privacy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.rs.is-top')) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [auth, close, privacy]);

  const purchaseHold = useRef<number | null>(null);
  const dailyHold = useRef<number | null>(null);
  const coinPill = () => root.current?.querySelector('.pm-top .coin-bal') ?? null;

  const holdCoins = (which: 'purchase' | 'daily'): number | null => {
    const ref = which === 'purchase' ? purchaseHold : dailyHold;
    releaseCoinBalance(coinPill(), ref.current);
    ref.current = reduce ? null : holdCoinBalance(coinPill());
    return ref.current;
  };

  const releaseCoins = (which: 'purchase' | 'daily', token: number | null) => {
    const ref = which === 'purchase' ? purchaseHold : dailyHold;
    releaseCoinBalance(coinPill(), token);
    if (ref.current === token) ref.current = null;
  };

  const perform = async <T extends string>(kind: 'buy' | 'restore', work: Promise<T>, notes: Partial<Record<T, string | null>>, token: number | null) => {
    const hadWelcome = state?.welcome_received === true;
    busyRef.current = true;
    setBusy(kind);
    setNote(null);
    const result = await work.catch(() => (kind === 'buy' ? 'failed' : 'unavailable') as T);
    if (!alive.current) return;
    busyRef.current = false;
    setBusy(null);
    if (result !== 'active' || hadWelcome) releaseCoins('purchase', token);
    if (result === 'active') setJoined({ welcome: !hadWelcome });
    else setNote(notes[result] ?? null);
  };

  const buy = () => {
    if (busyRef.current) return;
    hapticTap();
    playUiConfirmSound();
    if (!accountId) setAuth('signup');
    else {
      const token = holdCoins('purchase');
      void perform('buy', subscribe(accountId, state), SUBSCRIBE_NOTE, token);
    }
  };
  const restore = () => {
    if (busyRef.current) return;
    hapticLight();
    if (!accountId) setAuth('login');
    else {
      const token = holdCoins('purchase');
      void perform('restore', restorePro(accountId), RESTORE_NOTE, token);
    }
  };

  useGSAP(
    () => {
      if (reduce) return;
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .fromTo(root.current, { opacity: 0 }, { opacity: 1, duration: 0.26, ease: 'power1.out' }, 0)
        .fromTo('.pm-arena', { scale: 1.08 }, { scale: 1, duration: 1.4 }, 0)
        .fromTo('.pm-emblem', { y: -18, scale: 0.86, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.7 }, 0.08);
      gsap.fromTo('.pm-emblem__glow', { opacity: 0.55 }, { opacity: 0.95, duration: 3.4, ease: 'sine.inOut', yoyo: true, repeat: -1 });
    },
    { scope: root },
  );

  // Rows arrive whenever the page changes from offer to dashboard.
  useGSAP(
    () => {
      if (reduce) return;
      gsap.fromTo(
        '.pm-in',
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.42, ease: 'power3.out', stagger: 0.045, delay: joined ? 0.7 : 0.16, clearProps: 'transform,opacity' },
      );
    },
    { scope: root, dependencies: [member], revertOnUpdate: true },
  );

  // Joined: the gold lettering draws the light in and strikes.
  useGSAP(
    () => {
      if (!joined) return;
      root.current?.querySelector('.pm-scroll')?.scrollTo({ top: 0 });
      if (reduce) {
        hapticSuccess();
        playRewardClaimSound('icon');
        return;
      }
      const emblem = root.current?.querySelector('.pm-emblem') ?? null;
      const hit = 0.56;
      playRewardAppearSound();
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .add(() => {
          const at = fx.current?.point(emblem);
          if (at) fx.current?.gather({ at, radius: 200, count: 34, duration: hit, colors: GOLD });
        }, 0)
        .to('.pm-emblem', { scale: 0.88, duration: hit, ease: 'power2.in', overwrite: true, y: 0, opacity: 1 }, 0)
        .add(() => {
          hapticSlam();
          playRewardClaimSound('icon');
          const at = fx.current?.point(emblem);
          if (at) fx.current?.burst({ at, count: 48, colors: GOLD, speed: [260, 760], gravity: 300, life: [0.6, 1.2] });
        }, hit)
        .to('.pm-emblem', { scale: 1.08, duration: 0.18, ease: 'power4.out' }, hit)
        .to('.pm-emblem', { scale: 1, duration: 0.6, ease: 'power2.out' }, hit + 0.18)
        .add(() => hapticSuccess(), hit + 0.4);
      if (joined.welcome) {
        gsap.delayedCall(hit + 0.75, () => {
          streamCoins(emblem, 'purchase');
        });
      }
    },
    { scope: root, dependencies: [joined] },
  );

  const streamCoins = (from: Element | null, which: 'purchase' | 'daily' = 'daily') => {
    const pill = coinPill();
    const ref = which === 'purchase' ? purchaseHold : dailyHold;
    const token = ref.current;
    ref.current = null;
    if (reduce || !from || !from.isConnected || !pill || !fx.current) {
      releaseCoinBalance(pill, token);
      playCoinDepositSound();
      return;
    }
    fx.current.stream({
      from: fx.current.point(from),
      to: fx.current.point(pill, 0.2, 0.5),
      target: pill,
      holdToken: token,
      count: 11,
      sprite: 'coin',
      size: 24,
      duration: 0.62,
      stagger: 0.045,
      arc: 60,
      spread: 40,
    });
  };

  if (typeof document === 'undefined') return null;
  const loading = account.status === 'loading' || (accountId != null && !state && !error);
  const status = !state?.active
    ? null
    : state.in_grace
      ? 'Payment problem. Update your payment method in Apple settings to keep Pro.'
      : state.until
        ? `${state.auto_renew ? 'Renews' : 'Ends'} ${day(state.until)}`
        : null;

  return createPortal(
    <>
      <div
        ref={root}
        className={`pm${member ? ' is-member' : ' is-offer'}${run && !member ? ' is-run' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="1B Run Pro"
        tabIndex={-1}
      >
        <div className="pm-bg" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="pm-arena" src={PRO_ART.arena} alt="" draggable={false} />
        </div>

        <div className="pm-top">
          <button type="button" className="pm-icon" onClick={close} aria-label="Close">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
          {accountId ? <CoinBalance /> : null}
        </div>

        <div className="pm-scroll">
          <header className="pm-hero">
            <h1>
              <span className="pm-word">1B RUN</span>
              <span className="pm-emblem">
                <span className="pm-emblem__glow" aria-hidden />
                <ProWord id="pro-screen-" />
              </span>
            </h1>
            {status ? <p className={state?.in_grace ? 'is-warn' : ''}>{status}</p> : null}
          </header>

          {member && state && accountId ? (
            <>
              <ProDashboard
                state={state}
                accountId={accountId}
                welcome={joined?.welcome === true}
                go={go}
                onCollected={(from) => streamCoins(from, 'daily')}
                onCollectStart={() => holdCoins('daily')}
                onCollectCancel={(token) => releaseCoins('daily', token)}
              />
              <button type="button" className="pm-btn pm-btn--line pm-in" onClick={() => void manageSubscription()}>
                Manage Subscription
              </button>
              <div className="pm-links pm-in">
                <button type="button" onClick={() => setTerms(true)}>
                  Terms
                </button>
                <a href={APPLE_EULA} target="_blank" rel="noopener noreferrer">
                  Apple Terms
                </a>
                <button type="button" onClick={() => setPrivacy(true)}>
                  Privacy
                </button>
              </div>
            </>
          ) : (
            <ProOffer run={run} />
          )}

          {state?.dev_tools && accountId ? <ProDevTools accountId={accountId} state={state} /> : null}
          {state?.is_admin ? (
            <a className="pm-admin" href="/admin/front-office">
              Review player requests
            </a>
          ) : null}
        </div>

        {!member ? (
          <footer className="pm-foot">
            <button type="button" className="pm-cta" onClick={buy} disabled={busy != null || loading} aria-busy={busy === 'buy'}>
              {busy === 'buy' ? (
                <i className="pm-spin" aria-label="Purchase in progress" />
              ) : (
                <>
                  <span className="pm-cta__go">Unlock Pro</span>
                  <span className="pm-cta__price">
                    <b>{price}</b>/month
                  </span>
                </>
              )}
            </button>
            <p className={note ? 'is-note' : ''} role="status">
              {note ??
                (state?.dev_tools && !storePrice
                  ? 'Developer account. Subscribing is free.'
                  : `Renews monthly at ${price}. Cancel anytime in Apple settings.`)}
            </p>
            <div className="pm-links">
              <button type="button" onClick={restore} disabled={busy != null}>
                {busy === 'restore' ? 'Restoring' : 'Restore Purchases'}
              </button>
              <button type="button" onClick={() => setTerms(true)}>
                Terms
              </button>
              <a href={APPLE_EULA} target="_blank" rel="noopener noreferrer">
                Apple Terms
              </a>
              <button type="button" onClick={() => setPrivacy(true)}>
                Privacy
              </button>
            </div>
          </footer>
        ) : null}
        <FxCanvas ref={fx} />
      </div>

      {privacy ? <SettingsLegalPage pageId="privacy" onBack={() => setPrivacy(false)} /> : null}
      {terms ? <SettingsLegalPage pageId="terms" onBack={() => setTerms(false)} /> : null}
      <AccountAuthSheet
        open={auth != null}
        initialView={auth ?? 'signup'}
        state={account}
        onStateChange={(next) => {
          setAccount(next);
          if (next.status === 'permanent') void refreshPro(next.profile.user_id);
        }}
        onClose={() => setAuth(null)}
      />
    </>,
    document.body,
  );
}
