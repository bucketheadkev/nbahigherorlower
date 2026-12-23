'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { usePerkInventory } from '@/hooks/usePerkInventory';
import { useXpProfile } from '@/hooks/useXpProfile';
import { hapticLight, hapticMedium, hapticSuccess, hapticWarning } from '@/lib/tradeup/haptics';
import { playPerkActivateSound, playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { buySinglePerk, type SinglePerkResult } from '@/lib/tradeup/perkInventory';
import type { PerkId } from '@/lib/tradeup/perks';
import { COINS_PERK_COST } from '@/lib/tradeup/xp';
import { FxCanvas, type FxHandle } from '../../progression/stage/FxCanvas';
import { CoinBalance } from '../../xp/CoinBalance';
import { RunCoinIcon } from '../../xp/RunCoinIcon';

gsap.registerPlugin(useGSAP);

export const H2H_PERKS: ReadonlyArray<{ id: PerkId; name: string; effect: string; icon: string; hero: string }> = [
  {
    id: 'double_draft',
    name: 'Double Draft',
    effect: 'Draft two players from a single spin.',
    icon: '/images/perks/icon-double-draft.webp',
    hero: '/images/perks/hero-double-draft.webp',
  },
  {
    id: 'xray',
    name: 'X-Ray Vision',
    effect: 'See every player’s dollar value for the whole match.',
    icon: '/images/perks/icon-xray.webp',
    hero: '/images/perks/hero-xray.webp',
  },
  {
    id: 'player_swap',
    name: 'Player Swap',
    effect: 'Replace a player you already drafted.',
    icon: '/images/perks/icon-swap.webp',
    hero: '/images/perks/hero-swap.webp',
  },
];

const GOLD = ['#fff3c4', '#ffd76a', '#f0ac2b', '#ffffff'] as const;

const FAIL_TEXT: Record<Exclude<SinglePerkResult, 'ok'>, string> = {
  insufficient: 'Not enough coins. Nothing was charged.',
  unavailable: 'Single perks aren’t available yet. Nothing was charged.',
  failed: 'That didn’t go through. Check your balance and try again.',
};

/** Dimmed stage shared by the perk and coin pop-ups: closes on the backdrop, the cross or Escape. */
function ArenaSheet({
  label,
  art,
  onClose,
  children,
}: {
  label: string;
  art: string;
  onClose: () => void;
  children: (fx: { current: FxHandle | null }, artEl: { current: HTMLDivElement | null }) => React.ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLDivElement | null>(null);
  const fx = useRef<FxHandle | null>(null);
  const closing = useRef(false);
  const reduce = getPrefersReducedMotion();

  const { contextSafe } = useGSAP(
    () => {
      if (reduce) return;
      gsap
        .timeline()
        .from('.vx-sheet__dim', { opacity: 0, duration: 0.22, ease: 'power1.out' }, 0)
        .from('.vx-sheet__card', { y: 46, scale: 0.94, opacity: 0, duration: 0.42, ease: 'back.out(1.35)' }, 0.04)
        .from('.vx-sheet__art img', { scale: 1.28, duration: 0.85, ease: 'power3.out' }, 0.04)
        .from('.vx-sheet__body > *', { y: 14, opacity: 0, duration: 0.32, stagger: 0.05, ease: 'power2.out' }, 0.2);
    },
    { scope: root },
  );

  const close = contextSafe(() => {
    if (closing.current) return;
    closing.current = true;
    hapticLight();
    playUiBackSound();
    if (reduce) {
      onClose();
      return;
    }
    gsap
      .timeline({ onComplete: onClose })
      .to('.vx-sheet__card', { y: 26, scale: 0.97, opacity: 0, duration: 0.18, ease: 'power2.in' }, 0)
      .to('.vx-sheet__dim', { opacity: 0, duration: 0.2 }, 0.02);
  });
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div ref={root} className="vx-sheet" role="dialog" aria-modal="true" aria-label={label}>
      <div className="vx-sheet__dim" onClick={close} />
      <div className="vx-sheet__card">
        <div className="vx-sheet__art" ref={artRef}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={art} alt="" width={900} height={900} draggable={false} />
          <span className="vx-sheet__light" aria-hidden />
        </div>
        <CoinBalance className="vx-sheet__coins" />
        <button type="button" className="vx-sheet__close ui-tap" onClick={close} aria-label="Close">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        <div className="vx-sheet__body">{children(fx, artRef)}</div>
        <FxCanvas ref={fx} />
      </div>
    </div>,
    document.body,
  );
}

/** Buy one charge of a 1v1 perk. It is stocked, never switched on here. */
export function H2HPerkSheet({
  perkId,
  onClose,
  onGetCoins,
  buy = buySinglePerk,
}: {
  perkId: PerkId;
  onClose: () => void;
  onGetCoins: () => void;
  /** Dev previews pass a stand-in so nothing is charged. */
  buy?: (id: PerkId) => Promise<SinglePerkResult>;
}) {
  const perk = H2H_PERKS.find((p) => p.id === perkId)!;
  const owned = usePerkInventory()[perkId] ?? 0;
  const { coins } = useXpProfile();
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const timer = useRef(0);
  const short = COINS_PERK_COST - coins;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  const purchase = async (fx: FxHandle | null, artEl: HTMLDivElement | null) => {
    if (state !== 'idle') return;
    setError(null);
    setState('busy');
    hapticMedium();
    playUiConfirmSound();
    const result = await buy(perkId);
    if (!alive.current) return;
    if (result !== 'ok') {
      setState('idle');
      setError(FAIL_TEXT[result]);
      hapticWarning();
      return;
    }
    setState('done');
    playPerkActivateSound();
    hapticSuccess();
    if (!getPrefersReducedMotion() && artEl) {
      const at = fx?.point(artEl, 0.5, 0.5);
      if (at) fx?.burst({ at, count: 46, colors: GOLD, speed: [160, 560], gravity: 260, life: [0.55, 1.1] });
      gsap.fromTo(artEl.querySelector('img'), { scale: 1.1 }, { scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.55)' });
    }
    timer.current = window.setTimeout(() => setState('idle'), 1900);
  };

  return (
    <ArenaSheet label={perk.name} art={perk.hero} onClose={onClose}>
      {(fx, artEl) => (
        <>
          <h2 className="vx-sheet__name">{perk.name}</h2>
          <p className="vx-sheet__effect">{perk.effect}</p>
          <p className={`vx-sheet__owned${state === 'done' ? ' is-up' : ''}`} role="status">
            {error ?? (state === 'done' ? `Added. You own ${owned}.` : owned > 0 ? `You own ${owned}` : 'You don’t own this yet')}
          </p>
          {short > 0 && state === 'idle' ? (
            <button type="button" className="vx-buy is-short ui-tap" onClick={onGetCoins}>
              <RunCoinIcon size={34} glint={false} />
              <span>Get {short.toLocaleString('en-US')} more</span>
            </button>
          ) : (
            <button
              type="button"
              className={`vx-buy is-${state} ui-tap`}
              disabled={state !== 'idle'}
              aria-label={`Buy ${perk.name} for ${COINS_PERK_COST} coins`}
              onClick={() => void purchase(fx.current, artEl.current)}
            >
              {state === 'done' ? (
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M5 12.6l4.6 4.6L19.4 7" />
                </svg>
              ) : (
                <>
                  <RunCoinIcon size={38} />
                  <strong>{COINS_PERK_COST}</strong>
                </>
              )}
            </button>
          )}
        </>
      )}
    </ArenaSheet>
  );
}

/** Find Opponent without the entry fee: what's missing, where to get it, and the free way to play. */
export function H2HCoinsSheet({
  need,
  onClose,
  onGetCoins,
  onPlayFriend,
}: {
  need: number;
  onClose: () => void;
  onGetCoins: () => void;
  onPlayFriend: () => void;
}) {
  const { coins } = useXpProfile();
  const short = Math.max(1, need - coins);
  return (
    <ArenaSheet label="Not enough coins" art="/images/h2h/coin-stake.webp" onClose={onClose}>
      {() => (
        <>
          <h2 className="vx-sheet__name">{short.toLocaleString('en-US')} coins short</h2>
          <p className="vx-sheet__effect">Playing with friends is always free.</p>
          <button type="button" className="vx-buy is-short ui-tap" onClick={onGetCoins}>
            <RunCoinIcon size={34} glint={false} />
            <span>Get coins</span>
          </button>
          <button type="button" className="vx-quiet ui-tap" onClick={onPlayFriend}>
            Play with friends
          </button>
        </>
      )}
    </ArenaSheet>
  );
}
