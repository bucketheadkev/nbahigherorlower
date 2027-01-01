'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { formatCash } from '@/lib/tradeup/bank';
import {
  playCoinDepositSound,
  playRewardAppearSound,
  playRewardClaimSound,
  playRewardTickSound,
} from '@/lib/tradeup/gameAudio';
import { hapticError, hapticHeavy, hapticLight, hapticMedium, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { formatBankStepLabel, formatMilestoneCash, type RewardDef } from '@/lib/tradeup/progression/config';
import type { ClaimResult } from '@/lib/tradeup/progression/state';
import { getXpCoins, XP_CHANGED_EVENT } from '@/lib/tradeup/xp';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { partLabel, rewardParts, type RewardPart } from './rewardCopy';
import { fitText } from './stage/fitText';
import { FxCanvas, type FxHandle } from './stage/FxCanvas';
import { RewardArt, rewardIdentity, rewardTier } from './stage/RewardArt';

gsap.registerPlugin(useGSAP);

type Phase = 'intro' | 'ready' | 'claiming' | 'claimed' | 'error';

interface RewardRevealProps {
  def: RewardDef;
  position: number;
  total: number;
  onClaim: () => Promise<ClaimResult>;
  onNext: () => void;
  onLater: () => void;
}

const LIGHT = {
  coins: ['#ffd76a', '#ffb93a', '#fff3c4'],
  bank: ['#7dffc0', '#29e490', '#ffffff'],
} as const;

const SPRITE = { coins: 'coin', bank: 'cash' } as const;

function amountText(part: RewardPart, value: number): string {
  if (part.kind === 'coins') return Math.round(value).toLocaleString('en-US');
  if (part.kind !== 'bank') return '';
  return value >= part.amount ? formatMilestoneCash(part.amount) : `$${(value / 1_000_000).toFixed(1)}M`;
}

/**
 * One reward: it drops into the light, shows its worth, and on claim travels to the balance it
 * belongs to. The balance only moves after the claim is confirmed.
 */
export function RewardReveal({ def, position, total, onClaim, onNext, onLater }: RewardRevealProps) {
  const root = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const amountRef = useRef<HTMLElement>(null);
  const fx = useRef<FxHandle>(null);
  const reduce = getPrefersReducedMotion();
  const { state: account } = useAccountAuth();
  const bank = useBankBalance(account.status);
  const bankLive = useRef(bank);
  bankLive.current = bank;

  const parts = rewardParts(def);
  const paidParts = parts.filter((p): p is Exclude<RewardPart, { kind: 'avatar' }> => p.kind !== 'avatar');
  const avatarPart = parts.find((p) => p.kind === 'avatar');
  const lead = paidParts[0] ?? { kind: 'coins' as const, amount: 0 };
  const extras = paidParts.slice(1);
  const wall = def.kind === 'bank' && def.step === 4;
  const identity = rewardIdentity(def);
  const tier = rewardTier(def);
  // Later rewards in a queue arrive faster; the first one gets the full entrance.
  const pace = position > 1 ? 0.7 : 1;

  const [phase, setPhase] = useState<Phase>(reduce ? 'ready' : 'intro');
  const [failures, setFailures] = useState(0);
  const [already, setAlready] = useState(false);
  const phaseRef = useRef<Phase>(phase);
  const introTl = useRef<gsap.core.Timeline | null>(null);
  const advanceTimer = useRef(0);
  const skippableAt = useRef(0);
  const moved = useRef(false);

  const setP = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const next = () => {
    if (moved.current) return;
    moved.current = true;
    window.clearTimeout(advanceTimer.current);
    onNext();
  };

  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  const writeBalance = (kind: RewardPart['kind'], value: number | null) => {
    const el = root.current?.querySelector<HTMLElement>(`.prr__dest.is-${kind} b`);
    if (el) el.textContent = value == null ? '—' : kind === 'bank' ? formatCash(value) : value.toLocaleString('en-US');
  };

  // The destination shows the balance as it stands until a claim is confirmed.
  useLayoutEffect(() => {
    const sync = () => {
      if (phaseRef.current === 'claiming' || phaseRef.current === 'claimed') return;
      writeBalance('bank', bankLive.current);
      writeBalance('coins', getXpCoins());
    };
    sync();
    window.addEventListener(XP_CHANGED_EVENT, sync);
    return () => window.removeEventListener(XP_CHANGED_EVENT, sync);
  }, [bank]);

  useLayoutEffect(() => {
    fitText(amountRef.current, `+${amountText(lead, lead.amount)}`, tier >= 4 ? 96 : 84);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { contextSafe } = useGSAP(
    () => {
      const q = gsap.utils.selector(root);
      const write = (v: number) => {
        if (amountRef.current) amountRef.current.textContent = `+${amountText(lead, v)}`;
      };
      playRewardAppearSound();
      hapticMedium();
      if (reduce) {
        write(lead.amount);
        return;
      }
      write(0);
      const counter = { v: 0 };
      let lastTick = -1;
      const t = gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: () => setP('ready') });
      introTl.current = t;
      t.from(q('.prr__light'), { opacity: 0, scale: 0.6, duration: 0.6, ease: 'power2.out' }, 0)
        .from(q('.prr__cone'), { opacity: 0, duration: 0.5, ease: 'none' }, 0)
        .from(q('.prr__top'), { y: -22, opacity: 0, duration: 0.36 }, 0.05)
        .from(q('.prr__pad'), { scaleX: 0.2, opacity: 0, duration: 0.5 }, 0.04)
        // Falls into the light, lands with weight.
        .fromTo(
          q('.prr__art'),
          { y: -210, scale: 0.72, rotation: identity === 'cash' ? -5 : 4, opacity: 0 },
          { y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.42, ease: 'power2.in' },
          0.08,
        )
        .add(() => {
          hapticLight();
          const p = fx.current?.point(artRef.current, 0.5, 0.92);
          if (!p) return;
          fx.current?.burst({
            at: p,
            count: 8 + tier * 5,
            colors: LIGHT[lead.kind],
            speed: [150, 300 + tier * 70],
            angle: [-176, -4],
            gravity: 640,
          });
        }, 0.5)
        .fromTo(
          q('.prr__art-in'),
          { scaleY: 0.88, scaleX: 1.08 },
          { scaleY: 1, scaleX: 1, duration: 0.7, ease: 'elastic.out(1, 0.5)', immediateRender: false },
          0.5,
        )
        .fromTo(
          q('.prr__pad-hit'),
          { scale: 0.5, opacity: 0.9 },
          { scale: 1.7, opacity: 0, duration: 0.8, ease: 'power2.out', immediateRender: false },
          0.5,
        )
        .from(q('.prr__kicker'), { y: 12, opacity: 0, duration: 0.3 }, 0.56)
        .from(q('.prr__amount'), { y: 26, opacity: 0, scale: 0.86, duration: 0.46, ease: 'back.out(1.6)' }, 0.62)
        .to(
          counter,
          {
            v: lead.amount,
            duration: 0.55 + tier * 0.09,
            ease: 'power2.out',
            onUpdate: () => {
              write(counter.v);
              const step = Math.floor((counter.v / Math.max(1, lead.amount)) * 10);
              if (step !== lastTick) {
                lastTick = step;
                playRewardTickSound(step);
              }
            },
          },
          0.64,
        )
        .from(q('.prr__unit'), { y: 10, opacity: 0, duration: 0.3 }, 0.78);
      if (tier >= 3) {
        t.fromTo(q('.prr__rays'), { opacity: 0, rotation: -14 }, { opacity: 1, rotation: 0, duration: 0.9 }, 0.5);
        gsap.to(q('.prr__rays-in'), { rotation: 360, duration: 80, ease: 'none', repeat: -1 });
      }
      if (q('.prr__extra').length > 0) {
        t.from(q('.prr__extra'), { y: 18, opacity: 0, scale: 0.9, duration: 0.42, stagger: 0.1, ease: 'back.out(1.7)' }, '>-0.25');
      }
      t.from(q('.prr__actions'), { y: 26, opacity: 0, duration: 0.4 }, '>-0.3');
      t.timeScale(1 / pace);
    },
    { scope: root },
  );

  const transfer = contextSafe((from: { bank: number | null; coins: number }, granted: boolean) => {
    const q = gsap.utils.selector(root);
    const toFor = (part: RewardPart): number | null =>
      part.kind === 'coins'
        ? getXpCoins()
        : from.bank == null
          ? bankLive.current
          : Math.max(bankLive.current ?? 0, from.bank + (granted && part.kind === 'bank' ? part.amount : 0));

    if (reduce || !granted) {
      paidParts.forEach((p) => writeBalance(p.kind, toFor(p)));
      advanceTimer.current = window.setTimeout(next, 1100);
      return;
    }

    const travel = 0.55;
    const run = 0.62 + tier * 0.08;
    const source = fx.current?.point(artRef.current, 0.5, 0.45);
    if (source) {
      fx.current?.burst({
        at: source,
        count: 20 + tier * 12,
        colors: LIGHT[lead.kind],
        speed: [220, 460 + tier * 110],
        gravity: 480,
      });
    }
    const t = gsap.timeline();
    t.fromTo(q('.prr__light'), { opacity: 1 }, { opacity: 0.55, duration: 0.9, ease: 'power2.out' }, 0)
      .fromTo(q('.prr__wave'), { scale: 0.35, opacity: 0.85 }, { scale: 1.5 + tier * 0.18, opacity: 0, duration: 0.85, ease: 'power2.out', stagger: 0.12 }, 0)
      .fromTo(q('.prr__art-in'), { scale: 1.12 }, { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.5)' }, 0)
      .to(q('.prr__art-in'), identity === 'milestone' ? { scale: 0.95, duration: run, ease: 'power1.inOut' } : { scale: 0.86, y: 10, opacity: 0.4, duration: run, ease: 'power1.inOut' }, 0.3);

    parts.forEach((part, pi) => {
      const start = 0.16 + pi * 0.22;
      const dest = root.current?.querySelector(`.prr__dest.is-${part.kind} .prr__dest-icon`);
      const target = fx.current?.point(dest);
      const coinStart = from.coins ?? 0;
      const coinEnd = part.kind === 'coins' ? (toFor(part) ?? coinStart) : coinStart;
      const syncedCoins = part.kind === 'coins' && !!source && !!target && !!fx.current;
      if (source && target) {
        const pieces = 6 + tier * 3;
        fx.current?.stream({
          from: source,
          to: target,
          count: pieces,
          onArrive: syncedCoins
            ? (landed, count) => {
                writeBalance('coins', Math.round(coinStart + ((coinEnd - coinStart) * landed) / count));
              }
            : undefined,
          sprite: SPRITE[part.kind],
          size: part.kind === 'bank' ? 40 : 30,
          duration: travel + start,
          stagger: run / pieces,
          arc: 110,
          spread: 46,
        });
      }
      const v = { n: (part.kind === 'bank' ? from.bank : from.coins) ?? 0 };
      const to = toFor(part) ?? v.n;
      let lastTick = -1;
      const startN = v.n;
      t.to(
        v,
        {
          n: to,
          duration: run,
          ease: 'power1.inOut',
          onUpdate: () => {
            if (!syncedCoins) writeBalance(part.kind, Math.round(v.n));
            const step = Math.floor(((v.n - startN) / Math.max(1, to - startN)) * 10);
            if (step !== lastTick) {
              lastTick = step;
              // Landing coins make their own sound.
              if (!syncedCoins) playRewardTickSound(step + 2);
            }
          },
        },
        start + travel,
      )
        .to(
          q(`.prr__dest.is-${part.kind}`),
          { scale: 1.09, duration: 0.09, repeat: Math.max(3, Math.round(run / 0.09) | 1), yoyo: true, ease: 'power1.inOut' },
          start + travel,
        )
        .set(q(`.prr__dest.is-${part.kind}`), { scale: 1 })
        .add(() => {
          if (!syncedCoins) writeBalance(part.kind, to);
          root.current?.querySelector(`.prr__dest.is-${part.kind}`)?.classList.add('is-in');
          hapticSuccess();
          if (target) {
            fx.current?.burst({ at: target, count: 12 + tier * 3, colors: LIGHT[part.kind], speed: [90, 260], gravity: 300, life: [0.35, 0.65] });
          }
        }, start + travel + run);
    });
    t.add(() => {
      advanceTimer.current = window.setTimeout(next, tier >= 4 ? 760 : 460);
    });
  });

  const claim = async () => {
    if (phaseRef.current !== 'ready' && phaseRef.current !== 'error') return;
    const from = { bank: bankLive.current, coins: getXpCoins() };
    setP('claiming');
    const result = await onClaim();
    if (!root.current) return;
    if (!result.ok) {
      hapticError();
      setFailures((n) => n + 1);
      setP('error');
      return;
    }
    skippableAt.current = performance.now() + 450;
    setAlready(result.already);
    setP('claimed');
    if (!result.already) {
      if (lead.kind !== 'coins') playRewardClaimSound(lead.kind);
      else if (reduce) playCoinDepositSound();
      hapticHeavy();
    }
    transfer(from, !result.already);
  };

  const tap = () => {
    const phase = phaseRef.current;
    if (phase === 'intro') introTl.current?.timeScale(5);
    else if (phase === 'ready' || phase === 'error') void claim();
    else if (phase === 'claimed' && performance.now() > skippableAt.current) next();
  };

  const kicker = def.kind === 'level' ? `Level ${def.index} reward` : `${formatBankStepLabel(def)} in the Bank`;
  const where = lead.kind === 'bank' ? 'your Bank' : 'your coins';
  const unit =
    phase === 'claimed'
      ? already
        ? 'Already claimed'
        : `Added to ${where}`
      : lead.kind === 'bank'
        ? 'Bank money'
        : 'Coins';

  return (
    <div
      ref={root}
      className={`stg prr is-${identity} is-pay-${lead.kind} is-t${tier} is-${phase}`}
      role="dialog"
      aria-modal="true"
      tabIndex={0}
      aria-label={`${kicker}: ${parts.map(partLabel).join(', ')}`}
      onClick={tap}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          tap();
        }
      }}
    >
      <span className="prr__cone" aria-hidden />
      <span className="prr__light" aria-hidden />
      {tier >= 3 ? (
        <span className="prr__rays" aria-hidden>
          <span className="prr__rays-in" />
        </span>
      ) : null}

      <div className="prr__top">
        {paidParts.map((p) => (
          <span key={p.kind} className={`prr__dest is-${p.kind}`}>
            <span className="prr__dest-icon" aria-hidden>
              {p.kind === 'coins' ? (
                <RunCoinIcon size={26} glint={false} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src="/images/home-v2/money.png" alt="" draggable={false} />
              )}
            </span>
            <small>{p.kind === 'coins' ? 'Coins' : 'Bank'}</small>
            <b />
          </span>
        ))}
        {total > 1 ? (
          <span className="prr__pips" role="img" aria-label={`Reward ${position} of ${total}`}>
            {total <= 8 ? (
              Array.from({ length: total }, (_, i) => (
                <i key={i} className={i + 1 < position ? 'is-past' : i + 1 === position ? 'is-now' : ''} />
              ))
            ) : (
              <span>
                {position} / {total}
              </span>
            )}
          </span>
        ) : null}
      </div>

      <div className="prr__stage">
        <div className="prr__set" ref={artRef}>
          <span className="prr__pad" aria-hidden />
          <span className="prr__pad-hit" aria-hidden />
          <span className="prr__wave" aria-hidden />
          <span className="prr__wave" aria-hidden />
          <span className="prr__art">
            <span className="prr__art-in">
              <RewardArt def={def} />
            </span>
          </span>
        </div>
        <p className="prr__kicker">{kicker}</p>
        <p className="prr__amount">
          <strong ref={amountRef} />
        </p>
        <p className="prr__unit" key={phase === 'claimed' ? 'in' : 'out'}>
          {unit}
        </p>
        {extras.length > 0 || wall || avatarPart ? (
          <ul className="prr__extras">
            {avatarPart ? (
              <li className="prr__extra is-avatar">+{partLabel(avatarPart)}</li>
            ) : null}
            {extras.map((p) => (
              <li key={p.kind} className="prr__extra">
                +{partLabel(p)}
              </li>
            ))}
            {wall ? (
              <li className="prr__extra is-wall">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/images/home-v2/trophy-gold.png" alt="" draggable={false} />
                <span>
                  <small>Plus your place on the</small>
                  Wall of Fame
                </span>
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>

      <div className="prr__actions">
        {phase === 'error' ? <p className="prr__note">That didn’t go through. Nothing was lost.</p> : null}
        <p className="prr__tap">
          {phase === 'error' ? 'Tap anywhere to try again' : 'Tap anywhere to claim'}
        </p>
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
      <FxCanvas ref={fx} />
    </div>
  );
}
