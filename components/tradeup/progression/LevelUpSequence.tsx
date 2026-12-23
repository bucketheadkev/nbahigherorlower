'use client';

import { useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { playLevelChargeSound, playLevelUpSound, playRewardAppearSound, playXpFillTick, playXpLevelPing } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticMedium, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { levelRewardDef, type RewardDef } from '@/lib/tradeup/progression/config';
import { rewardParts, rewardShort } from './rewardCopy';
import { FxCanvas, type FxHandle } from './stage/FxCanvas';
import { LevelBadge, type BadgeTone } from './stage/LevelBadge';
import { RewardToken } from './stage/RewardArt';

gsap.registerPlugin(useGSAP);

interface LevelUpSequenceProps {
  from: number;
  to: number;
  /** Every tenth level: gold plate, wings, stars, second wave. */
  major: boolean;
  /** XP fill inside the new level (0–1). */
  endFill: number;
  /** Unclaimed rewards that follow, in order. */
  rewards: readonly RewardDef[];
  /** Arrived from an XP meter that already filled: skip the charge-up. */
  charged?: boolean;
  onDone: () => void;
}

/** However many levels were gained, the bar fills at most this many times. */
const MAX_FILLS = 3;
const TOKENS = 4;

const SPARK_BLUE = ['#ffffff', '#a9c6ff', '#5f94ff', '#ff9d5c'] as const;
const SPARK_GOLD = ['#fff3c4', '#ffd76a', '#ffb93a', '#ffffff'] as const;

export function LevelUpSequence({ from, to, major, endFill, rewards, charged = false, onDone }: LevelUpSequenceProps) {
  const root = useRef<HTMLDivElement>(null);
  const badge = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const tl = useRef<gsap.core.Timeline | null>(null);
  const reduce = getPrefersReducedMotion();
  const [shown, setShown] = useState(reduce ? to : from);
  const [risen, setRisen] = useState(reduce);
  const [ready, setReady] = useState(reduce);
  const readyRef = useRef(reduce);
  const sped = useRef(false);
  const left = useRef(false);

  const tone: BadgeTone = !risen ? 'steel' : major ? 'gold' : 'cobalt';
  const gained = Math.max(1, to - from);
  const extra = Math.max(0, rewards.length - TOKENS);

  useGSAP(
    () => {
      const q = gsap.utils.selector(root);
      const fill = q('.plu__fill');
      const setFill = (p: number) => gsap.set(fill, { x: 0, xPercent: -100 + p * 100 });
      if (reduce) {
        setFill(endFill);
        playLevelUpSound(major);
        hapticSuccess();
        return;
      }
      const sparks = major ? SPARK_GOLD : SPARK_BLUE;
      const t = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.current = t;
      sped.current = false;

      // 1 · The old level, and the bar running out of room.
      setFill(charged ? 1 : 0.3);
      t.from(q('.plu__light'), { opacity: 0, scale: 0.7, duration: 0.5, ease: 'power2.out' }, 0)
        .from(q('.plu__cone'), { opacity: 0, duration: 0.4, ease: 'none' }, 0)
        .from(q('.plu__badge'), { y: 40, scale: 0.7, opacity: 0, duration: 0.5, ease: 'back.out(1.5)' }, 0.04)
        .from(q('.plu__bar'), { y: 18, opacity: 0, duration: 0.34 }, 0.14);

      let at = 0.34;
      if (!charged) {
        const passes = Math.min(MAX_FILLS, gained);
        for (let i = 0; i < passes; i += 1) {
          const last = i === passes - 1;
          const dur = passes === 1 ? 0.95 : last ? 0.6 : 0.36;
          const start = i === 0 ? 0.3 : 0;
          const v = { p: start };
          let tick = -1;
          if (last) t.add(() => playLevelChargeSound(), Math.max(0, at + dur - 0.95));
          t.to(
            v,
            {
              p: 1,
              duration: dur,
              ease: last ? 'power2.in' : 'power1.in',
              onStart: () => setFill(start),
              onUpdate: () => {
                setFill(v.p);
                const step = Math.floor(v.p * 12);
                if (step !== tick) {
                  tick = step;
                  playXpFillTick(step);
                }
              },
            },
            at,
          );
          at += dur;
          if (!last) {
            const level = from + Math.max(1, Math.round(((i + 1) * (gained - 1)) / (passes - 1)));
            t.add(() => {
              setShown(level);
              playXpLevelPing();
              hapticMedium();
              gsap.fromTo(q('.plu__badge-in'), { scale: 1.1 }, { scale: 1, duration: 0.3, ease: 'power3.out' });
              gsap.fromTo(q('.plu__fill-hit'), { opacity: 0.85 }, { opacity: 0, duration: 0.28 });
            }, at);
            at += 0.06;
          }
        }
      } else {
        at += 0.12;
      }

      // 2 · The breath before it: everything draws in, the badge winds up.
      const hold = major ? 0.5 : 0.34;
      t.add(() => {
        hapticLight();
        const p = fx.current?.point(badge.current);
        if (p) fx.current?.gather({ at: p, radius: 210, count: major ? 34 : 22, duration: hold, colors: sparks });
      }, at)
        .to(q('.plu__fill-hit'), { opacity: 0.9, duration: hold, ease: 'power2.in' }, at)
        .to(q('.plu__light'), { scale: 0.62, opacity: 0.5, duration: hold, ease: 'power2.in' }, at)
        .to(q('.plu__badge'), { scale: 0.84, duration: hold, ease: 'power2.in' }, at)
        .to(q('.plu__badge-in'), { x: 2.5, duration: 0.035, repeat: Math.round(hold / 0.035) | 1, yoyo: true, ease: 'none' }, at)
        .set(q('.plu__badge-in'), { x: 0 }, at + hold);
      at += hold;

      // 3 · The plate turns over: old level out, new level in.
      const turn = 0.13;
      t.to(q('.plu__badge-in'), { rotationY: 90, duration: turn, ease: 'power2.in' }, at)
        .add(() => {
          setShown(to);
          setRisen(true);
        }, at + turn)
        .set(q('.plu__badge-in'), { rotationY: -90 }, at + turn)
        .to(q('.plu__badge-in'), { rotationY: 0, duration: 0.62, ease: 'back.out(1.8)' }, at + turn + 0.03);

      const hit = at + turn + 0.1;
      t.add(() => {
        playLevelUpSound(major);
        hapticHeavy();
        window.setTimeout(hapticSuccess, 140);
        const p = fx.current?.point(badge.current);
        if (!p) return;
        fx.current?.burst({ at: p, count: major ? 90 : 54, colors: sparks, speed: major ? [260, 980] : [240, 760], size: [2, major ? 4.2 : 3.4], life: [0.55, major ? 1.25 : 0.95] });
        if (major) {
          fx.current?.burst({ at: p, count: 16, sprite: 'coin', speed: [380, 760], angle: [-165, -15], gravity: 1150, drag: 0.8, size: [20, 32], life: [1.1, 1.6] });
        }
      }, hit)
        .to(q('.plu__badge'), { scale: 1.16, duration: 0.1, ease: 'power2.out' }, hit)
        .to(q('.plu__badge'), { scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.5)' }, hit + 0.1)
        .fromTo(q('.plu__shake'), { y: major ? 12 : 8 }, { y: 0, duration: 0.55, ease: 'elastic.out(1.1, 0.24)', immediateRender: false }, hit)
        .to(q('.plu__light'), { scale: major ? 1.5 : 1.22, opacity: 1, duration: 0.18, ease: 'power2.out' }, hit)
        .to(q('.plu__light'), { scale: 1, opacity: 0.8, duration: 0.9, ease: 'power2.inOut' }, hit + 0.18)
        .fromTo(
          q('.plu__wave'),
          { scale: 0.3, opacity: 0.9 },
          { scale: major ? 2.7 : 2, opacity: 0, duration: major ? 1.15 : 0.85, stagger: 0.15, ease: 'power2.out', immediateRender: false },
          hit,
        )
        .fromTo(q('.lvb__sheen i'), { x: 0, xPercent: -160 }, { xPercent: 420, duration: 0.9, ease: 'power2.inOut', immediateRender: false }, hit + 0.34)
        .fromTo(
          q('.plu__title'),
          { y: 30, scale: 1.28, opacity: 0 },
          { y: 0, scale: 1, opacity: 1, duration: 0.42, ease: 'power4.out' },
          hit + 0.06,
        )
        .to(q('.plu__fill-hit'), { opacity: 0, duration: 0.3 }, hit)
        .add(() => setFill(0), hit)
        .to(fill, { xPercent: -100 + endFill * 100, duration: 0.7, ease: 'power2.out' }, hit + 0.3);
      if (gained > 1) {
        t.fromTo(q('.plu__sub'), { y: 10, opacity: 0 }, { y: 0, opacity: 1, duration: 0.32 }, hit + 0.26);
      }
      if (major) {
        t.fromTo(q('.plu__rays'), { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 1, ease: 'power2.out' }, hit);
        gsap.to(q('.plu__rays-in'), { rotation: 360, duration: 70, ease: 'none', repeat: -1 });
      }

      // 4 · What it unlocked, one at a time.
      let tail = hit + (major ? 0.95 : 0.7);
      if (rewards.length > 0) {
        t.from(q('.plu__unlock-label'), { opacity: 0, y: 8, duration: 0.28 }, tail);
        q('.plu__token').forEach((el, i) => {
          t.from(el, { y: 34, scale: 0.5, opacity: 0, duration: 0.44, ease: 'back.out(1.9)' }, tail + 0.1 + i * 0.13).add(() => {
            if (i === 0) playRewardAppearSound();
            hapticLight();
          }, tail + 0.12 + i * 0.13);
        });
        tail += 0.1 + Math.min(TOKENS + 1, rewards.length) * 0.13 + 0.16;
      }
      t.fromTo(q('.plu__tap'), { y: 10, opacity: 0 }, { y: 0, opacity: 1, duration: 0.32 }, tail).add(() => {
        readyRef.current = true;
        setReady(true);
      }, tail + 0.12);
    },
    { scope: root },
  );

  const done = () => {
    if (left.current) return;
    left.current = true;
    hapticTap();
    onDone();
  };

  const tap = () => {
    if (readyRef.current) {
      done();
      return;
    }
    if (sped.current) return;
    sped.current = true;
    tl.current?.timeScale(3.5);
  };

  return (
    <div
      ref={root}
      className={`stg plu${major ? ' is-major' : ''}${risen ? ' is-risen' : ''}${ready ? ' is-ready' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Level up. Level ${to}`}
      onClick={tap}
    >
      <span className="plu__cone" aria-hidden />
      <span className="plu__light" aria-hidden />
      {major ? (
        <span className="plu__rays" aria-hidden>
          <span className="plu__rays-in" />
        </span>
      ) : null}

      <div className="plu__shake">
        <header className="plu__head">
          <p className="plu__title">{major && (to % 10 === 0 || levelRewardDef(to)?.major) ? 'Milestone level' : 'Level up'}</p>
          {gained > 1 ? <p className="plu__sub">{`${gained} levels · ${from} to ${to}`}</p> : null}
        </header>

        <div className="plu__badge" ref={badge}>
          <span className="plu__wave" aria-hidden />
          <span className="plu__wave" aria-hidden />
          <div className="plu__badge-in">
            <LevelBadge tone={tone} label="Level" wings={major && risen} stars={major && risen ? Math.floor(to / 10) : 0}>
              {shown}
            </LevelBadge>
          </div>
        </div>

        <div className="plu__bar" aria-hidden>
          <b>{shown}</b>
          <span className="plu__track">
            <span className="plu__fill" />
            <span className="plu__fill-hit" />
          </span>
          <b className="is-next">{shown + 1}</b>
        </div>

        <div className="plu__unlock">
          {rewards.length > 0 ? (
            <>
              <p className="plu__unlock-label">{rewards.length === 1 ? 'Reward unlocked' : `${rewards.length} rewards unlocked`}</p>
              <div className="plu__tokens">
                {rewards.slice(0, TOKENS).map((def) => (
                  <span key={def.key} className={`plu__token is-${rewardParts(def)[0]?.kind ?? 'coins'}`}>
                    <RewardToken def={def} />
                    <b>{rewardShort(def)}</b>
                  </span>
                ))}
                {extra > 0 ? <span className="plu__token is-more"><b>+{extra}</b></span> : null}
              </div>
            </>
          ) : null}
        </div>
      </div>

      <p className="plu__tap" aria-hidden>
        Tap to continue
      </p>
      <FxCanvas ref={fx} />
    </div>
  );
}
