'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  BILLION_GOAL,
  buildEraRoster,
  eraShortLabel,
  formatDollarsExact,
  getDollarValue,
  getDollarValueForSlot,
  listValidSpinPairs,
  sumTeamValue,
  type DecadeEra,
  type EraOfferPlayer,
  type SpinPair,
  type ValuedPlayer,
} from '@/lib/tradeup/billionDollar';
import {
  canMoveToSlot,
  formatEligiblePositions,
  getEligiblePositions,
  playerFitsSlot,
  swapFitsSeat,
} from '@/lib/tradeup/alternatePositions';
import { LINEUP_POSITIONS, POSITION_LABELS } from '@/lib/tradeup/startingLineup';
import type { Position, TeamInfo } from '@/lib/tradeup/types';
import { saveBillionRun } from '@/lib/tradeup/billionRuns';
import {
  getBestRosterValue,
  saveBestRosterValue,
  saveBestWorldRank,
} from '@/lib/tradeup/storage';
import {
  getWorldRank,
} from '@/lib/tradeup/worldLeaderboard';
import { submitVerifiedClassicLineup } from '@/lib/account/leaderboardCloud';
import { fetchClassicRunBankCreditsWithRetry } from '@/lib/account/tycoonClassicRunBonus';
import { isDynastyPreview, previewRecordRun } from '@/lib/account/dynastyPreview';
import { announceOptimisticBankCreditForRun, BANK_CHANGED_EVENT } from '@/lib/tradeup/bank';
import { classicRolloverOptimisticAmount } from '@/lib/tradeup/bankOptimistic';
import { payLocalRollover, rolloverFor } from '@/lib/tradeup/rollover';
import {
  awardClassicRunXp,
  calculateClassicRunRewards,
  COINS_PERK_COST,
  COINS_REROLL_COST,
  getXpCoins,
  getXpProfile,
  MAX_PAID_REROLLS_PER_RUN,
  MAX_REROLLS_PER_RUN,
  progressFromTotalXp,
  spendXpCoins,
} from '@/lib/tradeup/xp';
import {
  beginCoinSpend,
  cancelCoinSpend,
  releaseLocalCoinSpends,
  retainLocalCoinSpend,
  settleCoinSpend,
  type CoinSpend,
} from '@/lib/tradeup/xp/storage';
import { playedXpMultiplier } from '@/lib/tradeup/xp/proBoost';
import { watchRewardedRerollAd } from '@/lib/tradeup/rewardedRerollAd';
import {
  beginClassicRunSession,
  classicSessionIsPermanent,
  commitClassicMove,
  commitClassicPick,
  commitClassicSwap,
  completeClassicRunSession,
  consumeClassicBoost,
  dropFailedClassicPick,
  flushClassicPickCommits,
  getActiveClassicRunId,
  getClassicServerSnapshot,
  getClassicSessionGeneration,
  replayOpenClassicBoard,
  requestClassicSpin,
  serverHasClassicPick,
  settleClassicPickCommits,
} from '@/lib/tradeup/classicRunSession';
import { logClassicDraft } from '@/lib/tradeup/classicDraftTrace';
import { useXpProfile } from '@/hooks/useXpProfile';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import {
  canAffordPerk,
  purchasePerkActivation,
  type PerkId,
} from '@/lib/tradeup/perks';
import { getPerkStock } from '@/lib/tradeup/perkInventory';
import { readH2HDraftMeta, writeH2HDraftMeta } from '@/lib/multiplayer/h2hDraftMeta';
import {
  forgetLegacyH2HRerollMatch,
  isH2HServerRerollMatch,
  legacyH2HRerollKey,
  newLocalAIRerollKey,
  purchaseH2HReroll,
  startLegacyH2HRerollMatch,
  syncH2HRerollCoins,
} from '@/lib/multiplayer/h2hRerollCoins';
import { ClassicPerksBar } from './perks/ClassicPerksBar';
import { ConfirmSpendSheet } from './ConfirmSpendSheet';
import { CoinBalance } from './xp/CoinBalance';
import { RunCoinIcon } from './xp/RunCoinIcon';
import { HalfCourtShotScreen } from './halfcourt/HalfCourtShotScreen';
import { HomeRisingBubbles } from './home/HomeRisingBubbles';
import {
  decideTriviaGate,
  lockSettledTriviaTotal,
  type ClassicSubmitStatus,
  type TriviaEligibility,
} from '@/lib/tradeup/trivia/triviaGate';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { contrastOnPrimary, getTeamColors, teamGlowColor, teamRingColor } from '@/lib/tradeup/teamColors';
import { hapticMedium, hapticSelection, hapticSlam, hapticSlotConfirm, hapticTap } from '@/lib/tradeup/haptics';
import { measureDraftSlam } from '@/lib/tradeup/draftSlamRects';
import { ROLL_MS } from '@/lib/tradeup/evalCurve';
import {
  playJerseyTapSound,
  playPlayerSelectSound,
  playRerollSound,
  preloadGameAudio,
  primeGameAudioForDelayedSfx,
  startWheelSpinSound,
  stopWheelSpinSound,
  unlockGameAudio,
  WHEEL_SPIN_DURATION_MS,
} from '@/lib/tradeup/gameAudio';
import { useSound } from '@/hooks/useSound';
import { useLocale } from '@/hooks/useLocale';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { GameBackground } from './game/GameBackground';
import { BallionTicketMachine } from './BallionTicketMachine';
import { CircuitRunCard } from './circuit/CircuitRunCard';
import type { CircuitRunConfig } from '@/lib/account/circuitCloud';
import { preloadClassicArena } from '@/lib/tradeup/classicArenaAssets';
import { isFranchiseTycoonUiEnabled } from '@/lib/tradeup/tycoon/featureFlag';
import { ClassicRunResults } from './run/ClassicRunResults';
import { ClassicRunRewards, type BonusShotOutcome, type ClassicRunRewardsModel } from './run/ClassicRunRewards';
import { DraftPlayerSlamFly, type DraftSlamPayload } from './DraftPlayerSlamFly';
import { FranchisePickScreen } from './FranchisePickScreen';
import { ClassicRosterReveal } from './ClassicRosterReveal';
import { HeadToHeadShowdown } from './HeadToHeadShowdown';
import { resolveRerollPair, type TicketRerollKind } from '@/lib/tradeup/rerollPair';
import type { H2HOpponent } from '@/lib/tradeup/h2hOpponents';
import { serializeMatchLineup } from '@/lib/multiplayer/match';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import type { H2HTurnControl } from '@/lib/multiplayer/h2hTurnControl';
import {
  playerToH2HPick,
  syncedPicksToSlots,
  type SyncedH2HPick,
} from '@/lib/tradeup/h2hDraftBridge';
import { CircleName, DraftHubCards } from './DraftHubCards';
import { DraftSheet } from './draft/DraftSheet';
import { ArenaPicker } from './draft/ArenaPicker';

/**
 * Experimental: replace classic five position rows with half-court roster.
 * Set to false (or say "revert") to restore the prior board.
 */
const EXPERIMENTAL_DRAFT_HUB_CARDS = true;
/** Bolt, soft fill, then fade. Class drops only after opacity is already 0. */
const COURT_COLOR_WASH_MS = 1080;
/** Arena → evaluation: the arena turns over inside ClassicRunResults, then the court unmounts. */
const ARENA_ROLL_MS = ROLL_MS + 80;

interface BillionTradeEngineProps {
  onExit: () => void;
  onPlayAgain?: () => void;
  onWin?: () => void;
  /**
   * Default billion run. `h2h` = local AI showdown. `online` = private 1V1.
   * `franchise` = Franchise Ownership lineup (needs `franchise`).
   */
  challengeMode?: 'billion' | 'h2h' | 'online' | 'franchise';
  /** Franchise drafts: server-rolled spins, no rerolls, no Classic rewards or run records. */
  franchise?: FranchiseDraftOptions | null;
  h2hOpponent?: H2HOpponent | null;
  h2hPlayerName?: string | null;
  /** Online 1V1: opponent display + live progress 0–5. */
  onlineOpponentName?: string | null;
  onlineOpponentProgress?: number;
  onOnlineProgress?: (filledCount: number) => void;
  onOnlineComplete?: (payload: {
    lineup: ReturnType<typeof serializeMatchLineup>;
    totalValue: number;
  }) => void;
  /** Online 1V1: hydrate from server + sync each lock/move. */
  syncedPicks?: SyncedH2HPick[];
  onPickLock?: (
    position: H2HPosition,
    selection: H2HPickSelection,
    rawValue: number,
    opts?: { endTurn?: boolean },
  ) => Promise<void>;
  onPickMove?: (
    from: H2HPosition,
    to: H2HPosition,
    selection: H2HPickSelection,
    rawValue: number,
  ) => Promise<void>;
  /** Online 1V1: replace an already-locked seat (Player Swap). */
  onPickReplace?: (
    position: H2HPosition,
    selection: H2HPickSelection,
    rawValue: number,
  ) => Promise<void>;
  /** Online 1V1: stay on draft dock after 5/5; parent runs reveal when both ready. */
  deferOnlineReveal?: boolean;
  onlineDraftError?: string | null;
  /** Online / AI 1V1 with alternating timed turns. */
  turnControl?: H2HTurnControl | null;
  /** Persist perk and reroll credits across a 1V1 refresh. */
  draftPersistKey?: string | null;
  /** Legacy 1V1 room whose paid rerolls are charged on the server. */
  h2hRerollRoomId?: string | null;
  /** The Circuit: this Classic run is the player's official league entry. */
  circuit?: CircuitRunConfig | null;
}

export interface FranchiseDraftOptions {
  /** A spin the server already rolled (the draft was left and resumed). */
  pendingSpin: SpinPair | null;
  resolveRoll: () => Promise<SpinPair | null>;
  exitLabel: string;
  goal: string;
  /** Replaces the dock once all five are seated: value, earnings, and the lock button. */
  review: ReactNode;
  /** Beat the Pro: the same drafting arena as Classic. */
  arena?: boolean;
  /** Beat the Pro: the free reroll the featured run took from this board, if it took one. */
  reroll?: TicketRerollKind | null;
  onReroll?: (kind: TicketRerollKind) => Promise<SpinPair | null>;
}

type RosterSlots = Record<Position, ValuedPlayer | null>;
type Phase = 'draft' | 'transition' | 'reveal' | 'won' | 'lost';

const EMPTY_ROSTER: RosterSlots = {
  PG: null,
  SG: null,
  SF: null,
  PF: null,
  C: null,
};

function playerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  const first = parts[0]![0] ?? '';
  const last = parts[parts.length - 1]![0] ?? '';
  return `${first}${last}`.toUpperCase();
}

function rosterList(slots: RosterSlots): ValuedPlayer[] {
  return LINEUP_POSITIONS.map((pos) => slots[pos]).filter(
    (p): p is ValuedPlayer => Boolean(p),
  );
}

function rosterInSlotOrder(slots: RosterSlots): ValuedPlayer[] {
  return LINEUP_POSITIONS.map((pos) => slots[pos]).filter(
    (p): p is ValuedPlayer => Boolean(p),
  );
}

