'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDollarValueForSlot, type SpinPair } from '@/lib/tradeup/billionDollar';
import { playerToH2HPick, type SyncedH2HPick } from '@/lib/tradeup/h2hDraftBridge';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import {
  createH2HQuickOpponent,
  h2hQuickAiChoosePlayer,
  h2hQuickAiChooseSpin,
  h2hQuickAiDelay,
  h2hQuickAiShouldReroll,
  type H2HQuickOpponent,
} from '@/lib/multiplayer/h2hQuickAi';
import {
  H2H_QUICK_ENTRY_FEE,
  H2H_QUICK_WIN_PAYOUT,
  clearActiveQuickMatch,
  h2hQuickAbandon,
  h2hQuickSettle,
  h2hQuickStart,
  h2hQuickTechRefund,
  writeActiveQuickMatch,
  writeH2HQuickStreak,
  type H2HQuickOutcome,
} from '@/lib/multiplayer/h2hQuickMatch';
import { awardH2HMatchXp } from '@/lib/tradeup/xp';
import { h2hXpGain, type XpGain } from '@/lib/tradeup/xp/gain';
import { hapticLight } from '@/lib/tradeup/haptics';
import { syncCloudCoinsIntoLocal } from '@/lib/tradeup/xp/cloudCoins';
import { useProgression } from '@/hooks/useProgression';
import { purchasePerkActivation } from '@/lib/tradeup/perks';
import { H2HTurnMatchView, type H2HTurnState } from './H2HTurnMatchView';
import { H2HV2Results } from './H2HV2Results';
import { H2HQuickIntro } from './H2HQuickIntro';

const SPIN_MS = 12_000;
const PICK_MS = 25_000;
const POSITIONS: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];

type SidePhase = 'spin' | 'pick' | 'ready';

interface AIPick {
  position: H2HPosition;
  selection: H2HPickSelection;
  raw_value: number;
}

function normName(name: string): string {
  return name.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
}

interface H2HQuickMatchProps {
  myName: string;
  onExit: () => void;
  onPlayAgain: () => void;
}

/**
 * Paid Quick Match vs AI — simultaneous rounds, server-authoritative coins.
 */
