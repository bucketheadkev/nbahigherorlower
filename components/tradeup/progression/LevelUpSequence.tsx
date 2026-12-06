'use client';

import { useMemo, useRef, useState, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { playLevelChargeSound, playLevelUpSound } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { profileIconDef, type ProfileIconId } from '@/lib/tradeup/progression/config';
import { ProfileEmblem } from './ProfileEmblem';

gsap.registerPlugin(useGSAP);

interface LevelUpSequenceProps {
  from: number;
  to: number;
  /** Icon tier or every-tenth level: gold shockwave, rays and the GOAT stinger. */
  major: boolean;
  icon: ProfileIconId;
  /** XP fill inside the new level (0–1). */
  endFill: number;
  rewardsReady: number;
  /** Arrived from an XP meter that already filled — skip the charge-up. */
  charged?: boolean;
  onDone: () => void;
}

const PARTICLES = 18;

export function LevelUpSequence({ from, to, major, icon, endFill, rewardsReady, charged = false, onDone }: LevelUpSequenceProps) {
  const root = useRef<HTMLDivElement>(null);
  const tl = useRef<gsap.core.Timeline | null>(null);
  const [shown, setShown] = useState(from);
  const [done, setDone] = useState(false);
  const doneRef = useRef(false);
  const reduce = getPrefersReducedMotion();

  const sparks = useMemo(
    () =>
      Array.from({ length: PARTICLES }, (_, i) => ({
        angle: (i / PARTICLES) * Math.PI * 2 + Math.random() * 0.4,
        dist: 120 + Math.random() * 150,
        size: 4 + Math.random() * 7,
        tone: i % 3,
      })),
    [],
  );

  const { contextSafe } = useGSAP(
    () => {
      const q = gsap.utils.selector(root);
      const finish = () => {
        doneRef.current = true;
        setDone(true);
      };
      if (reduce) {
        setShown(to);
        gsap.set(q('.plu__ring'), { '--p': endFill });
        gsap.set(q('.plu__bg, .plu__plate, .plu__title, .plu__sub, .plu__kicker'), { opacity: 1 });
        playLevelUpSound(major);
        hapticSuccess();
        finish();
        return;
      }

      const steps = Math.max(1, to - from);
      const t = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.current = t;
      if (charged) {
        // The evaluation screen's XP bar already filled: land on a full ring and go straight to impact.
        t.set(q('.plu__ring'), { '--p': 1 })
          .from(q('.plu__bg'), { opacity: 0, duration: 0.22 })
          .from(q('.plu__plate'), { scale: 0.7, opacity: 0, duration: 0.32, ease: 'back.out(1.6)' }, 0.02)
          .from(q('.plu__kicker'), { y: 10, opacity: 0, duration: 0.25 }, 0.1)
          .addLabel('impact', 0.42);
      } else {
        t.set(q('.plu__ring'), { '--p': 0.32 })
          .from(q('.plu__bg'), { opacity: 0, duration: 0.3 })
          .from(q('.plu__plate'), { scale: 0.55, opacity: 0, duration: 0.45, ease: 'back.out(1.8)' }, 0.05)
          .from(q('.plu__kicker'), { y: 12, opacity: 0, duration: 0.3 }, 0.2)
          .call(() => playLevelChargeSound(), [], 0.12)
          .to(q('.plu__ring'), { '--p': 1, duration: 0.95, ease: 'power2.in' }, 0.25)
          .to(q('.plu__plate'), { scale: 1.06, duration: 0.95, ease: 'power2.in' }, 0.25)
          .addLabel('impact', 1.22);
      }

      for (let i = 1; i <= steps; i += 1) {
        const level = from + i;
        const at = `impact+=${((i - 1) * Math.min(0.16, 0.5 / steps)).toFixed(3)}`;
        t.call(() => setShown(level), [], at);
      }

      t.call(
        () => {
          playLevelUpSound(major);
          hapticHeavy();
          window.setTimeout(hapticSuccess, 140);
        },
        [],
        'impact',
      )
        .fromTo(q('.plu__flash'), { opacity: 0.7 }, { opacity: 0, duration: 0.7, ease: 'power2.out' }, 'impact')
        .fromTo(q('.plu__plate'), { scale: 1.22 }, { scale: 1, duration: 0.8, ease: 'elastic.out(1, 0.45)' }, 'impact')
        .fromTo(q('.plu__title'), { scale: 2.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.42, ease: 'power4.out' }, 'impact')
        .set(q('.plu__ring'), { '--p': 0 }, 'impact')
        .to(q('.plu__ring'), { '--p': Math.max(0.02, endFill), duration: 0.7 }, 'impact+=0.25')
        .fromTo(
          q('.plu__wave'),
          { scale: 0.4, opacity: 0.85 },
          { scale: major ? 3.4 : 2.4, opacity: 0, duration: major ? 1.1 : 0.8, stagger: 0.12, ease: 'power2.out' },
          'impact',
        );

      q('.plu__spark').forEach((el, i) => {
        const s = sparks[i];
        t.fromTo(
          el,
          { x: 0, y: 0, scale: 1, opacity: 1 },
          {
            x: Math.cos(s.angle) * s.dist,
            y: Math.sin(s.angle) * s.dist,
            scale: 0.2,
            opacity: 0,
            duration: 0.9 + (i % 5) * 0.08,
            ease: 'power3.out',
          },
          'impact',
        );
      });

      if (major) {
        t.fromTo(q('.plu__rays'), { opacity: 0, rotate: -20, scale: 0.7 }, { opacity: 1, rotate: 0, scale: 1, duration: 0.9 }, 'impact')
          .to(q('.plu__rays'), { rotate: 40, duration: 6, ease: 'none' }, 'impact+=0.9');
      }

      t.from(q('.plu__sub'), { y: 14, opacity: 0, duration: 0.35 }, 'impact+=0.55')
        .call(finish, [], 'impact+=0.9');
    },
    { scope: root },
  );

  const tap = contextSafe(() => {
    if (!doneRef.current) {
      tl.current?.progress(1);
      setShown(to);
      doneRef.current = true;
      setDone(true);
      return;
    }
    onDone();
  });

  const accent = profileIconDef(icon).accent;

  return (
    <div
      ref={root}
      className={`plu${major ? ' is-major' : ''}${done ? ' is-done' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Level up. Level ${to}`}
      style={{ '--plu-accent': accent } as CSSProperties}
      onClick={tap}
    >
      <div className="plu__bg" aria-hidden />
      <div className="plu__rays" aria-hidden />
      <div className="plu__stage">
        <span className="plu__wave" aria-hidden />
        <span className="plu__wave" aria-hidden />
        {major ? <span className="plu__wave is-gold" aria-hidden /> : null}
        <span className="plu__sparks" aria-hidden>
          {sparks.map((s, i) => (
            <i
              key={i}
              className={`plu__spark is-t${s.tone}`}
              style={{ width: s.size, height: s.size }}
            />
          ))}
        </span>
        <p className="plu__kicker">{major ? 'Milestone level' : 'Level up'}</p>
        <div className="plu__plate">
          <span className="plu__ring" aria-hidden />
          <span className="plu__face">
            <span className="plu__emblem" aria-hidden>
              <ProfileEmblem icon={icon} large />
            </span>
            <span className="plu__lv">LV</span>
            <span key={shown} className="plu__num">
              {shown}
            </span>
          </span>
        </div>
        <p className="plu__title">Level up!</p>
        <p className="plu__sub">
          {to - from > 1 ? <span className="plu__jump">Level {from} → {to}</span> : null}
          {rewardsReady > 0 ? (
            <span className="plu__ready">
              {rewardsReady} reward{rewardsReady === 1 ? '' : 's'} to claim
            </span>
          ) : to - from > 1 ? null : (
            'Keep climbing'
          )}
        </p>
      </div>
      <div className="plu__flash" aria-hidden />
      <p className="plu__tap">{rewardsReady > 0 ? 'Tap to see rewards' : 'Tap anywhere to continue'}</p>
    </div>
  );
}
