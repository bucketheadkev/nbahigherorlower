'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import {
  playH2HMatchFoundSound,
  playH2HVersusSound,
  playTriviaCountdownSound,
  playUiBackSound,
  playUiConfirmSound,
} from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { monogram, PLAYER_CREST, rivalCrest } from '@/lib/multiplayer/h2hRivals';
import type { H2HQuickOpponent } from '@/lib/multiplayer/h2hQuickAi';
import { FxCanvas, type FxHandle } from '../../progression/stage/FxCanvas';
import { CoinBalance } from '../../xp/CoinBalance';
import { RunCoinIcon } from '../../xp/RunCoinIcon';
import { FitText, GO_MS } from './H2HFaceOff';
import { H2HCrest, H2HField } from './H2HField';
import { H2HScanner, LOCK_S } from './H2HScanner';

gsap.registerPlugin(useGSAP);

/** `insufficient` and `unavailable` never charged anything; `failed` may have (it resumes next time). */
export type H2HQuickError = 'insufficient' | 'unavailable' | 'failed';

interface H2HQuickSearchProps {
  myName: string;
  myLevel: number;
  opponent: H2HQuickOpponent;
  /** The rival is already decided, so there is nobody to look for: a short scan, then the same full intro. */
  known?: 'rematch' | 'rejoin' | null;
  pot: number;
  /** Entry RPC finished and the match is secured. */
  secured: boolean;
  error: H2HQuickError | null;
  onCancel: () => void;
  onGetCoins: () => void;
  /** The countdown is over: mount the court under this screen. */
  onReveal: () => void;
  /** The hand-off has finished: remove this screen. */
  onDone: () => void;
}

/** Seconds after the scanner locks. Every match plays all of them, however fast the opponent came. */
const FOUND_AT = LOCK_S + 0.04;
const VERSUS_AT = 1.5;
const IMPACT_AT = 1.92;
const COUNT_AT = 3.5;
const COUNT_STEP = 0.7;
const GO_AT = COUNT_AT + COUNT_STEP * 3;
const END_AT = GO_AT + GO_MS / 1000;

/** The intro waits for the crests to be ready to draw, but not for ever. */
const ART_WAIT_MS = 1500;

const SPARKS = ['#ffffff', '#fff3c4', '#ffd76a', '#8fc0ff'] as const;

const ERROR_TEXT: Record<H2HQuickError, [string, string]> = {
  insufficient: ['Not enough coins', 'You weren’t charged.'],
  unavailable: ['1v1 is being updated', 'You weren’t charged. Try again soon.'],
  failed: ['Couldn’t reach the arena', 'Check your connection. If your entry went through, the next try picks that match back up.'],
};

const STATUS = { rematch: 'Rematch', rejoin: 'Rejoining your match' } as const;

