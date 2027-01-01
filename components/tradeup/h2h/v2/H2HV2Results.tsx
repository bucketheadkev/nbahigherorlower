'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { BILLION_GOAL, formatDollars } from '@/lib/tradeup/billionDollar';
import { formatCash } from '@/lib/tradeup/bank';
import {
  BRINK_MS,
  CARD_SEAT_MS,
  FIRST_CARD_MS,
  ROLL_LOCK,
  ROLL_MS,
  ROLL_STEP,
  rollAngle,
  STEP_GAP_MS,
  SUSPENSE_MS,
  WIN_BEATS_MS,
} from '@/lib/tradeup/evalCurve';
import { votingCardTeamStyle } from '@/lib/tradeup/teamColors';
import {
  holdGameAudioAlive,
  playArenaRollSound,
  playBillionTeamSound,
  playCardSeatSound,
  playEvalHoldSound,
  playFinalCountSound,
  playH2HTotalLockSound,
  playResultsVictorySound,
  playShortTeamSound,
  stopClassicOutcomeSounds,
  stopClassicRevealSounds,
  stopFinalTotalSettleSound,
  warmResultsRevealSounds,
} from '@/lib/tradeup/gameAudio';
import { hapticFail, hapticHeavy, hapticLight, hapticMedium, hapticSuccess } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { getXpCoins } from '@/lib/tradeup/xp';import type { XpGain } from '@/lib/tradeup/xp/gain';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import { HomeRisingBubbles } from '../../home/HomeRisingBubbles';
import { useProgression } from '@/hooks/useProgression';
import { useProfileIconsByUser } from '@/hooks/useProfileIcons';
import { ProfileEmblem } from '../../progression/ProfileEmblem';
import { BankDeposit, useBankBefore } from '../../progression/stage/BankDeposit';
import { FxCanvas, type FxHandle } from '../../progression/stage/FxCanvas';
import { BillionFx } from '../../run/evaluation/BillionFx';
import { RunXpLine } from '../../run/evaluation/RunXpLine';
import { ValueMachine, type PlateTone, type ValueMachineHandle } from '../../run/evaluation/ValueMachine';
import { CoinBalance } from '../../xp/CoinBalance';
import { RunCoinIcon } from '../../xp/RunCoinIcon';
import { FitText } from './H2HFaceOff';

gsap.registerPlugin(useGSAP);

const ORDER: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
/** A finish this near gets the held beat before the last pair, as does a lead that flips on it. */
const CLOSE_MARGIN = 60_000_000;
/** The wheels hold here; the tenth digit has to be earned. */
const BRINK = BILLION_GOAL - 1;
/** Rewards and buttons rise this long after the result. */
const END_AFTER_MS = 620;
const END_AFTER_SLAM_MS = 1750;
const GOLD = ['#fff3c4', '#ffd76a', '#f0ac2b', '#ffffff'] as const;

