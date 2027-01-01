'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { usePerkInventory } from '@/hooks/usePerkInventory';
import { useProgression } from '@/hooks/useProgression';
import { useXpProfile } from '@/hooks/useXpProfile';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { playUiBackSound, playUiConfirmSound, playUiTapSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import type { SinglePerkResult } from '@/lib/tradeup/perkInventory';
import type { PerkId } from '@/lib/tradeup/perks';
import { COINS_PERK_COST } from '@/lib/tradeup/xp';
import {
  flushQuickCloses,
  H2H_QUICK_ENTRY_FEE,
  H2H_QUICK_WIN_PAYOUT,
  prepareQuickEntry,
  quickClosePending,
  readActiveQuickMatch,
} from '@/lib/multiplayer/h2hQuickMatch';
import { Word } from '../../home/HomeCtaFace';
import { ProfileEmblem } from '../../progression/ProfileEmblem';
import { CoinBalance } from '../../xp/CoinBalance';
import { RunCoinIcon } from '../../xp/RunCoinIcon';
import { FitText } from './H2HFaceOff';
import { H2HField } from './H2HField';
import { H2HCoinsSheet, H2HPerkSheet, H2H_PERKS } from './H2HPerkSheet';

gsap.registerPlugin(useGSAP);

interface H2HModeGateProps {
  myName: string;
  onQuickMatch: () => void;
  onPlayFriend: () => void;
  onGetCoins: () => void;
  onBack: () => void;
  buyPerk?: (id: PerkId) => Promise<SinglePerkResult>;
}

/** The 1v1 lobby: you and an open seat under the lights, the prize between you, perks, then Home's own buttons. */
export function H2HModeGate({ myName, onQuickMatch, onPlayFriend, onGetCoins, onBack, buyPerk }: H2HModeGateProps) {
  const root = useRef<HTMLDivElement>(null);
  const { coins } = useXpProfile();
  const progression = useProgression();
  const level = progression.level;
  const stock = usePerkInventory();
  const [perk, setPerk] = useState<PerkId | null>(null);
  const [short, setShort] = useState(false);
  const leaving = useRef(false);

  // A match left while offline is closed (and refunded) before the player asks for the next one.
  useEffect(() => {
    if (quickClosePending()) void flushQuickCloses().catch(() => undefined);
  }, []);

  const { contextSafe } = useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      // One move for the whole page: nothing arrives after anything else. Then the lights come on over
      // each seat and both entries slide in to make the prize.
      gsap.from('.vx-lob__main', { opacity: 0, duration: 0.2, ease: 'power1.out', clearProps: 'opacity' });
      const pot = root.current?.querySelector('.vx-lob__pot')?.getBoundingClientRect();
      const reach = (i: number, el: Element) => {
        const seat = el.closest('.vx-lob__stage')?.querySelectorAll('.vx-lob__face')[i]?.getBoundingClientRect();
        return seat && pot ? seat.left + seat.width / 2 - (pot.left + pot.width / 2) : 0;
      };
      const strike = (el: string, at: number) =>
        tl
          .fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.07, ease: 'none' }, at)
          .to(el, { opacity: 0.35, duration: 0.06, ease: 'none' }, at + 0.07)
          .to(el, { opacity: 1, duration: 0.3, ease: 'power2.out' }, at + 0.13);
      const tl = gsap.timeline();
      strike('.is-me .vx-lob__light', 0.1);
      strike('.is-open .vx-lob__light', 0.24);
      tl.fromTo('.vx-lob__stake', { x: reach, opacity: 0 }, { x: 0, opacity: 1, duration: 0.42, ease: 'power3.in' }, 0.3)
        .set('.vx-lob__stake', { opacity: 0 }, 0.72)
        .fromTo('.vx-lob__pot', { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(1.8)' }, 0.7)
        .fromTo('.vx-lob__flash', { scale: 0.4, opacity: 0.9 }, { scale: 1.5, opacity: 0, duration: 0.6, ease: 'power2.out' }, 0.7);
    },
    { scope: root },
  );

  /** Everything but the room steps away, and the next screen starts in the same light. */
  const leave = contextSafe((then: () => void, toMatch: boolean) => {
    if (leaving.current) return;
    leaving.current = true;
    if (getPrefersReducedMotion()) {
      then();
      return;
    }
    gsap
      .timeline({ onComplete: then, defaults: { ease: 'power2.in', duration: 0.22, overwrite: true } })
      .to('.vx-lob__title, .vx-lob__stage', { opacity: 0, scale: toMatch ? 0.95 : 1 }, 0)
      .to('.vx-lob__perks', { opacity: 0, y: 12 }, 0.02)
      .to('.vx-lob__go', { opacity: 0, y: 18 }, 0.04);
  });

  const find = () => {
    if (leaving.current) return;
    // A match already paid for, or a refund still on its way, is the server's call rather than this balance's.
    if (coins < H2H_QUICK_ENTRY_FEE && !readActiveQuickMatch() && !quickClosePending()) {
      hapticLight();
      playUiTapSound();
      setShort(true);
      return;
    }
    hapticSlam();
    playUiConfirmSound();
    prepareQuickEntry();
    leave(onQuickMatch, true);
  };

  return (
    <div ref={root} className="vx vx-lob" aria-label="1v1">
      <H2HField />

      <header className="vx-top">
        <button
          type="button"
          className="vx-back"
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

      <main className="vx-lob__main">
        <h1 className="vx-lob__title">1V1</h1>

        <section className="vx-lob__stage">
          <div className="vx-lob__seat is-me">
            <span className="vx-lob__face">
              <i className="vx-lob__light" aria-hidden />
              <ProfileEmblem icon={progression.icon} />
              <b className="vx-lob__lv">LV {level}</b>
            </span>
            <div className="vx-lob__who">
              <FitText text={myName} />
            </div>
          </div>

          <div className="vx-lob__prize" role="group" aria-label={`Winner takes ${H2H_QUICK_WIN_PAYOUT} coins`}>
            <i className="vx-lob__flash" aria-hidden />
            <i className="vx-lob__stake" aria-hidden>
              <RunCoinIcon size={34} glint={false} />
            </i>
            <i className="vx-lob__stake" aria-hidden>
              <RunCoinIcon size={34} glint={false} />
            </i>
            <span className="vx-lob__pot">
              <RunCoinIcon size={92} />
              <strong>{H2H_QUICK_WIN_PAYOUT}</strong>
              <small>Winner takes</small>
            </span>
          </div>

          <div className="vx-lob__seat is-open" aria-hidden>
            <span className="vx-lob__face">
              <i className="vx-lob__light">
                <i />
              </i>
              <svg className="vx-lob__empty" viewBox="0 0 48 48">
                <circle cx="24" cy="24" r="22.5" />
                <path d="M24 11.800a7.200 7.200 0 1 1 0 14.400a7.200 7.200 0 0 1 0-14.400zM9.500 39c2.200-8 8.200-11.500 14.500-11.500S36.300 31 38.500 39A21.300 21.300 0 0 1 9.500 39z" />
              </svg>
              <i className="vx-lob__seek" />
            </span>
            <div className="vx-lob__who">
              <FitText text="Opponent" />
            </div>
          </div>
        </section>

        <section className="vx-lob__perks" aria-labelledby="vx-perks-h">
          <header>
            <h2 id="vx-perks-h">Get an advantage</h2>
            <span>
              <RunCoinIcon size={20} glint={false} />
              <b>{COINS_PERK_COST}</b> each
            </span>
          </header>
          <div className="vx-lob__tiles">
            {H2H_PERKS.map((p) => {
              const n = stock[p.id] ?? 0;
              return (
                <button
                  key={p.id}
                  type="button"
                  className="vx-tile"
                  aria-label={`${p.name}. ${COINS_PERK_COST} coins. ${n > 0 ? `You own ${n}` : 'Not owned'}`}
                  onClick={() => {
                    if (leaving.current) return;
                    hapticLight();
                    playUiTapSound();
                    setPerk(p.id);
                  }}
                >
                  <span className="vx-tile__art">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.art} alt="" width={560} height={560} draggable={false} />
                    {n > 0 ? (
                      <b className="vx-tile__own">×{Math.min(99, n)}</b>
                    ) : (
                      <b className="vx-tile__add">
                        <svg viewBox="0 0 12 12" aria-hidden>
                          <path d="M6 1.800v8.400M1.800 6h8.400" />
                        </svg>
                      </b>
                    )}
                  </span>
                  <span className="vx-tile__name">{p.name}</span>
                </button>
              );
            })}
          </div>
        </section>

        <div className="vx-lob__go">
          <button type="button" onClick={find} aria-label={`Find opponent. Entry ${H2H_QUICK_ENTRY_FEE} coins`}>
            <span className="hcta hcta--play" aria-hidden>
              <span className="hcta__glow" />
              <span className="hcta__side" />
              <span className="hcta__cap">
                <span className="hcta__light" />
                <Word width={206} max={33}>
                  Find opponent
                </Word>
                <small>
                  Entry
                  <RunCoinIcon size={18} glint={false} />
                  <b>{H2H_QUICK_ENTRY_FEE}</b>
                </small>
              </span>
            </span>
          </button>
          <button
            type="button"
            aria-label="Play with friends"
            onClick={() => {
              if (leaving.current) return;
              hapticMedium();
              playUiConfirmSound();
              leave(onPlayFriend, false);
            }}
          >
            <span className="hcta hcta--modes" aria-hidden>
              <span className="hcta__glow" />
              <span className="hcta__side" />
              <span className="hcta__cap">
                <Word width={80} max={28}>
                  Friends
                </Word>
              </span>
            </span>
          </button>
        </div>
      </main>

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
