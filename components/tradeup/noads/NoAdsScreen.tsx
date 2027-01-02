'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { isNativeApp } from '@/lib/platform/isNativeApp';
import {
  ENTITLEMENTS_CHANGED_EVENT,
  REMOVE_ADS_PRODUCT,
  buyRemoveAds,
  hasAdFreeAccess,
  loadRemoveAdsPrice,
  ownsNoAds,
  removeAdsInFlight,
  restoreRemoveAds,
  shopConfigured,
  type RemoveAdsResult,
  type RestoreRemoveAdsResult,
} from '@/lib/purchases';
import { playRewardAppearSound, playRewardClaimSound, playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSlam, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { NoAdsMark } from './NoAdsMark';
import { SettingsLegalPage, type LegalPageId } from '../SettingsLegalPage';

gsap.registerPlugin(useGSAP);

const ART = ['/images/noads/arena.webp'];
const GOLD = ['#fff3c4', '#ffd76a', '#f0ac2b', '#ffffff'] as const;

export function preloadNoAdsArt(): void {
  for (const src of ART) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
  }
}

const MEMBERSHIP = 'Your Pro membership already removes forced ads.';
/** Everything that isn't success. Cancelling says nothing: the player knows what they did. */
const NOTE: Record<Exclude<RemoveAdsResult, 'unlocked' | 'cancelled'>, string> = {
  pending: 'Waiting for approval. No Ads unlocks once it’s approved.',
  unconfirmed: 'Your payment is still being confirmed. Tap again to check. You won’t be charged twice.',
  unavailable: 'The App Store isn’t available right now. Please try again later.',
  failed: 'The purchase didn’t go through. Please try again.',
  membership: MEMBERSHIP,
};
const RESTORE_NOTE: Record<Exclude<RestoreRemoveAdsResult, 'unlocked'>, string> = {
  membership: MEMBERSHIP,
  none: 'No earlier No Ads purchase on this account.',
  unavailable: 'We couldn’t check your purchases. Please try again.',
};

interface NoAdsScreenProps {
  /** Signed-in account, or null for a guest: purchases are recorded against an account. */
  accountId: string | null;
  onNeedAccount: (view: 'signup' | 'login') => void;
  onClose: () => void;
  /** Dev preview only: stands in for the store. */
  buy?: () => Promise<RemoveAdsResult>;
}