export interface H2HResultSide {
  name: string;
  isAI?: boolean;
  userId?: string;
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

/** One face of the arena drum, `deg` away from the front. Same drum as the Classic results. */
function drumFace(deg: number, h: number): string {
  const r = Math.round(h / 2 / Math.tan((ROLL_STEP * Math.PI) / 360));
  return `perspective(${Math.round(h * 1.9)}px) translate3d(0, 0, ${-r}px) rotateX(${deg.toFixed(3)}deg) translate3d(0, 0, ${r}px)`;
}

/**
 * The 1v1 finale, on the Classic evaluation's own clock and parts: the arena turns over, then each position
 * seats both players at once and two value machines, yours on top, count side by side. What decides it is the
 * other machine, not $1B, so the winner's plates come up green and the loser's red whatever the totals.
 * Tap to skip ahead.
 */export function H2HV2Results({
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
  const progression = useProgression();
  const iconOfUser = useProfileIconsByUser(opponent.userId ? [opponent.userId] : []);
  const [reduce] = useState(() => getPrefersReducedMotion());
  // Nothing to play out when someone walked off: go to the verdict.
  const still = reduce || Boolean(forfeit);
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const world = useRef<HTMLDivElement>(null);
  const court = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLSpanElement>(null);
  const machines = [useRef<ValueMachineHandle>(null), useRef<ValueMachineHandle>(null)] as const;
  const bodies = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)] as const;
  const bars = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)] as const;
  const leads = [useRef<HTMLElement>(null), useRef<HTMLElement>(null)] as const;
  const counted = useRef<[number, number]>([0, 0]);
  const bankSource = useRef<Element | null>(null);
  const timers = useRef<number[]>([]);
  const stopHold = useRef<(() => void) | null>(null);
  /** Past the count: the finish always plays through. */
  const ending = useRef(false);
  const [rolling, setRolling] = useState(!still);
  const [landed, setLanded] = useState(still ? ORDER.length : 0);
  /** The held beat before the last pair. */
  const [held, setHeld] = useState(false);
  /** Held on $999,999,999. */
  const [brink, setBrink] = useState(false);
  const [verdict, setVerdict] = useState(still);
  /** Hits of the win that have landed. */
  const [beat, setBeat] = useState(still ? 3 : 0);
  const [party, setParty] = useState(false);
  /** Rewards and buttons are up. */
  const [done, setDone] = useState(still);
  /** They take taps a beat later, so the tap that skips can't also press one. */
  const [live, setLive] = useState(false);
  const [coinsHeld, setCoinsHeld] = useState<number | null>(() => (payoutCoins === undefined ? null : getXpCoins()));
  const seenBank = useBankBefore();
  const bankBefore = balanceBefore === undefined ? seenBank : balanceBefore;

  const myBy = new Map(me.picks.map((p) => [p.position, p]));
  const oppBy = new Map(opponent.picks.map((p) => [p.position, p]));
  const myTotal = me.picks.reduce((s, p) => s + p.value, 0);
  const oppTotal = opponent.picks.reduce((s, p) => s + p.value, 0);
  const totals = [myTotal, oppTotal] as const;
  const margin = Math.abs(myTotal - oppTotal);
  const win = outcome === 'win';
  const tones: readonly [PlateTone | null, PlateTone | null] =
    outcome === 'tie' ? [null, null] : win ? ['win', 'short'] : ['short', 'win'];
  /** The full $1B show is mine only, and only if it also won me the match. */
  const billionWin = win && !forfeit && myTotal >= BILLION_GOAL;
  const bankGain =
    payoutBank != null && payoutBank > 0
      ? Math.round(payoutBank)
      : bankRewardAwarded
        ? Math.max(0, Math.round(bankRewardAmount))
        : 0;
  /** A Bank deposit may follow, so its room is kept from the start and nothing moves when it arrives. */
  const [roomy] = useState(() => win && (payoutCoins === undefined || myTotal > BILLION_GOAL || bankGain > 0));

  // Keep hub popups away while this plays; the XP line hands level-ups over itself.
  useEffect(() => holdInterruptions(), []);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  /** Both race bars run to the same mark, the higher final total. The lead sits with whoever has it. */
  const race = Math.max(1, myTotal, oppTotal);
  const progress = (i: 0 | 1) => (value: number) => {
    counted.current[i] = value;
    const bar = bars[i].current;
    if (bar) bar.style.transform = `translate3d(${(Math.min(1, value / race) - 1) * 101}%, 0, 0)`;
    const gap = Math.round((counted.current[0] - counted.current[1]) / 1_000_000);
    const lead = gap > 0 ? 'me' : gap < 0 ? 'opp' : 'even';
    if (root.current && root.current.dataset.lead !== lead) root.current.dataset.lead = lead;
    const chip = leads[gap > 0 ? 0 : 1].current;
    if (chip && gap !== 0) chip.textContent = `+${millions(Math.abs(gap) * 1_000_000)}`;
  };

  /** The machine takes the hit, as in Classic. */
  const knock = useCallback((i: 0 | 1, force: number) => {
    bodies[i].current?.animate(
      [
        { transform: 'translate3d(0, 0, 0) rotateX(0deg)', easing: 'ease-out' },
        { transform: `translate3d(0, ${force * 3}px, 0) rotateX(${-force * 2.2}deg)`, offset: 0.14, easing: 'ease-in-out' },
        { transform: `translate3d(0, ${-force}px, 0) rotateX(${force * 0.8}deg)`, offset: 0.46, easing: 'ease-in-out' },
        { transform: 'translate3d(0, 0, 0) rotateX(0deg)' },
      ],
      { duration: 180 + force * 70 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The camera takes it too. It only ever pushes in, so the edges of the arena never show. */
  const punch = useCallback((amount: number, ms: number) => {
    const at = (k: number, y: number) => `translate3d(0, ${y * amount * 100}px, 0) scale(${1 + amount * k})`;
    world.current?.animate(
      [
        { transform: at(1, 0.9), easing: 'ease-out' },
        { transform: at(0.55, -0.5), offset: 0.16 },
        { transform: at(0.42, 0.34), offset: 0.32 },
        { transform: at(0.22, -0.14), offset: 0.52, easing: 'ease-out' },
        { transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      { duration: ms },
    );
  }, []);

  /** The result: plates, sound and lights. */
  const decide = () => {
    setBrink(false);
    setVerdict(true);
    tones.forEach((tone, i) => {
      if (tone) machines[i]!.current?.plates(tone);
      else if (totals[i]! >= BILLION_GOAL) machines[i]!.current?.plates('win');
    });
    if (outcome === 'loss') {
      playShortTeamSound();
      hapticFail();
      knock(0, 3);
      later(() => setDone(true), END_AFTER_MS);
      return;
    }
    hapticHeavy();
    if (outcome === 'tie') {
      playH2HTotalLockSound(false);
      knock(0, 3);
      knock(1, 3);
      later(() => setDone(true), END_AFTER_MS);
      return;
    }
    if (billionWin) {
      // Sound started with the hold; the building goes off on its four hits.
      knock(0, 6);
      punch(0.07, 520);
      setParty(true);
      ([1, 2] as const).forEach((n) =>
        later(() => {
          setBeat(n);
          hapticHeavy();
          punch(0.016, 240);
        }, WIN_BEATS_MS[n]),
      );
      later(() => {
        setBeat(3);
        hapticSuccess();
        knock(0, 3);
        punch(0.045, 560);
      }, WIN_BEATS_MS[3]);
      later(() => setDone(true), END_AFTER_SLAM_MS);
      return;
    }
    playH2HTotalLockSound(true);
    knock(0, 4);
    punch(0.03, 480);
    later(() => {
      setBeat(3);
      playResultsVictorySound();
      hapticSuccess();
      const box = bodies[0].current;
      const l = fx.current?.point(box, 0.08, 0.3);
      const r = fx.current?.point(box, 0.92, 0.3);
      if (!l || !r) return;
      const flakes = { sprite: 'flake' as const, count: 22, colors: GOLD, size: [6, 11] as const, speed: [180, 480] as const, gravity: 300, drag: 1.6, life: [1.6, 2.8] as const };
      fx.current?.burst({ ...flakes, at: l, angle: [-120, -60] });
      fx.current?.burst({ ...flakes, at: r, angle: [-120, -60] });
    }, 300);
    later(() => setDone(true), END_AFTER_MS + 200);
  };

  /** Both counts are in. A machine at $1B rolls over first, so the result never lands on a held number. */
  const land = (hold: boolean) => {
    if (ending.current) return;
    ending.current = true;
    const over = ([0, 1] as const).filter((i) => totals[i] >= BILLION_GOAL);
    if (over.length === 0) {
      decide();
      return;
    }
    setBrink(true);
    if (billionWin) playBillionTeamSound(hold ? 0 : BRINK_MS);
    let left = over.length;
    over.forEach((i) => {
      const machine = machines[i].current;
      const roll = () =>
        machine?.rollover(
          totals[i],
          () => {
            left -= 1;
            if (left === 0) decide();
          },
          tones[i] ?? 'win',
        );
      if (hold) machine?.brink(roll);
      else roll();
    });
  };

  useEffect(() => {
    warmResultsRevealSounds();
    const releaseAudio = holdGameAudioAlive();
    const pending = timers.current;
    const wheels = machines.map((m) => m.current);
    const leave = () => {
      pending.forEach((id) => window.clearTimeout(id));
      pending.length = 0;
      wheels.forEach((m) => m?.stop());
      stopHold.current?.();
      stopHold.current = null;
      stopClassicRevealSounds();
      stopClassicOutcomeSounds();
      stopFinalTotalSettleSound();
      releaseAudio();
    };
    if (still) {
      wheels.forEach((m, i) => m?.snap(totals[i]!, tones[i]!));
      if (outcome === 'loss') {
        playShortTeamSound();
        hapticFail();
      } else {
        playH2HTotalLockSound(win);
        hapticHeavy();
      }
      return leave;
    }

    // The arena turns over: the court rolls down and away, this face rolls in behind it.
    ending.current = false;
    wheels.forEach((m) => m?.snap(0, null));
    const h = window.innerHeight;
    const steps = Array.from({ length: 55 }, (_, i) => i / 54);
    const timing: KeyframeAnimationOptions = { duration: ROLL_MS, easing: 'linear', fill: 'both' };
    const turns = [
      world.current?.animate(steps.map((u) => ({ transform: drumFace(ROLL_STEP - rollAngle(u), h) })), timing),
      court.current?.animate(steps.map((u) => ({ transform: drumFace(-rollAngle(u), h) })), timing),
      shade.current?.animate(steps.map((u) => ({ opacity: Math.min(0.88, Math.max(0, rollAngle(u) / ROLL_STEP) * 1.1) })), timing),
    ];
    playArenaRollSound();
    hapticMedium();
    later(() => hapticHeavy(), ROLL_MS * ROLL_LOCK);
    later(() => {
      setRolling(false);
      turns[0]?.cancel();
    }, ROLL_MS);

    const sum: [number, number] = [0, 0];
    ORDER.forEach((pos, index) => {
      const last = index === ORDER.length - 1;
      const before = sum[0] - sum[1];
      sum[0] += myBy.get(pos)?.value ?? 0;
      sum[1] += oppBy.get(pos)?.value ?? 0;
      const to = [sum[0], sum[1]] as const;
      const tense = last && (margin <= CLOSE_MARGIN || Math.sign(before) !== Math.sign(to[0] - to[1]));
      const at = FIRST_CARD_MS + index * STEP_GAP_MS + (tense ? SUSPENSE_MS : 0);
      if (tense) {
        later(() => {
          setHeld(true);
          stopHold.current = playEvalHoldSound();
        }, at - SUSPENSE_MS);
      }
      later(() => {
        stopHold.current?.();
        stopHold.current = null;
        setHeld(false);
        setLanded(index + 1);
        if (last) playFinalCountSound();
        else playCardSeatSound(index);
      }, at);
      later(() => {
        if (last) hapticMedium();
        else hapticLight();
        let left = 2;
        ([0, 1] as const).forEach((i) => {
          knock(i, last ? 1.6 : 1);
          machines[i].current?.count(
            Math.min(to[i], BRINK),
            last,
            last
              ? () => {
                  left -= 1;
                  if (left === 0) land(true);
                }
              : undefined,
          );
        });
      }, at + CARD_SEAT_MS);
    });
    return () => {
      turns.forEach((turn) => turn?.cancel());
      leave();
    };
    // The reveal runs once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Tap during the count: straight to the finished totals. The result still gets its moment. */
  const skip = () => {
    if (rolling || ending.current || verdict) return;
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current.length = 0;
    stopHold.current?.();
    stopHold.current = null;
    stopClassicRevealSounds();
    setHeld(false);
    setLanded(ORDER.length);
    machines.forEach((m, i) => m.current?.snap(Math.min(totals[i]!, BRINK), null));
    land(false);
  };

  useEffect(() => {
    if (!done) return undefined;
    const id = window.setTimeout(() => setLive(true), 350);
    return () => window.clearTimeout(id);
  }, [done]);

  useGSAP(
    () => {
      if (!done || reduce) return;
      gsap.fromTo(
        '.vx-end > *',
        { y: 20, autoAlpha: 0 },
        { y: 0, autoAlpha: 1, duration: 0.42, stagger: 0.08, ease: 'power3.out' },
      );
    },
    { scope: root, dependencies: [done] },
  );
  // The server's payout, once both it and the rewards are up. Only then does the balance move.
  const paid = useRef(false);
  useEffect(() => {
    if (!done || payoutCoins == null || paid.current) return undefined;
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
            target: to,
            count: 12,
            sprite: 'coin',
            size: 26,
            duration: 0.62,
            stagger: 0.05,
            arc: 60,
            spread: 22,
          });
        }
      }, 600),
      window.setTimeout(() => {
        setCoinsHeld(null);
        hapticSuccess();
      }, 1150),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [done, payoutCoins, reduce]);

  useEffect(() => {
    if (done && payoutNote) setCoinsHeld(null);
  }, [done, payoutNote]);

  const title =
    forfeit === 'opponent'
      ? `${opponent.name} forfeited`
      : forfeit === 'me'
        ? 'You forfeited'
        : outcome === 'tie'
          ? 'Dead heat'
          : `${win ? 'Victory' : 'Defeat'} by ${margin >= 1_000_000 ? millions(margin) : formatDollars(margin)}`;
  const showXp = Boolean(xpGain && xpKey && xpGain.gained > 0);
  const isPublic = payoutCoins !== undefined;

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={root}
      className={`vx vx-ev cr--ec is-${outcome}${roomy ? ' is-roomy' : ''}${rolling ? ' is-rolling' : ''}${reduce ? ' is-still' : ''}${
        held ? ' is-held' : ''
      }${brink ? ' is-brink' : ''}${verdict ? ` is-final${win ? ' is-billion is-slam' : outcome === 'loss' ? ' is-short' : ''}` : ''}${
        win && beat > 0 ? ' is-beat-1' : ''
      }${win && beat > 1 ? ' is-beat-2' : ''}${win && beat > 2 ? ' is-beat-3' : ''}${live ? ' is-live' : ''}`}
      aria-label="Match results"
      onPointerDown={skip}
    >
      {rolling ? (
        <div ref={court} className="vx-ev__court" aria-hidden>
          <span ref={shade} className="ec-court-shade" />
        </div>
      ) : null}
      <div className="cr__world" ref={world}>
        <div className="vx-ev__bg" aria-hidden>
          {win ? (
            <>
              <span className="ec-lit ec-lit--l" />
              <span className="ec-lit ec-lit--r" />
            </>
          ) : null}
        </div>
        {!reduce ? <HomeRisingBubbles /> : null}
        <span className="ec-dark" aria-hidden />
        {party ? (
          <BillionFx machine={() => bodies[0].current?.getBoundingClientRect() ?? null} onDone={() => setParty(false)} />
        ) : null}

        <div className="vx-ev__col">
          <header className="vx-ev__top">
            <CoinBalance hold={coinsHeld} />
          </header>

          {([me, opponent] as const).map((side, i) => (
            <div
              key={i}
              className={`ec-machine is-${i === 0 ? 'me' : 'opp'}`}
              role="img"
              aria-label={`${side.name} ${verdict ? formatDollars(totals[i]!) : 'counting'}`}
            >
              <div className="ec-machine__body" ref={bodies[i]}>
                <ValueMachine ref={machines[i]} onProgress={progress(i as 0 | 1)} />
                <div className="vx-ev__strip" aria-hidden>
                  <span className="vx-ev__who">
                    <span className="vx-ev__mark">
                      <ProfileEmblem icon={i === 0 ? progression.icon : side.userId ? iconOfUser(side.userId) : null} />
                    </span>
                    <span className="vx-ev__name">
                      <FitText text={side.name} />
                    </span>
                  </span>
                  {side.isAI ? <em className="vx-cpu">CPU</em> : null}
                  <span className="ec-goal__track">
                    <span className="ec-goal__fill" ref={bars[i]} />
                  </span>
                  <b ref={leads[i]} />
                </div>
                {i === 0 && win && !reduce ? (
                  <>
                    <span className="ec-machine__hot" />
                    <span className="ec-burst" />
                    <span className="ec-burst ec-burst--late" />
                  </>
                ) : null}
              </div>
            </div>
          ))}

          <div className="vx-ev__call" role="status">
            {verdict ? <p className={`ec-verdict${!billionWin || beat > 2 ? ' is-in' : ''}`}>{title}</p> : null}
          </div>

          <ol className="vx-ev__rows" aria-label="Lineups compared">
            {ORDER.map((pos, i) => {
              const a = myBy.get(pos);
              const b = oppBy.get(pos);
              const on = i < landed;
              const edge = (a?.value ?? 0) > (b?.value ?? 0) ? 'me' : (b?.value ?? 0) > (a?.value ?? 0) ? 'opp' : 'even';
              return (
                <li key={pos} className={on ? `is-on is-${edge}` : ''} style={{ '--i': i } as CSSProperties}>
                  <Seat pick={a} side="me" on={on} />
                  <b className="vx-ev__pos">{pos}</b>
                  <Seat pick={b} side="opp" on={on} />
                </li>
              );
            })}
          </ol>

          {done ? (
            <div className="vx-end" onPointerDown={(e) => e.stopPropagation()}>
              <div className="vx-ev__won">
                {payoutNote ? (
                  <p className="vx-pay is-note">{payoutNote}</p>
                ) : isPublic ? (
                  payoutCoins == null || payoutPending ? (
                    <p className="vx-pay is-note">Confirming result</p>
                  ) : (
                    <p className={`vx-pay${payoutCoins > 0 ? ' is-paid' : ' is-lost'}`}>
                      <RunCoinIcon size={payoutCoins > 0 ? 34 : 22} glint={payoutCoins > 0} />
                      <b>{payoutCoins > 0 ? `+${payoutCoins.toLocaleString('en-US')}` : `−${entryFee.toLocaleString('en-US')}`}</b>
                      {outcome === 'tie' ? <small>Entry returned</small> : null}
                    </p>
                  )
                ) : null}
                {bankGain > 0 || bankRewardLine ? (
                  <p
                    className="vx-ev__won-bank"
                    ref={(el) => {
                      bankSource.current = el;
                    }}
                  >
                    {payoutBank != null && payoutBank > 0
                      ? `+${payoutBank >= 1_000_000 ? millions(payoutBank) : formatCash(payoutBank)} over $1 billion`
                      : bankRewardLine}
                  </p>
                ) : null}
              </div>
              {bankGain > 0 ? (
                <div className="vx-bank">
                  <BankDeposit
                    amount={bankGain}
                    confirmed={payoutBank != null ? payoutBank > 0 : bankRewardAwarded}
                    balanceBefore={bankBefore}
                    sourceRef={bankSource}
                    play
                    reduceMotion={reduce}
                  />
                </div>
              ) : null}
              {showXp ? (
                <RunXpLine gain={xpGain!} playKey={xpKey!} active={done} />
              ) : xpAwarded > 0 ? (
                <p className="vx-pay is-note">+{xpAwarded.toLocaleString('en-US')} XP</p>
              ) : null}
              <div className="vx-end__go">{actions}</div>
              {footnote ? <p className="vx-end__foot">{footnote}</p> : null}
            </div>
          ) : null}
        </div>
      </div>
      <FxCanvas ref={fx} />
    </div>,
    document.body,
  );
}

/** One side of a matchup: Classic's empty slot, then the player's card turning into it. */
function Seat({ pick, side, on }: { pick?: Pick; side: 'me' | 'opp'; on: boolean }) {
  return (
    <div className={`ec-seat is-${side}${on ? ' is-in' : ''}`} aria-hidden={!on || undefined}>
      <span className="ec-seat__well">{on && !pick ? <em>Open seat</em> : null}</span>
      {pick ? (
        <>
          <div className="vx-ev__card" style={votingCardTeamStyle(pick.selection.teamId) as CSSProperties} aria-label={pick.selection.name}>
            <span className="vx-ev__player">
              <FitText text={shortName(pick.selection.name)} />
            </span>
            <b>{millions(pick.value)}</b>
          </div>
          <span className="ec-seat__hit" aria-hidden />
        </>
      ) : null}
    </div>
  );
}