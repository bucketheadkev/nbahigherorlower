'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { formatDollars } from '@/lib/tradeup/billionDollar';
import { formatCash } from '@/lib/tradeup/bank';
import { votingCardTeamStyle } from '@/lib/tradeup/teamColors';
import {
  playEvalClimbSound,
  playEvalHoldSound,
  playEvalPickSound,
  playFinalTotalSettleSound,
  playH2HRowWinSound,
  playH2HTotalLockSound,
  playResultsDefeatSound,
  playResultsVictorySound,
  stopEvaluationRevealSounds,
  warmResultsRevealSounds,
} from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium, hapticSlam, hapticSuccess } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { getXpCoins } from '@/lib/tradeup/xp';
import type { XpGain } from '@/lib/tradeup/xp/gain';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import { CHALLENGER_BALL, PLAYER_BALL, rivalBall } from '@/lib/multiplayer/h2hRivals';
import { CourtJersey } from '../../draft/CourtJersey';
import { BankDeposit, useBankBefore } from '../../progression/stage/BankDeposit';
import { fitText } from '../../progression/stage/fitText';
import { FxCanvas, type FxHandle } from '../../progression/stage/FxCanvas';
import { RunXpLine } from '../../run/evaluation/RunXpLine';
import { CoinBalance } from '../../xp/CoinBalance';
import { RunCoinIcon } from '../../xp/RunCoinIcon';
import { FitText } from './H2HFaceOff';

gsap.registerPlugin(useGSAP);

const ORDER: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
/** A finish this near gets the held beat and the longer count, as does a lead that flips on the last player. */
const CLOSE_MARGIN = 60_000_000;
const GOLD = ['#fff3c4', '#ffd76a', '#f0ac2b', '#ffffff'] as const;

export interface H2HResultSide {
  name: string;
  isAI?: boolean;
  picks: Array<{ position: H2HPosition; selection: H2HPickSelection; value: number }>;
}

interface H2HV2ResultsProps {
  me: H2HResultSide;
  opponent: H2HResultSide;
  outcome: 'win' | 'loss' | 'tie';
  forfeit: 'me' | 'opponent' | null;
  entryFee: number;
  /** Coins actually moved by the server (paid / refunded). */
  potSettled: boolean;
  /** XP credited for this finish (0 if duplicate / none). */
  xpAwarded?: number;
  /** Before/after totals for the XP line (null hides it). */
  xpGain?: XpGain | null;
  xpKey?: string | null;
  /** Server-confirmed private 1v1 Bank reward line (e.g. +$5M BANK · 1/3). */
  bankRewardLine?: string | null;
  bankRewardAwarded?: boolean;
  /** Server-confirmed private Bank reward. 0 when nothing was paid. */
  bankRewardAmount?: number;
  /** Public 1v1: surplus over $1B the server put in the Bank. */
  payoutBank?: number | null;
  /** Public 1v1: coins the server paid for this match. null = not confirmed yet. */
  payoutCoins?: number | null;
  payoutPending?: boolean;
  /** Said instead of the payout when the server could not confirm one. */
  payoutNote?: string | null;
  /** Dev preview only: balance from before the sample payout. */
  balanceBefore?: number | null;
  actions: ReactNode;
  footnote?: ReactNode;
}

type Pick = H2HResultSide['picks'][number];

/** "Shai Gilgeous-Alexander" → "S. Gilgeous-Alexander": the comparison rows are half a phone wide. */
const shortName = (full: string) => {
  const [first = '', ...rest] = full.trim().split(/\s+/);
  return rest.length ? `${first[0]}. ${rest.join(' ')}` : first;
};
const millions = (v: number) => `$${Math.round(v / 1_000_000).toLocaleString('en-US')}M`;

/**
 * The 1v1 finale. Each position is called at centre court with both totals counting live above it,
 * then drops into the final comparison below. The last player can hold; then the verdict takes the
 * stage. You are always on the left. Tap to skip ahead.
 */
