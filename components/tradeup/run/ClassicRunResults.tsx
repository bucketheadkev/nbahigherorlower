'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import {
  BILLION_GOAL,
  formatDollarsExact,
  getDollarValue,
  type ValuedPlayer,
} from '@/lib/tradeup/billionDollar';
import {
  BRINK_MS,
  CARD_SEAT_MS,
  FIRST_CARD_MS,
  ROLL_LOCK,
  ROLL_MS,
  ROLL_STEP,
  rollAngle,
  ROLLOVER_MS,
  STEP_GAP_MS,
  SUSPENSE_MS,
  WIN_BEATS_MS,
} from '@/lib/tradeup/evalCurve';
import {
  holdGameAudioAlive,
  playArenaRollSound,
  playBillionTeamSound,
  playCardSeatSound,
  playEvalHoldSound,
  playFinalCountSound,
  playShortTeamSound,
  playUiBackSound,
  playUiConfirmSound,
  stopClassicOutcomeSounds,
  stopClassicRevealSounds,
  stopFinalTotalSettleSound,
  warmResultsRevealSounds,
} from '@/lib/tradeup/gameAudio';
import { hapticFail, hapticHeavy, hapticLight, hapticMedium, hapticSuccess, hapticTap, warmFailHaptics } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { shareClassicLineup } from '@/lib/tradeup/shareClassicLineup';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { contrastOnPrimary, getTeamColors, teamPrimaryShades } from '@/lib/tradeup/teamColors';
import type { Position } from '@/lib/tradeup/types';
import { calculateClassicRunRewards, XP_PRO_MULTIPLIER } from '@/lib/tradeup/xp/config';
import { getXpCoins } from '@/lib/tradeup/xp';
import type { XpGain } from '@/lib/tradeup/xp/gain';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { CoinBalance } from '../xp/CoinBalance';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { HomeRisingBubbles } from '../home/HomeRisingBubbles';
import { markCoinFlightSeen } from './ClassicRunRewards';
import { BillionFx } from './evaluation/BillionFx';
import { RunXpLine } from './evaluation/RunXpLine';
import { ValueMachine, type ValueMachineHandle } from './evaluation/ValueMachine';

type SeatedPlayer = ValuedPlayer & { seatedSlot?: Position };

/** Buttons rise this long after the total is final. */
const ACTIONS_AFTER_SHORT_MS = 620;
const ACTIONS_AFTER_SLAM_MS = 1750;
/** Only this four-player total unlocks the fifth-row hesitation. */
const FIFTH_SUSPENSE_AT = 790_000_000;

/** One face of the arena drum, `deg` away from the front. */
function drumFace(deg: number, h: number): string {
  const r = Math.round(h / 2 / Math.tan((ROLL_STEP * Math.PI) / 360));
  return `perspective(${Math.round(h * 1.9)}px) translate3d(0, 0, ${-r}px) rotateX(${deg.toFixed(3)}deg) translate3d(0, 0, ${r}px)`;
}

interface Props {
  roster: SeatedPlayer[];
  reduceMotion?: boolean;
  /** The total has finished counting (achievements, run record). */
  onTotalSettled: (payload: { teamValue: number }) => void;
  /** The run is complete (verification, personal best, outcome). */
  onComplete: (payload: { teamValue: number }) => void;
  /** Leave evaluation → Trivia ($1B+) or Run Rewards (never auto-navigates). */
  onContinue: () => void;
  /** Leave results and return home. */
  onExit?: () => void;
  /** True when bonus trivia is available for this finish ($1B or more). */
  bonusTriviaUnlocked?: boolean;
  /** CONTINUE waiting on verified submit before trivia can open. */
  triviaWaiting?: boolean;
  /** XP this run earned — the meter fills once the valuation lands. */
  xpGain?: XpGain | null;
  xpKey?: string | null;
  /** Coins this run credited (shown with the XP). */
  coins?: number | null;
  /** Balance before this run's coins, so the pill can count up as they land. */
  coinsBefore?: number | null;
  /** Value over $1B that rolls into the Bank. */
  bankRollover?: number;
}

