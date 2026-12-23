'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { PLAYER_BALL, RIVAL_BALLS } from '@/lib/multiplayer/h2hRivals';
import { FxCanvas, type FxHandle } from '../../progression/stage/FxCanvas';
import { CoinBalance } from '../../xp/CoinBalance';
import { RunCoinIcon } from '../../xp/RunCoinIcon';

gsap.registerPlugin(useGSAP);

export type FaceOffPhase = 'search' | 'found' | 'count' | 'go';

export interface FaceOffPlayer {
  name: string;
  level?: number;
  cpu?: boolean;
  ball: string;
}

/** Time from "found" to the two balls meeting. Callers line their sound and haptic up with it. */
export const VS_IMPACT_MS = 720;
/** Length of the hand-off: the two sides part and the court underneath is showing. */
export const GO_MS = 560;

const BLUE = ['#ffffff', '#8fc0ff', '#4da3ff', '#1a7dff'] as const;
const GOLD = ['#ffffff', '#fff3c4', '#ffd76a', '#f0ac2b'] as const;

/** One line that never wraps or clips: long names step the type down. */
export function FitText({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const fit = () => {
      el.style.fontSize = '';
      const over = el.scrollWidth / Math.max(1, box.clientWidth);
      if (over > 1) el.style.fontSize = `${Math.floor((parseFloat(getComputedStyle(el).fontSize) / over) * 10) / 10}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [text]);
  return (
    <strong ref={ref} className={className}>
      {text}
    </strong>
  );
}

/**
 * The stage for every 1v1 opening: search → opponent revealed → versus → 3-2-1 → court.
 * It only draws the phase it is given, so a CPU rival, a private friend or a future matchmade
 * player all use it. The court mounts underneath before `go`.
 */
export function H2HFaceOff({
  phase,
  me,
  opponent,
  count,
  pot = 0,
  label,
  onTap,
  footer,
}: {
  phase: FaceOffPhase;
  me: Omit<FaceOffPlayer, 'ball'>;
  opponent: FaceOffPlayer;
  count: number;
  /** Coins the winner takes. 0 hides it (private matches). */
  pot?: number;
  label: string;
  onTap?: () => void;
  footer?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const reduce = getPrefersReducedMotion();
  const searching = phase === 'search';

  useGSAP(
    () => {
      if (reduce) return;
      gsap.from('.vx-fo__ball--me', { xPercent: -80, rotation: -150, opacity: 0, duration: 0.8, ease: 'power3.out' });
      gsap.from('.vx-fo__id--me', { y: 18, opacity: 0, duration: 0.5, delay: 0.3, ease: 'power3.out' });
    },
    { scope: root },
  );

  useGSAP(
    () => {
      if (phase === 'search') return;
      if (reduce) {
        gsap.set('.vx-fo__seek', { autoAlpha: 0 });
        gsap.set('.vx-fo__ball--opp, .vx-fo__id--opp', { autoAlpha: 1 });
        gsap.set('.vx-fo__vs, .vx-fo__pot', { autoAlpha: phase === 'found' ? 1 : 0 });
        if (phase === 'go') gsap.to(root.current, { opacity: 0, duration: 0.2 });
        return;
      }

      if (phase === 'found') {
        const hit = VS_IMPACT_MS / 1000;
        gsap
          .timeline()
          // The house lights drop, then come back on the opponent.
          .to('.vx-fo__dip', { opacity: 0.88, duration: 0.14, ease: 'power2.in' }, 0)
          .set('.vx-fo__seek', { autoAlpha: 0 }, 0.16)
          .to('.vx-fo__dip', { opacity: 0, duration: 0.42, ease: 'power2.out' }, 0.22)
          .to('.vx-fo__ball--me', { xPercent: -16, rotation: -14, duration: 0.4, ease: 'power2.out', overwrite: true, opacity: 1 }, 0.1)
          .fromTo(
            '.vx-fo__ball--opp',
            { xPercent: 90, rotation: 170, autoAlpha: 0 },
            { xPercent: 16, rotation: 14, autoAlpha: 1, duration: 0.42, ease: 'power3.out' },
            0.18,
          )
          // They charge and meet in the middle.
          .to('.vx-fo__ball--me, .vx-fo__ball--opp', { xPercent: 0, rotation: 0, duration: 0.12, ease: 'power3.in' }, hit - 0.12)
          .add(() => {
            const at = fx.current?.point(root.current?.querySelector('.vx-fo__vs'));
            if (!at) return;
            fx.current?.burst({ at, count: 28, colors: BLUE, angle: [130, 230], speed: [240, 760], gravity: 320 });
            fx.current?.burst({ at, count: 28, colors: GOLD, angle: [-50, 50], speed: [240, 760], gravity: 320 });
          }, hit)
          .fromTo('.vx-fo__flare', { scale: 0.2, opacity: 1 }, { scale: 1.5, opacity: 0, duration: 0.6, ease: 'power2.out' }, hit)
          .fromTo('.vx-fo__world', { y: 7 }, { y: 0, duration: 0.5, ease: 'elastic.out(1.1, 0.32)' }, hit)
          .to('.vx-fo__ball--me', { xPercent: -7, duration: 0.7, ease: 'elastic.out(1, 0.6)' }, hit)
          .to('.vx-fo__ball--opp', { xPercent: 7, duration: 0.7, ease: 'elastic.out(1, 0.6)' }, hit)
          .fromTo('.vx-fo__vs', { scale: 2.6, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.26, ease: 'power4.out' }, hit)
          .fromTo('.vx-fo__id--opp', { y: 18, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.4, ease: 'power3.out' }, hit - 0.2)
          .fromTo('.vx-fo__pot', { y: 16, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.4, ease: 'power3.out' }, hit + 0.26)
          // Slow lean-in while they size each other up.
          .to('.vx-fo__ball--me', { xPercent: -2, rotation: 5, duration: 2, ease: 'sine.inOut' }, hit + 0.7)
          .to('.vx-fo__ball--opp', { xPercent: 2, rotation: -5, duration: 2, ease: 'sine.inOut' }, hit + 0.7);
        return;
      }

      if (phase === 'count') {
        // VS clears before the 3 lands (its CSS delay matches), so the two never share the spot.
        gsap.to('.vx-fo__vs', { autoAlpha: 0, scale: 1.3, duration: 0.12, ease: 'power2.in', overwrite: true });
        gsap.to('.vx-fo__ball--me', { xPercent: -24, rotation: -26, duration: 1.9, ease: 'power2.out', overwrite: true });
        gsap.to('.vx-fo__ball--opp', { xPercent: 24, rotation: 26, duration: 1.9, ease: 'power2.out', overwrite: true });
        return;
      }

      const d = GO_MS / 1000;
      gsap
        .timeline()
        .to('.vx-fo__ball--me', { xPercent: -170, rotation: -170, duration: d * 0.85, ease: 'power2.in', overwrite: true }, 0)
        .to('.vx-fo__ball--opp', { xPercent: 170, rotation: 170, duration: d * 0.85, ease: 'power2.in', overwrite: true }, 0)
        .to('.vx-fo__id, .vx-fo__pot', { opacity: 0, duration: d * 0.4, overwrite: true }, 0)
        .to(root.current, { opacity: 0, duration: d * 0.6, ease: 'power1.in' }, d * 0.4);
    },
    { scope: root, dependencies: [phase] },
  );

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div ref={root} className={`vx vx-fo is-${phase}`} role="dialog" aria-label={label} onClick={onTap}>
      <div className="vx-fo__world">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="vx-arena" src="/images/classic/arena-eval-v7.webp" alt="" draggable={false} />
        <span className="vx-beams" aria-hidden />
        <span className="vx-fo__floor" aria-hidden />

        {searching || phase === 'found' ? (
          <div className="vx-fo__seek" aria-hidden>
            <span className="vx-fo__reel">
              {[...RIVAL_BALLS, RIVAL_BALLS[0]].map((n, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={`/images/h2h/ball-${n}.webp`} alt="" draggable={false} />
              ))}
            </span>
          </div>
        ) : null}

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="vx-fo__ball vx-fo__ball--me" src={PLAYER_BALL} alt="" draggable={false} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="vx-fo__ball vx-fo__ball--opp" src={opponent.ball} alt="" draggable={false} />

        <div className="vx-fo__id vx-fo__id--me">
          <FitText text={me.name} />
          {me.level ? <small>Level {me.level}</small> : null}
        </div>
        <div className="vx-fo__id vx-fo__id--opp" aria-hidden={searching || undefined}>
          {searching ? null : (
            <>
              <FitText text={opponent.name} />
              <small>
                {opponent.level ? `Level ${opponent.level}` : null}
                {opponent.cpu ? <em className="vx-cpu">CPU</em> : null}
              </small>
            </>
          )}
        </div>

        <span className="vx-fo__flare" aria-hidden />
        <span className="vx-fo__vs" aria-hidden>
          VS
        </span>
        {pot > 0 ? (
          <span className="vx-fo__pot" aria-label={`Winner takes ${pot} coins`}>
            <RunCoinIcon size={34} />
            <b>{pot}</b>
          </span>
        ) : null}
        {phase === 'count' ? (
          <span key={count} className={`vx-fo__count${count === 3 ? ' is-first' : ''}`} aria-live="assertive">
            {count}
          </span>
        ) : null}
        <span className="vx-fo__dip" aria-hidden />
        <FxCanvas ref={fx} />
      </div>

      <header className="vx-top">
        <span />
        <CoinBalance />
      </header>
      {footer ? <div className="vx-fo__foot">{footer}</div> : null}
    </div>,
    document.body,
  );
}