export function H2HV2Results({
  me,
  opponent,
  outcome,
  forfeit,
  entryFee,
  xpAwarded = 0,
  xpGain = null,
  xpKey = null,
  bankRewardLine = null,
  bankRewardAwarded = false,
  bankRewardAmount = 0,
  payoutBank = null,
  payoutCoins,
  payoutPending = false,
  payoutNote = null,
  balanceBefore,
  actions,
  footnote,
}: H2HV2ResultsProps) {
  const [reduce] = useState(() => getPrefersReducedMotion());
  // Nothing to play out when someone walked off: go to the verdict.
  const still = reduce || Boolean(forfeit);
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const myNum = useRef<HTMLElement>(null);
  const oppNum = useRef<HTMLElement>(null);
  const gapRef = useRef<HTMLDivElement>(null);
  const gapNum = useRef<HTMLElement>(null);
  const bankSource = useRef<Element | null>(null);
  const timeline = useRef<gsap.core.Timeline | null>(null);
  const stopLoop = useRef<(() => void) | null>(null);
  const done = useRef(false);
  const [phase, setPhase] = useState<'play' | 'verdict'>(still ? 'verdict' : 'play');
  const [landed, setLanded] = useState(still ? ORDER.length : 0);
  const [coinsHeld, setCoinsHeld] = useState<number | null>(() => (payoutCoins === undefined ? null : getXpCoins()));
  const seenBank = useBankBefore();
  const bankBefore = balanceBefore === undefined ? seenBank : balanceBefore;

  const myBy = new Map(me.picks.map((p) => [p.position, p]));
  const oppBy = new Map(opponent.picks.map((p) => [p.position, p]));
  const myTotal = me.picks.reduce((s, p) => s + p.value, 0);
  const oppTotal = opponent.picks.reduce((s, p) => s + p.value, 0);
  const margin = Math.abs(myTotal - oppTotal);
  const verdict = phase === 'verdict';
  const bankGain =
    payoutBank != null && payoutBank > 0
      ? Math.round(payoutBank)
      : bankRewardAwarded
        ? Math.max(0, Math.round(bankRewardAmount))
        : 0;

  // Keep hub popups away while this plays; the XP line hands level-ups over itself.
  useEffect(() => holdInterruptions(), []);
  useEffect(() => {
    warmResultsRevealSounds();
  }, []);

  const write = useCallback((a: number, b: number) => {
    if (myNum.current) myNum.current.textContent = formatDollars(a);
    if (oppNum.current) oppNum.current.textContent = formatDollars(b);
    const gap = Math.round((a - b) / 1_000_000);
    const el = gapRef.current;
    if (!el) return;
    el.dataset.lead = gap > 0 ? 'me' : gap < 0 ? 'opp' : 'even';
    root.current?.setAttribute('data-lead', el.dataset.lead);
    if (gapNum.current) gapNum.current.textContent = gap === 0 ? 'Even' : `+${millions(Math.abs(a - b))}`;
  }, []);

  // Both totals share one size, set by the widest they will reach, so counting never resizes them.
  useLayoutEffect(() => {
    const fit = () => {
      const widest = formatDollars(Math.max(myTotal, oppTotal, 888_000_000));
      fitText(myNum.current, `${widest}0`, 28);
      if (oppNum.current && myNum.current) oppNum.current.style.fontSize = myNum.current.style.fontSize;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [myTotal, oppTotal]);

  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    stopLoop.current?.();
    stopLoop.current = null;
    write(myTotal, oppTotal);
    setLanded(ORDER.length);
    setPhase('verdict');
  }, [myTotal, oppTotal, write]);

  useGSAP(
    () => {
      if (still) {
        write(myTotal, oppTotal);
        return undefined;
      }
      done.current = false;
      write(0, 0);
      const q = gsap.utils.selector(root);
      const duels = q('.vx-duel');
      const tl = gsap.timeline({ onComplete: finish });
      timeline.current = tl;
      tl.from('.vx-score', { y: -26, opacity: 0, duration: 0.45, ease: 'power3.out' }, 0.1).from(
        '.vx-rows li',
        { opacity: 0, y: 12, duration: 0.3, stagger: 0.04, ease: 'power2.out' },
        0.2,
      );

      let a = 0;
      let b = 0;
      ORDER.forEach((pos, i) => {
        const duel = duels[i];
        if (!duel) return;
        const mine = myBy.get(pos)?.value ?? 0;
        const theirs = oppBy.get(pos)?.value ?? 0;
        const fromA = a;
        const fromB = b;
        a += mine;
        b += theirs;
        const last = i === ORDER.length - 1;
        const tense = last && (Math.abs(a - b) <= CLOSE_MARGIN || Math.sign(fromA - fromB) !== Math.sign(a - b));
        const mySide = duel.querySelector('.is-me')!;
        const oppSide = duel.querySelector('.is-opp')!;
        const myVal = duel.querySelector<HTMLElement>('.is-me .vx-duel__val')!;
        const oppVal = duel.querySelector<HTMLElement>('.is-opp .vx-duel__val')!;
        const start = tl.duration() + (i === 0 ? 0.05 : 0);
        const countAt = start + (tense ? 1.46 : last ? 0.74 : 0.44);
        const countFor = tense ? 1.05 : last ? 0.8 : 0.5;
        const called = countAt + countFor;

        tl.set(duel, { autoAlpha: 1 }, start)
          .fromTo(mySide, { x: -110, rotation: -7, autoAlpha: 0 }, { x: 0, rotation: 0, autoAlpha: 1, duration: 0.42, ease: 'back.out(1.25)' }, start)
          .fromTo(oppSide, { x: 110, rotation: 7, autoAlpha: 0 }, { x: 0, rotation: 0, autoAlpha: 1, duration: 0.42, ease: 'back.out(1.25)' }, start)
          .fromTo(duel.querySelector('.vx-duel__pos'), { scale: 0.4, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.3, ease: 'back.out(2)' }, start + 0.1)
          .add(() => hapticLight(), start + 0.2);

        if (tense) {
          tl.add(() => {
            stopLoop.current = playEvalHoldSound();
          }, start + 0.44)
            .to('.vx-ev__dim', { opacity: 1, duration: 0.5, ease: 'power2.out' }, start + 0.44)
            .to([mySide, oppSide], { scale: 1.05, duration: 1, ease: 'sine.inOut' }, start + 0.44);
        }

        const v = { k: 0 };
        tl.add(() => {
          stopLoop.current?.();
          stopLoop.current = null;
          if (tense) stopLoop.current = playEvalClimbSound();
          else playEvalPickSound(i);
        }, countAt)
          .fromTo(
            v,
            { k: 0 },
            {
              k: 1,
              duration: countFor,
              ease: tense ? 'power1.inOut' : 'power2.out',
              onUpdate: () => {
                myVal.textContent = millions(mine * v.k);
                oppVal.textContent = millions(theirs * v.k);
                write(fromA + mine * v.k, fromB + theirs * v.k);
              },
            },
            countAt,
          )
          .add(() => {
            stopLoop.current?.();
            stopLoop.current = null;
            if (mine !== theirs) playH2HRowWinSound(mine > theirs);
            hapticMedium();
            setLanded(i + 1);
          }, called)
          .to('.vx-ev__dim', { opacity: 0, duration: 0.3 }, called);
        if (mine !== theirs) {
          tl.to(mine > theirs ? mySide : oppSide, { scale: 1.09, duration: 0.28, ease: 'back.out(2.2)' }, called).to(
            mine > theirs ? oppSide : mySide,
            { scale: 0.93, opacity: 0.42, duration: 0.28, ease: 'power2.out' },
            called,
          );
        }
        tl.to(duel, { y: 34, scale: 0.86, autoAlpha: 0, duration: 0.24, ease: 'power2.in' }, called + (last ? 0.85 : 0.5));
      });

      return () => {
        stopLoop.current?.();
        stopLoop.current = null;
      };
    },
    { scope: root },
  );

  useEffect(() => () => stopEvaluationRevealSounds(), []);

  const skip = () => {
    if (verdict || !timeline.current) return;
    timeline.current.pause();
    gsap.set(root.current?.querySelectorAll('.vx-duel, .vx-ev__dim') ?? [], { autoAlpha: 0 });
    gsap.set(root.current?.querySelectorAll('.vx-score, .vx-rows li') ?? [], { clearProps: 'all' });
    stopEvaluationRevealSounds();
    finish();
  };

  // The verdict lands.
  useEffect(() => {
    if (!verdict) return undefined;
    const win = outcome === 'win';
    playH2HTotalLockSound(win);
    hapticSlam();
    const t = window.setTimeout(() => {
      if (win) {
        playResultsVictorySound();
        hapticSuccess();
      } else if (outcome === 'loss') playResultsDefeatSound();
    }, 300);
    return () => window.clearTimeout(t);
  }, [outcome, verdict]);

  useGSAP(
    () => {
      if (!verdict || reduce) return;
      const win = outcome === 'win';
      const tl = gsap.timeline();
      tl.fromTo(
        '.vx-verdict h1',
        win ? { scale: 2.1, autoAlpha: 0 } : { y: -20, autoAlpha: 0 },
        win ? { scale: 1, autoAlpha: 1, duration: 0.34, ease: 'power4.in' } : { y: 0, autoAlpha: 1, duration: 0.6, ease: 'power2.out' },
        0,
      )
        .fromTo('.vx-verdict > :not(h1)', { y: 14, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.4, stagger: 0.1, ease: 'power3.out' }, 0.42)
        .fromTo('.vx-end > *', { y: 20, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.42, stagger: 0.09, ease: 'power3.out' }, 0.7);
      if (!win) return;
      const h1 = root.current?.querySelector('.vx-verdict h1');
      tl.fromTo('.vx-ev__glory', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.7, ease: 'power2.out' }, 0.3)
        .fromTo('.vx-ev__world', { y: 8 }, { y: 0, duration: 0.5, ease: 'elastic.out(1.1, 0.32)' }, 0.34)
        .add(() => {
          const at = fx.current?.point(h1);
          if (at) fx.current?.burst({ at, count: 44, colors: GOLD, speed: [260, 820], gravity: 360, life: [0.6, 1.2] });
        }, 0.34)
        .add(() => {
          const l = fx.current?.point(h1, 0.05, 0.2);
          const r = fx.current?.point(h1, 0.95, 0.2);
          if (!l || !r) return;
          const flakes = { sprite: 'flake' as const, count: 20, colors: GOLD, size: [6, 11] as const, speed: [180, 460] as const, gravity: 300, drag: 1.6, life: [1.6, 2.8] as const };
          fx.current?.burst({ ...flakes, at: l, angle: [-120, -60] });
          fx.current?.burst({ ...flakes, at: r, angle: [-120, -60] });
        }, 0.62);
    },
    { scope: root, dependencies: [verdict] },
  );

  // The server's payout, once both it and the verdict are here. Only then does the balance move.
  const paid = useRef(false);
  useEffect(() => {
    if (!verdict || payoutCoins == null || paid.current) return undefined;
    if (reduce || payoutCoins <= 0) {
      paid.current = true;
      setCoinsHeld(null);
      return undefined;
    }
    const timers = [
      window.setTimeout(() => {
        paid.current = true;
        const from = root.current?.querySelector('.vx-pay .gcoin, .vx-pay');
        const to = root.current?.querySelector('.coin-bal');
        if (from && to && fx.current) {
          fx.current.stream({
            from: fx.current.point(from),
            to: fx.current.point(to, 0.14, 0.5),
            count: 12,
            sprite: 'coin',
            size: 26,
            duration: 0.62,
            stagger: 0.05,
            arc: 60,
            spread: 22,
          });
        }
      }, 1250),
      window.setTimeout(() => {
        setCoinsHeld(null);
        playFinalTotalSettleSound();
        hapticSuccess();
      }, 1800),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [payoutCoins, reduce, verdict]);

  useEffect(() => {
    if (verdict && payoutNote) setCoinsHeld(null);
  }, [payoutNote, verdict]);

  const title = outcome === 'win' ? 'Victory' : outcome === 'loss' ? 'Defeat' : 'Dead heat';
  const showXp = Boolean(xpGain && xpKey && xpGain.gained > 0);
  const oppBall = opponent.isAI ? rivalBall(opponent.name) : CHALLENGER_BALL;
  const isPublic = payoutCoins !== undefined;

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={root}
      className={`vx vx-ev is-${phase} is-${outcome}${reduce ? ' is-still' : ''}`}
      aria-label="Match results"
      onClick={skip}
    >
      <div className="vx-ev__world">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="vx-arena" src="/images/classic/arena-eval-v7.webp" alt="" draggable={false} />
        <span className="vx-beams" aria-hidden />
        <span className="vx-ev__glory" aria-hidden />
        <span className="vx-ev__dim" aria-hidden />
      </div>

      <div className="vx-ev__col">
        <header className="vx-top">
          <span />
          <CoinBalance hold={coinsHeld} />
        </header>

        <section className="vx-score" aria-label={`${me.name} ${formatDollars(myTotal)}, ${opponent.name} ${formatDollars(oppTotal)}`}>
          <div className="vx-score__side is-me">
            <p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={PLAYER_BALL} alt="" />
              <span>
                <FitText text={me.name} />
              </span>
            </p>
            <b ref={myNum} />
          </div>
          <div className="vx-score__gap" ref={gapRef}>
            <i aria-hidden />
            <span ref={gapNum} />
          </div>
          <div className="vx-score__side is-opp">
            <p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={oppBall} alt="" />
              <span>
                <FitText text={opponent.name} />
              </span>
              {opponent.isAI ? <em className="vx-cpu">CPU</em> : null}
            </p>
            <b ref={oppNum} />
          </div>
        </section>

        <div className="vx-ev__stage">
          {verdict ? (
            <div className="vx-verdict" role="status">
              <h1>
                <FitText text={title} />
              </h1>
              <p className="vx-verdict__by">
                {forfeit === 'opponent'
                  ? `${opponent.name} forfeited`
                  : forfeit === 'me'
                    ? 'You forfeited'
                    : outcome === 'tie'
                      ? 'Identical totals'
                      : `by ${formatDollars(margin)}`}
              </p>
              {payoutNote ? (
                <p className="vx-pay is-note">{payoutNote}</p>
              ) : isPublic ? (
                payoutCoins == null || payoutPending ? (
                  <p className="vx-pay is-note">Confirming result</p>
                ) : (
                  <p className={`vx-pay${payoutCoins > 0 ? ' is-paid' : ' is-lost'}`}>
                    <RunCoinIcon size={payoutCoins > 0 ? 40 : 24} glint={payoutCoins > 0} />
                    <b>{payoutCoins > 0 ? `+${payoutCoins.toLocaleString('en-US')}` : `−${entryFee.toLocaleString('en-US')}`}</b>
                    {outcome === 'tie' ? <small>Entry returned</small> : null}
                  </p>
                )
              ) : null}
            </div>
          ) : (
            ORDER.map((pos) => (
              <div key={pos} className="vx-duel">
                <Duelist pick={myBy.get(pos)} side="me" pos={pos} />
                <span className="vx-duel__pos">{pos}</span>
                <Duelist pick={oppBy.get(pos)} side="opp" pos={pos} />
              </div>
            ))
          )}
        </div>

        <ol className="vx-rows" aria-label="Lineups compared">
          {ORDER.map((pos, i) => {
            const a = myBy.get(pos);
            const b = oppBy.get(pos);
            const on = i < landed;
            const edge = (a?.value ?? 0) > (b?.value ?? 0) ? 'me' : (b?.value ?? 0) > (a?.value ?? 0) ? 'opp' : 'even';
            return (
              <li key={pos} className={on ? `is-on is-${edge}` : ''}>
                <RowHalf pick={on ? a : undefined} side="me" empty={on} />
                <span className="vx-rows__pos">{pos}</span>
                <RowHalf pick={on ? b : undefined} side="opp" empty={on} />
              </li>
            );
          })}
        </ol>

        {verdict ? (
          <div className="vx-end" onClick={(e) => e.stopPropagation()}>
            {bankGain > 0 || bankRewardLine ? (
              <div className="vx-bank">
                <p
                  ref={(el) => {
                    bankSource.current = el;
                  }}
                >
                  {payoutBank != null && payoutBank > 0 ? `+${formatCash(payoutBank)} over $1 billion` : bankRewardLine}
                </p>
                {bankGain > 0 ? (
                  <BankDeposit
                    amount={bankGain}
                    confirmed={payoutBank != null ? payoutBank > 0 : bankRewardAwarded}
                    balanceBefore={bankBefore}
                    sourceRef={bankSource}
                    play
                    reduceMotion={reduce}
                  />
                ) : null}
              </div>
            ) : null}
            {showXp ? (
              <RunXpLine gain={xpGain!} playKey={xpKey!} active={verdict} />
            ) : xpAwarded > 0 ? (
              <p className="vx-pay is-note">+{xpAwarded.toLocaleString('en-US')} XP</p>
            ) : null}
            <div className="vx-end__go">{actions}</div>
            {footnote ? <p className="vx-end__foot">{footnote}</p> : null}
          </div>
        ) : null}
      </div>
      <FxCanvas ref={fx} />
    </div>,
    document.body,
  );
}

