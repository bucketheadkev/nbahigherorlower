'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { playXpFillTick, playXpLevelPing, playXpSettle, warmProgressionSounds } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { requestProgressionPresent } from '@/lib/tradeup/progression/state';
import { progressFromTotalXp, xpToAdvance } from '@/lib/tradeup/xp/config';
import type { XpGain } from '@/lib/tradeup/xp/gain';
import { xpPlayed as played, xpPresented as presented } from './xpPlayback';

gsap.registerPlugin(useGSAP);

export type { XpGain };

interface XpGainMeterProps {
  gain: XpGain;
  /** One key per run / match — the fill plays once; later mounts show it settled. */
  playKey: string;
  /** Start the fill (the screen's own reveal has landed). */
  active: boolean;
  delayMs?: number;
  /** Hand a level-up to the level-up / claim takeover when the fill ends. */
  presentOnLevelUp?: boolean;
  /** Where the XP came from, shown under the bar once it settles. */
  breakdown?: Array<{ label: string; xp: number }>;
  className?: string;
}

function xpAtLevelStart(level: number): number {
  let total = 0;
  for (let l = 1; l < level; l += 1) total += xpToAdvance(l);
  return total;
}

/**
 * Compact XP meter for evaluation screens: the counter rises while the bar fills from where it
 * was, rolling over once per level gained, then hands any level-up to the progression host.
 */