/** A stalled submit must not leave the results screen waiting forever. */
const SUBMIT_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(fallback), ms);
    void promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      () => {
        window.clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

function newRunRef(): string {
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Re-priced from each seated slot so moved players match server verification. */
function pricedLineup(slots: RosterSlots): ValuedPlayer[] {
  return LINEUP_POSITIONS.map((pos) => {
    const player = slots[pos];
    return player ? { ...player, dollarValue: getDollarValueForSlot(player, pos) } : null;
  }).filter((p): p is ValuedPlayer => Boolean(p));
}

function isTurnMode(
  challengeMode: BillionTradeEngineProps['challengeMode'],
  turnControl: H2HTurnControl | null,
): boolean {
  return challengeMode === 'online' && turnControl != null;
}

/** Same human across eras/franchises (LeBron LAL == LeBron MIA). */
function normalizePlayerName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function BillionTradeEngine({
  onExit,
  onPlayAgain,
  onWin,
  challengeMode = 'billion',
  h2hOpponent = null,
  h2hPlayerName = null,
  onlineOpponentName = null,
  onlineOpponentProgress = 0,
  onOnlineProgress,
  onOnlineComplete,
  syncedPicks = [],
  onPickLock,
  onPickMove,
  onPickReplace,
  deferOnlineReveal = false,
  onlineDraftError = null,
  turnControl = null,
  draftPersistKey = null,
  h2hRerollRoomId = null,
  circuit = null,
  franchise = null,
}: BillionTradeEngineProps) {
  const turnRef = useRef(turnControl);
  turnRef.current = turnControl;
  const turnMode = isTurnMode(challengeMode, turnControl);
  const isH2H = challengeMode === 'h2h' && Boolean(h2hOpponent);
  const isOnline = challengeMode === 'online';
  const isFranchise = challengeMode === 'franchise' && Boolean(franchise);
  /** Picks and moves are saved by the parent (1V1 room or Franchise cycle). */
  const isSynced = isOnline || isFranchise;
  /** Two seated players trade seats when each can play the other's spot (synced picks move one seat at a time). */
  const canSwapSeats = useCallback(
    (a: ValuedPlayer, aSlot: Position, b: ValuedPlayer, bSlot: Position) =>
      !isSynced && aSlot !== bSlot && playerFitsSlot(a, bSlot) && playerFitsSlot(b, aSlot),
    [isSynced],
  );
  /** A real Classic Run: run records, achievements, Rollover. */
  const isClassicRun = !isH2H && !isSynced;
  /** Classic and 1V1 draft in the arena: scoreboard, court, and a sheet docked below the court. */
  const arenaLayout = isClassicRun || isOnline || Boolean(isFranchise && franchise?.arena);
  useEffect(() => {
    if (arenaLayout) preloadClassicArena();
  }, [arenaLayout]);
  /** Classic Run draft chrome (vertical five + hub/pick) — also used for online 1v1. */
  const useClassicDraftChrome = !isH2H;
  const playerHandle = (h2hPlayerName ?? 'YOU').trim() || 'YOU';
  const oppLabel = (onlineOpponentName ?? 'OPPONENT').trim() || 'OPPONENT';
  const oppProgress = Math.max(0, Math.min(5, Math.round(onlineOpponentProgress)));
  const reduceMotion = getPrefersReducedMotion();
  const { resume, playReject, playUiBack } =
    useSound();
  const { t } = useLocale();

  const [slots, setSlots] = useState<RosterSlots>(EMPTY_ROSTER);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const classicRollInFlightRef = useRef<Promise<SpinPair | null> | null>(null);
  const lastClassicPickRef = useRef<{
    playerId: string;
    slot: Position;
    team: TeamInfo;
    era: DecadeEra;
  } | null>(null);
  /** Server picks are the Classic draft. Local seats follow that snapshot. */
  const reconcileClassicSlots = useCallback((reason: string, keep?: ValuedPlayer | null) => {
    const snap = getClassicServerSnapshot();
    if (!snap) return false;
    const pool = new Map<string, ValuedPlayer>();
    for (const pos of LINEUP_POSITIONS) {
      const player = slotsRef.current[pos];
      if (player) pool.set(player.id, player);
    }
    if (keep) pool.set(keep.id, keep);
    const next: RosterSlots = { ...EMPTY_ROSTER };
    for (const pick of snap.picks) {
      const slot = pick.slot as Position;
      const player = pool.get(pick.playerId);
      if (!player || !LINEUP_POSITIONS.includes(slot)) {
        logClassicDraft('reconcile-incomplete', { reason, playerId: pick.playerId, slot: pick.slot });
        return false;
      }
      next[slot] = { ...player, dollarValue: getDollarValueForSlot(player, slot) };
    }
    // A pick still waiting on the server stays painted. Rebuilding from an older
    // snapshot is what made a confirmed jersey vanish and the previous board return.
    const pending = lastClassicPickRef.current;
    const rejected = reason.includes('rejected');
    if (
      pending &&
      !rejected &&
      !snap.picks.some((pick) => pick.playerId === pending.playerId && pick.slot === pending.slot) &&
      !serverHasClassicPick(pending.playerId, pending.slot)
    ) {
      const local = keep?.id === pending.playerId ? keep : slotsRef.current[pending.slot];
      if (local && local.id === pending.playerId && !next[pending.slot]) {
        next[pending.slot] = local;
      }
    }
    slotsRef.current = next;
    setSlots(next);
    logClassicDraft('reconcile', { reason, picks: snap.picks.length });
    return true;
  }, []);
  const [phase, setPhase] = useState<Phase>('draft');
  const [spunTeam, setSpunTeam] = useState<TeamInfo | null>(() => franchise?.pendingSpin?.team ?? null);
  const [spunEra, setSpunEra] = useState<DecadeEra | null>(() => franchise?.pendingSpin?.era ?? null);
  /** True while the turn spin is waiting on the server ack — blocks picks/rerolls. */
  const [spinSyncing, setSpinSyncing] = useState(false);
  const [ticketPrinting, setTicketPrinting] = useState(false);
  const ticketPrintingRef = useRef(false);
  ticketPrintingRef.current = ticketPrinting;
  const restoredTurnKeyRef = useRef('');
  const [offers, setOffers] = useState<EraOfferPlayer[]>([]);
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);
  const [movingFrom, setMovingFrom] = useState<Position | null>(null);
  const [slamPayload, setSlamPayload] = useState<DraftSlamPayload | null>(null);
  const [slamSlot, setSlamSlot] = useState<Position | null>(null);
  const [justFilledSlot, setJustFilledSlot] = useState<Position | null>(null);
  /** Hub court tilts toward this seat on placement impact. */
  const [courtImpactSlot, setCourtImpactSlot] = useState<Position | null>(null);
  /** Team primary at impact — drives court color surge (not hardcoded). */
  const [courtImpactColor, setCourtImpactColor] = useState<string | null>(null);
  /** Hide seat chip while the premium fly disc is airborne. */
  const [concealSlot, setConcealSlot] = useState<Position | null>(null);
  /** Classic hub: run ANALYZING FIVE on the court before the value screen. */
  const [courtAnalyze, setCourtAnalyze] = useState(false);
  /** True after the hub-court siphon — ClassicRosterReveal starts at FINALIZING VALUE. */
  const [revealSkipAnalyze, setRevealSkipAnalyze] = useState(false);
  /** Classic: the camera leaves the court between the fifth pick and the results. */
  const [arenaBlackout, setArenaBlackout] = useState(false);
  useEffect(() => {
    if (phase === 'reveal') setArenaBlackout(false);
  }, [phase]);
  const pendingAssignRef = useRef<{
    slot: Position;
    valued: ValuedPlayer & { era?: DecadeEra };
  } | null>(null);
  /** Team/Era rerolls: 1 free each + 4 shared paid/ad. Perks are separate. */
  const rerollsAllowed = !isFranchise && (!circuit || circuit.rerollsAllowed);
  /** Perks on Classic and both 1v1 formats (not Franchise). */
  const perksAllowed = !isFranchise && (isClassicRun || isOnline);
  const [rerollsUsedCount, setRerollsUsedCount] = useState(0);
  const [paidRerollsUsed, setPaidRerollsUsed] = useState(0);
  const [freeTeamLeft, setFreeTeamLeft] = useState(rerollsAllowed);
  const [freeEraLeft, setFreeEraLeft] = useState(rerollsAllowed);
  /** One use of each perk per player per run — independent of rerolls. */
  const [usedPerks, setUsedPerks] = useState<Partial<Record<PerkId, boolean>>>({});
  const [xrayActive, setXrayActive] = useState(false);
  const [doubleDraftLeft, setDoubleDraftLeft] = useState(0);
  const [swapMode, setSwapMode] = useState(false);
  const swapModeRef = useRef(false);
  const [draftMetaHydrated, setDraftMetaHydrated] = useState(!draftPersistKey);
  const [triviaOpen, setTriviaOpen] = useState(false);
  /** Re-run trivia gate when Classic submit settles (Bank + trivia_issue need the run on server). */
  const [submitTick, setSubmitTick] = useState(0);
  /** CONTINUE (rewards) tapped while submit still saving — show saving state instead of bouncing. */
  const [triviaWaiting, setTriviaWaiting] = useState(false);
  /** Mirror of classicSubmitStatusRef for results UI (SAVING RUN…). */
  const [classicSubmitUi, setClassicSubmitUi] = useState<ClassicSubmitStatus>('pending');
  const [classicVerifiedUi, setClassicVerifiedUi] = useState<number | null>(null);
  const [triviaRunRef, setTriviaRunRef] = useState('');
  /** Classic post-run: evaluation → rewards (trivia opens as overlay when eligible). */
  const [postRunStep, setPostRunStep] = useState<'evaluation' | 'rewards'>('evaluation');
  const [runRewards, setRunRewards] = useState<ClassicRunRewardsModel | null>(null);
  const runRewardsRef = useRef<ClassicRunRewardsModel | null>(null);
  runRewardsRef.current = runRewards;
  const [triviaEligibilityUi, setTriviaEligibilityUi] = useState<TriviaEligibility>('pending');
  const pendingPlayAgainRef = useRef<(() => void) | null>(null);
  /** User tapped CONTINUE and gate said wait — resume when submitTick advances. */
  const pendingTriviaContinueRef = useRef(false);
  /** Settled celebration total — only source for Build Another → trivia eligibility. */
  const settledTeamValueRef = useRef(0);
  const evaluationSettledRef = useRef(false);
  const triviaEligibilityRef = useRef<TriviaEligibility>('pending');
  const triviaOpenedRef = useRef(false);
  const classicSubmitStatusRef = useRef<ClassicSubmitStatus>('pending');
  const classicVerifiedValueRef = useRef<number | null>(null);
  const [spendConfirm, setSpendConfirm] = useState<null | {
    kind: 'perk' | 'reroll';
    perkId?: PerkId;
    rerollKind?: TicketRerollKind;
    title: string;
    copy: string;
  }>(null);
  const [boothReroll, setBoothReroll] = useState<TicketRerollKind | null>(null);
  const clearBoothReroll = useCallback(() => setBoothReroll(null), []);
  /** Reroll spinning inside the selection header — the other result stays put. */
  const [headerReroll, setHeaderReroll] = useState<TicketRerollKind | null>(null);
  const [rerollFrom, setRerollFrom] = useState<SpinPair | null>(null);
  /** Classic draft sheet: expanded (player list) vs collapsed (court). */
  const [sheetOpen, setSheetOpen] = useState(true);
  const sheetTimerRef = useRef(0);
  /** Remounts the spin booth so it returns to SPIN after each pick (it stays mounted behind the sheet). */
  const [boothKey, setBoothKey] = useState(0);
  /** Pick just placed: the sheet leaves at once while the heavier table reset waits a beat. */
  const [sheetDismissed, setSheetDismissed] = useState(false);
  /** A reroll is spinning on the booth reels; the sheet stays down until it lands. */
  const [boothRerolling, setBoothRerolling] = useState(false);
  /** UI mirror of interactionLockRef — disables pick/reroll during commit. */
  const [pickInteractionLocked, setPickInteractionLocked] = useState(false);
  const [status, setStatus] = useState<string | null>(
    'Tap ROLL to land a team and era.',
  );
  const [personalBest, setPersonalBest] = useState(0);
  const [isNewPersonalBest, setIsNewPersonalBest] = useState(false);
  const [worldRank, setWorldRank] = useState(0);
  const evalStartedRef = useRef(false);
  // Circuit entries submit under the server-issued attempt id.
  const runRefRef = useRef<string | null>(circuit?.attemptId ?? null);
  const runRecordedRef = useRef(false);
  const [runStarted, setRunStarted] = useState(false);
  // A new Classic run clears the previous session in beginClassicRunSession.
  // Clearing on unmount was dropping the live session while picks were still saving.
  const { state: account } = useAccountAuth();

  const teamRerollUsedRef = useRef(false);
  const eraRerollUsedRef = useRef(false);
  const rerollsUsedCountRef = useRef(0);
  const paidRerollsUsedRef = useRef(0);
  const usedPerksRef = useRef<Partial<Record<PerkId, boolean>>>({});
  const freeTeamLeftRef = useRef(rerollsAllowed);
  const freeEraLeftRef = useRef(rerollsAllowed);
  /** 'coins' | 'ad' for the in-flight paid reroll payment. */
  const rerollPayRef = useRef<'coins' | 'ad'>('coins');
  freeTeamLeftRef.current = freeTeamLeft;
  freeEraLeftRef.current = freeEraLeft;
  rerollsUsedCountRef.current = rerollsUsedCount;
  paidRerollsUsedRef.current = paidRerollsUsed;
  usedPerksRef.current = usedPerks;
  swapModeRef.current = swapMode;
  /** Blocks select/reroll/slot commits until placement finishes or table resets. */
  const interactionLockRef = useRef(false);
  /** Sync lock for Team/Era reroll taps — set before free/coin consume. */
  const rerollInFlightRef = useRef(false);
  /** Pre-validated pair for the in-flight reroll animation. */
  const [rerollTarget, setRerollTarget] = useState<SpinPair | null>(null);
  /** Signed-in Classic reroll: list stays closed until the server board is the landing pair. */
  const [rerollAwaitingServer, setRerollAwaitingServer] = useState(false);
  const lockInteractions = useCallback(() => {
    interactionLockRef.current = true;
    setPickInteractionLocked(true);
  }, []);
  const unlockInteractions = useCallback(() => {
    interactionLockRef.current = false;
    setPickInteractionLocked(false);
  }, []);
  const releaseRerollLock = useCallback(() => {
    rerollInFlightRef.current = false;
    setRerollTarget(null);
  }, []);
  const fourPlayerTotalBeforeFifthRef = useRef<number | null>(null);
  const resetTimerRef = useRef(0);
  const transitionTimerRef = useRef(0);
  const lockInFlightRef = useRef(false);
  const syncedSlotSetRef = useRef<Set<Position>>(new Set());
  /** Keep optimistic seat layout until the server reflects a completed move. */
  const pendingMoveRef = useRef<{ from: Position; to: Position } | null>(null);
  /** Optimistic locks awaiting server confirmation. */
  const pendingLockSlotsRef = useRef<Set<Position>>(new Set());
  /** Double Draft first pick — sync on the second pick so the turn does not end early. */
  const pendingDoubleDraftRef = useRef<{
    slot: Position;
    player: ValuedPlayer & { era?: DecadeEra };
  } | null>(null);

  useEffect(() => {
    if (!isSynced) return;

    // Rematch / wiped board: server picks are gone — clear local jerseys.
    // (Previously we bailed on empty sync, so a stale hydrate left the last lineup up.)
    // Keep optimistic first-pick seats while their lock is still in flight.
    if (syncedPicks.length === 0) {
      if (pendingLockSlotsRef.current.size > 0) return;
      pendingMoveRef.current = null;
      pendingDoubleDraftRef.current = null;
      const hadSyncedSeats = syncedSlotSetRef.current.size > 0;
      syncedSlotSetRef.current = new Set();
      setSlots((prev) => {
        if (LINEUP_POSITIONS.every((pos) => !prev[pos])) return prev;
        return { ...EMPTY_ROSTER };
      });
      if (hadSyncedSeats) {
        setMovingFrom(null);
        setSelectedOfferId(null);
        setOffers([]);
        setSpunTeam(null);
        setSpunEra(null);
        setSpinSyncing(false);
      }
      return;
    }

    if (slamPayload || movingFrom) return;

    const pendingMove = pendingMoveRef.current;
    if (pendingMove) {
      const atDest = syncedPicks.some((pick) => pick.position === pendingMove.to);
      const atSource = syncedPicks.some((pick) => pick.position === pendingMove.from);
      if (atDest && !atSource) {
        pendingMoveRef.current = null;
      } else if (pendingMove) {
        // Hold optimistic seats until move is confirmed — avoids 1–2s snap-back lag.
        return;
      }
    }

    // Clear confirmed pending locks.
    if (pendingLockSlotsRef.current.size > 0) {
      for (const pos of [...pendingLockSlotsRef.current]) {
        if (syncedPicks.some((pick) => pick.position === pos)) {
          pendingLockSlotsRef.current.delete(pos);
        }
      }
      if (pendingLockSlotsRef.current.size > 0) {
        return;
      }
    }

    const fromServer = syncedPicksToSlots(syncedPicks);
    setSlots(() => {
      const next: RosterSlots = { ...EMPTY_ROSTER };
      for (const pos of LINEUP_POSITIONS) {
        next[pos] = fromServer[pos] ?? null;
      }
      return next;
    });
    syncedSlotSetRef.current = new Set(
      syncedPicks.map((pick) => pick.position as Position),
    );
  }, [isSynced, syncedPicks, slamPayload, movingFrom]);

  useEffect(() => {
    resume();
    preloadGameAudio();
    return () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      if (transitionTimerRef.current) window.clearTimeout(transitionTimerRef.current);
      if (sheetTimerRef.current) window.clearTimeout(sheetTimerRef.current);
      stopWheelSpinSound();
    };
  }, [resume]);
  const filled = useMemo(() => rosterList(slots), [slots]);
  const teamValue = useMemo(() => sumTeamValue(filled), [filled]);
  const filledCount = filled.length;
  useEffect(() => {
    if (!isOnline || !onOnlineProgress) return;
    onOnlineProgress(filledCount);
  }, [filledCount, isOnline, onOnlineProgress]);

  // Refresh / reconnect: restore perk and reroll credits the room server does not store.
  useEffect(() => {
    if (!isOnline || !draftPersistKey) {
      setDraftMetaHydrated(true);
      return;
    }
    const meta = readH2HDraftMeta(draftPersistKey);
    if (meta) {
      setUsedPerks(meta.usedPerks);
      usedPerksRef.current = meta.usedPerks;
      setXrayActive(meta.xrayActive);
      setDoubleDraftLeft(meta.doubleDraftLeft);
      setFreeTeamLeft(meta.freeTeamLeft);
      freeTeamLeftRef.current = meta.freeTeamLeft;
      setFreeEraLeft(meta.freeEraLeft);
      freeEraLeftRef.current = meta.freeEraLeft;
      setPaidRerollsUsed(meta.paidRerollsUsed);
      paidRerollsUsedRef.current = meta.paidRerollsUsed;
      setRerollsUsedCount(meta.rerollsUsedCount);
      rerollsUsedCountRef.current = meta.rerollsUsedCount;
    }
    setDraftMetaHydrated(true);
  }, [draftPersistKey, isOnline]);

  useEffect(() => {
    if (!isOnline || !draftPersistKey || !draftMetaHydrated) return;
    writeH2HDraftMeta(draftPersistKey, {
      usedPerks,
      xrayActive,
      doubleDraftLeft,
      freeTeamLeft,
      freeEraLeft,
      paidRerollsUsed,
      rerollsUsedCount,
    });
  }, [
    doubleDraftLeft,
    draftPersistKey,
    freeEraLeft,
    freeTeamLeft,
    isOnline,
    paidRerollsUsed,
    rerollsUsedCount,
    usedPerks,
    xrayActive,
    draftMetaHydrated,
  ]);

  const readyToDraft =
    Boolean(spunTeam && spunEra) && !ticketPrinting && !boothRerolling && !spinSyncing;

  // Reconnect / refresh during my pick phase: restore the server spin without re-reporting it.
  useEffect(() => {
    if (!turnMode) return;
    const spin = turnControl?.restoreSpin;
    const key = turnControl?.turnKey ?? '';
    if (!spin?.teamId || !spin.era || !key) return;
    if (restoredTurnKeyRef.current === key) return;
    if (spunTeam && spunEra) {
      restoredTurnKeyRef.current = key;
      return;
    }
    const pair =
      listValidSpinPairs().find((p) => p.team.id === spin.teamId && p.era === spin.era) ??
      listValidSpinPairs().find((p) => p.team.id === spin.teamId) ??
      null;
    if (!pair) return;
    restoredTurnKeyRef.current = key;
    setSpinSyncing(false);
    setTicketPrinting(false);
    setSpunTeam(pair.team);
    setSpunEra(pair.era);
    setOffers(buildEraRoster(pair.team, pair.era));
    setStatus(`${pair.team.fullName} · ${pair.era} — pick a player, then tap an open circle.`);
  }, [spunEra, spunTeam, turnControl?.restoreSpin, turnControl?.turnKey, turnMode]);

  // Every landed spin opens the player list.
  useEffect(() => {
    if (readyToDraft) setSheetOpen(true);
  }, [readyToDraft]);

  // The booth keeps its landed reels until remounted: refresh it once the table clears
  // after a pick — never on its own landing.
  const boothHadPairRef = useRef(false);
  const boothRemountPendingRef = useRef(false);
  useEffect(() => {
    const hasPair = Boolean(spunTeam && spunEra);
    const had = boothHadPairRef.current;
    boothHadPairRef.current = hasPair;
    // A new landing owns the booth. Drop a remount that was waiting on the last spin.
    if (hasPair) boothRemountPendingRef.current = false;
    else if (had) boothRemountPendingRef.current = true;
    // Remount once the table is clear and the reels are idle. Clearing the pair
    // while a spin is printing used to skip this, and SPIN then stayed dead.
    if (boothRemountPendingRef.current && !hasPair && !ticketPrinting) {
      boothRemountPendingRef.current = false;
      setBoothKey((k) => k + 1);
    }
  }, [spunTeam, spunEra, ticketPrinting]);
  const lockedPair = useMemo<SpinPair | null>(
    () => (spunTeam && spunEra ? { team: spunTeam, era: spunEra } : null),
    [spunTeam, spunEra],
  );
  const selectedOffer = offers.find((p) => p.id === selectedOfferId) ?? null;
  const movingPlayer = movingFrom ? slots[movingFrom] : null;
  const openSlots = LINEUP_POSITIONS.filter((pos) => !slots[pos]).length;
  const openPositions = useMemo(
    () => LINEUP_POSITIONS.filter((pos) => !slots[pos]),
    [slots],
  );
  const rosteredIds = useMemo(
    () => new Set(filled.map((p) => p.id)),
    [filled],
  );
  const rosteredNames = useMemo(
    () => new Set(filled.map((p) => normalizePlayerName(p.name))),
    [filled],
  );

  /** Server session of the run whose first spin is under way. That spin waits for it. */
  const classicBeginRef = useRef<Promise<void> | null>(null);
  const handleTicketPrint = useCallback(() => {
    if (phase !== 'draft' || evalStartedRef.current) return;
    const startSpinUi = () => {
      activeH2HRerollRef.current = null;
      rejectedH2HRerollRef.current = null;
      resume();
      // Keep AudioContext warm on the Print gesture (shared Classic + 1V1 path).
      unlockGameAudio();
      ticketPrintingRef.current = true;
      setTicketPrinting(true);
      setSheetDismissed(false);
      setSelectedOfferId(null);
      setMovingFrom(null);
      pendingDoubleDraftRef.current = null;
      if (swapModeRef.current) {
        swapModeRef.current = false;
        setSwapMode(false);
      }
      setOffers([]);
      setSpunTeam(null);
      setSpunEra(null);
      setStatus('Rolling…');
    };
    // Always start reels in this tap — never wait on session create.
    if (!runStarted && isClassicRun && !circuit) {
      setRunStarted(true);
      startSpinUi();
      classicBeginRef.current = beginClassicRunSession().then((serverId) => {
        if (serverId) {
          // Module session is generation-gated inside beginClassicRunSession.
          runRefRef.current = serverId;
        } else {
          // Local payout ref only — never pretend a local id is a secure session.
          // Legacy submit remains available when secure RPCs are absent (prod dual-compat).
          runRefRef.current ??= newRunRef();
        }
      });
      return;
    }
    startSpinUi();
  }, [circuit, isClassicRun, phase, resume, runStarted]);

  const commitTurnSpin = useCallback(async (pair: SpinPair) => {
    const onSpun = turnRef.current?.onSpun;
    if (!onSpun) return;
    setSpinSyncing(true);
    try {
      await onSpun(pair);
    } finally {
      setSpinSyncing(false);
    }
  }, []);

  const reportSpinStart = useCallback((pair: SpinPair, reels: { team: boolean; era: boolean }) => {
    turnRef.current?.onSpinStart?.(pair, reels);
  }, []);

  const handleTicketResult = useCallback((landed: SpinPair) => {
    if (activeH2HRerollRef.current) activeH2HRerollRef.current.landed = true;
    const rejected = rejectedH2HRerollRef.current;
    rejectedH2HRerollRef.current = null;
    if (rejected) setRestoredBoardRevision((n) => n + 1);
    const pair =
      rejected &&
      rejected.target.team.id === landed.team.id &&
      rejected.target.era === landed.era
        ? rejected.baseline
        : landed;
    unlockInteractions();
    releaseRerollLock();
    setSpunTeam(pair.team);
    setSpunEra(pair.era);
    setTicketPrinting(false);
    setSheetDismissed(false);
    setSheetOpen(true);
    setBoothRerolling(false);
    setRerollAwaitingServer(false);
    setRerollFrom(null);
    setHeaderReroll(null);
    // Spin already committed server-side via resolveRoll / boost_reroll (Classic).
    // Timed 1V1 still needs the server ack before picks unlock.
    setStatus(
      `${pair.team.fullName} · ${pair.era} — pick a player, then tap an open circle.`,
    );
    if (turnMode) {
      void commitTurnSpin(pair).catch(() => undefined);
      return;
    }
    turnRef.current?.onSpun(pair);
  }, [commitTurnSpin, releaseRerollLock, turnMode, unlockInteractions]);

  const handleHeaderRerollSettled = useCallback((landed: SpinPair) => {
    if (activeH2HRerollRef.current) activeH2HRerollRef.current.landed = true;
    const rejected = rejectedH2HRerollRef.current;
    rejectedH2HRerollRef.current = null;
    if (rejected) setRestoredBoardRevision((n) => n + 1);
    const pair =
      rejected &&
      rejected.target.team.id === landed.team.id &&
      rejected.target.era === landed.era
        ? rejected.baseline
        : landed;
    setSpunTeam(pair.team);
    setSpunEra(pair.era);
    setHeaderReroll(null);
    setRerollFrom(null);
    unlockInteractions();
    releaseRerollLock();
    setStatus(
      `${pair.team.fullName} · ${pair.era} — pick a player, then tap an open circle.`,
    );
    if (turnMode) {
      void commitTurnSpin(pair).catch(() => undefined);
      return;
    }
    turnRef.current?.onSpun(pair);
  }, [commitTurnSpin, releaseRerollLock, turnMode, unlockInteractions]);

  const resolveClassicRoll = useCallback(async (): Promise<SpinPair | null> => {
    if (!isClassicRun || circuit) return null;
    if (classicRollInFlightRef.current) return classicRollInFlightRef.current;
    const run = (async (): Promise<SpinPair | null> => {
      // The first spin and the session start in the same tap. Without this wait the spin is local, the
      // server refuses the first pick (no_spin) and the run is never verified.
      await classicBeginRef.current;
      // React auth starts as loading. A signed-in spin decided from that status
      // used to land a local board, then the server rejected the pick.
      const serverClassic = account.status === 'permanent' || (await classicSessionIsPermanent());
      if (serverClassic && !getActiveClassicRunId()) {
        const serverId = await beginClassicRunSession();
        if (serverId) runRefRef.current = serverId;
      }
      // Signed-in Classic never falls back to a local board. A local spin leaves
      // spin_team null, the next pick fails, and the jersey is rolled back.
      if (serverClassic) {
        if (!getActiveClassicRunId()) {
          logClassicDraft('spin-no-session');
          return null;
        }
        const picksSettled = await settleClassicPickCommits();
        reconcileClassicSlots('pre-spin');
        if (!picksSettled) {
          const missed = lastClassicPickRef.current;
          if (missed && (serverHasClassicPick(missed.playerId, missed.slot) || await commitClassicPick(missed.playerId, missed.slot))) {
            reconcileClassicSlots('pre-spin-kept', null);
            lastClassicPickRef.current = null;
            logClassicDraft('pick-kept-on-spin', { playerId: missed.playerId, slot: missed.slot });
          } else {
            const open = await replayOpenClassicBoard();
            if (missed && !serverHasClassicPick(missed.playerId, missed.slot)) {
              dropFailedClassicPick(missed.slot);
              lastClassicPickRef.current = null;
              reconcileClassicSlots('pre-spin-rejected');
              logClassicDraft('rollback', {
                reason: 'next-spin-unsaved',
                playerId: missed.playerId,
                slot: missed.slot,
              });
            }
            lastClassicPickRef.current = null;
            return open;
          }
        }
        for (let i = 0; i < 2; i += 1) {
          const server = await requestClassicSpin();
          if (server) {
            reconcileClassicSlots('spin');
            return server;
          }
          await new Promise((r) => window.setTimeout(r, 250));
        }
        return null;
      }
      const server = await requestClassicSpin();
      if (server) return server;
      // Guest / RPC missing: local fair pick.
      const pairs = listValidSpinPairs();
      if (pairs.length === 0) return null;
      const teams = [...new Map(pairs.map((p) => [p.team.id, p.team])).values()];
      const team = teams[Math.floor(Math.random() * teams.length)]!;
      const eras = pairs.filter((p) => p.team.id === team.id).map((p) => p.era);
      const era = eras[Math.floor(Math.random() * eras.length)]!;
      return { team, era };
    })();
    classicRollInFlightRef.current = run;
    try {
      return await run;
    } finally {
      if (classicRollInFlightRef.current === run) classicRollInFlightRef.current = null;
    }
  }, [account.status, circuit, isClassicRun, reconcileClassicSlots]);

  const localRerollSpendsRef = useRef<CoinSpend[]>([]);
  useEffect(() => {
    const spends = localRerollSpendsRef.current;
    return () => {
      releaseLocalCoinSpends(spends);
      spends.length = 0;
    };
  }, []);

  const [aiRerollKey] = useState(() =>
    draftPersistKey?.startsWith('ai:') ? newLocalAIRerollKey() : null,
  );
  const h2hRerollMatch =
    isOnline && h2hRerollRoomId
      ? `legacy-pending:${h2hRerollRoomId}`
      : isOnline && aiRerollKey
        ? aiRerollKey
        : isOnline && isH2HServerRerollMatch(draftPersistKey)
          ? draftPersistKey
          : null;

  useEffect(() => {
    if (!h2hRerollRoomId) return;
    forgetLegacyH2HRerollMatch(h2hRerollRoomId);
    startLegacyH2HRerollMatch(h2hRerollRoomId);
    return () => forgetLegacyH2HRerollMatch(h2hRerollRoomId);
  }, [h2hRerollRoomId]);

  const rejectedH2HRerollRef = useRef<{ target: SpinPair; baseline: SpinPair } | null>(null);
  const [restoredBoardRevision, setRestoredBoardRevision] = useState(0);
  const activeH2HRerollRef = useRef<{
    target: SpinPair;
    baseline: SpinPair;
    landed: boolean;
    turnKey?: string;
  } | null>(null);
  const h2hBoardRef = useRef({ spunTeam, spunEra, phase });
  h2hBoardRef.current = { spunTeam, spunEra, phase };
  const h2hRerollChargedRef = useRef(false);
  useEffect(() => {
    return () => {
      if (h2hRerollChargedRef.current) {
        h2hRerollChargedRef.current = false;
        void syncH2HRerollCoins();
      }
    };
  }, []);

  const { coins: liveCoins } = useXpProfile();
  const paidRerollsRemaining = Math.max(0, MAX_PAID_REROLLS_PER_RUN - paidRerollsUsed);
  // Use hydrated liveCoins only — never read localStorage during render (SSR mismatch).
  const canPayReroll = liveCoins >= COINS_REROLL_COST;
  // Paid slots stay tappable without coins so Watch ad remains reachable.
  const canRerollTeam = isFranchise
    ? franchise?.reroll === 'team'
    : rerollsAllowed && (freeTeamLeft || paidRerollsRemaining > 0);
  const canRerollEra = isFranchise
    ? franchise?.reroll === 'era'
    : rerollsAllowed && (freeEraLeft || paidRerollsRemaining > 0);

  const rerollAxisLabel = useCallback(
    (freeLeft: boolean) => {
      if (freeLeft) return `Free · ${paidRerollsRemaining} paid left`;
      if (paidRerollsRemaining > 0) {
        return (
          <>
            {paidRerollsRemaining} paid left ·{' '}
            <span className="coin-price">
              <RunCoinIcon size={13} glint={false} />
              {COINS_REROLL_COST}
            </span>
          </>
        );
      }
      return '0 left';
    },
    [paidRerollsRemaining],
  );

  const executeTicketReroll = useCallback((kind: TicketRerollKind) => {
    if (phase !== 'draft' || ticketPrinting || evalStartedRef.current) return;
    if (interactionLockRef.current || slamPayload || pendingAssignRef.current) return;
    if (rerollInFlightRef.current) return;
    if (spinSyncing) return;
    if (!rerollsAllowed) return;
    if (turnMode && !turnRef.current?.myTurn) {
      setStatus('Finish this round before rerolling.');
      return;
    }
    if (!spunTeam || !spunEra) {
      setStatus('Roll a team and era before rerolling.');
      return;
    }
    // Server mid-turn cap is 4; stop before the RPC rejects and burns a free/paid credit.
    if (turnMode && (turnControl?.turnRerollsUsed ?? 0) >= 4) {
      setStatus('No mid-turn rerolls left (4 max this turn).');
      return;
    }
    const freeAvail = kind === 'team' ? freeTeamLeftRef.current : freeEraLeftRef.current;
    if (!freeAvail && paidRerollsUsedRef.current >= MAX_PAID_REROLLS_PER_RUN) {
      setStatus(`No paid rerolls left (${MAX_PAID_REROLLS_PER_RUN} max this run).`);
      return;
    }
    if (rerollsUsedCountRef.current >= MAX_REROLLS_PER_RUN) {
      setStatus(`No rerolls left (${MAX_REROLLS_PER_RUN} max this run).`);
      return;
    }

    rerollInFlightRef.current = true;
    const baseline: SpinPair = { team: spunTeam, era: spunEra };
    const payWith = rerollPayRef.current;
    rerollPayRef.current = 'coins';

    // Instant tap feedback — never wait on the boost RPC for sound/haptic.
    resume();
    playRerollSound();
    hapticTap();
    startWheelSpinSound(WHEEL_SPIN_DURATION_MS);

    let localNext: SpinPair | null = null;
    try {
      localNext = resolveRerollPair(listValidSpinPairs(), baseline, kind);
    } catch (err) {
      console.warn('[BillionTradeEngine] reroll pair failed', err);
      localNext = null;
    }

    const wasFree = kind === 'team' ? freeTeamLeftRef.current : freeEraLeftRef.current;

    const applyReroll = (next: SpinPair, serverPaid: boolean) => {
      activeH2HRerollRef.current = null;
      rejectedH2HRerollRef.current = null;
      const free = kind === 'team' ? freeTeamLeftRef.current : freeEraLeftRef.current;
      // Always consume a free reroll when used; only skip coin spend when the server paid or ad paid.
      if (free) {
        if (kind === 'team') {
          setFreeTeamLeft(false);
          freeTeamLeftRef.current = false;
        } else {
          setFreeEraLeft(false);
          freeEraLeftRef.current = false;
        }
      } else {
        const nextPaid = paidRerollsUsedRef.current + 1;
        paidRerollsUsedRef.current = nextPaid;
        setPaidRerollsUsed(nextPaid);
        if (!serverPaid && payWith !== 'ad' && h2hRerollMatch) {
          const match = h2hRerollRoomId ? legacyH2HRerollKey(h2hRerollRoomId) : h2hRerollMatch;
          const purchase = purchaseH2HReroll(match, kind, COINS_REROLL_COST);
          if (!purchase) {
            setStatus(`Need ${COINS_REROLL_COST} coins to reroll.`);
            paidRerollsUsedRef.current = nextPaid - 1;
            setPaidRerollsUsed(nextPaid - 1);
            releaseRerollLock();
            return;
          }
          h2hRerollChargedRef.current = true;
          const activeReroll = {
            target: next,
            baseline,
            landed: false,
            turnKey: turnRef.current?.turnKey,
          };
          activeH2HRerollRef.current = activeReroll;
          void purchase.promise.then((result) => {
            if (result.status !== 'rejected') return;
            const paid = Math.max(0, paidRerollsUsedRef.current - 1);
            const used = Math.max(0, rerollsUsedCountRef.current - 1);
            paidRerollsUsedRef.current = paid;
            rerollsUsedCountRef.current = used;
            setPaidRerollsUsed(paid);
            setRerollsUsedCount(used);
            if (draftPersistKey) {
              const meta = readH2HDraftMeta(draftPersistKey);
              if (meta) {
                writeH2HDraftMeta(draftPersistKey, {
                  ...meta,
                  paidRerollsUsed: Math.max(0, meta.paidRerollsUsed - 1),
                  rerollsUsedCount: Math.max(0, meta.rerollsUsedCount - 1),
                });
              }
            }
            if (
              activeH2HRerollRef.current === activeReroll &&
              activeReroll.turnKey === turnRef.current?.turnKey &&
              h2hBoardRef.current.phase === 'draft' &&
              !evalStartedRef.current
            ) {
              if (!activeReroll.landed) {
                rejectedH2HRerollRef.current = { target: next, baseline };
              } else if (
                !interactionLockRef.current &&
                !lockInFlightRef.current &&
                !pendingAssignRef.current &&
                h2hBoardRef.current.spunTeam?.id === next.team.id &&
                h2hBoardRef.current.spunEra === next.era
              ) {
                setSpunTeam(baseline.team);
                setSpunEra(baseline.era);
                setOffers([]);
                setSelectedOfferId(null);
                void commitTurnSpin(baseline).catch(() => undefined);
              }
            }
            setStatus(
              result.error === 'INSUFFICIENT_COINS'
                ? `Need ${COINS_REROLL_COST} coins to reroll.`
                : result.error === 'REROLL_LIMIT'
                  ? `No paid rerolls left (${MAX_PAID_REROLLS_PER_RUN} max this run).`
                  : 'Reroll purchase failed. Your coins were restored.',
            );
          });
        } else if (!serverPaid && payWith !== 'ad') {
          if (!spendXpCoins(COINS_REROLL_COST, `reroll:${kind}`, { mirror: false })) {
            setStatus(`Need ${COINS_REROLL_COST} coins to reroll.`);
            paidRerollsUsedRef.current = nextPaid - 1;
            setPaidRerollsUsed(nextPaid - 1);
            releaseRerollLock();
            return;
          }
          if (!isClassicRun) {
            localRerollSpendsRef.current.push(retainLocalCoinSpend(COINS_REROLL_COST));
          }
        }
      }
      if (kind === 'team') teamRerollUsedRef.current = true;
      else eraRerollUsedRef.current = true;
      const nextUsed = rerollsUsedCountRef.current + 1;
      rerollsUsedCountRef.current = nextUsed;
      setRerollsUsedCount(nextUsed);
      setRerollTarget(next);
      lockInteractions();
      setSelectedOfferId(null);
      setMovingFrom(null);
      pendingDoubleDraftRef.current = null;
      const lostSwap = swapModeRef.current;
      if (lostSwap) {
        swapModeRef.current = false;
        setSwapMode(false);
      }
      // Drop the previous board immediately so a team/era reroll cannot flash the
      // old roster (Brunson on a 2010s Knicks ticket, Heat under Timberwolves, etc.).
      setOffers([]);
      if (useClassicDraftChrome) {
        setRerollFrom(baseline);
        setBoothRerolling(true);
        setBoothReroll(kind);
      } else {
        setHeaderReroll(kind);
      }
      const paidLeft = Math.max(0, MAX_PAID_REROLLS_PER_RUN - paidRerollsUsedRef.current);
      setStatus(
        lostSwap
          ? kind === 'team'
            ? `Rerolling team… Player Swap lost. (${paidLeft} paid left)`
            : `Rerolling era… Player Swap lost. (${paidLeft} paid left)`
          : kind === 'team'
            ? `Rerolling team… (${paidLeft} paid left)`
            : `Rerolling era… (${paidLeft} paid left)`,
      );
    };

    const hasServerRun = !h2hRerollMatch && Boolean(getActiveClassicRunId());
    if (!localNext && !hasServerRun) {
      setStatus(
        kind === 'team'
          ? 'No other team available for this era.'
          : 'No other era available for this team.',
      );
      releaseRerollLock();
      return;
    }

    // Show the deduction on the tap itself; the server only confirms it.
    const serverRerollPaid = hasServerRun && !wasFree && payWith !== 'ad';
    const rerollSpend = serverRerollPaid
      ? beginCoinSpend(COINS_REROLL_COST, `reroll:${kind}`)
      : hasServerRun
        ? beginCoinSpend(0)
        : null;

    // Start reels immediately with a local destination when we have one.
    // Signed-in Classic keeps the list closed until the server board replaces that preview.
    if (hasServerRun) setRerollAwaitingServer(true);
    if (localNext) {
      applyReroll(localNext, hasServerRun);
    }

    void (async () => {
      if (hasServerRun) {
        let server = await consumeClassicBoost(
          getActiveClassicRunId()!,
          kind === 'team' ? 'reroll_team' : 'reroll_era',
        );
        if (!server.spin) {
          server = await consumeClassicBoost(
            getActiveClassicRunId()!,
            kind === 'team' ? 'reroll_team' : 'reroll_era',
          );
        }
        if (server.spin || typeof server.coinsBalance === 'number') {
          settleCoinSpend(rerollSpend, server.coinsBalance);
        }
        if (server.spin) {
          if (!localNext) applyReroll(server.spin, true);
          else setRerollTarget(server.spin);
          setRerollAwaitingServer(false);
          return;
        }
        const open = await replayOpenClassicBoard();
        if (open) {
          if (!localNext) applyReroll(open, true);
          else setRerollTarget(open);
          setRerollAwaitingServer(false);
          return;
        }
        // Server never named a board. Put the previous team back and reopen its list.
        setRerollTarget(baseline);
        setRerollAwaitingServer(false);
        if (!localNext) {
          setBoothRerolling(false);
          releaseRerollLock();
          unlockInteractions();
        }
        if (typeof server.coinsBalance !== 'number') cancelCoinSpend(rerollSpend);
        setStatus('Reroll did not land. Pick from this board or try again.');
        return;
      }
      if (!localNext) {
        setStatus(
          kind === 'team'
            ? 'No other team available for this era.'
            : 'No other era available for this team.',
        );
        releaseRerollLock();
      }
    })();
  }, [
    phase,
    ticketPrinting,
    resume,
    spunTeam,
    spunEra,
    slamPayload,
    lockInteractions,
    releaseRerollLock,
    useClassicDraftChrome,
    isClassicRun,
    h2hRerollMatch,
    h2hRerollRoomId,
    draftPersistKey,
    commitTurnSpin,
    rerollsAllowed,
    spinSyncing,
    turnMode,
    turnControl?.turnRerollsUsed,
  ]);

  /** Beat the Pro: the server says where this reroll lands, and it never costs anything. */
  const rerollFranchiseBoard = useCallback(
    async (kind: TicketRerollKind) => {
      const ask = franchise?.onReroll;
      if (!ask || franchise.reroll !== kind || !spunTeam || !spunEra) return;
      if (rerollInFlightRef.current || interactionLockRef.current || slamPayload || pendingAssignRef.current) return;
      rerollInFlightRef.current = true;
      lockInteractions();
      resume();
      playRerollSound();
      hapticTap();
      const baseline: SpinPair = { team: spunTeam, era: spunEra };
      const next = await ask(kind).catch(() => null);
      if (!next) {
        unlockInteractions();
        releaseRerollLock();
        return;
      }
      startWheelSpinSound(WHEEL_SPIN_DURATION_MS);
      setRerollTarget(next);
      setRerollFrom(baseline);
      setSelectedOfferId(null);
      setMovingFrom(null);
      setOffers([]);
      setBoothRerolling(true);
      setBoothReroll(kind);
    },
    [franchise, lockInteractions, releaseRerollLock, resume, slamPayload, spunEra, spunTeam, unlockInteractions],
  );

  const handleTicketReroll = useCallback(
    (kind: TicketRerollKind) => {
      if (isFranchise) {
        void rerollFranchiseBoard(kind);
        return;
      }
      const free = kind === 'team' ? freeTeamLeftRef.current : freeEraLeftRef.current;
      if (free) {
        rerollPayRef.current = 'coins';
        executeTicketReroll(kind);
        return;
      }
      setSpendConfirm({
        kind: 'reroll',
        rerollKind: kind,
        title: kind === 'team' ? 'Reroll team?' : 'Reroll era?',
        copy: `${paidRerollsRemaining} paid reroll${paidRerollsRemaining === 1 ? '' : 's'} left this run.`,
      });
    },
    [executeTicketReroll, isFranchise, paidRerollsRemaining, rerollFranchiseBoard],
  );

  // Load era board AFTER spin completes — never during reel frames.
  useEffect(() => {
    if (!spunTeam || !spunEra || ticketPrinting) return;
    let cancelled = false;
    const team = spunTeam;
    const era = spunEra;
    const names = rosteredNames;

    const build = () => {
      if (cancelled) return;
      try {
        const next = buildEraRoster(team, era).filter(
          (p) =>
            !names.has(normalizePlayerName(p.name)) &&
            p.teamId === team.id &&
            (p.sourceEra ?? era) === era,
        );
        if (cancelled) return;
        setOffers(next);
        if (next.length === 0) {
          setStatus(
            `${team.fullName} · ${era} — no available players. Reroll or go back.`,
          );
          return;
        }
        setStatus(
          `${team.fullName} · ${era} — pick a player, then tap an open circle.`,
        );
      } catch (err) {
        console.warn('[BillionTradeEngine] Failed to load era roster', err);
        if (!cancelled) {
          setOffers([]);
          setStatus('Could not load that roster. Try a reroll.');
        }
      }
    };

    // Yield one frame so spin land paint lands first
    const t = window.setTimeout(build, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [spunTeam, spunEra, ticketPrinting, rosteredNames, restoredBoardRevision]);

  const availableOffers = useMemo(
    () =>
      offers.filter(
        (p) =>
          !rosteredIds.has(p.id) &&
          !rosteredNames.has(normalizePlayerName(p.name)),
      ),
    [offers, rosteredIds, rosteredNames],
  );

  // Drop selection if the chosen player can no longer open-place or (in swap) replace a seat.
  useEffect(() => {
    if (!selectedOfferId) return;
    const selected = offers.find((p) => p.id === selectedOfferId);
    if (!selected) return;
    const canOpen = openPositions.some((pos) => playerFitsSlot(selected, pos));
    const canSwap =
      swapMode &&
      LINEUP_POSITIONS.some((pos) => Boolean(slots[pos]) && swapFitsSeat(selected, pos));
    if (!canOpen && !canSwap) setSelectedOfferId(null);
  }, [offers, openPositions, selectedOfferId, slots, swapMode]);

  const resetTableForNextPick = useCallback(() => {
    activeH2HRerollRef.current = null;
    rejectedH2HRerollRef.current = null;
    unlockInteractions();
    setSheetDismissed(false);
    setSpunTeam(null);
    setSpunEra(null);
    setTicketPrinting(false);
    setOffers([]);
    setSelectedOfferId(null);
    setMovingFrom(null);
    setHeaderReroll(null);
    pendingDoubleDraftRef.current = null;
    if (swapModeRef.current) {
      swapModeRef.current = false;
      setSwapMode(false);
    }
    // Rerolls are once per run — do not refresh between tickets.
    setStatus('Tap SPIN for your next team and era.');
  }, [unlockInteractions]);

  const finishPickPlacement = useCallback(
    async (
      targetSlot: Position,
      player: ValuedPlayer & { era?: DecadeEra },
      opts?: { skipReset?: boolean },
    ) => {
      lockInteractions();
      const priorCount = rosterList(slots).length;
      if (priorCount === 4) {
        fourPlayerTotalBeforeFifthRef.current = rosterList(slots).reduce(
          (sum, p) => sum + getDollarValue(p),
          0,
        );
      }

      const nextSlots: RosterSlots = { ...slots, [targetSlot]: player };
      const full = LINEUP_POSITIONS.every((pos) => nextSlots[pos]);
      setSlots(nextSlots);
      // Fifth pick must land on the server before evaluation/submit (Bank + Trivia path).
      if (isClassicRun && spunTeam && spunEra) {
        lastClassicPickRef.current = { playerId: player.id, slot: targetSlot, team: spunTeam, era: spunEra };
      }
      const pickGen = getClassicSessionGeneration();
      const pickPromise = commitClassicPick(player.id, targetSlot);
      if (!full) void pickPromise;
      setSelectedOfferId(null);
      setMovingFrom(null);
      setJustFilledSlot(targetSlot);
      window.setTimeout(() => {
        setJustFilledSlot((current) => (current === targetSlot ? null : current));
      }, 600);

      // Simultaneous 1V1 + Classic: lock every seat immediately (Double Draft included).
      if (isSynced && onPickLock) {
        pendingLockSlotsRef.current.add(targetSlot);
        syncedSlotSetRef.current.add(targetSlot);
        const era = (player.era ?? spunEra ?? '2020s') as DecadeEra;
        const { selection, rawValue } = playerToH2HPick(
          player,
          targetSlot,
          era,
          spunTeam,
        );
        pendingDoubleDraftRef.current = null;
        void onPickLock(targetSlot as H2HPosition, selection, rawValue).catch(() => {
          pendingLockSlotsRef.current.delete(targetSlot);
          syncedSlotSetRef.current.delete(targetSlot);
          setSlots((prev) => ({ ...prev, [targetSlot]: null }));
          setStatus('Pick failed to sync — tap the circle again.');
          unlockInteractions();
        });
      }

      if (full) {
        if (isSynced && deferOnlineReveal) {
          setStatus(isFranchise ? 'Lineup complete.' : 'Lineup locked — waiting for opponent…');
          resetTableForNextPick();
          return;
        }
        if (evalStartedRef.current) return;
        evalStartedRef.current = true;
        setStatus(
          isH2H
            ? 'Lineup complete — value showdown…'
            : 'Lineup complete — valuing your five…',
        );
        const startReveal = () => {
          if (useClassicDraftChrome && !deferOnlineReveal) {
            if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
            setSpunTeam(null);
            setSpunEra(null);
            setOffers([]);
            setSelectedOfferId(null);
            setMovingFrom(null);
            if (isClassicRun) {
              setSheetDismissed(true);
              setPostRunStep('evaluation');
              setRunRewards(null);
              setTriviaEligibilityUi('pending');
              pendingTriviaContinueRef.current = false;
              triviaOpenedRef.current = false;
              evaluationSettledRef.current = false;
              triviaEligibilityRef.current = 'pending';
              settledTeamValueRef.current = 0;
              setTriviaWaiting(false);
              setTriviaOpen(false);
              // Hold Web Audio across the arena roll — iOS suspends the context before timer SFX.
              const audioHoldMs =
                (reduceMotion ? 0 : arenaLayout ? 760 + ARENA_ROLL_MS : 480) + 2200;
              primeGameAudioForDelayedSfx(audioHoldMs);
              // Fifth jersey lands → the arena turns over to the evaluation.
              resetTimerRef.current = window.setTimeout(() => {
                setArenaBlackout(true);
                resetTimerRef.current = window.setTimeout(
                  () => setPhase('reveal'),
                  reduceMotion ? 0 : arenaLayout ? ARENA_ROLL_MS : 300,
                );
              }, reduceMotion ? 0 : arenaLayout ? 760 : 320);
            } else if (EXPERIMENTAL_DRAFT_HUB_CARDS) {
              resetTimerRef.current = window.setTimeout(() => {
                setCourtAnalyze(true);
              }, reduceMotion ? 40 : 150);
            } else {
              resetTimerRef.current = window.setTimeout(() => {
                setPhase('reveal');
              }, reduceMotion ? 80 : 480);
            }
            return;
          }
          setSpunTeam(null);
          setSpunEra(null);
          setOffers([]);
          setPhase('reveal');
        };
        if (isClassicRun && getActiveClassicRunId()) {
          void (async () => {
            let ok = await pickPromise;
            if (pickGen !== getClassicSessionGeneration()) return;
            if (!ok) ok = await commitClassicPick(player.id, targetSlot);
            if (pickGen !== getClassicSessionGeneration()) return;
            if (!ok && serverHasClassicPick(player.id, targetSlot)) ok = true;
            if (!ok) {
              evalStartedRef.current = false;
              dropFailedClassicPick(targetSlot);
              lastClassicPickRef.current = null;
              if (!reconcileClassicSlots('fifth-pick-rejected', player)) {
                setSlots((prev) => ({ ...prev, [targetSlot]: null }));
              }
              logClassicDraft('rollback', { reason: 'fifth-pick-rejected', playerId: player.id, slot: targetSlot });
              setSheetDismissed(false);
              setSheetOpen(true);
              unlockInteractions();
              setStatus('Couldn’t save that pick. Choose a player from this board.');
              return;
            }
            reconcileClassicSlots('fifth-pick-saved', player);
            lastClassicPickRef.current = null;
            startReveal();
          })();
          return;
        }
        void pickPromise;
        startReveal();
        return;
      }

      setStatus(`${player.name} locked at ${POSITION_LABELS[targetSlot]}.`);
      if (opts?.skipReset) return;

      // Double Draft: stay on the same team/era for the second pick.
      if (doubleDraftLeft > 1) {
        if (isClassicRun && getActiveClassicRunId()) {
          const saved = await pickPromise;
          if (pickGen !== getClassicSessionGeneration()) return;
          if (!saved) setStatus('Couldn’t save that pick. Tap the player again.');
        }
        setDoubleDraftLeft((n) => Math.max(0, n - 1));
        setOffers((prev) => prev.filter((p) => p.id !== player.id));
        setSheetDismissed(false);
        setSheetOpen(true);
        unlockInteractions();
        setStatus((current) =>
          current?.startsWith('Couldn’t save')
            ? current
            : 'Double Draft — pick your second player from this roll.',
        );
        return;
      }
      if (doubleDraftLeft === 1) {
        setDoubleDraftLeft(0);
      }

      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      // Classic: paint the filled jersey first; remount the booth once that frame is out.
      if (useClassicDraftChrome) setSheetDismissed(true);
      // Keep post-place reset short — jersey fill already painted synchronously above.
      const resetMs = useClassicDraftChrome
        ? reduceMotion
          ? 0
          : 90
        : reduceMotion
          ? 40
          : 160;
      resetTimerRef.current = window.setTimeout(
        () => {
          // Unlock SPIN as soon as the jersey is painted. The next roll waits
          // for this save, so a slow pick no longer freezes the button.
          resetTableForNextPick();
          if (isClassicRun && getActiveClassicRunId()) {
            void pickPromise.then(async (saved) => {
              if (pickGen !== getClassicSessionGeneration()) return;
              const missed = lastClassicPickRef.current;
              if (saved || (missed && serverHasClassicPick(missed.playerId, missed.slot))) {
                if (missed) reconcileClassicSlots('pick-confirmed');
                lastClassicPickRef.current = null;
                return;
              }
              if (!missed) return;
              // Same action id: a lost reply must not erase a pick the server already stored.
              const replayed = await commitClassicPick(missed.playerId, missed.slot);
              if (pickGen !== getClassicSessionGeneration()) return;
              if (replayed || serverHasClassicPick(missed.playerId, missed.slot)) {
                reconcileClassicSlots('pick-recovered');
                lastClassicPickRef.current = null;
                logClassicDraft('pick-kept-after-retry', { playerId: missed.playerId, slot: missed.slot });
                return;
              }
              // A new spin already started. resolveClassicRoll will reconcile against the server.
              if (ticketPrintingRef.current) {
                logClassicDraft('rollback-deferred-spin', { playerId: missed.playerId, slot: missed.slot });
                return;
              }
              dropFailedClassicPick(missed.slot);
              lastClassicPickRef.current = null;
              if (!reconcileClassicSlots('pick-rejected')) {
                setSlots((prev) => (prev[missed.slot]?.id === missed.playerId ? { ...prev, [missed.slot]: null } : prev));
              }
              const open = await replayOpenClassicBoard();
              if (pickGen !== getClassicSessionGeneration()) return;
              setSpunTeam(open?.team ?? missed.team);
              setSpunEra(open?.era ?? missed.era);
              setTicketPrinting(false);
              setBoothRerolling(false);
              setSheetDismissed(false);
              setSheetOpen(true);
              unlockInteractions();
              logClassicDraft('rollback', {
                reason: 'server-rejected',
                playerId: missed.playerId,
                slot: missed.slot,
                restored: open ? `${open.team.id} ${open.era}` : 'client-board',
              });
              setStatus('Couldn’t save that pick. Choose a player from this board.');
            });
          }
        },
        resetMs,
      );
    },
    [
      arenaLayout,
      deferOnlineReveal,
      doubleDraftLeft,
      isClassicRun,
      isFranchise,
      isH2H,
      isSynced,
      lockInteractions,
      onPickLock,
      reduceMotion,
      reconcileClassicSlots,
      resetTableForNextPick,
      slots,
      spunEra,
      spunTeam,
      unlockInteractions,
      useClassicDraftChrome,
      account.status,
    ],
  );

  const runPayoutRef = useCallback(() => {
    runRefRef.current ??= newRunRef();
    return runRefRef.current;
  }, []);

  const applyPerk = useCallback(
    (id: PerkId) => {
      if (!perksAllowed || evalStartedRef.current || phase !== 'draft') return;
      if (usedPerksRef.current[id]) {
        setStatus('That perk was already used this run.');
        return;
      }
      if (id === 'xray' && xrayActive) return;
      if (id === 'double_draft' && doubleDraftLeft > 0) return;
      if (id === 'player_swap' && swapModeRef.current) return;
      if (id === 'player_swap') {
        const rostered = rosterList(slots).length;
        if (!spunTeam || !spunEra || ticketPrinting || boothRerolling || spinSyncing || rostered < 1) {
          setStatus('Player Swap needs a landed roll and at least one drafted player.');
          return;
        }
        if (turnMode && !turnRef.current?.myTurn) {
          playReject();
          setStatus('Finish this round before swapping.');
          return;
        }
        // Charge only when the swap lands — spin/reroll can cancel free.
        if (!canAffordPerk(id) && getPerkStock(id) <= 0) {
          playReject();
          setStatus('Need 100 coins for that perk.');
          return;
        }
        hapticMedium();
        swapModeRef.current = true;
        setSwapMode(true);
        setMovingFrom(null);
        setStatus(
          'Player Swap — pick a rolled player, then tap a drafted jersey they can play (or an open seat to place instead).',
        );
        return;
      }
      if (id === 'double_draft') {
        const open = LINEUP_POSITIONS.filter((pos) => !slots[pos]).length;
        if (open < 2) {
          playReject();
          setStatus('Double Draft needs two open lineup seats.');
          return;
        }
        if (turnMode && !turnRef.current?.myTurn) {
          playReject();
          setStatus('Finish this round before Double Draft.');
          return;
        }
      }
      if (!purchasePerkActivation(id, isClassicRun ? runPayoutRef() : null)) {
        playReject();
        setStatus('Need 100 coins for that perk.');
        return;
      }
      hapticMedium();
      const nextUsed = { ...usedPerksRef.current, [id]: true };
      usedPerksRef.current = nextUsed;
      setUsedPerks(nextUsed);
      if (id === 'xray') {
        setXrayActive(true);
        setStatus('X-Ray Vision on — player values revealed for this run.');
      } else {
        setDoubleDraftLeft(2);
        setStatus('Double Draft — pick two players from the same team/era.');
        // Online simultaneous: tell the server this round's quota is 2 (idempotent).
        if (turnMode && turnRef.current?.onActivateDoubleDraft) {
          void Promise.resolve(turnRef.current.onActivateDoubleDraft()).catch(() => {
            setStatus('Double Draft is on — if the second pick fails, place again.');
          });
        }
      }
    },
    [
      boothRerolling,
      doubleDraftLeft,
      isClassicRun,
      perksAllowed,
      phase,
      playReject,
      runPayoutRef,
      slots,
      spinSyncing,
      spunEra,
      spunTeam,
      ticketPrinting,
      turnMode,
      xrayActive,
    ],
  );

  const handleActivatePerk = useCallback(
    (id: PerkId) => {
      if (!perksAllowed || evalStartedRef.current || phase !== 'draft') return;
      if (usedPerksRef.current[id]) {
        setStatus('That perk was already used this run.');
        return;
      }
      if (id === 'xray' && xrayActive) return;
      if (id === 'double_draft' && doubleDraftLeft > 0) return;
      if (id === 'player_swap' && swapModeRef.current) return;
      if (id === 'player_swap') {
        const rostered = rosterList(slots).length;
        if (!spunTeam || !spunEra || ticketPrinting || boothRerolling || spinSyncing || rostered < 1) {
          setStatus('Player Swap needs a landed roll and at least one drafted player.');
          return;
        }
      }
      if (!canAffordPerk(id) && getPerkStock(id) <= 0) {
        playReject();
        setStatus('Need 100 coins for that perk.');
        return;
      }
      applyPerk(id);
    },
    [
      applyPerk,
      boothRerolling,
      doubleDraftLeft,
      perksAllowed,
      phase,
      playReject,
      slots,
      spinSyncing,
      spunEra,
      spunTeam,
      ticketPrinting,
      xrayActive,
    ],
  );

  const markTriviaEvaluationSettled = useCallback((teamValue: number) => {
    const next = lockSettledTriviaTotal(
      {
        evaluationSettled: evaluationSettledRef.current,
        settledTotal: settledTeamValueRef.current,
        eligibility: triviaEligibilityRef.current,
      },
      teamValue,
    );
    if (!next.lockedNow) return;
    evaluationSettledRef.current = true;
    settledTeamValueRef.current = next.settledTotal;
    triviaEligibilityRef.current = next.eligibility;
    setTriviaEligibilityUi(next.eligibility);
  }, []);

  /** Evaluation CONTINUE / BUILD ANOTHER → Trivia ($1B+) or new run (under $1B). */
  const continueFromEvaluation = useCallback(() => {
    const goRewards = () => {
      pendingTriviaContinueRef.current = false;
      setTriviaWaiting(false);
      setPostRunStep('rewards');
    };
    const buildAnother = () => {
      pendingTriviaContinueRef.current = false;
      setTriviaWaiting(false);
      triviaOpenedRef.current = true;
      const again = onPlayAgain ?? onExit;
      again();
    };
    // Classic: gate Trivia on settled total AND a verified server run (Bank + trivia_issue).
    // Prefer the secure session UUID so trivia_issue(p_session_id) resolves immediately.
    const runRef = isClassicRun
      ? getActiveClassicRunId() ?? runPayoutRef()
      : runRefRef.current;
    const decision = decideTriviaGate({
      isClassicRun,
      evaluationSettled: evaluationSettledRef.current,
      settledTotal: settledTeamValueRef.current,
      eligibility: triviaEligibilityRef.current,
      runRef,
      triviaOpened: triviaOpenedRef.current,
      triviaOpen,
      submitStatus:
        account.status === 'permanent' ? classicSubmitStatusRef.current : 'ok',
      verifiedValue:
        account.status === 'permanent' ? classicVerifiedValueRef.current : settledTeamValueRef.current,
    });
    if (decision.action === 'ignore') {
      // Already opened / in progress — never bounce away.
      return;
    }
    if (decision.action === 'wait') {
      // Durable resume when classic submit lands (submitTick).
      pendingTriviaContinueRef.current = true;
      setTriviaWaiting(true);
      return;
    }
    if (decision.action === 'open') {
      pendingTriviaContinueRef.current = false;
      triviaOpenedRef.current = true;
      pendingPlayAgainRef.current = null;
      setTriviaWaiting(false);
      setTriviaRunRef(decision.runRef);
      setTriviaOpen(true);
      return;
    }
    // Skip Trivia: Run Rewards for $1B+ finishes. A failed run opens no shot.
    if (settledTeamValueRef.current >= BILLION_GOAL) goRewards();
    else buildAnother();
  }, [account.status, isClassicRun, onExit, onPlayAgain, runPayoutRef, triviaOpen, submitTick]);

  useEffect(() => {
    if (submitTick === 0) return;
    if (!pendingTriviaContinueRef.current) return;
    if (triviaOpenedRef.current || triviaOpen) return;
    continueFromEvaluation();
  }, [submitTick, continueFromEvaluation, triviaOpen]);

  /** Bonus shot finished / skipped → Run Rewards (final step). */
  const finishTrivia = useCallback(
    (payload: { triviaBonus: number; shot: BonusShotOutcome }) => {
      if (!triviaOpen) return;
      setTriviaOpen(false);
      const bonus = Math.max(0, Math.round(payload.triviaBonus || 0));
      setRunRewards((prev) =>
        prev
          ? { ...prev, triviaBonus: bonus, shot: payload.shot }
          : {
              coins: 0,
              xpGained: 0,
              fromTotalXp: 0,
              toTotalXp: 0,
              fromLevel: 1,
              toLevel: 1,
              bankRollover: rolloverFor(
                classicVerifiedValueRef.current ?? settledTeamValueRef.current,
              ),
              franchiseBonus: 0,
              triviaBonus: bonus,
              shot: payload.shot,
              deposit: account.status === 'permanent' ? 'pending' : 'confirmed',
              coinsBefore: getXpCoins(),
            },
      );
      pendingPlayAgainRef.current = null;
      // Defer so the trivia portal can unmount cleanly first.
      window.setTimeout(() => setPostRunStep('rewards'), 0);
    },
    [account.status, triviaOpen],
  );

  /** Non-classic reveal / rewards BUILD ANOTHER — start a new run. */
  const requestPlayAgain = useCallback(() => {
    const again = onPlayAgain ?? onExit;
    again();
  }, [onExit, onPlayAgain]);

  /** Leave post-run without opening Trivia again (starts a new run). */
  const skipTriviaAndReplay = useCallback(() => {
    if (triviaOpen) return;
    triviaOpenedRef.current = true;
    const again = onPlayAgain ?? onExit;
    again();
  }, [onExit, onPlayAgain, triviaOpen]);

  // Keep hub overlays (XP, etc.) from covering trivia while it's open over results.
  useEffect(() => {
    if (!triviaOpen) return;
    return holdInterruptions();
  }, [triviaOpen]);

  /**
   * Once per Classic run: Rollover is always written to the on-device ledger (guests display
   * it directly; signed-in keep a persisted floor until the server trigger catches up).
   */
  const recordClassicRun = useCallback(
    (total: number, achievementIds: string[], finalSlots: RosterSlots) => {
      if (!isClassicRun || runRecordedRef.current) return;
      runRecordedRef.current = true;
      const runRef = runPayoutRef();
      const local = account.status !== 'permanent';
      // Guests keep the on-device ledger. Permanent Bank posts only after verified submit
      // (see finishRun) so phantom +$XM cannot appear then vanish off the public board.
      if (local) {
        payLocalRollover(runRef, total);
      }
      // XP credits here (idempotent on runRef). Presentation moves to Run Rewards.
      const coinsBefore = getXpCoins();
      const award = awardClassicRunXp(runRef, total);
      const breakdown = award.breakdown ?? calculateClassicRunRewards(total, playedXpMultiplier());
      const profile = award.profile ?? getXpProfile();
      const endProgress = progressFromTotalXp(profile.totalXp);
      setRunRewards({
        coins: award.displayCoins ?? breakdown.coins,
        xpGained: breakdown.total,
        fromTotalXp: award.fromTotalXp ?? Math.max(0, profile.totalXp - breakdown.total),
        toTotalXp: award.toTotalXp ?? profile.totalXp,
        fromLevel: award.fromLevel ?? endProgress.level,
        toLevel: award.toLevel ?? endProgress.level,
        bankRollover: rolloverFor(total),
        franchiseBonus: 0,
        triviaBonus: 0,
        shot: 'skipped',
        // Guests bank on this device, which just happened. Accounts wait for the server ledger.
        deposit: local ? 'confirmed' : 'pending',
        xpKey: `classic:${runRef}`,
        coinsBefore,
      });
      // Offline Dynasty preview records the run here (the server records real accounts' runs).
      if (isDynastyPreview()) {
        const ids = LINEUP_POSITIONS.flatMap((pos) => (finalSlots[pos] ? [finalSlots[pos]!.id] : []));
        if (ids.length === 5) previewRecordRun(runRef, ids, total);
      }
    },
    [account.status, isClassicRun, runPayoutRef],
  );

  const finishRun = useCallback(
    (nextSlots: RosterSlots, value: number) => {
      const lineup = pricedLineup(nextSlots);
      const seatTotal = lineup.reduce((sum, player) => sum + player.dollarValue, 0);
      const total = seatTotal > 0 ? seatTotal : value;

      const { best, isNewBest } = saveBestRosterValue(total);
      setPersonalBest(best);
      setIsNewPersonalBest(isNewBest);

      const rank = getWorldRank(total);
      setWorldRank(rank);
      saveBestWorldRank(rank);

      if (isClassicRun) {
        recordClassicRun(total, [], nextSlots);
        // Mount-local payout key — never fall back to a stale module session UUID after
        // classic_run_submit already cleared it (idempotent replay pays $0 Bank).
        const runRef = runPayoutRef();
        classicSubmitStatusRef.current = 'pending';
        classicVerifiedValueRef.current = null;
        setClassicSubmitUi('pending');
        // Guest clipboard: count the local finish immediately (no leaderboard verify).
        if (account.status !== 'permanent') {
          void import('@/lib/tradeup/triviaRun/api')
            .then((m) => m.noteClassicDailyProgress())
            .catch(() => {});
        }
        // Do not set triviaWaiting here — only after the player taps CONTINUE and the
        // gate says wait. Clearing a premature waiting flag used to skip Trivia resume.
        // Prefer session submit; always fall back to lineup RPC so Bank can post.
        // Retry once — incomplete fifth-pick / transient RPC failures are common.
        void withTimeout(
          (async () => {
            const attempt = async () => {
              await settleClassicPickCommits();
              const sessionId = getActiveClassicRunId();
              if (sessionId) {
                // Keep the mount ref aligned with the live session before submit.
                runRefRef.current = sessionId;
                const submitted = await completeClassicRunSession();
                if (submitted.ok) {
                  if (typeof submitted.coinsBalance === 'number') {
                    const { setXpCoins } = await import('@/lib/tradeup/xp');
                    setXpCoins(submitted.coinsBalance);
                  }
                  return {
                    ok: true as const,
                    verifiedValue: submitted.verifiedValue ?? total,
                    isNewBest: false,
                    verifiedBest: submitted.verifiedValue ?? total,
                    clientRunId: sessionId,
                    runId: submitted.runId,
                  };
                }
              }
              // Fallback must use this mount's payout ref — not a completed session id.
              const fallbackRef = runRefRef.current ?? runRef;
              return submitVerifiedClassicLineup(lineup, fallbackRef).then(async (r) => {
                if (!r.ok) return r;
                // The fallback records the run. Pull the server balance so the 15 coins land.
                const { syncCloudCoinsIntoLocal } = await import('@/lib/tradeup/xp');
                await syncCloudCoinsIntoLocal({ absolute: true });
                return { ...r, clientRunId: fallbackRef };
              });
            };
            let result = await attempt();
            if (!result.ok && !('skipped' in result && result.skipped)) {
              await new Promise((r) => window.setTimeout(r, 400));
              result = await attempt();
            }
            return result;
          })(),
          SUBMIT_TIMEOUT_MS,
          { ok: false as const, message: 'timeout' },
        ).then((result) => {
          const skipped = !result.ok && 'skipped' in result && Boolean(result.skipped);
          const nextStatus: ClassicSubmitStatus = result.ok
            ? 'ok'
            : skipped
              ? 'skipped'
              : 'failed';
          classicSubmitStatusRef.current = nextStatus;
          setRunRewards((prev) =>
            prev && prev.deposit === 'pending'
              ? { ...prev, deposit: result.ok ? 'posted' : 'failed' }
              : prev,
          );
          classicVerifiedValueRef.current = result.ok ? result.verifiedValue : null;
          setClassicSubmitUi(nextStatus);
          setClassicVerifiedUi(result.ok ? result.verifiedValue : null);
          // Keep triviaWaiting if CONTINUE is pending resume; continueFromEvaluation clears it.
          if (!pendingTriviaContinueRef.current) {
            setTriviaWaiting(false);
          }
          setSubmitTick((n) => n + 1);
          const creditedRef =
            result.ok && 'clientRunId' in result && typeof result.clientRunId === 'string' && result.clientRunId
              ? result.clientRunId
              : runRefRef.current ?? runRef;
          if (result.ok) {
            // Server classic_rollover_pay uses verified_value only — never inflate with
            // client settled total (that phantom gap snaps Home down at ~10s floor expiry).
            const verifiedSurplus = classicRolloverOptimisticAmount(result.verifiedValue);
            const settledSurplus = rolloverFor(settledTeamValueRef.current);
            if (settledSurplus > verifiedSurplus) {
              console.info('[classic] bank optimistic using verified only', {
                verifiedSurplus,
                settledSurplus,
              });
            }
            if (verifiedSurplus > 0) {
              const credited = announceOptimisticBankCreditForRun(creditedRef, verifiedSurplus, {
                source: 'classic_rollover',
                verifiedAmount: verifiedSurplus,
                settledAmount: settledSurplus,
                submitOutcome: 'ok',
              });
              if (!credited) {
                console.info('[classic] bank optimistic skipped (duplicate run ref)');
              }
            }
            // Franchise Classic bonus stays off the run UI until the tycoon update is live.
            const serverRunId =
              'runId' in result && typeof result.runId === 'string' ? result.runId : null;
            const readCredits = async () => {
              const first = await fetchClassicRunBankCreditsWithRetry(serverRunId);
              if (first.rollover > 0 || verifiedSurplus <= 0) return first;
              // Ledger entry not visible yet: keep looking, so the recap can confirm the deposit.
              return fetchClassicRunBankCreditsWithRetry(serverRunId, { attempts: 8, delayMs: 1500 });
            };
            void readCredits().then((credits) => {
              const franchiseUi = isFranchiseTycoonUiEnabled();
              const franchise = franchiseUi ? Math.max(0, Math.round(credits.franchiseBonus || 0)) : 0;
              const ledgerRollover = Math.max(0, Math.round(credits.rollover || 0));
              // Re-read the balance along with the confirmation, so the recap counts to the right total.
              if (ledgerRollover > 0) window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
              if (verifiedSurplus <= 0) {
                // Verified at exactly $1B (or under it): there is no surplus to post.
                setRunRewards((prev) => (prev ? { ...prev, bankRollover: 0, deposit: 'confirmed' } : prev));
              }
              if (ledgerRollover > 0 || franchise > 0) {
                setRunRewards((prev) =>
                  prev
                    ? {
                        ...prev,
                        bankRollover: ledgerRollover > 0 ? ledgerRollover : prev.bankRollover,
                        franchiseBonus: franchise,
                        deposit: ledgerRollover > 0 ? 'confirmed' : prev.deposit,
                      }
                    : prev,
                );
              }
              if (franchise > 0) {
                announceOptimisticBankCreditForRun(`${creditedRef}:tycoon`, franchise, {
                  source: 'tycoon_classic_bonus',
                  verifiedAmount: franchise,
                  submitOutcome: 'ok',
                });
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
                }
              }
            });
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
            }
            void import('@/lib/tradeup/triviaRun/api')
              .then((m) => m.noteClassicDailyProgress())
              .catch(() => {});
            void import('@/lib/account/leaderboardRealtime')
              .then((m) => {
                m.invalidateLeaderboard();
                window.setTimeout(() => m.invalidateLeaderboard(), 800);
                window.setTimeout(() => m.invalidateLeaderboard(), 2500);
              })
              .catch(() => {});
          }
          if (!result.ok && !skipped) {
            console.error('[classic] leaderboard submit did not land', result);
          }
        });
      }

      if (total >= BILLION_GOAL) {
        if (isClassicRun) {
          saveBillionRun(lineup, total);
        }
        // Result SFX is owned by the reveal UI (results_celebration).
        onWin?.();
        setStatus(`Dynasty complete · ${formatDollarsExact(total)}`);
      } else {
        setStatus(`Board full at ${formatDollarsExact(total)} — short of ${formatDollarsExact(BILLION_GOAL)}.`);
      }

      return { personalBest: best, isNewPersonalBest: isNewBest, worldRank: rank };
    },
    [account.status, circuit, isClassicRun, onWin, recordClassicRun, runPayoutRef],
  );

  const handleCourtAnalyzeComplete = useCallback(() => {
    setCourtAnalyze(false);
    setRevealSkipAnalyze(true);
    setPhase('reveal');
  }, []);

  const handleTotalSettled = useCallback(
    (payload: { teamValue: number }) => {
      if (!isClassicRun) return;
      // Lock settled total for Trivia as soon as evaluation finishes counting.
      markTriviaEvaluationSettled(payload.teamValue);
      // Achievements/challenges retired — no unlock toasts or Bank cash from this path.
      const seatTotal = pricedLineup(slots).reduce((sum, player) => sum + player.dollarValue, 0);
      recordClassicRun(seatTotal > 0 ? seatTotal : payload.teamValue, [], slots);
    },
    [isClassicRun, markTriviaEvaluationSettled, recordClassicRun, slots],
  );

  const handleRevealComplete = useCallback(
    (payload: { teamValue: number }) => {
      // Duplicate completion callbacks keep the first locked settled total.
      markTriviaEvaluationSettled(payload.teamValue);
      finishRun(slots, payload.teamValue);
      // Do NOT signal XP here — XpRewardHost would cover Build Another / Share (same z-index).
      // Pending XP plays when the player returns to hub (armWithoutSignal).
      if (isOnline && onOnlineComplete) {
        const lineup = serializeMatchLineup(rosterInSlotOrder(slots));
        onOnlineComplete({
          lineup,
          totalValue: Math.round(payload.teamValue),
        });
      }
    },
    [finishRun, isOnline, markTriviaEvaluationSettled, onOnlineComplete, slots],
  );

  const handleSelectOffer = useCallback(
    (player: EraOfferPlayer) => {
      if (phase !== 'draft' || !readyToDraft || evalStartedRef.current) return;
      if (
        interactionLockRef.current ||
        slamPayload ||
        pendingAssignRef.current ||
        ticketPrinting
      ) {
        return;
      }
      resume();
      hapticSelection();
      playPlayerSelectSound();
      setMovingFrom(null);
      const selecting = selectedOfferId !== player.id;
      setSelectedOfferId(selecting ? player.id : null);
      const alts = formatEligiblePositions(player);
      setStatus(
        selecting
          ? swapModeRef.current
            ? `Selected ${player.name} (${alts}) — tap a drafted jersey they can play to swap, or an open seat to place.`
            : `Selected ${player.name} (${alts}) — tap an open matching jersey.`
          : swapModeRef.current
            ? 'Player Swap — pick a rolled player, then swap a drafted jersey or place into an open seat.'
            : 'Pick a player, then tap an open jersey.',
      );
      if (selecting && useClassicDraftChrome && !arenaLayout) {
        // Reveal the court in the same frame; the check mark shows while the sheet slides down.
        if (sheetTimerRef.current) window.clearTimeout(sheetTimerRef.current);
        setSheetOpen(false);
      }
    },
    [arenaLayout, phase, readyToDraft, resume, selectedOfferId, slamPayload, ticketPrinting, useClassicDraftChrome],
  );

  const handleSlotClick = useCallback(
    (slot: Position) => {
      if (phase !== 'draft' || evalStartedRef.current || slamPayload) return;
      if (interactionLockRef.current || pendingAssignRef.current) return;
      // Timed 1V1: no reseats while waiting on the opponent / round complete.
      if (turnMode && !turnRef.current?.myTurn) {
        if (movingFrom) setMovingFrom(null);
        playReject();
        setStatus('Finish this round before moving players.');
        return;
      }
      resume();
      hapticTap();

      const occupant = slots[slot];
      const serverDraft = isClassicRun && Boolean(getActiveClassicRunId());
      if (
        occupant &&
        isClassicRun &&
        account.status === 'permanent' &&
        !serverDraft
      ) {
        playReject();
        setStatus('Still saving this run. Try the move again in a moment.');
        return;
      }

      const persistClassicReposition = (from: Position, to: Position, revert: RosterSlots) => {
        const moveGen = getClassicSessionGeneration();
        lockInteractions();
        void (async () => {
          await settleClassicPickCommits();
          if (moveGen !== getClassicSessionGeneration()) {
            unlockInteractions();
            return;
          }
          const saved = await commitClassicMove(from, to);
          if (moveGen !== getClassicSessionGeneration()) {
            unlockInteractions();
            return;
          }
          if (saved && reconcileClassicSlots('move-saved')) {
            unlockInteractions();
            return;
          }
          if (!reconcileClassicSlots('move-rejected')) {
            slotsRef.current = revert;
            setSlots(revert);
          }
          logClassicDraft('rollback', { reason: 'move-rejected', from, to });
          setStatus('Couldn’t save that move. Players are back where they were.');
          unlockInteractions();
        })();
      };

      // Move an already-locked versatile player into an empty eligible slot.
      if (movingFrom && movingPlayer) {
        if (movingFrom === slot) {
          setMovingFrom(null);
          playJerseyTapSound();
          setStatus('Move cancelled.');
          return;
        }
        if (occupant) {
          if (!canSwapSeats(movingPlayer, movingFrom, occupant, slot)) {
            playReject();
            setStatus(
              `${movingPlayer.name} and ${occupant.name} can't trade ${movingFrom} and ${slot}.`,
            );
            return;
          }
          const fromSlot = movingFrom;
          const before = slots;
          setSlots({
            ...slots,
            [fromSlot]: { ...occupant, dollarValue: getDollarValueForSlot(occupant, fromSlot) },
            [slot]: { ...movingPlayer, dollarValue: getDollarValueForSlot(movingPlayer, slot) },
          });
          setMovingFrom(null);
          hapticSlotConfirm();
          playJerseyTapSound();
          setStatus(`${movingPlayer.name} and ${occupant.name} swapped ${fromSlot} and ${slot}.`);
          if (serverDraft) persistClassicReposition(fromSlot, slot, before);
          return;
        }
        if (!canMoveToSlot(movingPlayer, movingFrom, slot)) {
          playReject();
          setStatus(
            `${movingPlayer.name} can play ${formatEligiblePositions(movingPlayer)} only.`,
          );
          return;
        }
        lockInteractions();
        const reseated: ValuedPlayer = {
          ...movingPlayer,
          dollarValue: getDollarValueForSlot(movingPlayer, slot),
        };
        const nextSlots: RosterSlots = {
          ...slots,
          [movingFrom]: null,
          [slot]: reseated,
        };
        setSlots(nextSlots);
        const moveFrom = movingFrom;
        const beforeMove = slots;
        setMovingFrom(null);
        hapticSlotConfirm();
        playJerseyTapSound();
        if (serverDraft) {
          persistClassicReposition(moveFrom, slot, beforeMove);
          if (selectedOffer) {
            setStatus(
              `${movingPlayer.name} moved to ${POSITION_LABELS[slot]}. Now place ${selectedOffer.name}.`,
            );
          } else {
            setStatus(`${movingPlayer.name} moved to ${POSITION_LABELS[slot]}.`);
          }
          return;
        }
        if (isSynced && onPickMove && syncedSlotSetRef.current.has(moveFrom)) {
          const era = (spunEra ?? '2020s') as DecadeEra;
          const { selection, rawValue } = playerToH2HPick(
            reseated,
            slot,
            era,
            spunTeam,
          );
          pendingMoveRef.current = { from: moveFrom, to: slot };
          syncedSlotSetRef.current.delete(moveFrom);
          syncedSlotSetRef.current.add(slot);
          void onPickMove(
            moveFrom as H2HPosition,
            slot as H2HPosition,
            selection,
            rawValue,
          ).catch(() => {
            // Revert optimistic seat if sync fails.
            pendingMoveRef.current = null;
            setSlots((prev) => ({
              ...prev,
              [slot]: null,
              [moveFrom]: movingPlayer,
            }));
            syncedSlotSetRef.current.delete(slot);
            syncedSlotSetRef.current.add(moveFrom);
            setStatus('Move failed to sync — tap the player and try again.');
          });
        }
        unlockInteractions();
        if (selectedOffer) {
          setStatus(
            `${movingPlayer.name} moved to ${POSITION_LABELS[slot]}. Now place ${selectedOffer.name}.`,
          );
        } else {
          setStatus(`${movingPlayer.name} moved to ${POSITION_LABELS[slot]}.`);
        }
        return;
      }

      // Player Swap: replace any drafted seat the rolled player can play (primary/alt).
      // Empty eligible seats still place normally and cancel swap without charging.
      if (swapMode) {
        if (!selectedOffer) {
          playReject();
          setStatus('Player Swap — pick a rolled player first, then tap a drafted jersey.');
          return;
        }
        if (occupant) {
          if (!swapFitsSeat(selectedOffer, slot)) {
            playReject();
            setStatus(
              `${selectedOffer.name} can play ${formatEligiblePositions(selectedOffer)} — not ${slot}.`,
            );
            return;
          }
          if (usedPerksRef.current.player_swap) {
            playReject();
            setStatus('Player Swap was already used this run.');
            return;
          }
          const syncReplace = onPickReplace ?? (isSynced ? onPickLock : undefined);
          // Online swaps charge only after the seat actually changes, so a failed sync spends nothing.
          if (!syncReplace && !purchasePerkActivation('player_swap', isClassicRun ? runPayoutRef() : null)) {
            playReject();
            setStatus('Need 100 coins for that perk.');
            return;
          }
          if (syncReplace && !canAffordPerk('player_swap') && getPerkStock('player_swap') <= 0) {
            playReject();
            setStatus('Need 100 coins for that perk.');
            return;
          }
          // Show the swap's cost immediately; the server charge still happens after the seat syncs.
          const swapSpend =
            syncReplace && getPerkStock('player_swap') <= 0
              ? beginCoinSpend(COINS_PERK_COST, 'perk_activate:player_swap')
              : null;
          const previous = occupant;
          const valued: ValuedPlayer & { era?: DecadeEra } = {
            ...selectedOffer,
            dollarValue: getDollarValueForSlot(selectedOffer, slot),
            ...(spunEra ? { era: spunEra } : {}),
          };
          lockInteractions();
          playJerseyTapSound();
          hapticSlam();
          swapModeRef.current = false;
          setSwapMode(false);
          setSlots((prev) => ({ ...prev, [slot]: valued }));
          setSelectedOfferId(null);
          setMovingFrom(null);

          if (syncReplace) {
            pendingLockSlotsRef.current.add(slot);
            syncedSlotSetRef.current.add(slot);
            const era = (spunEra ?? '2020s') as DecadeEra;
            const { selection, rawValue } = playerToH2HPick(valued, slot, era, spunTeam);
            let swapPurchased = false;
            const syncing = (async () => syncReplace(slot as H2HPosition, selection, rawValue))();
            void syncing
              .then(() => {
                if (!purchasePerkActivation('player_swap', null, swapSpend)) {
                  cancelCoinSpend(swapSpend);
                  const eraBack = (spunEra ?? '2020s') as DecadeEra;
                  const restored = playerToH2HPick(previous, slot, eraBack, null);
                  return syncReplace(slot as H2HPosition, restored.selection, restored.rawValue).then(() => {
                    setSlots((prev) => ({ ...prev, [slot]: previous }));
                    setStatus('Need 100 coins for that perk.');
                    unlockInteractions();
                  });
                }
                swapPurchased = true;
                const nextUsed = { ...usedPerksRef.current, player_swap: true };
                usedPerksRef.current = nextUsed;
                setUsedPerks(nextUsed);
                setOffers((prev) => prev.filter((p) => p.id !== selectedOffer.id));
                pendingLockSlotsRef.current.delete(slot);
                unlockInteractions();
              })
              .catch(() => {
                if (!swapPurchased) cancelCoinSpend(swapSpend);
                pendingLockSlotsRef.current.delete(slot);
                setSlots((prev) => ({ ...prev, [slot]: previous }));
                setStatus('Swap failed to sync — try again.');
                unlockInteractions();
              });
          } else {
            const nextUsed = { ...usedPerksRef.current, player_swap: true };
            usedPerksRef.current = nextUsed;
            setUsedPerks(nextUsed);
            setOffers((prev) => prev.filter((p) => p.id !== selectedOffer.id));
            const swapGen = getClassicSessionGeneration();
            void commitClassicSwap(slot, selectedOffer.id).then((saved) => {
              if (swapGen !== getClassicSessionGeneration()) return;
              if (saved && reconcileClassicSlots('swap-saved', valued)) return;
              setSlots((prev) => ({ ...prev, [slot]: previous }));
              logClassicDraft('rollback', {
                reason: 'swap-not-saved',
                slot,
                playerId: selectedOffer.id,
              });
              setStatus('Couldn’t save that swap. The previous player is back.');
            });
          }

          setStatus(`${selectedOffer.name} swapped into ${POSITION_LABELS[slot]} for ${previous.name}.`);
          if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
          if (useClassicDraftChrome) setSheetDismissed(true);
          resetTimerRef.current = window.setTimeout(
            () => resetTableForNextPick(),
            useClassicDraftChrome ? (reduceMotion ? 0 : 90) : reduceMotion ? 40 : 160,
          );
          return;
        }
        if (!playerFitsSlot(selectedOffer, slot)) {
          playReject();
          setStatus(
            `${selectedOffer.name} can play ${formatEligiblePositions(selectedOffer)} — not ${slot}.`,
          );
          return;
        }
        // Open seat chosen while swap is armed — place without spending the perk.
        swapModeRef.current = false;
        setSwapMode(false);
        setStatus(`Placing ${selectedOffer.name} — Player Swap cancelled.`);
        // Fall through to normal empty-seat placement below.
      }

      // Tap a placed player to move them (also works while an offer is selected,
      // so you can free their circle for the highlighted available player).
      if (occupant) {
        if (!selectedOffer || movingFrom) {
          /* handled above when movingFrom; when no offer, start a move below */
        }
        if (!movingFrom) {
          const alts = getEligiblePositions(occupant);
          const hasOpenAlt = alts.some((pos) => pos !== slot && !slots[pos]);
          const hasSwap = LINEUP_POSITIONS.some((pos) => {
            const other = slots[pos];
            return Boolean(other) && canSwapSeats(occupant, slot, other!, pos);
          });
          if (!hasOpenAlt && !hasSwap) {
            // Without a pick in hand this tap just flips the jersey — not a mistake.
            if (selectedOffer) playReject();
            else playJerseyTapSound();
            setStatus(
              selectedOffer
                ? `${occupant.name} has no open alternate slots — cannot free ${POSITION_LABELS[slot]}.`
                : alts.length <= 1
                  ? `${occupant.name} is locked at ${slot} — no alternate slots open.`
                  : `${occupant.name} has no open alternate slots right now.`,
            );
            return;
          }
          if (!selectedOffer) setSelectedOfferId(null);
          playJerseyTapSound();
          setMovingFrom(slot);
          setStatus(
            selectedOffer
              ? `Moving ${occupant.name} to free ${POSITION_LABELS[slot]} for ${selectedOffer.name} — tap an open eligible circle.`
              : `Moving ${occupant.name} (${formatEligiblePositions(occupant)}) — tap an open eligible circle.`,
          );
          return;
        }
      }

      if (!selectedOffer) {
        playJerseyTapSound();
        setStatus('Select a player from the list first.');
        return;
      }

      if (occupant) {
        playReject();
        setStatus('That slot is locked — you cannot replace a placed player.');
        return;
      }

      if (!playerFitsSlot(selectedOffer, slot)) {
        playReject();
        setStatus(
          `${selectedOffer.name} can play ${formatEligiblePositions(selectedOffer)} — not ${slot}.`,
        );
        return;
      }

      const valued: ValuedPlayer & { era?: DecadeEra } = {
        ...selectedOffer,
        dollarValue: getDollarValueForSlot(selectedOffer, slot),
        ...(spunEra ? { era: spunEra } : {}),
      };

      const colors = getTeamColors(selectedOffer.teamId);
      const ink = contrastOnPrimary(colors.primary);

      // Lock immediately so fast re-taps cannot select/reroll mid-place.
      lockInteractions();
      playJerseyTapSound();

      // Classic court: the jersey itself pulses, shakes and fades into the team colors.
      if (useClassicDraftChrome && EXPERIMENTAL_DRAFT_HUB_CARDS) {
        hapticSlam();
        void finishPickPlacement(slot, valued);
        return;
      }

      if (useClassicDraftChrome) {
        hapticSlam();
        void finishPickPlacement(slot, valued);
        return;
      }

      if (reduceMotion) {
        hapticSlam();
        void finishPickPlacement(slot, valued);
        return;
      }

      const points = measureDraftSlam(selectedOffer.id, slot);
      if (!points) {
        hapticSlam();
        void finishPickPlacement(slot, valued);
        return;
      }

      pendingAssignRef.current = { slot, valued };
      setSlamSlot(slot);
      setSlamPayload({
        id: `${selectedOffer.id}-${slot}-${Date.now()}`,
        from: points.from,
        to: points.to,
        initials: playerInitials(selectedOffer.name),
        primary: colors.primary,
        ink,
      });
    },
    [
      account.status,
      canSwapSeats,
      finishPickPlacement,
      isClassicRun,
      reconcileClassicSlots,
      lockInteractions,
      movingFrom,
      movingPlayer,
      settleClassicPickCommits,
      onPickLock,
      onPickMove,
      onPickReplace,
      phase,
      playReject,
      reduceMotion,
      resetTableForNextPick,
      resume,
      runPayoutRef,
      selectedOffer,
      slamPayload,
      slots,
      spunEra,
      spunTeam,
      swapMode,
      unlockInteractions,
      useClassicDraftChrome,
      isH2H,
      isSynced,
      turnMode,
    ],
  );

  // Timed turns: if a spin report is rejected, clear the local board so SPIN unlocks again.
  const spinRejectSeenRef = useRef(turnControl?.spinRejectToken ?? 0);
  const spinRejectToken = turnControl?.spinRejectToken ?? 0;
  useEffect(() => {
    if (!turnMode || spinRejectToken === spinRejectSeenRef.current) return;
    spinRejectSeenRef.current = spinRejectToken;
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    setBoothReroll(null);
    setBoothRerolling(false);
    setHeaderReroll(null);
    setRerollFrom(null);
    setTicketPrinting(false);
    setSpinSyncing(false);
    setSpunTeam(null);
    setSpunEra(null);
    setOffers([]);
    setSelectedOfferId(null);
    pendingDoubleDraftRef.current = null;
    if (swapModeRef.current) {
      swapModeRef.current = false;
      setSwapMode(false);
    }
    setSheetOpen(false);
    setSheetDismissed(false);
    setStatus('Spin failed to sync — tap SPIN again.');
    unlockInteractions();
  }, [spinRejectToken, turnMode, unlockInteractions]);

  // Timed turns: when the pick clock runs out, seat the held player or a random eligible one.
  const autoPickSeenRef = useRef(turnControl?.autoPickToken ?? 0);
  const autoPickToken = turnControl?.autoPickToken ?? 0;
  useEffect(() => {
    if (!turnMode || autoPickToken === autoPickSeenRef.current) return;
    autoPickSeenRef.current = autoPickToken;
    if (phase !== 'draft' || evalStartedRef.current || !readyToDraft) return;
    if (interactionLockRef.current || pendingAssignRef.current || slamPayload) return;
    const fits = (p: EraOfferPlayer) => openPositions.some((pos) => playerFitsSlot(p, pos));
    const pool = availableOffers.filter(fits);
    const choice =
      selectedOffer && fits(selectedOffer)
        ? selectedOffer
        : pool[Math.floor(Math.random() * pool.length)];
    if (!choice) {
      if (freeTeamLeft && canRerollTeam) executeTicketReroll('team');
      return;
    }
    const slot =
      openPositions.find((pos) => pos === choice.primaryPosition && playerFitsSlot(choice, pos)) ??
      openPositions.find((pos) => playerFitsSlot(choice, pos))!;
    setMovingFrom(null);
    setSheetOpen(false);
    hapticSlam();
    playJerseyTapSound();
    void finishPickPlacement(slot, {
      ...choice,
      dollarValue: getDollarValueForSlot(choice, slot),
      ...(spunEra ? { era: spunEra } : {}),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPickToken]);

  const turnBusy =
    turnMode &&
    (ticketPrinting ||
      boothRerolling ||
      boothReroll != null ||
      headerReroll != null ||
      slamPayload != null);
  useEffect(() => {
    if (!turnMode) return;
    turnRef.current?.onLocalBusy?.(turnBusy);
  }, [turnBusy, turnMode]);

  const handleSlamImpact = useCallback(() => {
    const pending = pendingAssignRef.current;
    if (!pending) return;
    pendingAssignRef.current = null;
    setConcealSlot(null);
    const teamPrimary =
      slamPayload?.primary ?? getTeamColors(pending.valued.teamId).primary;
    setCourtImpactSlot(pending.slot);
    setCourtImpactColor(teamPrimary);
    window.setTimeout(() => {
      setCourtImpactSlot((current) =>
        current === pending.slot ? null : current,
      );
      setCourtImpactColor(null);
    }, COURT_COLOR_WASH_MS);
    void finishPickPlacement(pending.slot, pending.valued, {
      skipReset: Boolean(slamPayload?.premium),
    });
  }, [finishPickPlacement, slamPayload?.premium, slamPayload?.primary]);

  const handleSlamComplete = useCallback(() => {
    const wasPremium = Boolean(slamPayload?.premium);
    setSlamPayload(null);
    setSlamSlot(null);
    setConcealSlot(null);
    if (wasPremium && !evalStartedRef.current) {
      resetTableForNextPick();
    }
  }, [resetTableForNextPick, slamPayload?.premium]);

  const showDraft = phase === 'draft';
  /** Classic draft in the full-screen arena (Jumbotron, court, SPIN). 1v1 keeps its own board. */
  const arenaDraft = arenaLayout && showDraft;
  const showReveal = phase === 'reveal';
  const lineupLocked = isSynced && deferOnlineReveal && filledCount >= 5 && !turnMode;
  const coinsOnJumbotron =
    arenaDraft &&
    !isFranchise &&
    !lineupLocked &&
    (useClassicDraftChrome || !readyToDraft);
  /** Once five are seated, Franchise shows its own roster preview in place of the court. */
  const showHubCourt = useClassicDraftChrome ? !lineupLocked : !readyToDraft && !lineupLocked;
  /** Who is being placed right now: a moving seated player wins over the list pick. */
  const placingPlayer = movingFrom && movingPlayer ? movingPlayer : selectedOffer;
  const courtTargets =
    placingPlayer && !courtAnalyze
      ? (Object.fromEntries(
          LINEUP_POSITIONS.map((slot) => {
            if (evalStartedRef.current || slamPayload) return [slot, false];
            const occupant = slots[slot];
            if (movingFrom && movingPlayer) {
              return [
                slot,
                occupant
                  ? canSwapSeats(movingPlayer, movingFrom, occupant, slot)
                  : canMoveToSlot(movingPlayer, movingFrom, slot),
              ];
            }
            if (swapMode && selectedOffer) {
              return [
                slot,
                occupant
                  ? swapFitsSeat(selectedOffer, slot)
                  : playerFitsSlot(selectedOffer, slot),
              ];
            }
            return [slot, !occupant && playerFitsSlot(selectedOffer!, slot)];
          }),
        ) as Partial<Record<Position, boolean>>)
      : undefined;
  const swapFilledPositions = useMemo(
    () => (swapMode ? LINEUP_POSITIONS.filter((pos) => Boolean(slots[pos])) : []),
    [slots, swapMode],
  );
  const pickHint = (() => {
    if (
      status &&
      (status.includes('Couldn’t save') ||
        status.includes('Couldn’t save that move') ||
        status.includes('Still locking'))
    ) {
      return status;
    }
    if (swapMode) {
      if (selectedOffer) {
        const alts = formatEligiblePositions(selectedOffer);
        const swapSeats = LINEUP_POSITIONS.filter(
          (pos) => Boolean(slots[pos]) && swapFitsSeat(selectedOffer, pos),
        );
        const openEligible = getEligiblePositions(selectedOffer).filter((pos) => !slots[pos]);
        if (swapSeats.length && openEligible.length) {
          return `${selectedOffer.name} (${alts}) — swap ${swapSeats.join('/')} or place ${openEligible.join('/')}.`;
        }
        if (swapSeats.length) return `Tap ${swapSeats.join('/')} to swap out.`;
        if (openEligible.length) {
          return `No swap seat — tap open ${openEligible.join('/')} to place (cancels swap).`;
        }
        return `${selectedOffer.name} (${alts}) has no eligible jersey right now.`;
      }
      return 'Player Swap — pick a rolled player, then swap a drafted jersey or place into an open seat.';
    }
    if (selectedOffer) {
      const openEligible = getEligiblePositions(selectedOffer).filter(
        (pos) => !slots[pos] && openPositions.includes(pos),
      );
      if (openEligible.length === 1) return `Tap the open ${openEligible[0]} jersey.`;
      if (openEligible.length > 1) return `Tap an open ${openEligible.join('/')} jersey.`;
      return `${selectedOffer.name} has no open eligible jersey — free a slot or pick someone else.`;
    }
    if (movingPlayer) return `Moving ${movingPlayer.name} — tap an open eligible jersey.`;
    if (doubleDraftLeft > 0) return doubleDraftLeft > 1 ? 'Double Draft: pick your first player.' : 'Double Draft: pick your second player.';
    return 'Pick a player, then tap an open jersey.';
  })();
  const playerSwapUnavailable =
    !readyToDraft || filledCount < 1 || Boolean(usedPerks.player_swap) || swapMode;
  /** Why a perk can't be used on this board, worded for its key. */
  const perkBlocked: Partial<Record<PerkId, string | null>> = {
    double_draft: doubleDraftLeft === 0 && openSlots < 2 ? 'Need 2 open' : null,
    player_swap: playerSwapUnavailable && !swapMode ? 'Draft first' : null,
  };
  const playerTeamValue = teamValue;

  return (
    <div
      className={`tradeup-shell tradeup-shell--game billion-shell billion-shell--draft820 billion-shell--neo${
        showDraft ? ' billion-shell--picking' : ''
      }${showReveal ? ' billion-shell--vault' : ''}${
        courtAnalyze ? ' is-court-collapsing' : ''
      }${
        isH2H || isOnline ? ' billion-shell--h2h' : ''
      }${arenaDraft ? ' billion-shell--arena' : ''}${
        showReveal && isClassicRun ? ' billion-shell--results' : ''
      }${turnMode ? ' billion-shell--turns' : ''}${
        turnMode && turnControl?.fullCourt ? ' billion-shell--fullcourt' : ''
      }${turnMode && turnControl?.myTurn ? ' is-my-turn' : ''}`}
    >
      <GameBackground />
      {arenaDraft ? <div className="cj-arena" aria-hidden /> : null}
      {arenaDraft && !reduceMotion ? <HomeRisingBubbles tone="white" /> : null}

      <header className={`billion-top billion-top--spin${isH2H || isOnline ? ' billion-top--h2h' : ''}`}>
        <button
          type="button"
          className="tu-back"
          aria-label={arenaDraft ? t('game.home').replace(/^←\s*/, '') : undefined}
          onClick={() => {
            resume();
            playUiBack();
            onExit();
          }}
        >
          {arenaDraft ? (
            <>
              <svg className="cj-back__arrow" viewBox="0 0 24 24" aria-hidden>
                <path d="M20 12H5.5M11.5 5 4.5 12l7 7" />
              </svg>
              BACK
            </>
          ) : (
            (franchise?.exitLabel ?? t('game.home'))
          )}
        </button>
        {isOnline ? (
          <span className="billion-draft-meta billion-draft-meta--h2h-spacer" aria-hidden="true" />
        ) : isH2H && h2hOpponent ? (
          <div className="billion-h2h-bar" aria-label="Matchup">
            <span className="billion-h2h-bar__you">YOU</span>
            <em>VS</em>
            <span className="billion-h2h-bar__opp">OPPONENT</span>
          </div>
        ) : (
          <span
            className={`billion-draft-meta${
              openSlots < 5 ? ' is-progress' : ''
            }${openSlots === 0 ? ' is-complete' : ''}`}
          >
            {openSlots === 0 ? '5/5' : `${5 - openSlots}/5`}
          </span>
        )}
        {arenaDraft && !coinsOnJumbotron && !isFranchise ? <CoinBalance /> : null}
      </header>

      {turnMode && showDraft ? turnControl?.hud : null}

      {showReveal && isH2H && h2hOpponent ? (
        <HeadToHeadShowdown
          playerName={playerHandle}
          playerValue={playerTeamValue}
          opponent={h2hOpponent}
          reduceMotion={reduceMotion}
          onFindNewOpponent={onPlayAgain ?? onExit}
          onExit={onExit}
        />
      ) : null}

      {arenaBlackout && !showReveal && !arenaDraft && typeof document !== 'undefined'
        ? createPortal(<div className="cr-blackout" aria-hidden />, document.body)
        : null}

      {/* On the arena it mounts over the live court, so it can turn the court away. */}
      {(showReveal || (arenaBlackout && arenaDraft)) && isClassicRun && postRunStep === 'evaluation' && !triviaOpen ? (
        <ClassicRunResults
          roster={LINEUP_POSITIONS.flatMap((pos) => {
            const player = slots[pos];
            return player ? [{ ...player, seatedSlot: pos }] : [];
          })}
          reduceMotion={reduceMotion}
          onTotalSettled={handleTotalSettled}
          onComplete={handleRevealComplete}
          onContinue={continueFromEvaluation}
          onExit={onExit}
          bonusTriviaUnlocked={
            triviaEligibilityUi === 'eligible' || settledTeamValueRef.current >= BILLION_GOAL
          }
          triviaWaiting={triviaWaiting}
          xpGain={
            runRewards
              ? {
                  fromTotalXp: runRewards.fromTotalXp,
                  toTotalXp: runRewards.toTotalXp,
                  gained: runRewards.xpGained,
                }
              : null
          }
          xpKey={runRewards?.xpKey ?? null}
          coins={runRewards?.coins ?? null}
          coinsBefore={runRewards?.coinsBefore ?? null}
          bankRollover={runRewards?.bankRollover ?? 0}
        />
      ) : null}

      {showReveal && isClassicRun && postRunStep === 'rewards' && runRewards && !triviaOpen ? (
        <ClassicRunRewards
          model={{
            ...runRewards,
            teamValue:
              classicVerifiedValueRef.current != null && classicVerifiedValueRef.current >= BILLION_GOAL
                ? classicVerifiedValueRef.current
                : settledTeamValueRef.current,
          }}
          reduceMotion={reduceMotion}
          onBuildAnother={skipTriviaAndReplay}
          onHome={onExit}
          submitRunId={
            classicSubmitUi === 'ok' && (classicVerifiedValueRef.current ?? 0) >= BILLION_GOAL ? runRefRef.current : null
          }
        />
      ) : null}

      {showReveal && !isClassicRun && !isH2H && !(isSynced && deferOnlineReveal) ? (
        <ClassicRosterReveal
          roster={LINEUP_POSITIONS.flatMap((pos) => {
            const player = slots[pos];
            return player ? [{ ...player, seatedSlot: pos }] : [];
          })}
          reduceMotion={reduceMotion}
          skipAnalyze={revealSkipAnalyze}
          fromCourtBeam={revealSkipAnalyze}
          onComplete={handleRevealComplete}
          onTotalSettled={handleTotalSettled}
          onPlayAgain={requestPlayAgain}
        />
      ) : null}

      <HalfCourtShotScreen
        open={triviaOpen}
        bonus={{
          runRef: triviaRunRef,
          rollover: rolloverFor(
            classicVerifiedValueRef.current != null && classicVerifiedValueRef.current >= BILLION_GOAL
              ? classicVerifiedValueRef.current
              : settledTeamValueRef.current,
          ),
          onDone: (shotBonus, outcome) => finishTrivia({ triviaBonus: shotBonus, shot: outcome }),
        }}
        onClose={() => finishTrivia({ triviaBonus: 0, shot: 'skipped' })}
      />

      {showDraft ? (
        <div
          className={`billion-draft-layout billion-draft-layout--no-value billion-draft-layout--vertical-booth${
            useClassicDraftChrome && showHubCourt
              ? ' billion-draft-layout--classic-hub'
              : ''
          }`}
        >
          <main className="billion-main billion-main--draft">
            {isOnline ? (
              <div
                className="billion-h2h-bar billion-h2h-bar--online billion-h2h-bar--draft"
                aria-label="Match progress"
              >
                <span className="billion-h2h-bar__you">YOU {filledCount}/5</span>
                <em>VS</em>
                <span className="billion-h2h-bar__opp">
                  {oppLabel} {oppProgress}/5
                </span>
              </div>
            ) : null}
            {lineupLocked && isFranchise ? (
              <div className="billion-booth-stage billion-booth-stage--review">{franchise!.review}</div>
            ) : lineupLocked ? (
              <div className="h2h-rearrange-stage">
                <p className="h2h-rearrange-stage__title">Lineup locked</p>
                <p className="h2h-rearrange-stage__hint" role="status">
                  Waiting for opponent ({oppProgress}/5)…
                </p>
              </div>
            ) : useClassicDraftChrome || !readyToDraft ? (
              <div
                className={`billion-booth-stage${ticketPrinting ? ' is-printing' : ''}`}
              >
                <BallionTicketMachine
                  key={boothKey}
                  locked={lockedPair}
                  printing={ticketPrinting}
                  canRerollTeam={false}
                  canRerollEra={false}
                  reduceMotion={reduceMotion}
                  selectedPlayerName={null}
                  autoReroll={boothReroll}
                  rerollFrom={rerollFrom}
                  rerollTarget={rerollTarget}
                  rerollAwaitingServer={rerollAwaitingServer}
                  holdTeam={spunTeam ?? rerollFrom?.team ?? null}
                  holdEra={spunEra ?? rerollFrom?.era ?? null}
                  showGoal={isClassicRun}
                  goalCopy={
                    isOnline
                      ? t('game.h2hGoal', { name: oppLabel })
                      : isFranchise
                        ? franchise!.goal
                        : null
                  }
                  rollLocked={
                    filledCount >= 5 ||
                    courtAnalyze ||
                    readyToDraft ||
                    ticketPrinting ||
                    (turnMode && !turnControl?.myTurn)
                  }
                  autoRollToken={turnControl?.autoSpinToken ?? 0}
                  resolveRoll={franchise?.resolveRoll ?? (isClassicRun ? resolveClassicRoll : undefined)}
                  requireResolvedRoll={
                    isClassicRun &&
                    !franchise &&
                    account.status !== 'guest' &&
                    account.status !== 'anonymous'
                  }
                  onRollFailed={() => {
                    // SPIN stays locked. The booth holds this roll until the server answers.
                    setStatus('Still locking this roll…');
                  }}
                  onAutoRerollConsumed={clearBoothReroll}
                  onPrint={handleTicketPrint}
                  onSpinStart={reportSpinStart}
                  onResult={handleTicketResult}
                  onReroll={handleTicketReroll}
                  variant={arenaDraft ? 'arena' : 'board'}
                  showCoins={coinsOnJumbotron}
                  picks={filledCount}
                  opponentPicks={isOnline ? oppProgress : null}
                  opponentName={isOnline ? oppLabel : null}
                  hint={
                    arenaDraft &&
                    readyToDraft &&
                    spunTeam &&
                    spunEra &&
                    !courtAnalyze &&
                    !sheetDismissed &&
                    filledCount < 5
                      ? pickHint
                      : null
                  }
                />
                {circuit ? (
                  <CircuitRunCard name={circuit.name} rerollsAllowed={circuit.rerollsAllowed} />
                ) : null}
              </div>
            ) : spunTeam && spunEra ? (
              <div className="billion-pick-stage">
                {perksAllowed ? (
                  <ClassicPerksBar
                    used={usedPerks}
                    active={{
                      xray: xrayActive,
                      double_draft: doubleDraftLeft > 0,
                      player_swap: swapMode,
                    }}
                    blocked={perkBlocked}
                    doublePicksLeft={doubleDraftLeft}
                    disabled={pickInteractionLocked || Boolean(slamPayload)}
                    onActivate={handleActivatePerk}
                  />
                ) : null}
                <FranchisePickScreen
                  team={spunTeam}
                  era={spunEra}
                  offers={availableOffers}
                  openPositions={openPositions}
                  swapFilledPositions={swapFilledPositions}
                  selectedId={selectedOfferId}
                  canRerollTeam={canRerollTeam && !evalStartedRef.current}
                  canRerollEra={canRerollEra && !evalStartedRef.current}
                  teamRerollLabel={rerollAxisLabel(freeTeamLeft)}
                  eraRerollLabel={rerollAxisLabel(freeEraLeft)}
                  showValues={xrayActive}
                  rerollsOff={!rerollsAllowed}
                  interactionLocked={pickInteractionLocked || Boolean(slamPayload)}
                  rerolling={headerReroll}
                  rerollTarget={rerollTarget}
                  reduceMotion={reduceMotion}
                  hint={pickHint}
                  onSelect={handleSelectOffer}
                  onReroll={handleTicketReroll}
                  onRerollSettled={handleHeaderRerollSettled}
                />
              </div>
            ) : null}
          </main>

          {showHubCourt ? (
            EXPERIMENTAL_DRAFT_HUB_CARDS ? (
              <DraftHubCards
                slots={slots}
                justFilledSlot={justFilledSlot}
                movingSlot={movingFrom}
                impactSlot={courtImpactSlot}
                impactColor={courtImpactColor}
                concealSlot={concealSlot}
                analyzing={courtAnalyze}
                reduceMotion={reduceMotion}
                onAnalyzeComplete={handleCourtAnalyzeComplete}
                onSlotPress={!courtAnalyze ? handleSlotClick : undefined}
                targetSlots={courtTargets}
                primarySlot={placingPlayer?.primaryPosition ?? null}
                targetColor={placingPlayer ? teamGlowColor(placingPlayer.teamId) : null}
                targetPrimary={placingPlayer ? getTeamColors(placingPlayer.teamId).primary : null}
                variant={arenaDraft ? 'arena' : 'court'}
                overlay={turnMode ? turnControl?.courtOverlay : undefined}
              />
            ) : (
              <aside className="classic-lineup-board" aria-label="Your five">
                {LINEUP_POSITIONS.map((slot) => {
                  const player = slots[slot];
                  const colors = player
                    ? getTeamColors(player.teamId)
                    : null;
                  const ink = colors
                    ? contrastOnPrimary(colors.primary)
                    : undefined;
                  return (
                    <div
                      key={slot}
                      className={`classic-lineup-row${player ? ' is-filled' : ''}${
                        justFilledSlot === slot ? ' is-just-filled is-seating-in' : ''
                      }`}
                      style={
                        player && colors
                          ? {
                              backgroundColor: colors.primary,
                              color: ink,
                              borderColor: colors.primary,
                            }
                          : undefined
                      }
                      aria-label={
                        player
                          ? `${POSITION_LABELS[slot]}: ${player.name}`
                          : `Empty ${POSITION_LABELS[slot]}`
                      }
                    >
                      <span className="classic-lineup-row__pos">{slot}</span>
                      <span className="classic-lineup-row__rule" aria-hidden />
                      <span className="classic-lineup-row__name">
                        {player ? player.name : '—'}
                      </span>
                    </div>
                  );
                })}
              </aside>
            )
          ) : readyToDraft && !lineupLocked ? (
            <aside
              className={`billion-court is-docked is-slots-only${
                selectedOffer || movingFrom ? ' is-assigning' : ''
              }`}
              aria-label="Your five"
            >
              <div
                className="billion-court-dock"
                aria-label="Your five dock"
                style={
                  (selectedOffer?.teamId ?? movingPlayer?.teamId)
                    ? ({
                        '--dock-team': getTeamColors(
                          (selectedOffer?.teamId ?? movingPlayer?.teamId) as string,
                        ).primary,
                        '--dock-ring': teamRingColor((selectedOffer?.teamId ?? movingPlayer?.teamId) as string),
                      } as CSSProperties)
                    : undefined
                }
              >
                {LINEUP_POSITIONS.map((slot) => {
                  const player = slots[slot];
                  const swapCanDrop =
                    Boolean(swapMode && selectedOffer && player) &&
                    !evalStartedRef.current &&
                    !slamPayload &&
                    swapFitsSeat(selectedOffer!, slot);
                  const offerCanDrop =
                    Boolean(selectedOffer) &&
                    !player &&
                    !evalStartedRef.current &&
                    !slamPayload &&
                    playerFitsSlot(selectedOffer!, slot);
                  const moveCanDrop =
                    Boolean(movingPlayer && movingFrom) &&
                    !player &&
                    !evalStartedRef.current &&
                    !slamPayload &&
                    canMoveToSlot(movingPlayer!, movingFrom!, slot);
                  const canDrop = swapCanDrop || offerCanDrop || moveCanDrop;
                  const isPrimary =
                    canDrop && slot === (selectedOffer ?? movingPlayer)?.primaryPosition;
                  const choosing = Boolean(selectedOffer || (movingPlayer && movingFrom));
                  const isUnavailable =
                    choosing &&
                    !canDrop &&
                    (swapMode ? Boolean(player) || Boolean(selectedOffer) : !player);
                  const isMovingSource = movingFrom === slot;
                  const isSlamTarget = slamSlot === slot && !player;
                  const isJustFilled = justFilledSlot === slot && Boolean(player);
                  return (
                    <button
                      key={slot}
                      type="button"
                      data-draft-slot={slot}
                      className={`billion-court-dock__item${
                        player ? ' is-filled' : ''
                      }${canDrop ? ' is-target' : ''}${isPrimary ? ' is-primary' : ''}${
                        isUnavailable ? ' is-unavailable' : ''
                      }${
                        isMovingSource ? ' is-moving' : ''
                      }${isSlamTarget ? ' is-slam-target' : ''}${
                        isJustFilled ? ' is-just-filled' : ''
                      }`}
                      disabled={evalStartedRef.current}
                      onClick={() => handleSlotClick(slot)}
                      aria-label={
                        player
                          ? `${POSITION_LABELS[slot]}: ${player.name}`
                          : `Empty ${POSITION_LABELS[slot]}`
                      }
                    >
                      <span
                        className={`billion-court-dock__circle${
                          player && isMovingSource ? ' is-named' : ''
                        }`}
                        style={
                          player
                            ? {
                                backgroundColor: getTeamColors(player.teamId)
                                  .primary,
                                color: contrastOnPrimary(
                                  getTeamColors(player.teamId).primary,
                                ),
                                borderColor: getTeamColors(player.teamId)
                                  .primary,
                              }
                            : undefined
                        }
                      >
                        {player && isMovingSource ? (
                          <>
                            <span className="draft-hub-court__face draft-hub-court__face--front">
                              {playerInitials(player.name)}
                            </span>
                            <span className="draft-hub-court__face draft-hub-court__face--back">
                              <CircleName
                                pos={slot}
                                first={player.name.trim().split(/\s+/)[0] ?? player.name}
                                last={player.name.trim().split(/\s+/).slice(1).join(' ')}
                              />
                            </span>
                          </>
                        ) : player ? (
                          playerInitials(player.name)
                        ) : (
                          slot
                        )}
                      </span>
                      <span className="billion-court-dock__pos" aria-hidden="true">
                        {slot}
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>
          ) : null}
          {useClassicDraftChrome && !lineupLocked ? (
            <DraftSheet
              present={readyToDraft && Boolean(spunTeam && spunEra) && !courtAnalyze && !sheetDismissed}
              open={sheetOpen}
              docked={arenaDraft}
              onOpenChange={setSheetOpen}
              anchorSelectors={['.cj__anchor', '.billion-booth-stage .ter__goal-block', '.billion-h2h-bar--draft', '.billion-top']}
              label="Player selection"
              cue={
                isClassicRun ? (
                  <>
                    <svg className="draft-sheet__cue-icon" viewBox="0 0 24 24" aria-hidden>
                      <path d="M6 9.5l6 6 6-6" />
                    </svg>
                    Tap to see your court
                  </>
                ) : undefined
              }
              peek={
                isClassicRun ? (
                  <span className={`draft-sheet-peek draft-sheet-peek--arena${selectedOffer ? ' has-pick' : ''}`}>
                    {selectedOffer ? (
                      <span
                        className="draft-sheet-peek__chip"
                        style={{
                          background: getTeamColors(selectedOffer.teamId).primary,
                          color: contrastOnPrimary(getTeamColors(selectedOffer.teamId).primary),
                        }}
                      >
                        {playerInitials(selectedOffer.name)}
                      </span>
                    ) : null}
                    <span className="draft-sheet-peek__copy">
                      <strong>{selectedOffer ? selectedOffer.name : 'Pick a player'}</strong>
                      <em>
                        {selectedOffer
                          ? pickHint.replace(/^Tap an open /, 'Tap a glowing ').replace(/^Tap the open /, 'Tap the glowing ')
                          : 'Tap here for the list'}
                      </em>
                    </span>
                    <span className="draft-sheet-peek__open" aria-hidden>
                      <svg viewBox="0 0 24 24">
                        <path d="M6 14.5l6-6 6 6" />
                      </svg>
                      LIST
                    </span>
                  </span>
                ) : selectedOffer ? (
                  <span className="draft-sheet-peek">
                    <span
                      className="draft-sheet-peek__chip"
                      style={{
                        background: getTeamColors(selectedOffer.teamId).primary,
                        color: contrastOnPrimary(getTeamColors(selectedOffer.teamId).primary),
                      }}
                    >
                      {playerInitials(selectedOffer.name)}
                    </span>
                    <span className="draft-sheet-peek__copy">
                      <strong>{selectedOffer.name}</strong>
                      <em>
                        {pickHint
                          .replace(/^Tap an open /, 'Tap a glowing ')
                          .replace(/^Tap the open /, 'Tap the glowing ')}
                      </em>
                    </span>
                  </span>
                ) : spunTeam && spunEra ? (
                  <span className="draft-sheet-peek">
                    <span className="draft-sheet-peek__copy">
                      <strong>
                        {spunTeam.name} · {eraShortLabel(spunEra)}
                      </strong>
                      <em>Tap to pick a player</em>
                    </span>
                  </span>
                ) : null
              }
            >
              {spunTeam && spunEra && arenaDraft ? (
                <div className="billion-pick-stage">
                  <ArenaPicker
                    team={spunTeam}
                    boardKey={`${spunTeam.id}:${spunEra}`}
                    offers={availableOffers}
                    openPositions={openPositions}
                    swapFilledPositions={swapFilledPositions}
                    selectedId={selectedOfferId}
                    canRerollTeam={canRerollTeam && !evalStartedRef.current}
                    canRerollEra={canRerollEra && !evalStartedRef.current}
                    teamRerollLabel={isFranchise ? 'FREE' : rerollAxisLabel(freeTeamLeft)}
                    eraRerollLabel={isFranchise ? 'FREE' : rerollAxisLabel(freeEraLeft)}
                    showValues={xrayActive}
                    rerollsOff={!rerollsAllowed}
                    interactionLocked={pickInteractionLocked || Boolean(slamPayload)}
                    hint={pickHint}
                    footer={
                      perksAllowed ? (
                        <ClassicPerksBar
                          used={usedPerks}
                          active={{
                            xray: xrayActive,
                            double_draft: doubleDraftLeft > 0,
                            player_swap: swapMode,
                          }}
                          blocked={perkBlocked}
                          doublePicksLeft={doubleDraftLeft}
                          disabled={pickInteractionLocked || Boolean(slamPayload)}
                          onActivate={handleActivatePerk}
                        />
                      ) : null
                    }
                    onSelect={handleSelectOffer}
                    onReroll={handleTicketReroll}
                  />
                </div>
              ) : spunTeam && spunEra ? (
                <div className="billion-pick-stage">
                  <FranchisePickScreen
                    team={spunTeam}
                    era={spunEra}
                    offers={availableOffers}
                    openPositions={openPositions}
                    swapFilledPositions={swapFilledPositions}
                    selectedId={selectedOfferId}
                    canRerollTeam={canRerollTeam && !evalStartedRef.current}
                    canRerollEra={canRerollEra && !evalStartedRef.current}
                    teamRerollLabel={rerollAxisLabel(freeTeamLeft)}
                    eraRerollLabel={rerollAxisLabel(freeEraLeft)}
                    showValues={xrayActive}
                    rerollsOff={!rerollsAllowed}
                    interactionLocked={pickInteractionLocked || Boolean(slamPayload)}
                    rerolling={headerReroll}
                    rerollTarget={rerollTarget}
                    reduceMotion={reduceMotion}
                    skipArrival
                    hint={pickHint}
                    onSelect={handleSelectOffer}
                    onReroll={handleTicketReroll}
                    onRerollSettled={handleHeaderRerollSettled}
                  />
                </div>
              ) : null}
            </DraftSheet>
          ) : null}
        </div>
      ) : null}
      {onlineDraftError ? (
        <p className="h2h-match-banner-error" role="alert">
          {onlineDraftError}
        </p>
      ) : null}
      <DraftPlayerSlamFly
        payload={slamPayload}
        onImpact={handleSlamImpact}
        onComplete={handleSlamComplete}
      />
      <ConfirmSpendSheet
        open={spendConfirm != null}
        title={spendConfirm?.title ?? ''}
        copy={
          spendConfirm?.kind === 'reroll' ? (
            <>
              <span className="coin-price coin-price--dialog">
                <RunCoinIcon size={16} glint={false} />
                {COINS_REROLL_COST}
              </span>
              {' or watch one rewarded ad. '}
              {spendConfirm.copy}
            </>
          ) : (
            (spendConfirm?.copy ?? '')
          )
        }
        confirmLabel={
          spendConfirm?.kind === 'perk' ? (
            'Use'
          ) : (
            <span className="coin-price">
              <RunCoinIcon size={18} glint={false} />
              {COINS_REROLL_COST}
            </span>
          )
        }
        confirmAriaLabel={spendConfirm?.kind === 'perk' ? 'Use' : `${COINS_REROLL_COST} coins`}
        altLabel={spendConfirm?.kind === 'reroll' ? 'Watch ad' : undefined}
        onCancel={() => setSpendConfirm(null)}
        onAlt={
          spendConfirm?.kind === 'reroll' && spendConfirm.rerollKind
            ? () => {
                const kind = spendConfirm.rerollKind!;
                void (async () => {
                  const result = await watchRewardedRerollAd();
                  if (result !== 'rewarded') {
                    setStatus(
                      result === 'dismissed'
                        ? 'Ad dismissed — reroll not charged.'
                        : 'Rewarded ads aren’t available yet. Spend coins instead.',
                    );
                    return;
                  }
                  setSpendConfirm(null);
                  rerollPayRef.current = 'ad';
                  executeTicketReroll(kind);
                })();
              }
            : undefined
        }
        onConfirm={() => {
          const pending = spendConfirm;
          if (!pending) return;
          if (pending.kind === 'reroll' && !canPayReroll) {
            playReject();
            setStatus(`Need ${COINS_REROLL_COST} coins, or watch a rewarded ad.`);
            return;
          }
          if (pending.kind === 'perk' && pending.perkId) {
            if (!canAffordPerk(pending.perkId) && getPerkStock(pending.perkId) <= 0) {
              playReject();
              setStatus('Need 100 coins for that perk.');
              return;
            }
          }
          setSpendConfirm(null);
          if (pending.kind === 'perk' && pending.perkId) applyPerk(pending.perkId);
          if (pending.kind === 'reroll' && pending.rerollKind) {
            rerollPayRef.current = 'coins';
            executeTicketReroll(pending.rerollKind);
          }
        }}
      />
    </div>
  );
}
