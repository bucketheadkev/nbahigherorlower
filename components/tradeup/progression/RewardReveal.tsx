'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { playRewardAppearSound, playRewardClaimSound, playRewardTickSound } from '@/lib/tradeup/gameAudio';
import { hapticError, hapticHeavy, hapticMedium, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import {
  formatBankStepLabel,
  formatMilestoneCash,
  profileIconDef,
  type RewardDef,
} from '@/lib/tradeup/progression/config';
import type { ClaimResult } from '@/lib/tradeup/progression/state';
import { PartGlyph } from './RewardGlyph';
import { partLabel, rewardParts } from './rewardCopy';

gsap.registerPlugin(useGSAP);

type Phase = 'intro' | 'ready' | 'claiming' | 'claimed' | 'error';

interface RewardRevealProps {
  def: RewardDef;
  position: number;
  total: number;
  onClaim: () => Promise<ClaimResult>;
  onEquip: () => void;
  onNext: () => void;
  onLater: () => void;
}

const SPARKS = 14;
const TONE: Record<'coins' | 'bank' | 'icon', string> = {
  coins: '#ffc94a',
  bank: '#29e490',
  icon: '#ffd76a',
};

export function RewardReveal({ def, position, total, onClaim, onEquip, onNext, onLater }: RewardRevealProps) {
  const root = useRef<HTMLDivElement>(null);
  const reduce = getPrefersReducedMotion();
  const parts = rewardParts(def);
  const lead = parts[0];
  const extras = parts.slice(1);
  const leadKind = lead?.kind ?? 'coins';
  const accent = lead?.kind === 'icon' ? profileIconDef(lead.icon).accent : TONE[leadKind];
  const amount = lead && lead.kind !== 'icon' ? lead.amount : 0;
  const [phase, setPhase] = useState<Phase>(reduce ? 'ready' : 'intro');
  const [count, setCount] = useState(reduce ? amount : 0);
  const [failures, setFailures] = useState(0);
  const [equipped, setEquipped] = useState(false);
  const phaseRef = useRef<Phase>(phase);
  const introTl = useRef<gsap.core.Timeline | null>(null);
  const advanceTimer = useRef(0);
  const claimedAt = useRef(0);

  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  const setP = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const sparks = useMemo(
    () =>
      Array.from({ length: SPARKS }, (_, i) => ({
        angle: (i / SPARKS) * Math.PI * 2 + Math.random() * 0.5,
        dist: 90 + Math.random() * 120,
        size: 5 + Math.random() * 8,
      })),
    [],
  );

  const { contextSafe } = useGSAP(
    () => {
      const q = gsap.utils.selector(root);
      playRewardAppearSound();
      hapticMedium();
      if (reduce) return;
      const counter = { v: 0 };
      let lastTick = -1;
      const t = gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: () => setP('ready') });
      introTl.current = t;
      t.from(q('.prr__bg'), { opacity: 0, duration: 0.25 })
        .from(q('.prr__card'), { y: 70, scale: 0.86, opacity: 0, duration: 0.55, ease: 'back.out(1.5)' }, 0.05)
        .from(q('.prr__glyph'), { scale: 0.3, rotate: -14, opacity: 0, duration: 0.6, ease: 'back.out(2.2)' }, 0.22)
        .from(q('.prr__halo'), { scale: 0.5, opacity: 0, duration: 0.7 }, 0.22)
        .from(q('.prr__kicker, .prr__count'), { y: 10, opacity: 0, duration: 0.3, stagger: 0.05 }, 0.2)
        .from(q('.prr__title, .prr__unit'), { y: 16, opacity: 0, duration: 0.35, stagger: 0.06 }, 0.4);
      if (q('.prr__extra').length > 0) {
        t.from(q('.prr__extra'), { y: 10, opacity: 0, duration: 0.3, stagger: 0.08 }, 0.55);
      }
      if (amount > 0) {
        t.to(
          counter,
          {
            v: amount,
            duration: 0.75,
            ease: 'power2.out',
            onUpdate: () => {
              const v = Math.round(counter.v);
              setCount(v);
              const step = Math.floor((counter.v / amount) * 10);
              if (step !== lastTick) {
                lastTick = step;
                playRewardTickSound(step);
              }
            },
          },
          0.42,
        );
      }
      if (def.major) {
        t.fromTo(q('.prr__rays'), { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.8 }, 0.15).to(
          q('.prr__rays'),
          { rotate: 60, duration: 10, ease: 'none', repeat: -1 },
          0.15,
        );
      }
      t.from(q('.prr__tap'), { opacity: 0, duration: 0.3 }, 0.6);
    },
    { scope: root },
  );

  const burst = contextSafe(() => {
    if (reduce) return;
    const q = gsap.utils.selector(root);
    q('.prr__spark').forEach((el, i) => {
      const s = sparks[i];
      gsap.fromTo(
        el,
        { x: 0, y: 0, opacity: 1, scale: 1 },
        { x: Math.cos(s.angle) * s.dist, y: Math.sin(s.angle) * s.dist, opacity: 0, scale: 0.2, duration: 0.85, ease: 'power3.out' },
      );
    });
    gsap.fromTo(q('.prr__glyph'), { scale: 1.28 }, { scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.4)' });
    gsap.fromTo(q('.prr__flash'), { opacity: 0.75 }, { opacity: 0, duration: 0.6, ease: 'power2.out' });
    gsap.fromTo(q('.prr__stamp'), { scale: 2.2, opacity: 0, rotate: -18 }, { scale: 1, opacity: 1, rotate: -8, duration: 0.38, ease: 'power4.out' });
  });

  const claim = async () => {
    setP('claiming');
    const result = await onClaim();
    if (!result.ok) {
      hapticError();
      setFailures((n) => n + 1);
      setP('error');
      return;
    }
    claimedAt.current = performance.now();
    setP('claimed');
    playRewardClaimSound(leadKind);
    hapticHeavy();
    window.setTimeout(hapticSuccess, 120);
    burst();
    if (!def.icon) advanceTimer.current = window.setTimeout(onNext, reduce ? 700 : 1250);
  };

  const tap = contextSafe(() => {
    const p = phaseRef.current;
    if (p === 'intro') {
      introTl.current?.progress(1);
      setCount(amount);
      setP('ready');
      return;
    }
    if (p === 'ready' || p === 'error') {
      void claim();
      return;
    }
    if (p === 'claimed' && performance.now() - claimedAt.current > 280) {
      window.clearTimeout(advanceTimer.current);
      onNext();
    }
  });

  const headline =
    lead?.kind === 'icon'
      ? profileIconDef(lead.icon).name
      : lead?.kind === 'bank'
        ? `+${count >= amount ? formatMilestoneCash(amount) : `$${(count / 1_000_000).toFixed(1)}M`}`
        : `+${count.toLocaleString('en-US')}`;

  const kicker =
    def.kind === 'level'
      ? `Level ${def.index} reward`
      : `Bank milestone · ${formatBankStepLabel(def)}`;

  const prompt =
    phase === 'claiming'
      ? 'Claiming…'
      : phase === 'error'
        ? 'Couldn’t claim. Tap to try again'
        : phase === 'claimed'
          ? def.icon
            ? 'Tap anywhere to continue'
            : 'Claimed'
          : 'Tap to claim';

  return (
    <div
      ref={root}
      className={`prr is-${leadKind} is-${phase}${def.major ? ' is-major' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${kicker}: ${parts.map(partLabel).join(', ')}`}
      style={{ '--prr-accent': accent } as CSSProperties}
      onClick={tap}
    >
      <div className="prr__bg" aria-hidden />
      <div className="prr__rays" aria-hidden />
      {total > 1 ? (
        <p className="prr__count">
          Reward {position} of {total}
        </p>
      ) : null}
      <div className="prr__card">
        <span className="prr__card-sheen" aria-hidden />
        <p className="prr__kicker">{kicker}</p>
        <div className="prr__glyph-wrap">
          <span className="prr__halo" aria-hidden />
          <span className="prr__sparks" aria-hidden>
            {sparks.map((s, i) => (
              <i key={i} className="prr__spark" style={{ width: s.size, height: s.size }} />
            ))}
          </span>
          <span className="prr__glyph">{lead ? <PartGlyph part={lead} size={132} large /> : null}</span>
          <span className="prr__stamp" aria-hidden>
            {phase === 'claimed' ? 'Claimed' : ''}
          </span>
        </div>
        <p className="prr__title">{headline}</p>
        <p className="prr__unit">
          {lead?.kind === 'icon' ? 'Profile icon unlocked' : lead?.kind === 'bank' ? 'Bank money' : 'Coins'}
        </p>
        {extras.length > 0 || (def.kind === 'bank' && def.step === 4) ? (
          <ul className="prr__extras">
            {extras.map((p, i) => (
              <li key={i} className="prr__extra">
                <PartGlyph part={p} size={22} />
                <span>+{partLabel(p)}</span>
              </li>
            ))}
            {def.kind === 'bank' && def.step === 4 ? (
              <li className="prr__extra is-wof">
                <span>Wall of Fame induction</span>
              </li>
            ) : null}
          </ul>
        ) : null}
        {phase === 'claimed' && def.icon ? (
          <button
            type="button"
            className={`prr__equip ui-tap${equipped ? ' is-equipped' : ''}`}
            disabled={equipped}
            onClick={(e) => {
              e.stopPropagation();
              hapticMedium();
              setEquipped(true);
              onEquip();
            }}
          >
            {equipped ? 'Equipped' : 'Equip icon'}
          </button>
        ) : null}
      </div>
      <div className="prr__flash" aria-hidden />
      <p className="prr__tap">{prompt}</p>
      {phase === 'error' && failures >= 2 ? (
        <button
          type="button"
          className="prr__later ui-tap"
          onClick={(e) => {
            e.stopPropagation();
            onLater();
          }}
        >
          Claim later
        </button>
      ) : null}
    </div>
  );
}
