'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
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

/** The 1v1 lobby: you facing an open seat and what the winner takes, three abilities, one big button. */
export function H2HModeGate({ myName, onQuickMatch, onPlayFriend, onGetCoins, onBack, buyPerk }: H2HModeGateProps) {
  const root = useRef<HTMLDivElement>(null);
  const { coins } = useXpProfile();
  const { level } = useProgression();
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
      // One move for the whole page: nothing arrives after anything else.
      gsap.from('.vx-lob__main', { opacity: 0, scale: 0.985, duration: 0.2, ease: 'power2.out', clearProps: 'transform,opacity' });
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
      .to('.vx-lob__match', { opacity: 0, y: toMatch ? 30 : 0, scale: toMatch ? 0.94 : 1 }, 0)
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
        <h1 className="vx-lob__title" aria-label="1v1">
          <span>1</span>
          <span className="is-v">V</span>
          <span>1</span>
        </h1>

        <section className="vx-lob__match">
          <div className="vx-lob__seats">
            <div className="vx-lob__seat is-me">
              <span className="vx-lob__face">
                <ProfileEmblem />
              </span>
              <div className="vx-lob__who">
                <FitText text={myName} />
                <small>Level {level}</small>
              </div>
            </div>
            <b className="vx-lob__vs" aria-hidden>
              VS
            </b>
            <div className="vx-lob__seat is-open" aria-hidden>
              <span className="vx-lob__face">
                <span className="vx-lob__empty">?</span>
              </span>
              <div className="vx-lob__who">
                <strong>Opponent</strong>
              </div>
            </div>
          </div>
          <div className="vx-lob__prize" role="group" aria-label={`Winner takes ${H2H_QUICK_WIN_PAYOUT} coins`}>
            <span className="vx-lob__takes">Winner takes</span>
            <span className="vx-lob__pot">
              <RunCoinIcon size={40} />
              <strong>{H2H_QUICK_WIN_PAYOUT}</strong>
            </span>
          </div>
        </section>

        <section className="vx-lob__perks" aria-labelledby="vx-perks-h">
          <h2 id="vx-perks-h">
            <span>Get an advantage</span>
          </h2>
          <div className="vx-lob__tiles">
            {H2H_PERKS.map((p) => {
              const n = stock[p.id] ?? 0;
              const state = `${n > 0 ? ' is-owned' : coins < COINS_PERK_COST ? ' is-short' : ''}${perk === p.id ? ' is-open' : ''}`;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`vx-tile${state}`}
                  style={{ '--tint': p.tint } as CSSProperties}
                  aria-label={`${p.name}. ${COINS_PERK_COST} coins. ${n > 0 ? `You own ${n}` : 'Not owned'}`}
                  onClick={() => {
                    if (leaving.current) return;
                    hapticLight();
                    playUiTapSound();
                    setPerk(p.id);
                  }}
                >
                  <span className="vx-tile__in">
                    <span className="vx-tile__art">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.art} alt="" width={560} height={560} draggable={false} />
                    </span>
                    <span className="vx-tile__name">{p.name}</span>
                    <span className="vx-tile__price">
                      <RunCoinIcon size={17} glint={false} />
                      {COINS_PERK_COST}
                    </span>
                  </span>
                  {n > 0 ? <b className="vx-tile__own">×{Math.min(99, n)}</b> : null}
                </button>
              );
            })}
          </div>
        </section>

        <div className="vx-lob__go">
          <button type="button" className="vx-btn vx-btn--play vx-btn--find" onClick={find}>
            <span className="vx-btn__stack">
              <strong>Find opponent</strong>
              <small>
                Entry
                <RunCoinIcon size={18} glint={false} />
                <b>{H2H_QUICK_ENTRY_FEE}</b>
              </small>
            </span>
          </button>
          <button
            type="button"
            className="vx-btn vx-btn--navy"
            onClick={() => {
              if (leaving.current) return;
              hapticMedium();
              playUiConfirmSound();
              leave(onPlayFriend, false);
            }}
          >
            <span>Play with friends</span>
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