const teamStyle = (pick: Pick) => {
  const s = votingCardTeamStyle(pick.selection.teamId);
  return { ...s, '--slot-primary': s['--p'], '--slot-accent': s['--a'], '--slot-ink': s['--ink'], '--slot-glow': s['--a'] } as CSSProperties;
};

/** One player at centre court: the whole jersey, then their plate in team colors. Memoized: a landing row must not redraw ten jerseys mid-animation. */
const Duelist = memo(function Duelist({ pick, side, pos }: { pick?: Pick; side: 'me' | 'opp'; pos: H2HPosition }) {
  return (
    <div className={`vx-duel__side is-${side}`} style={pick ? teamStyle(pick) : undefined}>
      <span className="vx-duel__jersey">
        <CourtJersey position={pos} playerName={pick?.selection.name ?? null} />
      </span>
      <span className="vx-duel__plate">
        <span className="vx-duel__name">
          <FitText text={pick?.selection.name ?? 'Open seat'} />
        </span>
        <b className="vx-duel__val">{'\u00a0'}</b>
      </span>
    </div>
  );
});

const RowHalf = memo(function RowHalf({ pick, side, empty }: { pick?: Pick; side: 'me' | 'opp'; empty: boolean }) {
  return (
    <span className={`vx-half is-${side}${pick ? ' is-filled' : ''}`} style={pick ? teamStyle(pick) : undefined}>
      {pick ? (
        <>
          <span className="vx-half__name" aria-label={pick.selection.name}>
            <FitText text={shortName(pick.selection.name)} />
          </span>
          <b>{millions(pick.value)}</b>
        </>
      ) : empty ? (
        <span className="vx-half__name">
          <strong>Open seat</strong>
        </span>
      ) : null}
    </span>
  );
});