interface Row {
  pos: Position;
  name: string;
  value: number;
  primary: string;
  hi: string;
  lo: string;
  accent: string;
  glow: string;
  ink: string;
}

function hexToHsl(hex: string): [number, number, number] {
  const raw = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hsl(h: number, s: number, l: number): string {
  return `hsl(${Math.round(h * 3600) / 10} ${Math.round(Math.min(1, s) * 1000) / 10}% ${Math.round(Math.min(1, l) * 1000) / 10}%)`;
}

/** A brighter version of the team's alternate color for its glow; neutrals glow silver or white. */
function brightAccent(accent: string): string {
  const [h, s, l] = hexToHsl(accent);
  if (s < 0.12) return l < 0.5 ? '#cfd8e6' : '#ffffff';
  return hsl(h, Math.max(s, 0.78), Math.max(l, 0.64));
}

function millions(value: number): string {
  return `$${Math.round(value / 1_000_000).toLocaleString('en-US')}M`;
}

/** The full name on one line; the type shrinks (real font size, so it stays sharp) only if needed. */
function FitName({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const fit = () => {
      el.style.fontSize = '';
      const base = parseFloat(getComputedStyle(el).fontSize) || 16;
      const over = el.scrollWidth / Math.max(1, box.clientWidth);
      if (over > 1) el.style.fontSize = `${Math.floor((base / over) * 10) / 10}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [text]);
  return (
    <span ref={ref} className="cr-row__name-text">
      {text}
    </span>
  );
}

/**
 * Classic results. The arena turns over like one of the draft reels, five cards turn into their seats
 * PG → C, and the value machine counts them up. $1B rolls every wheel over and slams the 1 in.
 * Clock: lib/tradeup/evalCurve.ts. Look: app/eval-machine.css.
 */
export function ClassicRunResults({
  roster,
  reduceMotion = false,
  onTotalSettled,
  onComplete,
  onContinue,
  onExit,
  bonusTriviaUnlocked = false,
  triviaWaiting = false,
  xpGain = null,
  xpKey = null,
  coins = null,
  coinsBefore = null,
  bankRollover = 0,
}: Props) {
  const rows = useMemo<Row[]>(
    () =>
      LINEUP_POSITIONS.flatMap((pos) => {
        const player = roster.find((p) => p.seatedSlot === pos);
        if (!player) return [];
        const colors = getTeamColors(player.teamId);
        return [
          {
            pos,
            name: player.name.trim(),
            value: getDollarValue(player),
            primary: colors.primary,
            accent: colors.accent,
            glow: brightAccent(colors.accent),
            ink: contrastOnPrimary(colors.primary),
            ...teamPrimaryShades(colors.primary),
          },
        ];
      }),
    [roster],
  );
  const teamValue = useMemo(() => rows.reduce((sum, row) => sum + row.value, 0), [rows]);
  const isBillion = teamValue >= BILLION_GOAL;
  const fourPlayerTotal = useMemo(
    () => rows.slice(0, 4).reduce((sum, row) => sum + row.value, 0),
    [rows],
  );
  /** Fifth-row hesitation only when the first four land on exactly $790M. */
  const holdFifth = Math.round(fourPlayerTotal) === FIFTH_SUSPENSE_AT;
  /** UI unlock copy for any $1B+ finish; actual trivia still gated by rollover > 0. */
  const showBonusTrivia = bonusTriviaUnlocked || isBillion;
  /** Presentation only — shown when it matches what was actually credited. */
  const xpParts = useMemo(() => {
    if (!xpGain || xpGain.gained <= 0) return undefined;
    const b = [1, XP_PRO_MULTIPLIER]
      .map((m) => calculateClassicRunRewards(teamValue, m))
      .find((r) => r.total === xpGain.gained);
    if (!b) return undefined;
    return [
      { label: 'Run', xp: b.completed },
      ...(b.performance > 0 ? [{ label: 'Team value', xp: b.performance }] : []),
      ...(b.billion > 0 ? [{ label: '$1B', xp: b.billion }] : []),
      ...(b.pro > 0 ? [{ label: 'Pro ×2', xp: b.pro }] : []),
    ];
  }, [teamValue, xpGain]);
  const bankAdd = Math.max(0, Math.round(bankRollover));
  const coinAdd = coins != null && coins > 0 ? Math.round(coins) : 0;

  const [rolling, setRolling] = useState(!reduceMotion);
  const [shown, setShown] = useState(0);
  const [final, setFinal] = useState(false);
  const [done, setDone] = useState(false);
  /** The held beat before the fifth player. */
  const [suspense, setSuspense] = useState(false);
  /** Held on $999,999,999. */
  const [brink, setBrink] = useState(false);
  /** Hits of the $1B celebration that have landed after the slam. */
  const [beat, setBeat] = useState(0);
  const [party, setParty] = useState(false);
  /** Buttons take taps a beat after they appear, so the tap that skips can't also press one. */
  const [live, setLive] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  /** Failed runs hold the pre-award balance until the coins fly into the pill. */
  const [coinsHeld, setCoinsHeld] = useState<number | null>(null);
  const [coinsLeaving, setCoinsLeaving] = useState(false);
  const [coinsGone, setCoinsGone] = useState(false);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const coinFlight = useRef(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const fx = useRef<FxHandle>(null);
  const machine = useRef<ValueMachineHandle>(null);
  const world = useRef<HTMLDivElement | null>(null);
  const shade = useRef<HTMLSpanElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const goal = useRef<HTMLSpanElement | null>(null);
  const timers = useRef<number[]>([]);
  const finishedRef = useRef(false);
  /** The $1B sequence is running; it always plays through. */
  const winning = useRef(false);
  const stopHold = useRef<(() => void) | null>(null);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  const onProgress = useCallback((value: number) => {
    if (goal.current) goal.current.style.transform = `translate3d(${(Math.min(1, value / BILLION_GOAL) - 1) * 101}%, 0, 0)`;
  }, []);

  /** The machine takes the hit. */
  const knock = useCallback((force: number) => {
    body.current?.animate(
      [
        { transform: 'translate3d(0, 0, 0) rotateX(0deg)', easing: 'ease-out' },
        { transform: `translate3d(0, ${force * 3}px, 0) rotateX(${-force * 2.2}deg)`, offset: 0.14, easing: 'ease-in-out' },
        { transform: `translate3d(0, ${-force}px, 0) rotateX(${force * 0.8}deg)`, offset: 0.46, easing: 'ease-in-out' },
        { transform: 'translate3d(0, 0, 0) rotateX(0deg)' },
      ],
      { duration: 180 + force * 70 },
    );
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

  /** The total is final: the run callbacks, exactly once. */
  const settle = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setFinal(true);
    onTotalSettled({ teamValue });
    onComplete({ teamValue });
  }, [onComplete, onTotalSettled, teamValue]);

  /** Under $1B: the wheels lock, the plates come forward, the house goes down. */
  const landShort = useCallback(() => {
    machine.current?.plates('short');
    playShortTeamSound();
    hapticFail();
    knock(3);
    settle();
  }, [knock, settle]);

  /** $999,999,999, rollover, slam, and the building on the four hits. */
  const landBillion = useCallback(
    (hold: boolean) => {
      if (winning.current) return;
      winning.current = true;
      setBrink(true);
      playBillionTeamSound(hold ? 0 : BRINK_MS);
      const slam = () => {
        setBrink(false);
        machine.current?.plates('win');
        hapticHeavy();
        knock(6);
        punch(0.07, 520);
        setParty(true);
        settle();
        later(() => {
          setBeat(1);
          hapticHeavy();
          punch(0.016, 240);
        }, WIN_BEATS_MS[1]);
        later(() => {
          setBeat(2);
          hapticHeavy();
          punch(0.016, 240);
        }, WIN_BEATS_MS[2]);
        later(() => {
          setBeat(3);
          hapticSuccess();
          knock(3);
          punch(0.045, 560);
        }, WIN_BEATS_MS[3]);
        later(() => setDone(true), ACTIONS_AFTER_SLAM_MS);
      };
      const roll = () => machine.current?.rollover(teamValue, slam);
      if (hold) machine.current?.brink(roll);
      else roll();
    },
    [knock, later, punch, settle, teamValue],
  );

  // Keep hub XP / earnings from covering Build Another while results are up.
  useEffect(() => holdInterruptions(), []);

  // Hold the balance from before this run. Under $1B the coins fly in here. A $1B run keeps
  // the hold, because those coins fly in on the earnings screen instead.
  useLayoutEffect(() => {
    setCoinsHeld(coinsBefore ?? getXpCoins());
  }, [coinsBefore]);

  useEffect(() => {
    warmResultsRevealSounds();
    warmFailHaptics();
    const releaseAudio = holdGameAudioAlive();
    if (reduceMotion) {
      setShown(rows.length);
      machine.current?.snap(teamValue, isBillion ? 'win' : 'short');
      if (isBillion) {
        playBillionTeamSound(BRINK_MS + ROLLOVER_MS);
        hapticHeavy();
        setBeat(3);
      } else {
        playShortTeamSound();
        hapticFail();
      }
      settle();
      setDone(true);
      return () => releaseAudio();
    }

    // The arena turns over: the court rolls down and away, this face rolls in behind it.
    machine.current?.snap(0, null);
    const h = window.innerHeight;
    const steps = Array.from({ length: 55 }, (_, i) => i / 54);
    const timing: KeyframeAnimationOptions = { duration: ROLL_MS, easing: 'linear', fill: 'both' };
    const court = document.querySelector('.billion-shell--arena');
    const turns = [
      court?.animate(steps.map((u) => ({ transform: drumFace(-rollAngle(u), h) })), timing),
      world.current?.animate(steps.map((u) => ({ transform: drumFace(ROLL_STEP - rollAngle(u), h) })), timing),
      shade.current?.animate(steps.map((u) => ({ opacity: Math.min(0.88, Math.max(0, rollAngle(u) / ROLL_STEP) * 1.1) })), timing),
    ];
    playArenaRollSound();
    hapticMedium();
    later(() => hapticHeavy(), ROLL_MS * ROLL_LOCK);
    later(() => {
      setRolling(false);
      turns[1]?.cancel();
    }, ROLL_MS);

    let running = 0;
    rows.forEach((row, index) => {
      const last = index === rows.length - 1;
      const held = last && holdFifth;
      const at = FIRST_CARD_MS + index * STEP_GAP_MS + (held ? SUSPENSE_MS : 0);
      running += row.value;
      const total = running;
      if (held) {
        later(() => {
          setSuspense(true);
          stopHold.current = playEvalHoldSound();
        }, at - SUSPENSE_MS);
      }
      later(() => {
        stopHold.current?.();
        stopHold.current = null;
        setSuspense(false);
        setShown(index + 1);
        if (last) playFinalCountSound();
        else playCardSeatSound(index);
      }, at);
      later(() => {
        if (last) hapticMedium();
        else hapticLight();
        knock(last ? 1.6 : 1);
        machine.current?.count(
          total,
          last,
          last
            ? () => {
                if (isBillion) landBillion(true);
                else {
                  landShort();
                  later(() => setDone(true), ACTIONS_AFTER_SHORT_MS);
                }
              }
            : undefined,
        );
      }, at + CARD_SEAT_MS);
    });
    const pending = timers.current;
    const wheels = machine.current;
    return () => {
      pending.forEach((id) => window.clearTimeout(id));
      turns.forEach((turn) => turn?.cancel());
      wheels?.stop();
      stopHold.current?.();
      stopClassicRevealSounds();
      stopClassicOutcomeSounds();
      stopFinalTotalSettleSound();
      releaseAudio();
    };
    // The reveal runs once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setLive(true), 350);
    return () => window.clearTimeout(id);
  }, [done]);

  const showCoins = coinAdd > 0 && !coinsGone;

  // Failed run: the same coin stream 1v1 results use, from the earnings chip into the top-right pill.
  useEffect(() => {
    if (!done || isBillion || coinFlight.current) return undefined;
    if (coinAdd <= 0) {
      setCoinsHeld(null);
      return undefined;
    }
    coinFlight.current = true;
    if (reduceMotion) {
      markCoinFlightSeen(xpKey);
      setCoinsGone(true);
      setCoinsHeld(null);
      return undefined;
    }
    const fly = window.setTimeout(() => {
      setCoinsLeaving(true);
      const from = rootRef.current?.querySelector('.cr-earn__item--coins .gcoin, .cr-earn__item--coins');
      const to = rootRef.current?.querySelector('.coin-bal');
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
    }, 900);
    const land = window.setTimeout(() => {
      markCoinFlightSeen(xpKey);
      setCoinsGone(true);
      setCoinsHeld(null);
      hapticSuccess();
    }, 1450);
    return () => {
      window.clearTimeout(fly);
      window.clearTimeout(land);
      coinFlight.current = false;
    };
  }, [coinAdd, done, isBillion, reduceMotion, xpKey]);

  /** Tap during the count: straight to the finished total. A $1B team still gets its moment. */
  const skip = useCallback(() => {
    if (done || rolling || winning.current || finishedRef.current) return;
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current.length = 0;
    stopHold.current?.();
    stopHold.current = null;
    stopClassicRevealSounds();
    setSuspense(false);
    setShown(rows.length);
    machine.current?.snap(Math.min(teamValue, BILLION_GOAL - 1), null);
    if (isBillion) landBillion(false);
    else {
      landShort();
      later(() => setDone(true), 260);
    }
  }, [done, isBillion, landBillion, landShort, later, rolling, rows.length, teamValue]);

  const bonusShotPending = Boolean(showBonusTrivia && onExit && done);

  const dismissLeaveConfirm = useCallback(() => {
    playUiBackSound();
    setLeaveConfirm(false);
  }, []);

  const requestLeave = useCallback(() => {
    if (!onExit) return;
    if (bonusShotPending) {
      hapticTap();
      playUiBackSound();
      setLeaveConfirm(true);
      return;
    }
    hapticTap();
    onExit();
  }, [bonusShotPending, onExit]);

  const confirmTakeBonusShot = useCallback(() => {
    playUiConfirmSound();
    hapticTap();
    setLeaveConfirm(false);
    onContinue();
  }, [onContinue]);

  const confirmLeaveAnyway = useCallback(() => {
    playUiBackSound();
    hapticTap();
    setLeaveConfirm(false);
    onExit?.();
  }, [onExit]);

  useEffect(() => {
    if (!bonusShotPending) return undefined;
    const marker = { classicBonusLeaveGuard: true };
    window.history.pushState(marker, '');
    const onPop = () => {
      window.history.pushState(marker, '');
      setLeaveConfirm(true);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (window.history.state?.classicBonusLeaveGuard) {
        window.history.replaceState({}, '');
      }
    };
  }, [bonusShotPending]);

  useEffect(() => {
    if (!leaveConfirm) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      dismissLeaveConfirm();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [dismissLeaveConfirm, leaveConfirm]);

  const handleShare = useCallback(async () => {
    if (sharing) return;
    setSharing(true);
    setShareError(null);
    hapticTap();
    try {
      const result = await shareClassicLineup(roster, teamValue, rootRef.current);
      if (result.ok === false && !result.cancelled) setShareError(result.message);
    } finally {
      setSharing(false);
    }
  }, [roster, sharing, teamValue]);

  // On <body>: the game shell is a containing block that would size a fixed screen to nothing.
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={rootRef}
      className={`cr cr--v7 cr--ec is-run-rewards${rolling ? ' is-rolling' : ''}${reduceMotion ? ' is-still is-skipped' : ''}${suspense ? ' is-held' : ''}${
        brink ? ' is-brink' : ''
      }${final ? (isBillion ? ' is-final is-billion is-slam' : ' is-final is-short') : ''}${beat > 0 ? ' is-beat-1' : ''}${beat > 1 ? ' is-beat-2' : ''}${
        beat > 2 ? ' is-beat-3' : ''
      }${done ? ' is-done' : ''}${live ? ' is-live' : ''}${showBonusTrivia ? ' is-trivia-rewards' : ''}`}
      onPointerDown={done ? undefined : skip}
      aria-label="Run results"
    >
      {rolling ? <span ref={shade} className="ec-court-shade" aria-hidden /> : null}
      <div className="cr__world" ref={world}>
        <div className="cr__bg" aria-hidden>
          {isBillion ? (
            <>
              <span className="ec-lit ec-lit--l" />
              <span className="ec-lit ec-lit--r" />
            </>
          ) : null}
        </div>
        {!reduceMotion ? <HomeRisingBubbles /> : null}
        <span className="ec-dark" aria-hidden />
        {party ? <BillionFx machine={() => body.current?.getBoundingClientRect() ?? null} onDone={() => setParty(false)} /> : null}
        <div className="cr__stage">
          <CoinBalance className="coin-bal--results" hold={coinsHeld} />
          {onExit && done ? (
            <button
              type="button"
              className="cr__home"
              aria-label="Back to home"
              onClick={(e) => {
                e.stopPropagation();
                requestLeave();
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M15.2 4.8 8 12l7.2 7.2" />
              </svg>
              <span>Home</span>
            </button>
          ) : null}
          <p className="cr__title">1B RUN APP</p>
          <p className={`ec-verdict${final && (!isBillion || beat > 2) ? ' is-in' : ''}`} aria-hidden={!final || undefined}>
            {isBillion ? 'Billion dollar team' : `${millions(BILLION_GOAL - teamValue)} short`}
          </p>
          <div className="ec-machine" role="img" aria-label={final ? `Team value ${formatDollarsExact(teamValue)}` : 'Counting team value'}>
            <div className="ec-machine__body" ref={body}>
              <ValueMachine ref={machine} onProgress={onProgress} />
              <span className="ec-goal" aria-hidden>
                <span className="ec-goal__track">
                  <span className="ec-goal__fill" ref={goal} />
                </span>
                <b>$1B</b>
              </span>
              {isBillion && !reduceMotion ? (
                <>
                  <span className="ec-machine__hot" />
                  <span className="ec-burst" />
                  <span className="ec-burst ec-burst--late" />
                </>
              ) : null}
            </div>
          </div>
          <ol className="cr__rows">
            {rows.map((row, index) => (
              <li
                key={row.pos}
                className={`ec-seat${index < shown ? ' is-in' : ''}`}
                style={{ '--i': index } as CSSProperties}
                aria-hidden={index >= shown || undefined}
              >
                <span className="ec-seat__well" aria-hidden>
                  <b>{row.pos}</b>
                </span>
                <div
                  className={`cr-row${index < shown ? ' is-in' : ''}${index === rows.length - 1 ? ' is-last' : ''}`}
                  style={
                    {
                      '--p': row.primary,
                      '--p-hi': row.hi,
                      '--p-lo': row.lo,
                      '--a': row.accent,
                      '--a-glow': row.glow,
                      '--ink': row.ink,
                    } as CSSProperties
                  }
                >
                  <span className="cr-row__sweep" aria-hidden />
                  <span className="cr-row__pos">{row.pos}</span>
                  <span className="cr-row__div" aria-hidden />
                  <span className="cr-row__name">
                    <FitName text={row.name} />
                  </span>
                  <span className="cr-row__val">{millions(row.value)}</span>
                </div>
                <span className="ec-seat__hit" aria-hidden />
              </li>
            ))}
          </ol>
          <div className="cr__actions">
            <div className="cr-rewards">
              <ul className="cr-earn" aria-label="Run earnings">
                {showCoins ? (
                  <li className={`cr-earn__item cr-earn__item--coins${coinsLeaving ? ' is-leaving' : ''}`}>
                    <RunCoinIcon size={16} glint={false} />
                    +{coinAdd.toLocaleString('en-US')}
                  </li>
                ) : null}
                {bankAdd > 0 ? (
                  <li className="cr-earn__item cr-earn__item--bank">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="cr-earn__cash" src="/images/home-v2/money.png" alt="" width={18} height={14} draggable={false} />
                    +{bankAdd >= 1_000_000 ? millions(bankAdd) : formatDollarsExact(bankAdd)}
                  </li>
                ) : null}
                {showBonusTrivia ? (
                  <li className="cr-earn__item cr-earn__item--trivia">Bonus shot · up to +$10M</li>
                ) : null}
              </ul>
              {xpGain && xpKey && xpGain.gained > 0 ? (
                <RunXpLine
                  gain={xpGain}
                  playKey={xpKey}
                  active={done}
                  presentOnLevelUp={!isBillion}
                  sources={xpParts}
                />
              ) : null}

              {showBonusTrivia && done ? (
                <p className="cr-end__bonus-label">Earn up to $10M in Bonus Bank Money</p>
              ) : null}
              <div className="cr-end">
                <button
                  type="button"
                  className={`cr-end__cta${showBonusTrivia ? ' is-bonus' : ''}${
                    showBonusTrivia && done && !triviaWaiting && !reduceMotion ? ' is-bonus-pulse' : ''
                  }`}
                  disabled={triviaWaiting}
                  onClick={() => {
                    if (triviaWaiting) return;
                    hapticTap();
                    onContinue();
                  }}
                >
                  <span>{triviaWaiting ? 'SAVING RUN…' : showBonusTrivia ? 'TAKE BONUS SHOT' : 'RUN IT BACK'}</span>
                </button>
                <button type="button" className="cr-end__share" onClick={() => void handleShare()} disabled={sharing} aria-label="Share lineup">
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M12 14V2.8M7.6 7 12 2.6 16.4 7M8.6 9.8H6.2A2.2 2.2 0 0 0 4 12v7.3a2.2 2.2 0 0 0 2.2 2.2h11.6a2.2 2.2 0 0 0 2.2-2.2V12a2.2 2.2 0 0 0-2.2-2.2h-2.4" />
                  </svg>
                  <span>{sharing ? 'WAIT…' : 'SHARE'}</span>
                </button>
              </div>

              {shareError ? (
                <p className="cr__share-error" role="alert">
                  {shareError}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      {!isBillion && !reduceMotion ? <FxCanvas ref={fx} /> : null}
      {leaveConfirm ? (
        <div className="settings-name-modal cr-leave-bonus" role="dialog" aria-modal="true" aria-labelledby="cr-leave-bonus-title">
          <button
            type="button"
            className="settings-name-modal__scrim"
            aria-label="Dismiss"
            onClick={dismissLeaveConfirm}
          />
          <div className="settings-name-modal__card cr-leave-bonus__card">
            <h3 id="cr-leave-bonus-title" className="settings-name-modal__title">
              Are You Sure?
            </h3>
            <p className="settings-name-modal__copy">
              You&apos;ve earned a Half-Court Bonus Shot! Leaving now means missing your chance to earn up to $10M in Bank Money.
            </p>
            <div className="settings-name-modal__actions cr-leave-bonus__actions">
              <button type="button" className="settings-ctrl settings-name-modal__save cr-leave-bonus__take" onClick={confirmTakeBonusShot}>
                TAKE BONUS SHOT
              </button>
              <button type="button" className="settings-ctrl settings-name-modal__cancel" onClick={confirmLeaveAnyway}>
                Leave Anyway
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
