'use client';

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  eraShortLabel,
  listValidSpinPairs,
  type DecadeEra,
  type SpinPair,
} from '@/lib/tradeup/billionDollar';
import { DECADE_ERAS } from '@/lib/tradeup/decadeRosters';
import { hapticHeavy, hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { FIRST_REEL_MS } from '@/lib/tradeup/spinCurve';
import {
  WHEEL_SPIN_DURATION_MS,
  playReelFinalLockSound,
  playReelLockSound,
  playSpinPressSound,
  startWheelSpinSound,
  stopWheelSpinSound,
} from '@/lib/tradeup/gameAudio';
import type { TeamInfo } from '@/lib/tradeup/types';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { publishSpinHandoff, type SpinBoxSnapshot } from '@/lib/tradeup/spinHandoff';
import {
  erasForTeam,
  pickRerollPair,
  uniqueTeams,
  type TicketRerollKind,
} from '@/lib/tradeup/rerollPair';
import { BarrelReel, REEL_NUDGE_CHANCE } from './BarrelReel';
import { canRetargetDrum, drumFaces, DrumReel } from './DrumReel';
import { buildSpinStrip, type SpinStripItem } from './SpinReel';
import { useLocale } from '@/hooks/useLocale';
import { CoinBalance } from './xp/CoinBalance';

export type { TicketRerollKind };
export { uniqueTeams, erasForTeam, pickRerollPair, resolveRerollPair } from '@/lib/tradeup/rerollPair';

type BoardMode = 'idle' | 'spinning' | 'landed';

interface BallionTicketMachineProps {
  locked: SpinPair | null;
  printing: boolean;
  canRerollTeam: boolean;
  canRerollEra: boolean;
  reduceMotion?: boolean;
  selectedPlayerName?: string | null;
  autoReroll?: TicketRerollKind | null;
  rerollFrom?: SpinPair | null;
  /** Pre-validated destination pair from the engine (charged only after this was chosen). */
  rerollTarget?: SpinPair | null;
  /** Held axis during a one-sided reroll (engine keeps the other value). */
  holdTeam?: TeamInfo | null;
  holdEra?: DecadeEra | null;
  /** Classic mode: show GOAL: $1,000,000,000 above TEAM/ERA. */
  showGoal?: boolean;
  /** Optional custom goal copy (e.g. 1v1). Overrides $1B amount/tagline when set. */
  goalCopy?: string | null;
  /** Lineup complete / analyzing — ROLL must not fire. */
  rollLocked?: boolean;
  /** Server-decided spin (Franchise drafts). Null result = roll failed; the board stays idle. */
  resolveRoll?: () => Promise<SpinPair | null>;
  /** Classic: a missing server board must not land the local reels. */
  requireResolvedRoll?: boolean;
  onRollFailed?: () => void;
  onAutoRerollConsumed?: () => void;
  onPrint: () => void;
  onResult: (pair: SpinPair) => void;
  onReroll: (kind: TicketRerollKind) => void;
  /** `arena`: Classic's Jumbotron (two full-panel displays) and the court's SPIN button. */
  variant?: 'board' | 'arena';
  /** Show the player's coin balance on the crest above Team and Era. */
  showCoins?: boolean;
  /** Arena scoreboard: seats filled so far (0–5). */
  picks?: number;
  /** Arena scoreboard in 1V1: the opponent's seats filled and display name. */
  opponentPicks?: number | null;
  opponentName?: string | null;
  /** Arena scoreboard ribbon: the placement instruction while the player sheet is up. */
  hint?: string | null;
  /** Timed 1V1 turns: each new value spins for the player when their clock runs out. */
  autoRollToken?: number;
}

const TEAM_ITEM_H = 78;
/** Same tile count so both reels travel the same distance at the same speed. */
export const TEAM_STRIP_LEN = 42;
export const ERA_STRIP_LEN = TEAM_STRIP_LEN;
/** Cards kept after the winner so the stopped reel still shows neighbors. */
const REEL_TAIL = 2;

/**
 * Era reel walks 1960s → 2020s and wraps. The landing card is `winner`.
 * Extra cards after it continue the same cycle so a peek never jumps decades.
 */
export function buildChronologicalEraStrip(
  winner: DecadeEra,
  length: number,
  tail = 0,
): SpinStripItem[] {
  const order = DECADE_ERAS;
  const winAt = Math.max(0, order.indexOf(winner));
  const body = Math.max(2, length);
  const total = body + Math.max(0, tail);
  const labels: string[] = [];
  for (let i = 0; i < total; i += 1) {
    const delta = i - (body - 1);
    const idx = (winAt + delta + order.length * 64) % order.length;
    labels.push(eraShortLabel(order[idx]!));
  }
  return labels.map((label) => ({ label }));
}

function appendReelTail(items: SpinStripItem[], choices: SpinStripItem[]): SpinStripItem[] {
  if (items.length === 0 || choices.length === 0) return items;
  const winner = items[items.length - 1]!;
  const others = choices.filter((item) => item.label !== winner.label);
  const source = others.length > 0 ? others : choices;
  const tail: SpinStripItem[] = [];
  let previous = winner.label;
  let guard = 0;
  while (tail.length < REEL_TAIL && guard < 24) {
    guard += 1;
    const pick = source[Math.floor(Math.random() * source.length)]!;
    if (pick.label === previous && source.length > 1) continue;
    tail.push(pick);
    previous = pick.label;
  }
  return [...items, ...tail];
}
/** Shared with spin SFX — initial roll and every Team/Era reroll. */
const TEAM_SPIN_MS = WHEEL_SPIN_DURATION_MS;
const ERA_SPIN_MS = WHEEL_SPIN_DURATION_MS;
const TEAM_SPIN_MS_REDUCED = 80;
/** Longest the reels wait for the server before landing on the local board. */
const ROLL_WAIT_MS = 7000;
const ERA_SPIN_MS_REDUCED = 80;

function pickFairResult(pairs: SpinPair[]): SpinPair {
  const teams = uniqueTeams(pairs);
  if (teams.length === 0) return pairs[0]!;
  const team = teams[Math.floor(Math.random() * teams.length)]!;
  const eras = erasForTeam(pairs, team.id);
  const era =
    eras.length > 0
      ? eras[Math.floor(Math.random() * eras.length)]!
      : pairs.find((p) => p.team.id === team.id)?.era ?? '2020s';
  return { team, era };
}

function teamLabel(team: TeamInfo): string {
  return team.name.toUpperCase();
}

function teamItem(team: TeamInfo): SpinStripItem {
  const { primary } = getTeamColors(team.id);
  return { label: teamLabel(team), background: primary, color: contrastOnPrimary(primary) };
}

/** Arena drums: the winner in the landing slot, different teams all the way round. */
function teamDrum(teams: TeamInfo[], winner: TeamInfo): SpinStripItem[] {
  const others = teams.filter((team) => team.id !== winner.id);
  for (let i = others.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [others[i], others[j]] = [others[j]!, others[i]!];
  }
  return drumFaces(teamItem(winner), (offset) => teamItem(others[(offset + others.length) % others.length] ?? winner));
}

/** Decades in order around the landing slot; the seam sits at the back of the drum. */
function eraDrum(winner: DecadeEra): SpinStripItem[] {
  const at = Math.max(0, DECADE_ERAS.indexOf(winner));
  const item = (offset: number) => ({
    label: eraShortLabel(DECADE_ERAS[(at + offset + DECADE_ERAS.length * 4) % DECADE_ERAS.length]!),
  });
  return drumFaces(item(0), item);
}

function snapshotReelCard(reelSelector: string): SpinBoxSnapshot | null {
  const reel = document.querySelector(reelSelector);
  const card = reel?.querySelector('.barrel-card.is-winner, .barrel-card.is-hold');
  if (!(card instanceof HTMLElement)) return null;
  const rect = card.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

export function buildTeamColorStrip(
  teams: TeamInfo[],
  winner: TeamInfo,
  length: number,
): SpinStripItem[] {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const ids = buildSpinStrip(
    teams.map((t) => t.id),
    winner.id,
    length,
  );
  return ids.map((id) => {
    const team = byId.get(id) ?? winner;
    const colors = getTeamColors(team.id);
    return {
      label: teamLabel(team),
      background: colors.primary,
      color: contrastOnPrimary(colors.primary),
    };
  });
}

/**
 * Full-screen TEAM + ERA roll board — CSS-transform reels, one ROLL tap.
 */
export const BallionTicketMachine = memo(function BallionTicketMachine({
  locked: _locked,
  printing: _printing,
  canRerollTeam: _canRerollTeam,
  canRerollEra: _canRerollEra,
  reduceMotion = false,
  autoReroll = null,
  rerollFrom = null,
  rerollTarget = null,
  holdTeam = null,
  holdEra = null,
  showGoal = false,
  goalCopy = null,
  rollLocked = false,
  resolveRoll,
  requireResolvedRoll = false,
  onRollFailed,
  onAutoRerollConsumed,
  onPrint,
  onResult,
  onReroll: _onReroll,
  variant = 'board',
  showCoins = false,
  picks = 0,
  opponentPicks = null,
  opponentName = null,
  hint = null,
  autoRollToken = 0,
}: BallionTicketMachineProps) {
  const { t } = useLocale();
  const customGoal = Boolean(goalCopy && goalCopy.trim());
  const showGoalBlock = showGoal || customGoal;
  const allPairs = useMemo(() => listValidSpinPairs(), []);
  const teams = useMemo(() => uniqueTeams(allPairs), [allPairs]);

  const [mode, setMode] = useState<BoardMode>('idle');
  const [result, setResult] = useState<SpinPair | null>(null);
  const [teamStrip, setTeamStrip] = useState<SpinStripItem[]>([]);
  const [eraStrip, setEraStrip] = useState<SpinStripItem[]>([]);
  const [teamSpinId, setTeamSpinId] = useState(0);
  const [eraSpinId, setEraSpinId] = useState(0);
  const [spinTeam, setSpinTeam] = useState(false);
  const [spinEra, setSpinEra] = useState(false);
  const [teamLanded, setTeamLanded] = useState(false);
  const [eraLanded, setEraLanded] = useState(false);
  const [nudgeSettle, setNudgeSettle] = useState(false);
  const [teamFaces, setTeamFaces] = useState<SpinStripItem[]>([]);
  const [eraFaces, setEraFaces] = useState<SpinStripItem[]>([]);
  const [idleTeams] = useState(() => teamDrum(teams, teams[Math.floor(Math.random() * teams.length)]!));
  const [idleEras] = useState(() => eraDrum(DECADE_ERAS[Math.floor(Math.random() * DECADE_ERAS.length)]!));
  /** SPIN stays pushed in from the press until the last reel locks. */
  const [pressed, setPressed] = useState(false);

  const reportedRef = useRef(false);
  const rollSeqRef = useRef(0);
  /** The roll still waiting on resolveRoll, or 0. */
  const resolvingRef = useRef(0);
  const teamDoneRef = useRef(true);
  const eraDoneRef = useRef(true);
  const pendingRef = useRef<SpinPair | null>(null);
  const autoDoneRef = useRef(false);
  const busyRef = useRef(false);
  const finishTimerRef = useRef(0);
  /** The drums turning right now (arena): when they started, and for how long. */
  const spinRef = useRef({ at: 0, teamMs: 0, eraMs: 0 });
  const arena = variant === 'arena';

  const teamMs = reduceMotion ? TEAM_SPIN_MS_REDUCED : TEAM_SPIN_MS;
  const eraMs = reduceMotion ? ERA_SPIN_MS_REDUCED : ERA_SPIN_MS;

  const tryFinish = useCallback(() => {
    if (!teamDoneRef.current || !eraDoneRef.current || resolvingRef.current) return;
    const pair = pendingRef.current;
    if (!pair || reportedRef.current) return;
    reportedRef.current = true;
    busyRef.current = false;
    if (reduceMotion) stopWheelSpinSound();
    playReelFinalLockSound();
    hapticHeavy();
    setPressed(false);
    setMode('landed');
    setResult(pair);
    if (finishTimerRef.current) window.clearTimeout(finishTimerRef.current);
    // Hold the landed labels, then hand their boxes to the selection header.
    finishTimerRef.current = window.setTimeout(
      () => {
        publishSpinHandoff({
          team: snapshotReelCard('.barrel-reel--team'),
          era: snapshotReelCard('.barrel-reel--era'),
        });
        onResult(pair);
      },
      // The arena's plate needs a beat to come forward before its box is handed on.
      reduceMotion ? 40 : arena ? 340 : 120,
    );
  }, [arena, onResult, reduceMotion]);

  useEffect(() => {
    return () => {
      if (finishTimerRef.current) window.clearTimeout(finishTimerRef.current);
      // Do NOT stopWheelSpinSound here. Reroll arms the sample in the parent
      // tap, then this machine mounts (and Strict Mode remounts). Unmount stop
      // was silencing almost every reroll. The sample self-ends on its timer;
      // a new spin / leave path stops via startWheelSpinSound / stopTicketSpinHum.
    };
  }, []);

  const beginSpin = useCallback(
    (
      pair: SpinPair,
      axes: { team: boolean; era: boolean },
      opts?: { playSound?: boolean; keepLanded?: boolean },
    ) => {
      reportedRef.current = false;
      busyRef.current = true;
      pendingRef.current = pair;
      setNudgeSettle(Math.random() < REEL_NUDGE_CHANCE);
      setResult(pair);
      setMode('spinning');
      setTeamLanded(false);
      setEraLanded(!axes.era);

      // Rerolls already arm the sample in the tap handler — don't restart it.
      // Sound is independent of reduced-motion visuals.
      if ((axes.team || axes.era) && opts?.playSound !== false) {
        startWheelSpinSound(WHEEL_SPIN_DURATION_MS);
      }

      spinRef.current = {
        at: performance.now(),
        teamMs: axes.team ? (axes.era ? FIRST_REEL_MS : WHEEL_SPIN_DURATION_MS) : 0,
        eraMs: axes.era ? WHEEL_SPIN_DURATION_MS : 0,
      };
      if (arena) {
        if (axes.team) setTeamFaces(teamDrum(teams, pair.team));
        if (axes.era) setEraFaces(eraDrum(pair.era));
      }

      if (axes.team) {
        const strip = buildTeamColorStrip(teams, pair.team, TEAM_STRIP_LEN);
        const pool = buildTeamColorStrip(teams, pair.team, teams.length);
        setTeamStrip(appendReelTail(strip, pool));
        setSpinTeam(true);
        teamDoneRef.current = false;
        setTeamSpinId((n) => n + 1);
      } else if (opts?.keepLanded) {
        // Reroll of the other reel: this one keeps its landed card exactly as it is.
        teamDoneRef.current = true;
        setTeamLanded(true);
      } else {
        setTeamStrip([]);
        setSpinTeam(false);
        teamDoneRef.current = true;
        setTeamLanded(true);
      }

      if (axes.era) {
        setEraStrip(buildChronologicalEraStrip(pair.era, ERA_STRIP_LEN, REEL_TAIL));
        setSpinEra(true);
        eraDoneRef.current = false;
        setEraSpinId((n) => n + 1);
      } else if (opts?.keepLanded) {
        eraDoneRef.current = true;
      } else {
        setEraStrip([]);
        setSpinEra(false);
        eraDoneRef.current = true;
      }
    },
    [arena, teams],
  );

  /**
   * The server's board arrived while the drums are turning: relabel the landing faces while they are
   * still behind the drum, so the spin never restarts. False when one is already coming into view.
   */
  const retargetSpin = useCallback(
    (pair: SpinPair): boolean => {
      const from = pendingRef.current;
      if (!arena || reduceMotion || !from || reportedRef.current) return false;
      const { at, teamMs: teamFor, eraMs: eraFor } = spinRef.current;
      const elapsed = performance.now() - at;
      const newTeam = pair.team.id !== from.team.id;
      const newEra = pair.era !== from.era;
      if (newTeam && !canRetargetDrum(elapsed, teamFor)) return false;
      if (newEra && !canRetargetDrum(elapsed, eraFor)) return false;
      pendingRef.current = pair;
      setResult(pair);
      if (newTeam) setTeamFaces(teamDrum(teams, pair.team));
      if (newEra) setEraFaces(eraDrum(pair.era));
      return true;
    },
    [arena, reduceMotion, teams],
  );

  const handleRoll = useCallback(() => {
    if (rollLocked || busyRef.current || mode === 'spinning') return;
    busyRef.current = true;
    // Reels commit first in this gesture — parent session / RPC must never gate motion.
    const localPair = pickFairResult(allPairs);
    beginSpin(localPair, { team: true, era: true }, { playSound: false });
    setPressed(true);
    hapticMedium();
    // Unlock + arm spin audio in this tap (WKWebView userActivation is unreliable).
    playSpinPressSound();
    startWheelSpinSound(WHEEL_SPIN_DURATION_MS);
    onPrint();

    if (!resolveRoll) return;
    // On a slow connection the reels hold their landing until the server's board is known.
    const roll = (rollSeqRef.current += 1);
    resolvingRef.current = roll;
    const settle = (pair: SpinPair | null) => {
      if (resolvingRef.current !== roll) return;
      resolvingRef.current = 0;
      window.clearTimeout(giveUp);
      if (!pair && requireResolvedRoll) {
        busyRef.current = false;
        reportedRef.current = false;
        pendingRef.current = null;
        setPressed(false);
        setMode('idle');
        setSpinTeam(false);
        setSpinEra(false);
        stopWheelSpinSound();
        onRollFailed?.();
        return;
      }
      const same = !pair || (pair.team.id === localPair.team.id && pair.era === localPair.era);
      if (same) {
        tryFinish();
        return;
      }
      // Always resync the reels to the server pair. A late pendingRef-only swap used to
      // leave the jumbotron on the local team while offers loaded for the server team.
      if (!reportedRef.current && !retargetSpin(pair)) {
        beginSpin(pair, { team: true, era: true }, { playSound: arena });
        return;
      }
      tryFinish();
    };
    const giveUp = window.setTimeout(() => settle(null), ROLL_WAIT_MS);
    resolveRoll().then(settle, () => settle(null));
  }, [allPairs, arena, beginSpin, mode, onPrint, onRollFailed, requireResolvedRoll, resolveRoll, retargetSpin, rollLocked, tryFinish]);

  const autoRollSeenRef = useRef(0);
  useEffect(() => {
    if (!autoRollToken || autoRollToken === autoRollSeenRef.current) return;
    if (mode !== 'idle' || autoReroll || rollLocked) return;
    autoRollSeenRef.current = autoRollToken;
    handleRoll();
  }, [autoReroll, autoRollToken, handleRoll, mode, rollLocked]);

  // One-sided auto-reroll from pick screen. Re-arms once consumed so a later reroll of the
  // other reel runs on this same (already landed) board.
  useEffect(() => {
    if (!autoReroll) {
      autoDoneRef.current = false;
      return;
    }
    const baseline = rerollFrom;
    if (!baseline) {
      onAutoRerollConsumed?.();
      return;
    }
    const next =
      rerollTarget &&
      (rerollTarget.team.id !== baseline.team.id || rerollTarget.era !== baseline.era)
        ? rerollTarget
        : pickRerollPair(allPairs, baseline, autoReroll);
    // First start, or resync when the server target differs from the local spin.
    const pending = pendingRef.current;
    const sameAsPending =
      pending != null &&
      pending.team.id === next.team.id &&
      pending.era === next.era;
    if (autoDoneRef.current && sameAsPending) return;
    const first = !autoDoneRef.current;
    autoDoneRef.current = true;
    if (first) {
      onAutoRerollConsumed?.();
      hapticLight();
    } else if (retargetSpin(next)) {
      return;
    }
    // Sound already started in the reroll tap (iOS gesture).
    // Spin the rerolled reel, plus the other one only if its value changed too.
    beginSpin(
      next,
      {
        team: autoReroll === 'team' || next.team.id !== baseline.team.id,
        era: autoReroll === 'era' || next.era !== baseline.era,
      },
      { playSound: false, keepLanded: true },
    );
  }, [allPairs, autoReroll, beginSpin, onAutoRerollConsumed, rerollFrom, rerollTarget, retargetSpin]);

  const onTeamLocked = useCallback(() => {
    teamDoneRef.current = true;
    setTeamLanded(true);
    // The last reel to stop gets the big lock in tryFinish.
    if (arena && !reduceMotion && !eraDoneRef.current) {
      playReelLockSound();
      hapticMedium();
    }
    tryFinish();
  }, [arena, reduceMotion, tryFinish]);

  const onEraLocked = useCallback(() => {
    eraDoneRef.current = true;
    setEraLanded(true);
    tryFinish();
  }, [tryFinish]);

  const displayTeam =
    result?.team ??
    holdTeam ??
    (mode === 'idle' ? null : null);
  const displayEra =
    result?.era ??
    holdEra ??
    null;

  const teamColors = displayTeam
    ? getTeamColors(displayTeam.id)
    : null;
  const teamInk = teamColors
    ? contrastOnPrimary(teamColors.primary)
    : undefined;
  const teamFill =
    teamLanded && teamColors && (mode === 'spinning' || mode === 'landed')
      ? teamColors.primary
      : undefined;

  const busy = mode === 'spinning';
  const teamPanelStyle =
    teamFill && teamInk
      ? ({
          ['--team-accent' as string]: teamFill,
          ['--team-ink' as string]: teamInk,
        } as CSSProperties)
      : undefined;

  if (variant === 'arena') {
    const canRoll = mode === 'idle' && !autoReroll && !rollLocked;
    // Arrows and the center band belong to the untouched TEAM / ERA displays only.
    const pristine = mode === 'idle' && !displayTeam && !displayEra && !spinTeam && !spinEra;
    const teamPlate = displayTeam && (spinTeam ? teamLanded : true) ? teamItem(displayTeam) : null;
    const eraPlate = displayEra && (spinEra ? eraLanded : true) ? { label: eraShortLabel(displayEra) } : null;
    const seated = Math.max(0, Math.min(5, picks));
    const versus = opponentPicks != null;
    const oppSeated = Math.max(0, Math.min(5, opponentPicks ?? 0));
    const pips = (count: number, side: string) => (
      <span className={`cjs__pips cjs__pips--${side}`} aria-hidden>
        {Array.from({ length: 5 }, (_, i) => (
          <i key={i} className={i < count ? 'is-on' : undefined} />
        ))}
      </span>
    );
    return (
      <div
        className={`cj cj--v7${versus ? ' cj--versus' : ''}${pristine ? ' is-pristine' : ''}${
          mode === 'spinning' ? ' is-spinning' : ''
        }${mode === 'landed' ? ' is-landed' : ''}${hint ? ' has-hint' : ''}`}
        aria-label="Team and era roll"
      >
        <div className="cjs" aria-hidden>
          <span className="cjs__glow" />
          <span className="cjs__cable cjs__cable--l" />
          <span className="cjs__cable cjs__cable--r" />
          <span className="cjs__crown" />
          <span className="cjs__side cjs__side--l" />
          <span className="cjs__side cjs__side--r" />
          <span className="cjs__frame" />
          <span className="cjs__screen" />
          <span className="cjs__bulbs cjs__bulbs--top" />
          <span className="cjs__bulbs cjs__bulbs--bottom" />
          <span className="cjs__led" />
          <span className="cjs__sweep cjs__sweep--team" />
          <span className="cjs__sweep cjs__sweep--era" />
        </div>
        {showCoins ? (
          <CoinBalance className="cj__logo coin-bal--jumbotron" />
        ) : (
          <span className="cj__logo" aria-hidden>
            {versus ? '1V1' : '1B RUN'}
          </span>
        )}
        <div className="cjs__count" aria-label={`${seated} of 5 drafted`}>
          {/* 1V1 keeps Team / Era clear — no VS wedge between the reels. */}
          <b>{versus ? 'YOU' : 'PICKS'}</b>
          <strong>
            {seated}
            <small>/5</small>
          </strong>
          {pips(seated, 'you')}
        </div>
        {hint ? (
          <p className="cj__headline cj__headline--ribbon cj__headline--hint" aria-live="polite">
            <span key={hint}>{hint}</span>
          </p>
        ) : versus ? (
          <h2
            className="cj__headline cj__headline--ribbon cjs__duel"
            aria-label={`You ${seated} of 5, ${opponentName ?? 'opponent'} ${oppSeated} of 5`}
          >
            <span className="cjs__duel-side cjs__duel-side--you" aria-hidden>
              <b>YOU</b>
              {pips(seated, 'you')}
              <strong>{seated}/5</strong>
            </span>
            <span className="cjs__duel-side cjs__duel-side--opp" aria-hidden>
              <strong>{oppSeated}/5</strong>
              {pips(oppSeated, 'opp')}
              <b>{opponentName ?? 'OPP'}</b>
            </span>
          </h2>
        ) : (
          <h2 className="cj__headline cj__headline--ribbon" aria-label={goalCopy ?? 'Build a $1,000,000,000 team'}>
            <span aria-hidden>
              {goalCopy ? (
                goalCopy.split(/(\$[\d,]+)/).map((part, i) =>
                  i % 2 ? (
                    <span key={i} className="cj__headline-cash">
                      {part}
                    </span>
                  ) : (
                    part
                  ),
                )
              ) : (
                <>
                  Build a <span className="cj__headline-cash">$1,000,000,000</span> team
                </>
              )}
            </span>
          </h2>
        )}
        <span className="cj__anchor" aria-hidden />
        <div
          className={`cj__panel cj__panel--team${teamFill ? ' is-team' : ''}${
            spinTeam && busy && !teamLanded ? ' is-live' : ''
          }${spinTeam && teamLanded && mode !== 'idle' ? ' is-locked' : ''}`}
          style={teamPanelStyle}
        >
          <DrumReel
            variant="team"
            faces={teamFaces}
            idleFaces={idleTeams}
            readyLabel="TEAM"
            spinId={spinTeam ? teamSpinId : 0}
            durationMs={spinRef.current.teamMs}
            plate={teamPlate}
            reduceMotion={reduceMotion}
            haptics={!spinRef.current.eraMs}
            onLocked={onTeamLocked}
          />
        </div>
        <div
          className={`cj__panel cj__panel--era${spinEra && busy && !eraLanded ? ' is-live' : ''}${
            spinEra && eraLanded && mode !== 'idle' ? ' is-locked' : ''
          }`}
        >
          <DrumReel
            variant="era"
            faces={eraFaces}
            idleFaces={idleEras}
            readyLabel="ERA"
            spinId={spinEra ? eraSpinId : 0}
            durationMs={spinRef.current.eraMs}
            plate={eraPlate}
            reduceMotion={reduceMotion}
            haptics
            onLocked={onEraLocked}
          />
        </div>
        {/* One button for its whole life, so the cap can travel under the thumb and spring back. */}
        <button
          type="button"
          className={`cj__spin${canRoll ? '' : ' is-off'}${pressed ? ' is-down' : ''}`}
          disabled={!canRoll}
          aria-hidden={!canRoll}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            handleRoll();
          }}
          onClick={(e) => {
            e.preventDefault();
            // Keyboard and assistive taps arrive as a click with no pointer behind it.
            if (e.detail === 0 && e.isTrusted) handleRoll();
          }}
        >
          <span className="cj__spin-burst" aria-hidden />
          <span className="cj__spin-well" aria-hidden />
          <span className="cj__spin-side" aria-hidden />
          <span className="cj__spin-cap">
            <span className="cj__spin-body" aria-hidden />
            <span className="cj__spin-label">{t('game.roll')}</span>
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`ter ter--spin-top${showGoalBlock ? ' ter--goal' : ''}${
        customGoal ? ' ter--h2h-goal' : ''
      }`}
      aria-label="Team and era roll"
    >
      {showGoalBlock ? (
        <div className="ter__goal-block">
          {customGoal ? (
            <>
              <p className="ter__goal-label">{t('game.goal')}</p>
              <p className="ter__goal-h2h" aria-label={goalCopy!}>
                {goalCopy}
              </p>
            </>
          ) : (
            <>
              <p className="ter__goal-label">{t('game.goal')}</p>
              <p className="ter__goal-amount" aria-label="Goal one billion dollars">
                $1,000,000,000
              </p>
              <p className="ter__tagline">
                <span className="ter__tagline-rule" aria-hidden />
                <span className="ter__tagline-text">{t('game.tagline')}</span>
                <span className="ter__tagline-rule" aria-hidden />
              </p>
            </>
          )}
        </div>
      ) : null}

      <div className={`ter__stage barrel-shell is-open${mode === 'landed' ? ' is-locked' : ''}`}>
        <div
          className="barrel-window barrel-window--pair"
          style={teamPanelStyle}
        >
          <BarrelReel
            strip={spinTeam ? teamStrip : []}
            spinId={spinTeam ? teamSpinId : 0}
            itemHeight={TEAM_ITEM_H}
            durationMs={teamMs}
            reduceMotion={reduceMotion}
            variant="team"
            axis="y"
            columns={1}
            readyLabel="TEAM"
            holdLabel={!spinTeam && displayTeam ? teamLabel(displayTeam) : null}
            holdStyle={
              teamFill && teamInk
                ? {
                    background: `linear-gradient(180deg, ${teamFill} 0%, color-mix(in srgb, ${teamFill} 72%, #041018) 100%)`,
                    color: teamInk,
                  }
                : undefined
            }
            celebrate={mode === 'landed'}
            landIndex={teamStrip.length > TEAM_STRIP_LEN ? TEAM_STRIP_LEN - 1 : undefined}
            nudgeSettle={nudgeSettle}
            onLocked={spinTeam ? onTeamLocked : undefined}
          />
          <BarrelReel
            strip={spinEra ? eraStrip : []}
            spinId={spinEra ? eraSpinId : 0}
            itemHeight={TEAM_ITEM_H}
            durationMs={eraMs}
            reduceMotion={reduceMotion}
            variant="era"
            axis="y"
            columns={1}
            readyLabel="ERA"
            holdLabel={!spinEra && displayEra ? eraShortLabel(displayEra) : null}
            celebrate={mode === 'landed'}
            landIndex={eraStrip.length > ERA_STRIP_LEN ? ERA_STRIP_LEN - 1 : undefined}
            nudgeSettle={nudgeSettle}
            onLocked={spinEra ? onEraLocked : undefined}
          />
        </div>

        {mode === 'idle' && !autoReroll && !rollLocked ? (
          <button
            type="button"
            className="ter__roll"
            disabled={busy}
            onPointerDown={(e) => {
              if (e.button !== 0 || busy) return;
              e.preventDefault();
              handleRoll();
            }}
            onClick={(e) => e.preventDefault()}
          >
            <span className="ter__roll-sheen" aria-hidden />
            <span className="ter__roll-label">{t('game.roll')}</span>
          </button>
        ) : (
          <div className="ter__roll ter__roll--placeholder" aria-hidden>
            {t('game.roll')}
          </div>
        )}
      </div>
    </div>
  );
});

/** @deprecated Name kept for BillionTradeEngine imports. */
export const TicketDispenser = BallionTicketMachine;
