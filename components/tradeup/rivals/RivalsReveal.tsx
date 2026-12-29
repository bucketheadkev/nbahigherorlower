'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { cash, odds, ordinal, type RivalsResult } from '@/lib/rivals/store';
import { formatCash } from '@/lib/tradeup/bank';
import { playLevelUpSound, playRewardAppearSound, playRewardClaimSound, playRewardTickSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticMedium, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { rivalsDate } from './RivalsSheet';

gsap.registerPlugin(useGSAP);

type Phase = 'intro' | 'ready' | 'paying' | 'paid';

const GREEN = ['#7dffc0', '#29e490', '#ffffff'];
const METAL: Record<number, string[]> = {
  1: ['#ffd76a', '#ffb93a', '#fff3c4'],
  2: ['#dfe9ff', '#9fb8e6', '#ffffff'],
  3: ['#ffb888', '#d9783c', '#ffe3cf'],
};

interface RivalsRevealProps {
  result: RivalsResult;
  position: number;
  total: number;
  /** Balances once this prize is in. */
  bankAfter: number;
  coinsAfter: number;
  onSeen: () => void;
  onDone: () => void;
  onOpenRivals: () => void;
}

/** Where you finished, what you won, and the money landing in the Bank. */
export function RivalsReveal({ result, position, total, bankAfter, coinsAfter, onSeen, onDone, onOpenRivals }: RivalsRevealProps) {
  const root = useRef<HTMLDivElement>(null);
  const rankEl = useRef<HTMLElement>(null);
  const fx = useRef<FxHandle>(null);
  const intro = useRef<gsap.core.Timeline | null>(null);
  const timer = useRef(0);
  const reduce = getPrefersReducedMotion();
  const won = result.bank > 0 || result.coins > 0;
  const options = result.options && result.options.length > 1 ? result.options : null;
  const winner = options?.findIndex((o) => o.amount === result.bank) ?? -1;
  const metal = METAL[result.rank] ?? ['#8fb6ff', '#5a8fff', '#ffffff'];
  const [phase, setPhaseState] = useState<Phase>(reduce ? 'ready' : 'intro');
  const phaseRef = useRef<Phase>(phase);
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };

  useEffect(() => {
    root.current?.focus({ preventScroll: true });
    // Without a prize there is nothing to collect, so arriving is seeing it.
    if (!won) onSeen();
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lit = (i: number) => {
    root.current?.querySelectorAll('.rvr-odds li').forEach((el, n) => el.classList.toggle('is-lit', n === i));
  };

  const { contextSafe } = useGSAP(
    () => {
      const q = gsap.utils.selector(root);
      playRewardAppearSound();
      if (reduce) {
        if (winner >= 0) lit(winner);
        return;
      }
      const rank = { n: result.group_size };
      let last = result.group_size;
      const t = gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: () => setPhase('ready') });
      intro.current = t;
      t.from(q('.rvr-light'), { opacity: 0, scale: 0.6, duration: 0.7, ease: 'power2.out' }, 0)
        .from(q('.rvr-kicker'), { y: -12, opacity: 0, duration: 0.35 }, 0.05)
        .from(q('.rvr-rank'), { scale: 0.5, opacity: 0, duration: 0.35 }, 0.12)
        // Climbs the board from last place and slows into the finish.
        .to(
          rank,
          {
            n: result.rank,
            duration: 0.5 + ((result.group_size - result.rank) / result.group_size) * 1.1,
            ease: 'power3.out',
            onUpdate: () => {
              const n = Math.round(rank.n);
              if (n === last) return;
              last = n;
              if (rankEl.current) rankEl.current.textContent = String(n);
              playRewardTickSound(Math.round((1 - n / result.group_size) * 10));
            },
          },
          0.2,
        )
        .add(() => {
          if (rankEl.current) rankEl.current.textContent = String(result.rank);
          hapticHeavy();
          if (result.rank <= 3) playLevelUpSound(result.rank === 1);
          else playUiConfirmSound();
          const at = fx.current?.point(rankEl.current);
          if (at) fx.current?.burst({ at, count: result.rank <= 3 ? 54 : won ? 26 : 10, colors: metal, speed: [180, result.rank <= 3 ? 620 : 380], gravity: 460 });
        })
        .fromTo(q('.rvr-rank'), { scale: 1.32 }, { scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)', immediateRender: false }, '>')
        .fromTo(q('.rvr-wave'), { scale: 0.3, opacity: 0.9 }, { scale: 1.9, opacity: 0, duration: 0.9, ease: 'power2.out', immediateRender: false }, '<')
        .from(q('.rvr-of, .rvr-earned'), { y: 14, opacity: 0, duration: 0.32, stagger: 0.07 }, '<0.1')
        .from(q('.rvr-top3 li'), { y: 18, opacity: 0, duration: 0.34, stagger: 0.07 }, '<0.16');
      if (result.rank <= 3) t.from(q('.rvr-rays'), { opacity: 0, duration: 0.9 }, '<');
      if (!won) {
        t.from(q('.rvr-actions'), { y: 24, opacity: 0, duration: 0.4 }, '>-0.1');
        return;
      }
      t.from(q('.rvr-prize'), { y: 26, opacity: 0, duration: 0.4 }, '>0.05');
      if (options && winner >= 0) {
        // The light runs the odds and stops on the prize the server already rolled.
        const steps = options.length * 3 + winner;
        let at = 0;
        for (let i = 0; i <= steps; i += 1) {
          const gap = 0.055 + (i / steps) ** 3 * 0.24;
          t.add(
            () => {
              lit(i % options.length);
              playRewardTickSound(Math.round((i / steps) * 10));
              hapticLight();
            },
            i === 0 ? '>' : `>${gap}`,
          );
          at += gap;
        }
        t.to({}, { duration: Math.min(0.35, at) });
      }
      t.add(() => {
        root.current?.classList.add('is-won');
        playRewardClaimSound('bank');
        hapticMedium();
        const p = fx.current?.point(root.current?.querySelector('.rvr-amount'));
        if (p) fx.current?.burst({ at: p, count: 30, colors: GREEN, speed: [160, 480], gravity: 480 });
      })
        .fromTo(q('.rvr-amount'), { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.55, ease: 'back.out(1.9)' }, '>');
      if (q('.rvr-coins').length) t.from(q('.rvr-coins'), { y: 16, scale: 0.8, opacity: 0, duration: 0.45, ease: 'back.out(1.8)' }, '>-0.15');
      t.from(q('.rvr-dest'), { y: -26, opacity: 0, duration: 0.4, stagger: 0.06 }, '>-0.3').from(q('.rvr-actions'), { y: 24, opacity: 0, duration: 0.4 }, '<');
    },
    { scope: root },
  );

  const pay = contextSafe(() => {
    setPhase('paying');
    onSeen();
    playRewardClaimSound('bank');
    hapticHeavy();
    const finish = () => {
      setPhase('paid');
      hapticSuccess();
      timer.current = window.setTimeout(onDone, 1100);
    };
    const parts = [
      { kind: 'bank' as const, amount: result.bank, after: bankAfter, write: (v: number) => formatCash(v) },
      { kind: 'coins' as const, amount: result.coins, after: coinsAfter, write: (v: number) => Math.round(v).toLocaleString('en-US') },
    ].filter((p) => p.amount > 0);
    const label = (kind: string) => root.current?.querySelector<HTMLElement>(`.rvr-dest.is-${kind} b`);
    if (reduce) {
      parts.forEach((p) => {
        const el = label(p.kind);
        if (el) el.textContent = p.write(p.after);
      });
      finish();
      return;
    }
    const t = gsap.timeline({ onComplete: finish });
    const from = fx.current?.point(root.current?.querySelector('.rvr-amount'));
    parts.forEach((p, i) => {
      const dest = root.current?.querySelector(`.rvr-dest.is-${p.kind}`);
      const to = fx.current?.point(dest?.querySelector('span'));
      const start = i * 0.25;
      if (from && to) {
        fx.current?.stream({ from, to, count: 18, sprite: p.kind === 'bank' ? 'cash' : 'coin', size: p.kind === 'bank' ? 40 : 30, duration: 0.55 + start, stagger: 0.045, arc: 110, spread: 46 });
      }
      const v = { n: p.after - p.amount };
      let step = -1;
      t.to(
        v,
        {
          n: p.after,
          duration: 0.95,
          ease: 'power1.inOut',
          onUpdate: () => {
            const el = label(p.kind);
            if (el) el.textContent = p.write(v.n);
            const s = Math.floor(((v.n - p.after + p.amount) / p.amount) * 10);
            if (s !== step) {
              step = s;
              playRewardTickSound(s + 2);
            }
          },
        },
        start + 0.5,
      )
        .add(() => dest?.classList.add('is-in'), start + 1.4)
        .fromTo(dest ?? {}, { scale: 1.12 }, { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.5)', immediateRender: false }, start + 1.4);
      if (to) t.add(() => fx.current?.burst({ at: to, count: 18, colors: p.kind === 'bank' ? GREEN : METAL[1], speed: [90, 280], gravity: 300, life: [0.35, 0.65] }), start + 1.4);
    });
  });

  const tap = () => {
    if (phaseRef.current === 'intro') intro.current?.timeScale(4);
  };

  const place = ordinal(result.rank);
  return (
    <div
      ref={root}
      className={`stg rvr is-p${Math.min(result.rank, 4)} is-${phase}${won ? '' : ' is-dry'}${reduce ? ' is-won' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`You finished ${place} of ${result.group_size}${result.bank ? ` and won ${cash(result.bank)}` : ''}${result.coins ? ` plus ${result.coins} coins` : ''}`}
      tabIndex={-1}
      onClick={tap}
    >
      <span className="rvr-light" aria-hidden />
      {result.rank <= 3 ? (
        <span className="rvr-rays" aria-hidden>
          <span />
        </span>
      ) : null}

      <div className="rvr-dests">
        {result.bank > 0 ? (
          <p className="rvr-dest is-bank">
            <span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/home-v2/money.png" alt="" draggable={false} />
            </span>
            <small>Bank</small>
            <b>{formatCash(bankAfter - result.bank)}</b>
          </p>
        ) : null}
        {result.coins > 0 ? (
          <p className="rvr-dest is-coins">
            <span>
              <RunCoinIcon size={24} glint={false} />
            </span>
            <small>Coins</small>
            <b>{(coinsAfter - result.coins).toLocaleString('en-US')}</b>
          </p>
        ) : null}
      </div>

      <div className="rvr-main">
        <p className="rvr-kicker">
          <b>Rivals</b> {rivalsDate(result.day)}
          {total > 1 ? ` (${position} of ${total})` : ''}
        </p>
        <p className="rvr-rank">
          <span className="rvr-wave" aria-hidden />
          <strong ref={rankEl}>{reduce ? result.rank : result.group_size}</strong>
        </p>
        <p className="rvr-of">
          {place} of {result.group_size}
        </p>
        <p className="rvr-earned">
          You earned <b>{cash(result.earned)}</b>
        </p>

        {won ? (
          <div className="rvr-prize">
            {options ? (
              <ul className="rvr-odds" aria-hidden>
                {options.map((o) => (
                  <li key={o.amount}>
                    <b>{cash(o.amount)}</b>
                    <small>{odds(o.bps)}</small>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="rvr-amount">+{cash(result.bank)}</p>
            {result.coins > 0 ? (
              <p className="rvr-coins">
                <RunCoinIcon size={26} glint={false} /> +{result.coins.toLocaleString('en-US')} coins
              </p>
            ) : null}
          </div>
        ) : (
          <ol className="rvr-top3">
            {result.podium.map((p, i) => (
              <li key={p.name}>
                <span>{i + 1}</span>
                <b>{p.name}</b>
                <em>{cash(p.earned)}</em>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="rvr-actions" aria-hidden={phase === 'intro'}>
        {won ? (
          <button type="button" className="rv-btn" disabled={phase !== 'ready'} onClick={() => phaseRef.current === 'ready' && pay()}>
            {phase === 'paying' || phase === 'paid' ? 'In your Bank' : 'Collect'}
          </button>
        ) : (
          <>
            <button type="button" className="rv-btn" disabled={phase === 'intro'} onClick={onOpenRivals}>
              See today’s race
            </button>
            <button type="button" className="rvr-skip" disabled={phase === 'intro'} onClick={onDone}>
              Not now
            </button>
          </>
        )}
      </div>
      <FxCanvas ref={fx} />
    </div>
  );
}
