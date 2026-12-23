'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import {
  playEvalXpLandSound,
  playEvalXpLevelSound,
  playEvalXpTickSound,
  warmProgressionSounds,
} from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { requestProgressionPresent } from '@/lib/tradeup/progression/state';
import { progressFromTotalXp, xpToAdvance } from '@/lib/tradeup/xp/config';
import type { XpGain } from '@/lib/tradeup/xp/gain';
import { xpPlayed, xpPresented } from '../../xp/xpPlayback';

gsap.registerPlugin(useGSAP);

interface Props {
  gain: XpGain;
  /** One key per run: the line fills once; later mounts show it settled. */
  playKey: string;
  active: boolean;
  presentOnLevelUp?: boolean;
  /** Where the XP came from; each is named while the fill passes through it. */
  sources?: Array<{ label: string; xp: number }>;
  /** Anything else the run paid, beside the XP. */
  extra?: ReactNode;
}

const TICKS = 14;

function xpAtLevelStart(level: number): number {
  let total = 0;
  for (let l = 1; l < level; l += 1) total += xpToAdvance(l);
  return total;
}

/**
 * The run's XP as Home's level line: this level at one end, the next at the other, a thin fill
 * between them. A full line flashes, the next level rolls into place and it goes again.
 */
export function RunXpLine({ gain, playKey, active, presentOnLevelUp = true, sources, extra }: Props) {
  const root = useRef<HTMLDivElement | null>(null);
  const countRef = useRef<HTMLElement | null>(null);
  const intoRef = useRef<HTMLSpanElement | null>(null);
  const from = Math.max(0, Math.floor(gain.fromTotalXp));
  const to = Math.max(from, Math.floor(gain.toTotalXp));
  // Decided once: marking the key as played must not turn this mount into a settled one.
  const [wasPlayed] = useState(() => xpPlayed.has(playKey));
  const [still] = useState(() => getPrefersReducedMotion() || wasPlayed || to === from);
  const start = progressFromTotalXp(still ? to : from);
  const end = progressFromTotalXp(to);
  const leveled = end.level > progressFromTotalXp(from).level;
  const [level, setLevel] = useState(start.level);
  const [phase, setPhase] = useState<'idle' | 'filling' | 'done'>(still ? 'done' : 'idle');
  const [lit, setLit] = useState(still ? 99 : 0);

  const present = () => {
    if (!presentOnLevelUp || !leveled || xpPresented.has(playKey)) return;
    xpPresented.add(playKey);
    window.setTimeout(() => requestProgressionPresent({ charged: true }), 260);
  };

  useEffect(() => {
    warmProgressionSounds();
  }, []);

  useGSAP(
    () => {
      const bar = root.current?.querySelector<HTMLElement>('.ev-xp__fill');
      if (bar) gsap.set(bar, { xPercent: -100 + start.fill * 100 });
    },
    { scope: root, dependencies: [] },
  );

  useGSAP(
    () => {
      if (!active || still || phase !== 'idle') return;
      const q = gsap.utils.selector(root);
      const bar = q('.ev-xp__fill')[0];
      if (!bar) return;
      xpPlayed.add(playKey);
      setPhase('filling');

      const segments: Array<{ toXp: number; levelEnd: boolean; level: number }> = [];
      let cursor = from;
      let lvl = progressFromTotalXp(from).level;
      while (cursor < to && segments.length < 60) {
        const levelEndXp = xpAtLevelStart(lvl + 1);
        const segTo = Math.min(levelEndXp, to);
        segments.push({ toXp: segTo, levelEnd: segTo === levelEndXp, level: lvl });
        cursor = segTo;
        if (segTo === levelEndXp) lvl += 1;
      }
      const span = Math.max(1, to - from);
      const budget = Math.min(2, 0.95 + segments.length * 0.24);
      const marks: number[] = [];
      (sources ?? []).reduce((sum, s) => {
        marks.push(sum);
        return sum + s.xp;
      }, 0);
      const xp = { v: from };
      let lastTick = -1;
      let lastLit = 0;

      const tl = gsap.timeline({
        onComplete: () => {
          if (countRef.current) countRef.current.textContent = `+${gain.gained.toLocaleString('en-US')}`;
          setPhase('done');
          setLit(99);
          playEvalXpLandSound();
          hapticLight();
          present();
        },
      });

      segments.forEach((seg, i) => {
        const segSpan = seg.toXp - (i === 0 ? from : segments[i - 1]!.toXp);
        const lastSeg = i === segments.length - 1;
        tl.to(
          xp,
          {
            v: seg.toXp,
            duration: Math.max(0.24, (segSpan / span) * budget),
            ease: lastSeg ? 'power2.out' : i === 0 ? 'power1.in' : 'none',
            onUpdate: () => {
              // Hold the line full until the rollover beat.
              const topped = seg.levelEnd && xp.v >= seg.toXp - 0.5;
              const p = progressFromTotalXp(topped ? seg.toXp - 1 : xp.v);
              gsap.set(bar, { xPercent: topped ? 0 : -100 + p.fill * 100 });
              if (intoRef.current) {
                const into = Math.round(topped ? p.xpForNext : p.xpIntoLevel);
                intoRef.current.textContent = `${into.toLocaleString('en-US')} / ${p.xpForNext.toLocaleString('en-US')}`;
              }
              const k = (xp.v - from) / span;
              const earned = Math.round(k * gain.gained);
              if (countRef.current) countRef.current.textContent = `+${earned.toLocaleString('en-US')}`;
              const nowLit = marks.filter((m) => earned > m).length;
              if (nowLit !== lastLit) {
                lastLit = nowLit;
                setLit(nowLit);
              }
              const step = Math.floor(k * TICKS);
              if (step !== lastTick) {
                lastTick = step;
                playEvalXpTickSound(step);
              }
            },
          },
          '>',
        );
        if (seg.levelEnd) {
          tl.call(() => {
            playEvalXpLevelSound();
            hapticMedium();
            setLevel(seg.level + 1);
          })
            .fromTo(q('.ev-xp__flash'), { opacity: 1 }, { opacity: 0, duration: 0.34, ease: 'power2.out', immediateRender: false })
            .set(bar, { xPercent: -100 }, '<0.16');
        }
      });
    },
    { scope: root, dependencies: [active] },
  );

  // Settled mounts still hand over a pending level-up once.
  useEffect(() => {
    if (still && active && leveled && !wasPlayed) present();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const shownLevel = phase === 'done' ? end.level : level;
  const startLevel = progressFromTotalXp(from).level;
  const source = sources?.[Math.min(sources.length, Math.max(1, lit)) - 1];
  const mult = gain.multiplier && gain.multiplier.factor > 1 ? gain.multiplier : null;

  return (
    <div
      ref={root}
      className={`ev-xp is-${phase}${shownLevel > startLevel ? ' has-levelup' : ''}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={end.xpForNext}
      aria-valuenow={end.xpIntoLevel}
      aria-label={`Level ${end.level}, +${gain.gained} XP`}
    >
      <div className="ev-xp__top">
        <p className="ev-xp__gain">
          <b ref={countRef}>+{(still ? gain.gained : 0).toLocaleString('en-US')}</b> XP
        </p>
        {extra}
        <p className="ev-xp__note">
          {phase === 'filling' && source ? (
            <span key={source.label} className="ev-xp__source">
              {source.label} <b>+{source.xp.toLocaleString('en-US')}</b>
            </span>
          ) : phase !== 'filling' && mult ? (
            <span key="mult">
              {mult.label} <b>×{mult.factor}</b>
            </span>
          ) : (
            <span key="into" ref={intoRef}>
              {(phase === 'done' ? end : start).xpIntoLevel.toLocaleString('en-US')} /{' '}
              {(phase === 'done' ? end : start).xpForNext.toLocaleString('en-US')}
            </span>
          )}
        </p>
      </div>
      <div className="ev-xp__row" aria-hidden>
        <span className="ev-xp__lv">
          LV{' '}
          <b key={`now${shownLevel}`} className={shownLevel > startLevel && !still ? 'is-rolled' : ''}>
            {shownLevel}
          </b>
        </span>
        <span className="ev-xp__track">
          <span className="ev-xp__fill" />
          <span className="ev-xp__flash" />
        </span>
        <span className="ev-xp__lv is-next">
          <b key={`next${shownLevel}`} className={shownLevel > startLevel && !still ? 'is-rolled' : ''}>
            {shownLevel + 1}
          </b>
        </span>
      </div>
    </div>
  );
}
