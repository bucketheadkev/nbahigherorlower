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
  holdGameAudioAlive,
  playEvalBillionSound,
  playEvalBrinkSound,
  playEvalClimbSound,
  playEvalHoldSound,
  playEvalPickSound,
  playEvalShortSound,
  playFinalTotalSettleSound,
  stopEvaluationOutcomeSounds,
  stopEvaluationRevealSounds,
  stopFinalTotalSettleSound,
  warmResultsRevealSounds,
} from '@/lib/tradeup/gameAudio';
import { hapticFail, hapticHeavy, hapticLight, hapticSuccess, hapticTap, warmFailHaptics } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { cancelFrame, easeOutCubic, scheduleFrame } from '@/lib/tradeup/perf/rafClock';
import { shareClassicLineup } from '@/lib/tradeup/shareClassicLineup';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { contrastOnPrimary, getTeamColors, teamPrimaryShades } from '@/lib/tradeup/teamColors';
import type { Position } from '@/lib/tradeup/types';
import { calculateClassicRunRewards, XP_PRO_MULTIPLIER } from '@/lib/tradeup/xp/config';
import { getXpCoins } from '@/lib/tradeup/xp';
import type { XpGain } from '@/lib/tradeup/xp/gain';
import { HomeRisingBubbles } from '../home/HomeRisingBubbles';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { CoinBalance } from '../xp/CoinBalance';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { coinFlightSeen, markCoinFlightSeen } from './ClassicRunRewards';
import { RunXpLine } from './evaluation/RunXpLine';
import { WinCelebration } from './WinCelebration';

type SeatedPlayer = ValuedPlayer & { seatedSlot?: Position };

/*
 * Timeline (ms from mount; the camera has already tilted up off the court). The rig lights up,
 * then the rows light up PG → C, each adding its value to the total. The fifth only waits a
 * beat when the four-player total is exactly $790M.
 */