export function XpGainMeter({
  gain,
  playKey,
  active,
  delayMs = 0,
  presentOnLevelUp = true,
  breakdown,
  className = '',
}: XpGainMeterProps) {
  const root = useRef<HTMLDivElement>(null);
  const reduce = getPrefersReducedMotion();
  const from = Math.max(0, Math.floor(gain.fromTotalXp));
  const to = Math.max(from, Math.floor(gain.toTotalXp));
  const alreadyPlayed = played.has(playKey);
  const still = reduce || alreadyPlayed || to === from;
  const start = progressFromTotalXp(still ? to : from);
  const end = progressFromTotalXp(to);
  const [level, setLevel] = useState(start.level);
  const [into, setInto] = useState(start.xpIntoLevel);
  const [need, setNeed] = useState(start.xpForNext);
  const [counted, setCounted] = useState(still ? gain.gained : 0);
  const [phase, setPhase] = useState<'idle' | 'filling' | 'done'>(still ? 'done' : 'idle');
  const [pop, setPop] = useState(0);
  const leveled = end.level > progressFromTotalXp(from).level;

  const present = () => {
    if (!presentOnLevelUp || !leveled || presented.has(playKey)) return;
    presented.add(playKey);
    window.setTimeout(() => requestProgressionPresent({ charged: true }), 260);
  };

  useGSAP(
    () => {
      const fill = root.current?.querySelector<HTMLElement>('.xgm__fill');
      if (!fill) return;
      if (still) {
        gsap.set(fill, { scaleX: Math.max(0.02, end.fill) });
        return;
      }
      gsap.set(fill, { scaleX: Math.max(0.02, start.fill) });
    },
    { scope: root, dependencies: [] },
  );

  // Warm XP cues as soon as the meter mounts so the first tick isn't gated on decode.
  useEffect(() => {
    warmProgressionSounds();
  }, []);

  useGSAP(
    () => {
      if (!active || still || phase !== 'idle') return;
      const q = gsap.utils.selector(root);
      const fill = q('.xgm__fill')[0];
      if (!fill) return;
      played.add(playKey);
      setPhase('filling');
      warmProgressionSounds();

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
      const totalSpan = Math.max(1, to - from);
      const budget = Math.min(2.4, 1.1 + segments.length * 0.28);
      const proxy = { xp: from };
      let lastTick = -1;

      // Count + bar + ticks start on frame 0. Optional delayMs is a soft lead-in only
      // (Classic/Home pass 0). Entrance fade overlaps the tally — never blocks it.
      const lead = Math.max(0, delayMs) / 1000;
      const t = gsap.timeline({
        delay: lead,
        onComplete: () => {
          setCounted(gain.gained);
          setPhase('done');
          playXpSettle();
          hapticLight();
          present();
        },
      });
      gsap.set(q('.xgm'), { opacity: 1, y: 0 });
      t.fromTo(q('.xgm'), { opacity: 0.55, y: 4 }, { opacity: 1, y: 0, duration: 0.16, ease: 'power2.out' }, 0);

      segments.forEach((seg, i) => {
        const span = seg.toXp - (i === 0 ? from : segments[i - 1]!.toXp);
        const dur = Math.max(0.26, (span / totalSpan) * budget);
        t.to(
          proxy,
          {
            xp: seg.toXp,
            duration: dur,
            ease: segments.length === 1 ? 'power2.out' : i === segments.length - 1 ? 'power2.out' : 'power1.in',
            onUpdate: () => {
              // Hold the bar at 100% of this level until the rollover beat.
              const topped = seg.levelEnd && proxy.xp >= seg.toXp - 0.5;
              const p = progressFromTotalXp(topped ? seg.toXp - 1 : proxy.xp);
              gsap.set(fill, { scaleX: Math.max(0.02, topped ? 1 : p.fill) });
              setInto(topped ? p.xpForNext : p.xpIntoLevel);
              setNeed(p.xpForNext);
              const gainedNow = Math.round(((proxy.xp - from) / totalSpan) * gain.gained);
              setCounted(gainedNow);
              const step = Math.floor(((proxy.xp - from) / totalSpan) * 12);
              if (step !== lastTick) {
                lastTick = step;
                playXpFillTick(step);
              }
            },
          },
          i === 0 ? 0 : '>',
        );
        if (seg.levelEnd) {
          t.call(() => {
            playXpLevelPing();
            hapticMedium();
            setLevel(seg.level + 1);
            setPop((n) => n + 1);
            const next = progressFromTotalXp(xpAtLevelStart(seg.level + 1));
            setInto(0);
            setNeed(next.xpForNext);
          })
            .fromTo(q('.xgm__flash'), { opacity: 0.45 }, { opacity: 0, duration: 0.32, ease: 'power2.out' })
            .to({}, { duration: 0.16 })
            .set(fill, { scaleX: 0.02 })
            .to({}, { duration: 0.06 });
        }
      });
    },
    { scope: root, dependencies: [active] },
  );

  // Settled mounts still hand over a pending level-up once.
  useEffect(() => {
    if (still && active && leveled && !alreadyPlayed) present();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const shownLevel = phase === 'done' ? end.level : level;
  const shownInto = phase === 'done' ? end.xpIntoLevel : into;
  const shownNeed = phase === 'done' ? end.xpForNext : need;
  const mult = gain.multiplier && gain.multiplier.factor > 1 ? gain.multiplier : null;

  return (
    <div
      ref={root}
      className={`xgm-wrap ${className}`.trim()}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={end.xpForNext}
      aria-valuenow={end.xpIntoLevel}
      aria-label={`Level ${end.level}, +${gain.gained} XP`}
    >
      <div className={`xgm is-${phase}${leveled ? ' has-levelup' : ''}`} style={still || active ? undefined : { opacity: 0 }}>
        <span className="xgm__badge" aria-hidden>
          <small>LV</small>
          <b key={`lv${pop}`} className={pop > 0 ? 'is-pop' : ''}>
            {shownLevel}
          </b>
        </span>
        <span className="xgm__body">
          <span className="xgm__top">
            <span className="xgm__gain">
              +{counted.toLocaleString('en-US')}
              <small>XP</small>
            </span>
            {mult ? (
              <span className="xgm__mult">
                {mult.label} <b>×{mult.factor}</b>
              </span>
            ) : null}
            {phase === 'done' && leveled ? <span className="xgm__up">Level up</span> : null}
          </span>
          <span className="xgm__track" aria-hidden>
            <span className="xgm__fill" />
            <span className="xgm__flash" />
          </span>
          <span className="xgm__meta">
            <span>
              {shownInto.toLocaleString('en-US')} / {shownNeed.toLocaleString('en-US')} XP
            </span>
            <span>LV {shownLevel + 1}</span>
          </span>
          {breakdown && breakdown.length > 0 ? (
            <span className={`xgm__parts${phase === 'done' ? ' is-on' : ''}`}>
              {breakdown.map((part) => (
                <span key={part.label}>
                  {part.label} <b>+{part.xp.toLocaleString('en-US')}</b>
                </span>
              ))}
            </span>
          ) : null}
        </span>
      </div>
    </div>
  );
}