/** Finding a CPU rival, confirming who it is, versus, 3-2-1, court. */
export function H2HQuickSearch({
  myName,
  myLevel,
  opponent,
  known = null,
  pot,
  secured,
  error,
  onCancel,
  onGetCoins,
  onReveal,
  onDone,
}: H2HQuickSearchProps) {
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const reduce = getPrefersReducedMotion();
  const [found, setFound] = useState(false);
  const [held, setHeld] = useState(false);
  const [artReady, setArtReady] = useState('');
  // Never the same wait twice, never long.
  const [searchMs] = useState(() => (known ? 900 : 2100 + Math.round(Math.random() * 1500)));
  const cb = useRef({ onReveal, onDone });
  cb.current = { onReveal, onDone };
  const crest = rivalCrest(opponent.name);

  useEffect(() => {
    const t = window.setTimeout(() => setHeld(true), reduce ? 400 : searchMs);
    return () => window.clearTimeout(t);
  }, [reduce, searchMs]);

  useEffect(() => {
    let live = true;
    const ready = () => {
      if (live) setArtReady(crest.src);
    };
    const load = (src: string) => {
      const img = new Image();
      img.src = src;
      return img.decode().catch(() => undefined);
    };
    void Promise.all([load(crest.src), load(PLAYER_CREST.src)]).then(ready);
    const t = window.setTimeout(ready, Math.max(searchMs, ART_WAIT_MS));
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [crest.src, searchMs]);

  useEffect(() => {
    if (!error && secured && held && artReady === crest.src) setFound(true);
  }, [artReady, crest.src, error, held, secured]);

  useGSAP(
    () => {
      if (reduce) return;
      gsap.from('.vx-mi__foot', { y: 18, opacity: 0, duration: 0.45, delay: 0.12, ease: 'power3.out', clearProps: 'transform' });
    },
    { scope: root },
  );

  useGSAP(
    () => {
      if (!found) return;
      const q = gsap.utils.selector(root);
      const tl = gsap.timeline({ paused: true });
      const beat = (at: number, fn: () => void) => tl.call(fn, undefined, at);

      beat(0.01, () => {
        playH2HMatchFoundSound();
        hapticMedium();
      });
      beat(reduce ? VERSUS_AT : IMPACT_AT, () => {
        playH2HVersusSound();
        hapticSlam();
      });
      for (let i = 0; i < 3; i += 1) {
        beat(COUNT_AT + COUNT_STEP * i, () => {
          playTriviaCountdownSound();
          hapticLight();
        });
      }
      beat(GO_AT, () => {
        playUiConfirmSound();
        hapticSlam();
        cb.current.onReveal();
      });

      if (reduce) {
        tl.set(q('.vx-mi__foot'), { autoAlpha: 0 }, 0.01)
          .set(q('.vx-mi__found, .vx-mi__side.is-opp'), { autoAlpha: 1 }, 0.01)
          .set(q('.vx-mi__found'), { autoAlpha: 0 }, VERSUS_AT)
          .set(q('.vx-mi__half, .vx-mi__seam, .vx-mi__side.is-me, .vx-mi__vs, .vx-mi__pot'), { autoAlpha: 1 }, VERSUS_AT)
          .set(q('.vx-mi__vs'), { autoAlpha: 0 }, COUNT_AT);
        q('.vx-mi__n').forEach((n, i) => {
          tl.set(n, { autoAlpha: 1 }, COUNT_AT + COUNT_STEP * i).set(n, { autoAlpha: 0 }, COUNT_AT + COUNT_STEP * (i + 1));
        });
        tl.to(root.current, { opacity: 0, duration: 0.2 }, GO_AT);
      } else {
        const opp = q('.vx-mi__side.is-opp')[0] as HTMLElement;
        const box = opp.getBoundingClientRect();
        // The confirmation holds the rival in the middle of the screen; the versus then moves them to their side.
        const centre = {
          x: window.innerWidth / 2 - (box.left + box.width / 2),
          y: window.innerHeight * 0.44 - (box.top + box.height / 2),
        };
        const half = GO_MS / 1000;

        tl.to(q('.vx-mi__foot'), { autoAlpha: 0, y: 14, duration: 0.24, ease: 'power2.in' }, 0)
          // Confirmation: the target the scanner pushed in on becomes the rival.
          .fromTo(q('.vx-mi__halo'), { ...centre, scale: 0.4, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'power2.out' }, FOUND_AT)
          .fromTo(opp, { ...centre, scale: 0.62, autoAlpha: 0 }, { scale: 1.2, autoAlpha: 1, duration: 0.42, ease: 'power3.out' }, FOUND_AT)
          .fromTo(q('.vx-mi__found'), { y: 14, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.32, ease: 'power3.out' }, FOUND_AT + 0.1)
          .fromTo(q('.vx-mi__side.is-opp .vx-mi__id'), { opacity: 0 }, { opacity: 1, duration: 0.26, ease: 'power1.out' }, FOUND_AT + 0.16)
          .to(opp, { scale: 1.24, duration: VERSUS_AT - FOUND_AT - 0.42, ease: 'sine.inOut' }, FOUND_AT + 0.42)
          // Versus: they take their side, you take yours, and the room splits between you.
          .to(q('.vx-mi__found'), { y: -10, autoAlpha: 0, duration: 0.2, ease: 'power2.in' }, VERSUS_AT)
          .to(q('.vx-mi__halo'), { autoAlpha: 0, duration: 0.3, ease: 'power1.in' }, VERSUS_AT)
          .to(opp, { x: 0, y: 0, scale: 1, duration: IMPACT_AT - VERSUS_AT, ease: 'power3.inOut' }, VERSUS_AT)
          .fromTo(
            q('.vx-mi__side.is-me'),
            { x: () => -window.innerWidth * 0.7, autoAlpha: 0 },
            { x: 0, autoAlpha: 1, duration: IMPACT_AT - VERSUS_AT, ease: 'power3.in' },
            VERSUS_AT,
          )
          .fromTo(q('.vx-mi__half'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.36, ease: 'power1.inOut' }, IMPACT_AT - 0.3)
          .set(q('.vx-mi__base'), { autoAlpha: 0 }, IMPACT_AT + 0.1)
          .fromTo(q('.vx-mi__seam'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.12 }, IMPACT_AT - 0.04)
          .fromTo(q('.vx-mi__vs'), { scale: 2.1, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.24, ease: 'power4.in' }, IMPACT_AT - 0.2)
          .fromTo(q('.vx-mi__flare'), { scale: 0.3, autoAlpha: 0 }, { scale: 0.7, autoAlpha: 1, duration: 0.05, ease: 'none' }, IMPACT_AT)
          .to(q('.vx-mi__flare'), { scale: 1.5, autoAlpha: 0, duration: 0.6, ease: 'power2.out' }, IMPACT_AT + 0.05)
          .call(
            () => {
              const at = fx.current?.point(q('.vx-mi__vs')[0]);
              if (!at) return;
              fx.current?.burst({ at, count: 22, colors: SPARKS, angle: [150, 200], speed: [180, 640], gravity: 240 });
              fx.current?.burst({ at, count: 22, colors: SPARKS, angle: [-30, 20], speed: [180, 640], gravity: 240 });
            },
            undefined,
            IMPACT_AT,
          )
          .fromTo(q('.vx-mi__pot'), { y: 14, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.36, ease: 'power3.out' }, IMPACT_AT + 0.24)
          // They lean in on each other until the count is over.
          .to(opp, { x: -7, y: 5, duration: GO_AT - IMPACT_AT - 0.1, ease: 'sine.inOut' }, IMPACT_AT + 0.1)
          .to(q('.vx-mi__side.is-me'), { x: 7, y: -5, duration: GO_AT - IMPACT_AT - 0.1, ease: 'sine.inOut' }, IMPACT_AT + 0.1)
          .to(q('.vx-mi__vs'), { autoAlpha: 0, scale: 1.25, duration: 0.14, ease: 'power2.in' }, COUNT_AT - 0.12);

        q('.vx-mi__n').forEach((n, i) => {
          const at = COUNT_AT + COUNT_STEP * i;
          tl.fromTo(n, { scale: 1.6, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.2, ease: 'power3.out' }, at).to(
            n,
            { scale: 0.86, autoAlpha: 0, duration: 0.16, ease: 'power2.in' },
            at + COUNT_STEP - 0.16,
          );
        });

        // The two halves of the room pull apart and the court is already there.
        tl.to(q('.vx-mi__seam, .vx-mi__pot, .vx-mi__top'), { autoAlpha: 0, duration: half * 0.35 }, GO_AT)
          .to(q('.vx-mi__half.is-opp, .vx-mi__side.is-opp'), { y: () => -window.innerHeight * 0.72, duration: half, ease: 'power3.in' }, GO_AT)
          .to(q('.vx-mi__half.is-me, .vx-mi__side.is-me'), { y: () => window.innerHeight * 0.72, duration: half, ease: 'power3.in' }, GO_AT);
      }
      beat(END_AT, () => cb.current.onDone());

      // One clock for picture, sound and hand-off. It only counts frames that were drawn: a slow phone,
      // a mounting court or a trip to the app switcher pauses the intro instead of eating it.
      let raf = 0;
      let last = 0;
      let t = 0;
      const step = (now: number) => {
        if (last) t += Math.min(0.1, Math.max(0, (now - last) / 1000));
        last = now;
        tl.time(Math.min(t, tl.duration()));
        if (t < tl.duration()) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      return () => cancelAnimationFrame(raf);
    },
    { scope: root, dependencies: [found] },
  );

  const failed = error && held ? ERROR_TEXT[error] : null;
  const cancel = () => {
    hapticLight();
    playUiBackSound();
    onCancel();
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={root}
      className="vx vx-mi"
      role="dialog"
      aria-label={found ? `${myName} versus ${opponent.name}, computer opponent` : 'Finding opponent'}
      style={{ '--me': PLAYER_CREST.tint, '--opp': crest.tint } as CSSProperties}
    >
      <div className="vx-mi__base">
        <H2HField />
      </div>
      {found ? (
        <>
          <div className="vx-mi__half is-opp">
            <H2HField still />
          </div>
          <div className="vx-mi__half is-me">
            <H2HField still />
          </div>
          <span className="vx-mi__seam" aria-hidden />
          <span className="vx-mi__halo" aria-hidden />
        </>
      ) : null}
      <H2HScanner locked={found} stalled={Boolean(failed)} />

      {found ? (
        <>
          <p className="vx-mi__found" role="status">
            Opponent found
          </p>
          <div className="vx-mi__side is-opp">
            <H2HCrest src={crest.src} letters={monogram(opponent.name)} />
            <div className="vx-mi__id">
              <FitText text={opponent.name} />
              <small>
                Level {opponent.level}
                <em className="vx-cpu">CPU</em>
              </small>
            </div>
          </div>
          <div className="vx-mi__side is-me">
            <H2HCrest src={PLAYER_CREST.src} letters={monogram(myName)} />
            <div className="vx-mi__id">
              <FitText text={myName} />
              <small>Level {myLevel}</small>
            </div>
          </div>
          <span className="vx-mi__flare" aria-hidden />
          <span className="vx-mi__vs" aria-hidden>
            VS
          </span>
          {[3, 2, 1].map((n) => (
            <span key={n} className="vx-mi__n" aria-hidden>
              {n}
            </span>
          ))}
          {pot > 0 ? (
            <p className="vx-mi__pot" aria-label={`Winner takes ${pot} coins`}>
              <span>Winner takes</span>
              <RunCoinIcon size={32} />
              <b>{pot}</b>
            </p>
          ) : null}
        </>
      ) : null}
      <FxCanvas ref={fx} />

      <header className="vx-top vx-mi__top">
        <span />
        <CoinBalance />
      </header>
      <div className="vx-mi__foot">
        {failed ? (
          <div className="vx-mi__fail" role="alert">
            <h2>{failed[0]}</h2>
            <p>{failed[1]}</p>
            {error === 'insufficient' ? (
              <button type="button" className="vx-btn vx-btn--play ui-tap" onClick={onGetCoins}>
                <span>Get coins</span>
              </button>
            ) : null}
            <button type="button" className="vx-btn vx-btn--navy ui-tap" onClick={cancel}>
              <span>Back</span>
            </button>
          </div>
        ) : (
          <>
            <p className="vx-mi__status" role="status">
              <span>{known ? STATUS[known] : 'Finding opponent'}</span>
            </p>
            <button type="button" className="vx-btn vx-btn--navy ui-tap" onClick={cancel} disabled={found}>
              <span>Cancel</span>
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
