'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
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

/** `tint` is the light each one gives off: its tile edge, its glow and the top of its pop-up. */
export const H2H_PERKS: ReadonlyArray<{ id: PerkId; name: string; effect: string; art: string; tint: string }> = [
  {
    id: 'double_draft',
    name: 'Double Draft',
    effect: 'Draft two players from a single spin.',
    art: '/images/perks/cut-double-draft.webp',
    tint: '92, 158, 255',
  },
  {
    id: 'xray',
    name: 'X-Ray Vision',
    effect: 'See every player’s dollar value for the whole match.',
    art: '/images/perks/cut-xray.webp',
    tint: '46, 226, 150',
  },
  {
    id: 'player_swap',
    name: 'Player Swap',
    effect: 'Replace a player you already drafted.',
    art: '/images/perks/cut-swap.webp',
    tint: '255, 146, 62',
  },
];

const GOLD = ['#fff3c4', '#ffd76a', '#f0ac2b', '#ffffff'] as const;

const FAIL_TEXT: Record<Exclude<SinglePerkResult, 'ok'>, string> = {
  insufficient: 'Not enough coins. Nothing was charged.',
  unavailable: 'Single perks aren’t available yet. Nothing was charged.',
  failed: 'That didn’t go through. Check your balance and try again.',
};

/** The framed pop-up every perk and the coin prompt use: closes on the backdrop, the cross or Escape. */
function ArenaSheet({
  label,
  art,
  tint,
  onClose,
  children,
}: {
  label: string;
  art: string;
  tint: string;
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
        .from('.vx-sheet__dim', { opacity: 0, duration: 0.26, ease: 'power1.out' }, 0)
        .from('.vx-sheet__card', { y: 34, scale: 0.95, opacity: 0, duration: 0.44, ease: 'power3.out' }, 0.03)
        .from('.vx-sheet__art img', { y: 26, scale: 0.8, opacity: 0, duration: 0.6, ease: 'power3.out' }, 0.12)
        .from('.vx-sheet__glow', { scale: 0.5, opacity: 0, duration: 0.7, ease: 'power2.out' }, 0.12)
        .from('.vx-sheet__body > *', { y: 12, opacity: 0, duration: 0.34, stagger: 0.045, ease: 'power2.out', clearProps: 'transform,opacity' }, 0.18)
        // One pass of light around the frame as it settles.
        .fromTo('.vx-sheet__gleam', { xPercent: -130 }, { xPercent: 130, duration: 0.95, ease: 'power1.inOut' }, 0.3);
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
      .to('.vx-sheet__card', { y: 20, scale: 0.97, opacity: 0, duration: 0.2, ease: 'power2.in' }, 0)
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
    <div ref={root} className="vx-sheet" role="dialog" aria-modal="true" aria-label={label} style={{ '--tint': tint } as CSSProperties}>
      <div className="vx-sheet__dim" onClick={close} />
      <div className="vx-sheet__card">
        <span className="vx-sheet__gleam" aria-hidden />
        <div className="vx-sheet__in">
          <div className="vx-sheet__art" ref={artRef}>
            <span className="vx-sheet__glow" aria-hidden />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={art} alt="" width={560} height={560} draggable={false} />
          </div>
          <CoinBalance className="vx-sheet__coins" />
          <button type="button" className="vx-sheet__close" onClick={close} aria-label="Close">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M7 7l10 10M17 7 7 17" />
            </svg>
          </button>
          <div className="vx-sheet__body">{children(fx, artRef)}</div>
        </div>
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
    <ArenaSheet label={perk.name} art={perk.art} tint={perk.tint} onClose={onClose}>
      {(fx, artEl) => (
        <>
          <h2 className="vx-sheet__name">{perk.name}</h2>
          <p className="vx-sheet__effect">{perk.effect}</p>
          <p className={`vx-sheet__owned${error ? ' is-error' : state === 'done' || owned > 0 ? ' is-up' : ''}`} role="status">
            {error ?? (state === 'done' ? `Added. You own ${owned}.` : owned > 0 ? `You own ${owned}` : 'You don’t own this yet')}
          </p>
          {short > 0 && state === 'idle' ? (
            <button type="button" className="vx-btn vx-btn--play" onClick={onGetCoins}>
              <span>
                Get
                <RunCoinIcon size={30} glint={false} />
                <b>{short.toLocaleString('en-US')}</b>
                more
              </span>
            </button>
          ) : (
            <button
              type="button"
              className={`vx-btn vx-btn--play is-${state}`}
              disabled={state !== 'idle'}
              aria-label={`Buy ${perk.name} for ${COINS_PERK_COST} coins`}
              onClick={() => void purchase(fx.current, artEl.current)}
            >
              {state === 'done' ? (
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M5 12.6l4.6 4.6L19.4 7" />
                </svg>
              ) : (
                <span>
                  Buy
                  <RunCoinIcon size={32} glint={false} />
                  <b>{COINS_PERK_COST}</b>
                </span>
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
    <ArenaSheet label="Not enough coins" art="/images/coins/coin@2x.webp" tint="255, 204, 92" onClose={onClose}>
      {() => (
        <>
          <h2 className="vx-sheet__name">{short.toLocaleString('en-US')} coins short</h2>
          <p className="vx-sheet__effect">Playing with friends is always free.</p>
          <button type="button" className="vx-btn vx-btn--play" onClick={onGetCoins}>
            <span>Get coins</span>
          </button>
          <button type="button" className="vx-btn vx-btn--navy" onClick={onPlayFriend}>
            <span>Play with friends</span>
          </button>
        </>
      )}
    </ArenaSheet>
  );
}