/** The permanent No Ads upgrade: one emblem, one price, and the reveal once it is verified. */
export function NoAdsScreen({ accountId, onNeedAccount, onClose, buy }: NoAdsScreenProps) {
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const idle = useRef<gsap.core.Timeline | null>(null);
  const leaving = useRef(false);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const [reduce] = useState(() => getPrefersReducedMotion());
  const [price, setPrice] = useState(REMOVE_ADS_PRODUCT.displayPrice);
  const [busy, setBusy] = useState<'buy' | 'restore' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [legal, setLegal] = useState<LegalPageId | null>(null);

  // Reward and level-up stages wait until this is closed.
  useEffect(() => holdInterruptions(), []);
  useEffect(() => {
    alive.current = true;
    root.current?.focus({ preventScroll: true });
    void loadRemoveAdsPrice().then((p) => {
      if (alive.current) setPrice(p);
    });
    return () => {
      alive.current = false;
    };
  }, []);

  const settle = useCallback(async (kind: 'buy' | 'restore', work: Promise<string>, notes: Record<string, string>) => {
    busyRef.current = true;
    setBusy(kind);
    setNote(null);
    const result = await work.catch(() => (kind === 'buy' ? 'failed' : 'unavailable'));
    if (!alive.current) return;
    busyRef.current = false;
    setBusy(null);
    if (result === 'unlocked') setUnlocked(true);
    else setNote(notes[result] ?? null);
  }, []);

  // Closed and reopened while a purchase was still confirming: pick it back up.
  useEffect(() => {
    const running = removeAdsInFlight();
    if (running) void settle('buy', running, NOTE);
  }, [settle]);

  // Signed in from here on an account that already has it: the offer gives way to what they own.
  useEffect(() => {
    const onChange = () => {
      if (busyRef.current) return;
      if (ownsNoAds()) setUnlocked(true);
      else if (hasAdFreeAccess()) setNote(MEMBERSHIP);
    };
    window.addEventListener(ENTITLEMENTS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(ENTITLEMENTS_CHANGED_EVENT, onChange);
  }, []);

  const purchase = () => {
    if (busyRef.current || unlocked) return;
    hapticTap();
    playUiConfirmSound();
    if (buy) {
      void settle('buy', buy(), NOTE);
    } else if (!shopConfigured()) {
      setNote(isNativeApp() ? NOTE.unavailable : 'No Ads can be purchased in the 1B Run iPhone app.');
    } else if (!accountId) {
      onNeedAccount('signup');
    } else {
      void settle('buy', buyRemoveAds(accountId), NOTE);
    }
  };

  const restore = () => {
    if (busyRef.current || unlocked) return;
    hapticLight();
    if (!accountId) onNeedAccount('login');
    else void settle('restore', restoreRemoveAds(), RESTORE_NOTE);
  };

  const close = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    playUiBackSound();
    hapticLight();
    if (reduce || !root.current) {
      onClose();
      return;
    }
    gsap.to(root.current, { opacity: 0, duration: 0.26, ease: 'power2.in', onComplete: onClose });
  }, [onClose, reduce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && legal == null) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, legal]);

  useGSAP(
    () => {
      if (reduce) return;
      // The emblem hangs in the light: it drifts, turns a few degrees, and its shadow answers.
      idle.current = gsap
        .timeline({ paused: true, defaults: { ease: 'sine.inOut', yoyo: true, repeat: -1 } })
        .to('.noads-emblem__float', { y: -9, duration: 3.4 }, 0)
        .to('.noads-shadow', { scale: 0.86, opacity: 0.62, duration: 3.4 }, 0)
        .fromTo('.noads-emblem__turn', { rotationY: -7 }, { rotationY: 7, duration: 5.2 }, 0)
        .fromTo('.noads-halo', { opacity: 0.72 }, { opacity: 1, duration: 4.1 }, 0);
      gsap.set('.noads-emblem__turn', { transformPerspective: 900, rotationY: -7 });
      gsap
        .timeline({ defaults: { ease: 'power3.out' }, onComplete: () => void idle.current?.play() })
        .fromTo(root.current, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power1.out' }, 0)
        .fromTo('.noads-arena', { scale: 1.1 }, { scale: 1, duration: 1.5 }, 0)
        .fromTo('.noads-emblem', { y: -46, scale: 0.86, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.85 }, 0.14)
        .fromTo('.noads-shadow', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.85 }, 0.14)
        .fromTo('.noads-head > *', { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, stagger: 0.07 }, 0.24)
        .fromTo('.noads-foot > *', { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, stagger: 0.07 }, 0.42);
    },
    { scope: root },
  );

  // Verified: the emblem draws the light in, strikes, and settles as something owned.
  useGSAP(
    () => {
      if (!unlocked) return;
      root.current?.focus({ preventScroll: true });
      if (reduce) {
        hapticSuccess();
        playRewardClaimSound('icon');
        return;
      }
      const emblem = root.current?.querySelector('.noads-emblem');
      const hit = 0.62;
      playRewardAppearSound();
      idle.current?.pause();
      gsap
        .timeline({ defaults: { ease: 'power3.out' }, onComplete: () => void idle.current?.play() })
        .add(() => {
          const at = fx.current?.point(emblem);
          if (at) fx.current?.gather({ at, radius: 210, count: 34, duration: hit, colors: GOLD });
        }, 0)
        .to('.noads-emblem', { scale: 0.88, duration: hit, ease: 'power2.in', overwrite: true, y: 0, opacity: 1 }, 0)
        .add(() => {
          hapticSlam();
          playRewardClaimSound('icon');
          const at = fx.current?.point(emblem);
          if (!at) return;
          fx.current?.burst({ at, count: 46, colors: GOLD, speed: [260, 780], gravity: 300, life: [0.6, 1.2] });
          fx.current?.burst({ at, count: 22, sprite: 'flake', colors: GOLD, size: [5, 9], speed: [160, 420], gravity: 240, drag: 1.7, life: [1.5, 2.6] });
        }, hit)
        .fromTo('.noads-gold', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.5 }, hit)
        .to('.noads-gold', { opacity: 0.62, duration: 1.2, ease: 'sine.out' }, hit + 0.5)
        .fromTo('.noads-strike', { x: 0, xPercent: -130 }, { x: 0, xPercent: 130, duration: 0.7, ease: 'power2.inOut' }, hit)
        .to('.noads-emblem', { scale: 1.07, duration: 0.2, ease: 'power4.out' }, hit)
        .to('.noads-emblem', { scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.55)' }, hit + 0.2)
        .fromTo('.noads-won > *', { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, stagger: 0.12 }, hit + 0.24)
        .add(() => hapticSuccess(), hit + 0.4);
    },
    { scope: root, dependencies: [unlocked] },
  );

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={root}
      className="noads-root"
      role="dialog"
      tabIndex={-1}
      aria-modal="true"
      aria-label={unlocked ? 'No Ads unlocked forever' : 'No Ads'}
    >
      <div className="noads-scrim" aria-hidden onClick={close} />
      <div className={`noads${unlocked ? ' is-unlocked' : ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="noads-arena" src="/images/noads/arena.webp" alt="" draggable={false} />
      <div className="noads-top">
        {unlocked ? null : (
          <button type="button" className="noads-close" onClick={close} aria-label="Close">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </div>

      <header className="noads-head">
        {unlocked ? null : <p className="noads-about">Removes forced-ad placements if ads are added later. The current game does not serve ads.</p>}
        {unlocked ? null : <h1 className="noads-title">No Ads</h1>}
      </header>

      <div className="noads-stage" aria-hidden>
        <span className="noads-dust">
          {Array.from({ length: 9 }, (_, i) => (
            <i key={i} />
          ))}
        </span>
        <span className="noads-rig">
          <span className="noads-halo" />
          <span className="noads-gold" />
          <span className="noads-shadow" />
          <span className="noads-emblem">
            <span className="noads-emblem__float">
              <span className="noads-emblem__turn">
                <NoAdsMark />
                <span className="noads-emblem__light">
                  <i className="noads-sheen" />
                  <i className="noads-strike" />
                </span>
              </span>
            </span>
          </span>
        </span>
      </div>

      {unlocked ? (
        <div className="noads-won" role="status">
          <h1 className="noads-title">No Ads</h1>
          <p className="noads-won__line">Unlocked forever</p>
          <button type="button" className="noads-cta" onClick={close}>
            <span>Continue</span>
          </button>
        </div>
      ) : (
        <div className="noads-foot">
          <p className="noads-forever">
            <span>No Ads</span>
            <strong>Forever</strong>
          </p>
          <button
            type="button"
            className="noads-cta noads-cta--buy"
            onClick={purchase}
            disabled={busy != null}
            aria-busy={busy === 'buy'}
            aria-label={busy === 'buy' ? 'Purchase in progress' : `Buy No Ads for ${price}`}
          >
            {busy === 'buy' ? <i className="noads-spin" aria-hidden /> : <span>{price}</span>}
          </button>
          <div className="noads-fine">
            <p className={note ? 'is-note' : ''} role="status">
              {note ?? 'One-time purchase'}
            </p>
            <button type="button" className="noads-restore" onClick={restore} disabled={busy != null}>
              {busy === 'restore' ? 'Restoring' : 'Restore Purchases'}
            </button>
            <div className="noads-legal">
              <button type="button" className="noads-legal__btn" onClick={() => setLegal('privacy')}>
                Privacy
              </button>
              <button type="button" className="noads-legal__btn" onClick={() => setLegal('terms')}>
                Terms
              </button>
            </div>
          </div>
        </div>
      )}
      <FxCanvas ref={fx} />
      </div>
      {legal ? <SettingsLegalPage pageId={legal} onBack={() => setLegal(null)} stacked /> : null}
    </div>,
    document.body,
  );
}
