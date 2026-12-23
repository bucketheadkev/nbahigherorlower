'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { usePerkInventory } from '@/hooks/usePerkInventory';
import { useXpProfile } from '@/hooks/useXpProfile';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { playUiBackSound, playUiConfirmSound, playUiTapSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import type { SinglePerkResult } from '@/lib/tradeup/perkInventory';
import type { PerkId } from '@/lib/tradeup/perks';
import { H2H_QUICK_ENTRY_FEE, H2H_QUICK_WIN_PAYOUT } from '@/lib/multiplayer/h2hQuickMatch';
import { PLAYER_BALL } from '@/lib/multiplayer/h2hRivals';
import { CoinBalance } from '../../xp/CoinBalance';
import { RunCoinIcon } from '../../xp/RunCoinIcon';
import { H2HCoinsSheet, H2HPerkSheet, H2H_PERKS } from './H2HPerkSheet';

gsap.registerPlugin(useGSAP);

interface H2HModeGateProps {
  onQuickMatch: () => void;
  onPlayFriend: () => void;
  onGetCoins: () => void;
  onBack: () => void;
  buyPerk?: (id: PerkId) => Promise<SinglePerkResult>;
}

/** 1v1 home: two balls meet under the lights, what's at stake, three perks, one big button. */
export function H2HModeGate({ onQuickMatch, onPlayFriend, onGetCoins, onBack, buyPerk }: H2HModeGateProps) {
  const root = useRef<HTMLDivElement>(null);
  const { coins } = useXpProfile();
  const stock = usePerkInventory();
  const [perk, setPerk] = useState<PerkId | null>(null);
  const [short, setShort] = useState(false);

  // The next two screens open on these; have them decoded before the tap.
  useEffect(() => {
    [PLAYER_BALL, '/images/classic/arena-eval-v7.webp', ...H2H_PERKS.map((p) => p.hero)].forEach((src) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
    });
  }, []);

  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .from('.vx-hero__art', { opacity: 0, scale: 1.12, duration: 1.1 }, 0)
        .from('.vx-hero__beam', { opacity: 0, duration: 0.9, stagger: 0.12 }, 0.1)
        .from('.vx-mark span', { yPercent: 60, opacity: 0, duration: 0.55, stagger: 0.07, ease: 'back.out(1.5)' }, 0.22)
        .fromTo('.vx-prize', { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45 }, 0.5)
        .fromTo('.vx-perks > *', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.42, stagger: 0.06 }, 0.58)
        .fromTo('.vx-home__go > *', { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, stagger: 0.07, clearProps: 'transform' }, 0.7);
    },
    { scope: root },
  );

  const find = () => {
    if (coins < H2H_QUICK_ENTRY_FEE) {
      hapticLight();
      playUiTapSound();
      setShort(true);
      return;
    }
    hapticSlam();
    playUiConfirmSound();
    onQuickMatch();
  };

  return (
    <div ref={root} className="vx vx-home" aria-label="1v1">
      <div className="vx-hero" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="vx-hero__art" src="/images/h2h/hero-balls.webp" alt="" width={576} height={1024} draggable={false} />
        <span className="vx-hero__beam is-l" />
        <span className="vx-hero__beam is-r" />
        <span className="vx-motes">
          {Array.from({ length: 9 }, (_, i) => (
            <i key={i} />
          ))}
        </span>
      </div>

      <header className="vx-top">
        <button
          type="button"
          className="vx-back ui-tap"
          onClick={() => {
            hapticLight();
            playUiBackSound();
            onBack();
          }}
          aria-label="Back"
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 5 8 12l7 7" />
          </svg>
        </button>
        <CoinBalance />
      </header>

      <div className="vx-home__stage">
        <h1 className="vx-mark" aria-label="1v1">
          <span>1</span>
          <span className="is-v">V</span>
          <span>1</span>
        </h1>
        <div className="vx-prize">
          <p className="vx-prize__win">
            <em>Win</em>
            <RunCoinIcon size={44} />
            <strong>{H2H_QUICK_WIN_PAYOUT}</strong>
          </p>
          <p className="vx-prize__entry">{H2H_QUICK_ENTRY_FEE} coin entry</p>
        </div>
      </div>

      <section className="vx-perks" aria-labelledby="vx-perks-h">
        <h2 id="vx-perks-h">Get an advantage</h2>
        <div className="vx-perks__row">
          {H2H_PERKS.map((p) => {
            const n = stock[p.id] ?? 0;
            return (
              <button
                key={p.id}
                type="button"
                className={`vx-perk${n > 0 ? ' is-owned' : ''}`}
                aria-label={`${p.name}. ${n > 0 ? `You own ${n}` : 'Not owned'}`}
                onClick={() => {
                  hapticLight();
                  playUiTapSound();
                  setPerk(p.id);
                }}
              >
                <span className="vx-perk__art">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.icon} alt="" width={330} height={330} draggable={false} />
                </span>
                <b aria-hidden>{n > 0 ? `×${n > 99 ? '99' : n}` : '+'}</b>
                <span className="vx-perk__name">{p.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="vx-home__go">
        <button type="button" className="vx-cta vx-cta--find ui-tap" onClick={find}>
          <span>Find opponent</span>
        </button>
        <button
          type="button"
          className="vx-quiet ui-tap"
          onClick={() => {
            hapticMedium();
            playUiConfirmSound();
            onPlayFriend();
          }}
        >
          Play with friends
        </button>
      </div>

      {perk ? <H2HPerkSheet key={perk} perkId={perk} onClose={() => setPerk(null)} onGetCoins={onGetCoins} buy={buyPerk} /> : null}
      {short ? (
        <H2HCoinsSheet
          need={H2H_QUICK_ENTRY_FEE}
          onClose={() => setShort(false)}
          onGetCoins={onGetCoins}
          onPlayFriend={onPlayFriend}
        />
      ) : null}
    </div>
  );
}