export function H2HQuickMatch({ myName, onExit, onPlayAgain }: H2HQuickMatchProps) {
  const progression = useProgression();
  const opponent = useMemo(() => createH2HQuickOpponent(), []);
  const [matchId, setMatchId] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [introDone, setIntroDone] = useState(false);
  const [booting, setBooting] = useState(true);

  const [myPicks, setMyPicks] = useState<SyncedH2HPick[]>([]);
  const [aiPicks, setAiPicks] = useState<AIPick[]>([]);
  const [draftRound, setDraftRound] = useState(1);
  const [myPhase, setMyPhase] = useState<SidePhase>('spin');
  const [aiPhase, setAiPhase] = useState<SidePhase>('spin');
  const [myQuota, setMyQuota] = useState(1);
  const [aiQuota, setAiQuota] = useState(1);
  const [myLocks, setMyLocks] = useState(0);
  const [aiLocks, setAiLocks] = useState(0);
  const [myDeadline, setMyDeadline] = useState(() => Date.now() + SPIN_MS);
  const [aiSpin, setAiSpin] = useState<SpinPair | null>(null);
  const [myRerolls, setMyRerolls] = useState(0);
  const [aiFreeRerolls, setAiFreeRerolls] = useState(3);
  const [aiPaidRerolls, setAiPaidRerolls] = useState(0);
  const [aiDdLeft, setAiDdLeft] = useState(1);
  const [xpAwarded, setXpAwarded] = useState(0);
  const [xpGain, setXpGain] = useState<XpGain | null>(null);
  const [settlePaid, setSettlePaid] = useState<number | null>(null);
  const [streakLine, setStreakLine] = useState('');
  const xpKeyRef = useRef('');
  const settledRef = useRef(false);
  const gameplayStarted = useRef(false);

  const myRef = useRef(myPicks);
  myRef.current = myPicks;
  const aiRef = useRef(aiPicks);
  aiRef.current = aiPicks;
  const myPhaseRef = useRef(myPhase);
  myPhaseRef.current = myPhase;
  const aiPhaseRef = useRef(aiPhase);
  aiPhaseRef.current = aiPhase;
  const roundRef = useRef(draftRound);
  roundRef.current = draftRound;
  const myLocksRef = useRef(myLocks);
  myLocksRef.current = myLocks;
  const aiLocksRef = useRef(aiLocks);
  aiLocksRef.current = aiLocks;
  const myQuotaRef = useRef(myQuota);
  myQuotaRef.current = myQuota;
  const aiQuotaRef = useRef(aiQuota);
  aiQuotaRef.current = aiQuota;
  const matchIdRef = useRef(matchId);
  matchIdRef.current = matchId;

  const finished = myPicks.length >= 5 && aiPicks.length >= 5;
  const myReady = myPhase === 'ready' || myPicks.length >= 5;
  const aiReady = aiPhase === 'ready' || aiPicks.length >= 5;
  const waitingForOpponent = myReady && !aiReady && !finished;
  const bothReadyForAdvance =
    !finished && myReady && aiReady && myPicks.length < 5 && aiPicks.length < 5;

  // Boot: charge entry once.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await h2hQuickStart({
          aiName: opponent.name,
          aiLevel: opponent.level,
          aiPersonality: opponent.personality,
        });
        if (cancelled) return;
        setMatchId(res.match_id);
        writeActiveQuickMatch(res.match_id);
        await syncCloudCoinsIntoLocal();
        setBooting(false);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Could not start Quick Match';
        setBootError(msg === 'INSUFFICIENT_COINS' ? 'Not enough coins.' : msg);
        setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [opponent.level, opponent.name, opponent.personality]);

  // Advance simultaneous round when both sides ready.
  useEffect(() => {
    if (!bothReadyForAdvance) return;
    const t = window.setTimeout(() => {
      setDraftRound((r) => r + 1);
      setMyQuota(1);
      setAiQuota(1);
      setMyLocks(0);
      setAiLocks(0);
      setAiSpin(null);
      setMyRerolls(0);
      setMyPhase('spin');
      setAiPhase('spin');
      setMyDeadline(Date.now() + SPIN_MS);
    }, 380);
    return () => window.clearTimeout(t);
  }, [bothReadyForAdvance]);

  // AI simultaneous loop.
  useEffect(() => {
    if (!introDone || finished || booting || bootError || aiPhase === 'ready') return;
    if (aiRef.current.length >= 5) {
      setAiPhase('ready');
      return;
    }

    const timers: number[] = [];
    const owned = () => new Set(aiRef.current.map((p) => normName(p.selection.name)));
    const open = () => POSITIONS.filter((pos) => !aiRef.current.some((p) => p.position === pos));

    if (aiPhase === 'spin') {
      timers.push(
        window.setTimeout(() => {
          // Maybe activate Double Draft at start of a multi-open round.
          if (
            aiDdLeft > 0 &&
            open().length >= 2 &&
            (opponent.personality === 'aggressive' ||
              opponent.personality === 'reroll_heavy' ||
              Math.random() < 0.22)
          ) {
            setAiDdLeft((n) => n - 1);
            setAiQuota(2);
            aiQuotaRef.current = 2;
          }
          let pair = h2hQuickAiChooseSpin(open(), owned(), opponent.personality);
          let free = aiFreeRerolls;
          let paid = aiPaidRerolls;
          let guards = 0;
          while (
            guards < 3 &&
            h2hQuickAiShouldReroll(pair, open(), owned(), opponent.personality, free, paid)
          ) {
            if (free > 0) free -= 1;
            else paid += 1;
            pair = h2hQuickAiChooseSpin(open(), owned(), opponent.personality);
            guards += 1;
          }
          if (free !== aiFreeRerolls) setAiFreeRerolls(free);
          if (paid !== aiPaidRerolls) setAiPaidRerolls(paid);
          setAiSpin(pair);
          setAiPhase('pick');
        }, h2hQuickAiDelay('spin')),
      );
    } else if (aiPhase === 'pick' && aiSpin) {
      const choice = h2hQuickAiChoosePlayer(aiSpin, open(), owned(), opponent);
      const delay = h2hQuickAiDelay(choice?.hard ? 'hard_pick' : 'pick');
      timers.push(
        window.setTimeout(() => {
          if (!choice) {
            setAiPhase('spin');
            setAiSpin(null);
            return;
          }
          timers.push(
            window.setTimeout(() => {
              const { selection, rawValue } = playerToH2HPick(
                {
                  ...choice.player,
                  dollarValue: getDollarValueForSlot(choice.player, choice.slot),
                },
                choice.slot,
                aiSpin.era,
                aiSpin.team,
              );
              const next = [
                ...aiRef.current.filter((p) => p.position !== choice.slot),
                { position: choice.slot, selection, raw_value: rawValue },
              ];
              setAiPicks(next);
              const locks = aiLocksRef.current + 1;
              setAiLocks(locks);
              aiLocksRef.current = locks;
              if (next.length >= 5 || locks >= aiQuotaRef.current) {
                setAiPhase('ready');
                setAiSpin(null);
              } else {
                // Double Draft: spin again for second seat.
                setAiSpin(null);
                setAiPhase('spin');
              }
            }, h2hQuickAiDelay('place')),
          );
        }, delay),
      );
    }

    return () => timers.forEach((t) => window.clearTimeout(t));
    // aiSpin intentionally drives pick phase; quotas/locks via refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    aiFreeRerolls,
    aiPaidRerolls,
    aiPhase,
    aiSpin,
    aiDdLeft,
    booting,
    bootError,
    finished,
    introDone,
    opponent,
  ]);

  // Settle when both lineups complete.
  useEffect(() => {
    if (!finished || settledRef.current || !matchId) return;
    settledRef.current = true;
    const mine = myPicks.reduce((s, p) => s + p.raw_value, 0);
    const theirs = aiPicks.reduce((s, p) => s + p.raw_value, 0);
    const outcome: H2HQuickOutcome = mine > theirs ? 'win' : theirs > mine ? 'loss' : 'tie';
    const key = `h2h:quick:${matchId}`;
    if (xpKeyRef.current !== key) {
      xpKeyRef.current = key;
      const result = awardH2HMatchXp(key, outcome);
      setXpAwarded(result.xp);
      setXpGain(h2hXpGain(result, outcome));
    }
    const streak = writeH2HQuickStreak(outcome);
    setStreakLine(
      outcome === 'win'
        ? `Win streak ${streak.current} · Best ${streak.best}`
        : `Record updated · Best streak ${streak.best}`,
    );
    void (async () => {
      try {
        const res = await h2hQuickSettle(matchId, outcome, mine, theirs);
        setSettlePaid(typeof res.paid === 'number' ? res.paid : outcome === 'win' ? 100 : outcome === 'tie' ? 50 : 0);
        clearActiveQuickMatch();
        await syncCloudCoinsIntoLocal();
      } catch {
        // Tech failure after a completed lineup — refund entry once.
        try {
          await h2hQuickTechRefund(matchId);
          setSettlePaid(50);
          clearActiveQuickMatch();
          await syncCloudCoinsIntoLocal();
        } catch {
          setSettlePaid(0);
        }
      }
    })();
  }, [aiPicks, finished, matchId, myPicks]);

  const onSpun = useCallback((_pair: SpinPair) => {
    gameplayStarted.current = true;
    setMyPhase((p) => (p === 'spin' ? 'pick' : p));
    setMyDeadline(Date.now() + PICK_MS);
  }, []);

  const completeMyLock = useCallback((next: SyncedH2HPick[]) => {
    setMyPicks(next);
    const locks = myLocksRef.current + 1;
    setMyLocks(locks);
    myLocksRef.current = locks;
    if (next.length >= 5 || locks >= myQuotaRef.current) {
      setMyPhase('ready');
    } else {
      setMyPhase('spin');
      setMyDeadline(Date.now() + SPIN_MS);
      setMyRerolls(0);
    }
  }, []);

  const onLock = useCallback(
    async (
      position: H2HPosition,
      selection: H2HPickSelection,
      rawValue: number,
      _opts?: { endTurn?: boolean },
    ) => {
      gameplayStarted.current = true;
      if (myPhaseRef.current === 'ready') return;
      const next = [
        ...myRef.current.filter((p) => p.position !== position),
        { position, selection, raw_value: rawValue },
      ];
      completeMyLock(next);
    },
    [completeMyLock],
  );

  const onMove = useCallback(
    async (from: H2HPosition, to: H2HPosition, selection: H2HPickSelection, rawValue: number) => {
      setMyPicks((prev) => [
        ...prev.filter((p) => p.position !== from && p.position !== to),
        { position: to, selection, raw_value: rawValue },
      ]);
    },
    [],
  );

  const onActivateDoubleDraft = useCallback(() => {
    if (myQuotaRef.current >= 2) return;
    if (myRef.current.length >= 4) return;
    if (!purchasePerkActivation('double_draft')) return;
    setMyQuota(2);
    myQuotaRef.current = 2;
  }, []);

  const handleExit = useCallback(() => {
    const id = matchIdRef.current;
    if (id && !settledRef.current) {
      if (gameplayStarted.current) {
        void h2hQuickAbandon(id).finally(() => clearActiveQuickMatch());
      } else {
        void h2hQuickTechRefund(id).finally(() => clearActiveQuickMatch());
      }
    }
    onExit();
  }, [onExit]);

  if (booting) {
    return (
      <div className="h2h-qboot" aria-busy>
        <p>Securing entry…</p>
      </div>
    );
  }

  if (bootError || !matchId) {
    return (
      <div className="h2h-qboot">
        <p role="alert">{bootError ?? 'Match unavailable'}</p>
        <button type="button" className="h2h-cta h2h-cta--primary ui-tap" onClick={onExit}>
          Back
        </button>
      </div>
    );
  }

  if (!introDone) {
    return (
      <H2HQuickIntro
        myName={myName}
        myLevel={progression.level}
        opponent={opponent}
        onDone={() => setIntroDone(true)}
      />
    );
  }

  if (finished) {
    const mine = myPicks.reduce((s, p) => s + p.raw_value, 0);
    const theirs = aiPicks.reduce((s, p) => s + p.raw_value, 0);
    const outcome: H2HQuickOutcome = mine > theirs ? 'win' : theirs > mine ? 'loss' : 'tie';
    const rewardLabel =
      outcome === 'win'
        ? `+${H2H_QUICK_WIN_PAYOUT} COINS · Net +${H2H_QUICK_ENTRY_FEE}`
        : outcome === 'tie'
          ? `${H2H_QUICK_ENTRY_FEE} coins refunded`
          : `−${H2H_QUICK_ENTRY_FEE} coins entry`;
    return (
      <H2HV2Results
        key={`quick:${matchId}`}
        me={{ name: myName, picks: myPicks.map((p) => ({ ...p, value: p.raw_value })) }}
        opponent={{
          name: opponent.name,
          isAI: true,
          picks: aiPicks.map((p) => ({ ...p, value: p.raw_value })),
        }}
        outcome={outcome}
        forfeit={null}
        entryFee={H2H_QUICK_ENTRY_FEE}
        potSettled={settlePaid != null}
        xpAwarded={xpAwarded}
        xpGain={xpGain}
        xpKey={xpKeyRef.current || null}
        rewardOverride={rewardLabel}
        footnote={
          <>
            Quick Match · AI
            {streakLine ? ` · ${streakLine}` : ''}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="h2h-cta h2h-cta--primary ui-tap"
              onClick={() => {
                hapticLight();
                onPlayAgain();
              }}
            >
              PLAY AGAIN · {H2H_QUICK_ENTRY_FEE}
              <i className="h2h-coin" aria-hidden />
            </button>
            <button type="button" className="h2h-cta h2h-cta--quiet ui-tap" onClick={onExit}>
              RETURN HOME
            </button>
          </>
        }
      />
    );
  }

  const myTurn = !myReady && !finished;
  const livePhase: 'spin' | 'pick' | null =
    myReady ? null : myPhase === 'spin' || myPhase === 'pick' ? myPhase : null;
  const turnState: H2HTurnState = {
    myTurn,
    phase: livePhase,
    deadline: myReady ? null : myDeadline,
    key: `q:${matchId}:${draftRound}:${myPhase}:${myLocks}`,
    totalMs: myPhase === 'spin' ? SPIN_MS : PICK_MS,
    opponentOnClock: !aiReady,
    opponentSpin:
      !aiReady && aiPhase === 'pick' && aiSpin
        ? { teamId: aiSpin.team.id, teamName: aiSpin.team.fullName, era: aiSpin.era }
        : null,
    mySpin: null,
    turnRerollsUsed: myRerolls,
    draftRound: Math.min(5, draftRound),
    roundQuota: myQuota,
    roundLocks: myLocks,
    waitingForOpponent,
    opponentReady: aiReady,
    opponentDrafting: !aiReady,
    done: false,
  };

  return (
    <H2HTurnMatchView
      matchKey={`quick:${matchId}`}
      myName={myName}
      opponentName={opponent.name}
      opponentIsAI
      fullCourt
      entryFee={H2H_QUICK_ENTRY_FEE}
      iStart
      turn={turnState}
      myPicks={myPicks}
      opponentPicks={aiPicks}
      error={null}
      onLock={onLock}
      onReplace={onLock}
      onMove={onMove}
      onSpun={onSpun}
      onActivateDoubleDraft={onActivateDoubleDraft}
      onExit={handleExit}
      skipVersusIntro
    />
  );
}