const T_TOTAL_IN = 380;
const ROW_GAP_MS = 430;
const T_ROW_FIRST = 540;
/** Even cadence for all five when there is no $790M suspense beat. */
const T_ROWS_EVEN = [0, 1, 2, 3, 4].map((i) => T_ROW_FIRST + i * ROW_GAP_MS);
/** Suspense cadence: same first four, then a held beat before C. */
const T_ROWS_SUSPENSE = [540, 970, 1400, 1830, 2850];
const STEP_COUNT_MS = 400;
const LAST_COUNT_MS = 1050;
const T_ACTIONS_AFTER_FINAL = 320;
/** Light streaks thrown off the total when the team clears $1B. */
const WIN_SPARK_ANGLES = [0, 26, 52, 78, 104, 130, 156, 180, 206, 232, 258, 284, 310, 336];
/** Only this four-player total unlocks the fifth-row hesitation. */
const FIFTH_SUSPENSE_AT = 790_000_000;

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
 * Classic results, in the upper bowl over the court: the rig lights up, the five rows light up in their
 * final places PG → C while the team total counts up, and the screen settles on the approved
 * layout (design/classic-results-reference.png). Tap anywhere during the reveal to finish it.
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
  const rowTimes = holdFifth ? T_ROWS_SUSPENSE : T_ROWS_EVEN;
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

  const [shown, setShown] = useState(0);
  const [display, setDisplay] = useState(0);
  const [totalIn, setTotalIn] = useState(false);
  const [final, setFinal] = useState(false);
  const [done, setDone] = useState(false);
  const [skipped, setSkipped] = useState(false);
  /** The held beat before the fifth player. */
  const [suspense, setSuspense] = useState(false);
  /** Crossing $1B: money, confetti and a short shake. */
  const [party, setParty] = useState(false);
  const [shaking, setShaking] = useState(false);
  /** Buttons take taps a beat after they appear, so the tap that skips can't also press one. */
  const [live, setLive] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  /** Failed runs hold the pre-award balance until the coins fly into the pill. */
  const [coinsHeld, setCoinsHeld] = useState<number | null>(null);
  const [coinsLeaving, setCoinsLeaving] = useState(false);
  const [coinsGone, setCoinsGone] = useState(false);
  const coinFlight = useRef(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const fx = useRef<FxHandle>(null);
  const timers = useRef<number[]>([]);
  const raf = useRef(0);
  const displayRef = useRef(0);
  const finishedRef = useRef(false);
  const stopRiser = useRef<(() => void) | null>(null);
  const stopClimb = useRef<(() => void) | null>(null);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  const countTo = useCallback((to: number, ms: number, onDone?: () => void) => {
    cancelFrame(raf.current);
    const from = displayRef.current;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const v = Math.round(from + (to - from) * easeOutCubic(t));
      displayRef.current = v;
      setDisplay(v);
      if (t < 1) raf.current = scheduleFrame(step);
      else onDone?.();
    };
    raf.current = scheduleFrame(step);
  }, []);

  /** The total is final: sound, haptics and the run callbacks, exactly once. */
  const settle = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    displayRef.current = teamValue;
    setDisplay(teamValue);
    setFinal(true);
    stopClimb.current?.();
    stopClimb.current = null;
    if (isBillion) {
      playEvalBillionSound();
      hapticHeavy();
      later(() => hapticSuccess(), 380);
      setParty(true);
      if (!reduceMotion) {
        setShaking(true);
        later(() => setShaking(false), 420);
      }
    } else {
      playEvalShortSound();
      // Multi-pulse rejection after the five-player reveal (heavy · error · heavy · medium).
      hapticFail();
    }
    onTotalSettled({ teamValue });
    onComplete({ teamValue });
  }, [isBillion, later, onComplete, onTotalSettled, reduceMotion, teamValue]);

  // Keep hub XP / earnings from covering Build Another while results are up.
  useEffect(() => holdInterruptions(), []);

  // Hold before the run award lands. Under $1B the coins fly in here. A $1B run keeps the
  // hold, because those coins fly in on the earnings screen instead.
  useLayoutEffect(() => {
    setCoinsHeld(getXpCoins());
  }, []);

  useEffect(() => {
    warmResultsRevealSounds();
    warmFailHaptics();
    const releaseAudio = holdGameAudioAlive();
    if (reduceMotion) {
      setTotalIn(true);
      setShown(rows.length);
      settle();
      setDone(true);
      return () => releaseAudio();
    }
    later(() => setTotalIn(true), T_TOTAL_IN);
    let running = 0;
    const times = rowTimes;
    const suspenseAt =
      holdFifth && rows.length >= 5
        ? (times[3] ?? T_ROW_FIRST + 3 * ROW_GAP_MS) + STEP_COUNT_MS + 40
        : null;
    rows.forEach((row, index) => {
      later(() => {
        setShown(index + 1);
        playEvalPickSound(index);
        hapticLight();
        running += row.value;
        const last = index === rows.length - 1;
        if (last) {
          stopClimb.current = playEvalClimbSound();
          if (running >= BILLION_GOAL) later(() => playEvalBrinkSound(), Math.max(0, LAST_COUNT_MS - 280));
        }
        countTo(running, last ? LAST_COUNT_MS : STEP_COUNT_MS, last ? settle : undefined);
        if (holdFifth && suspenseAt != null && index === rows.length - 2) {
          const fifthAt = times[rows.length - 1] ?? suspenseAt;
          later(() => {
            setSuspense(true);
            stopRiser.current = playEvalHoldSound();
          }, Math.max(0, suspenseAt - (times[index] ?? 0)));
        }
        if (last) {
          stopRiser.current?.();
          stopRiser.current = null;
          setSuspense(false);
          later(() => setDone(true), LAST_COUNT_MS + T_ACTIONS_AFTER_FINAL);
        }
      }, times[index] ?? times[times.length - 1]!);
    });
    const pending = timers.current;
    return () => {
      pending.forEach((id) => window.clearTimeout(id));
      cancelFrame(raf.current);
      stopRiser.current?.();
      stopClimb.current?.();
      stopEvaluationRevealSounds();
      stopEvaluationOutcomeSounds();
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
  const goalPct = Math.min(100, (display / BILLION_GOAL) * 100);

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
      playFinalTotalSettleSound();
      hapticSuccess();
    }, 1450);
    return () => {
      window.clearTimeout(fly);
      window.clearTimeout(land);
      coinFlight.current = false;
    };
  }, [coinAdd, done, isBillion, reduceMotion, xpKey]);
  const goalPctLabel = display >= BILLION_GOAL ? '100%' : `${(Math.floor(goalPct * 10) / 10).toFixed(1)}%`;

  /** Tap anywhere during the reveal: straight to the finished screen. */
  const skip = useCallback(() => {
    if (done) return;
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    cancelFrame(raf.current);
    stopRiser.current?.();
    stopRiser.current = null;
    stopClimb.current?.();
    stopClimb.current = null;
    stopEvaluationRevealSounds();
    setSkipped(true);
    setSuspense(false);
    setTotalIn(true);
    setShown(rows.length);
    settle();
    setDone(true);
  }, [done, rows.length, settle]);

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
      className={`cr cr--v7${skipped || reduceMotion ? ' is-skipped' : ''}${suspense ? ' is-suspense' : ''}${final ? ' is-final' : ''}${
        final && isBillion ? ' is-billion' : ''
      }${display >= BILLION_GOAL ? ' is-crossed' : ''}${done ? ' is-done' : ''}${live ? ' is-live' : ''}${shaking ? ' is-shaking' : ''} is-run-rewards${
        showBonusTrivia ? ' is-trivia-rewards' : ''
      }`}
      onPointerDown={done ? undefined : skip}
      aria-label="Run results"
    >
      <div className="cr__world">
        <div className="cr__bg" aria-hidden />
        {!reduceMotion ? <HomeRisingBubbles /> : null}
        {/* Between the arena and the content: the money pours behind the total and the names. */}
        {party ? <WinCelebration reduceMotion={reduceMotion} onDone={() => setParty(false)} /> : null}
        <div className="cr__stage">
          <CoinBalance className="coin-bal--results" hold={coinsHeld} />
          {onExit && done ? (
            <button
              type="button"
              className="cr__home"
              aria-label="Back to home"
              onClick={(e) => {
                e.stopPropagation();
                hapticTap();
                onExit();
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M15.2 4.8 8 12l7.2 7.2" />
              </svg>
              <span>Home</span>
            </button>
          ) : null}
          {final && isBillion ? (
            <div className="cr-win" aria-hidden>
              <span className="cr-win__bloom" />
              <span className="cr-win__rays" />
              <span className="cr-win__ring" />
              <span className="cr-win__ring cr-win__ring--late" />
              <span className="cr-win__ring cr-win__ring--last" />
              <span className="cr-win__sparks">
                {WIN_SPARK_ANGLES.map((deg, i) => (
                  <i key={deg} style={{ '--a': `${deg}deg`, '--sd': `${(i % 3) * 0.04}s` } as CSSProperties} />
                ))}
              </span>
            </div>
          ) : null}
          <p className="cr__title">1B RUN APP</p>
          <p className={`cr__eyebrow${totalIn ? ' is-in' : ''}`}>Final five</p>
          <p className={`cr__total${totalIn ? ' is-in' : ''}`} aria-live="polite">
            <span
              key={final ? 'final' : `n${shown}`}
              className={`cr__total-num${!final && shown > 0 ? ' is-tick' : ''}`}
              data-text={formatDollarsExact(display)}
            >
              {formatDollarsExact(display)}
            </span>
          </p>
          <div
            className={`cr__meter${totalIn ? ' is-in' : ''}`}
            style={{ '--fill': Math.min(1, display / BILLION_GOAL) } as CSSProperties}
            role="meter"
            aria-label="Progress to one billion"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(goalPct)}
            aria-valuetext={`${goalPctLabel} of the $1B goal`}
          >
            <span className="cr__meter-track">
              <span className="cr__meter-fill" />
              <span className="cr__meter-pct">{goalPctLabel}</span>
            </span>
            <span className="cr__meter-goal">$1B</span>
          </div>
          <p className={`cr__verdict${final ? ' is-in' : ''}`}>
            {isBillion ? 'Billion dollar team' : `${millions(BILLION_GOAL - teamValue)} to go`}
          </p>
          <ol className="cr__rows">
            {rows.map((row, index) => (
              <li
                key={row.pos}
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
                aria-hidden={index >= shown || undefined}
              >
                <span className="cr-row__sweep" aria-hidden />
                <span className="cr-row__pos">{row.pos}</span>
                <span className="cr-row__div" aria-hidden />
                <span className="cr-row__name">
                  <FitName text={row.name} />
                </span>
                <span className="cr-row__val">{millions(row.value)}</span>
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
                  <li className="cr-earn__item cr-earn__item--trivia">Bonus shot · up to +$50M</li>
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

              <div className="cr-end">
                <button
                  type="button"
                  className="cr-end__cta"
                  disabled={triviaWaiting}
                  onClick={() => {
                    if (triviaWaiting) return;
                    hapticTap();
                    onContinue();
                  }}
                >
                  <span>{triviaWaiting ? 'SAVING RUN…' : showBonusTrivia ? 'CONTINUE' : 'RUN IT BACK'}</span>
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
      <div className="cr__fx" aria-hidden>
        <span className="cr__bloom" />
        <span className="cr__spot" />
        <span className="cr__dark" />
        {final && isBillion && !skipped && !reduceMotion ? <span className="cr__winflash" /> : null}
      </div>
      {!reduceMotion ? (
        <span className="cr__shutter" aria-hidden>
          <i />
          <i />
        </span>
      ) : null}
      {!isBillion && !reduceMotion ? <FxCanvas ref={fx} /> : null}
    </div>,
    document.body,
  );
}
