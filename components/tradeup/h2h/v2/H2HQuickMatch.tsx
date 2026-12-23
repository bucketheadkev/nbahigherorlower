'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDollarValueForSlot, listValidSpinPairs, type SpinPair } from '@/lib/tradeup/billionDollar';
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
  readActiveQuickMatch,
  readQuickSnapshot,
  writeActiveQuickMatch,
  writeH2HQuickStreak,
  writeQuickSnapshot,
  type H2HQuickOutcome,
} from '@/lib/multiplayer/h2hQuickMatch';
import { awardH2HMatchXp } from '@/lib/tradeup/xp';
import { h2hXpGain, type XpGain } from '@/lib/tradeup/xp/gain';
import { hapticLight } from '@/lib/tradeup/haptics';
import { rememberRival } from '@/lib/multiplayer/h2hRivals';
import { useXpProfile } from '@/hooks/useXpProfile';
import { syncCloudCoinsIntoLocal } from '@/lib/tradeup/xp/cloudCoins';
import { useProgression } from '@/hooks/useProgression';
import { H2HTurnMatchView, type H2HTurnState } from './H2HTurnMatchView';
import { H2HV2Results } from './H2HV2Results';
import { H2HQuickSearch, type H2HQuickError } from './H2HQuickSearch';
import { GO_MS } from './H2HFaceOff';
import { H2HCoinsSheet } from './H2HPerkSheet';
import { RunCoinIcon } from '../../xp/RunCoinIcon';
import { clearH2HDraftMeta } from '@/lib/multiplayer/h2hDraftMeta';
import { announceOptimisticBankCreditForRun, BANK_CHANGED_EVENT } from '@/lib/tradeup/bank';

const SPIN_MS = 12_000;
const PICK_MS = 25_000;
const POSITIONS: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];

type SidePhase = 'spin' | 'pick' | 'ready';

interface AIPick {
  position: H2HPosition;
  selection: H2HPickSelection;
  raw_value: number;
}

const wait = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));

/** Give an unplayed entry back and show the balance the server returns. */
async function refundEntry(matchId: string): Promise<boolean> {
  try {
    const res = await h2hQuickTechRefund(matchId);
    clearActiveQuickMatch();
    if (typeof res?.balance === 'number') {
      const { setXpCoins } = await import('@/lib/tradeup/xp/storage');
      setXpCoins(res.balance);
    } else {
      await syncCloudCoinsIntoLocal({ absolute: true });
    }
    return true;
  } catch {
    return false;
  }
}

function normName(name: string): string {
  return name.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
}

interface H2HQuickMatchProps {
  myName: string;
  seedOpponent?: H2HQuickOpponent | null;
  /** Leave 1v1 for the game's home. */
  onExit: () => void;
  onReturnLobby: () => void;
  /** Same rival (rematch) or null for a new one. */
  onPlayAgain: (opponent: H2HQuickOpponent | null) => void;
  onPlayFriend: () => void;
  onGetCoins: () => void;
}

/**
 * Paid public 1v1 — simultaneous rounds, server-authoritative coins.
 */
export function H2HQuickMatch({
  myName,
  seedOpponent = null,
  onExit,
  onReturnLobby,
  onPlayAgain,
  onPlayFriend,
  onGetCoins,
}: H2HQuickMatchProps) {
  const { coins } = useXpProfile();
  const progression = useProgression();
  const restored = useMemo(() => {
    const snap = readQuickSnapshot();
    const active = readActiveQuickMatch();
    if (snap && active && snap.matchId === active) return snap;
    return null;
  }, []);
  const [opponent, setOpponent] = useState<H2HQuickOpponent>(() => {
    if (restored?.opponent) {
      return {
        name: restored.opponent.name,
        level: restored.opponent.level,
        personality: restored.opponent.personality as H2HQuickOpponent['personality'],
        skill: restored.opponent.skill,
      };
    }
    if (seedOpponent) return seedOpponent;
    return createH2HQuickOpponent();
  });
  const firstOpponent = useRef(opponent);
  /** What this match actually cost and pays, from the server. */
  const [stake, setStake] = useState({ entry: H2H_QUICK_ENTRY_FEE, pot: H2H_QUICK_WIN_PAYOUT });
  const [matchId, setMatchId] = useState<string | null>(restored?.matchId ?? null);
  const [bootError, setBootError] = useState<H2HQuickError | null>(null);
  const [introDone, setIntroDone] = useState(Boolean(restored?.introDone));
  /** Matchmaking stays up over the court until its hand-off has finished. */
  const [searchUp, setSearchUp] = useState(!restored?.introDone);
  const [booting, setBooting] = useState(!restored);
  /** Cancelled while the entry was still being charged: refund it when the reply lands. */
  const cancelRequested = useRef(false);

  const [myPicks, setMyPicks] = useState<SyncedH2HPick[]>(() => (restored?.myPicks as SyncedH2HPick[]) ?? []);
  const [aiPicks, setAiPicks] = useState<AIPick[]>(() => (restored?.aiPicks as AIPick[]) ?? []);
  const [draftRound, setDraftRound] = useState(restored?.draftRound ?? 1);
  const [myPhase, setMyPhase] = useState<SidePhase>(restored?.myPhase ?? 'spin');
  const [aiPhase, setAiPhase] = useState<SidePhase>(restored?.aiPhase ?? 'spin');
  const [myQuota, setMyQuota] = useState(restored?.myQuota ?? 1);
  const [aiQuota, setAiQuota] = useState(restored?.aiQuota ?? 1);
  const [myLocks, setMyLocks] = useState(restored?.myLocks ?? 0);
  const [aiLocks, setAiLocks] = useState(restored?.aiLocks ?? 0);
  const [myDeadline, setMyDeadline] = useState(() => restored?.myDeadline ?? Date.now() + SPIN_MS);
  const [aiSpin, setAiSpin] = useState<SpinPair | null>(() => {
    if (!restored?.aiSpin) return null;
    return (
      listValidSpinPairs().find(
        (pair) => pair.team.id === restored.aiSpin?.teamId && pair.era === restored.aiSpin?.era,
      ) ?? null
    );
  });
  const [mySpin, setMySpin] = useState<{ teamId: string; teamName: string; era: string } | null>(
    restored?.mySpin ?? null,
  );
  const [myRerolls, setMyRerolls] = useState(restored?.myRerolls ?? 0);
  const [aiFreeRerolls, setAiFreeRerolls] = useState(restored?.aiFreeRerolls ?? 3);
  const [aiPaidRerolls, setAiPaidRerolls] = useState(restored?.aiPaidRerolls ?? 0);
  const [aiDdLeft, setAiDdLeft] = useState(restored?.aiDdLeft ?? 1);
  const lockBusy = useRef(false);

  useEffect(() => {
    if (!restored) return;
    if (restored.myPhase === 'pick' && !restored.mySpin) {
      setMyPhase('spin');
      setMyDeadline(Date.now() + SPIN_MS);
    }
    if (restored.aiPhase === 'pick' && !aiSpin) setAiPhase('spin');
    // Restore once from the snapshot captured on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [xpAwarded, setXpAwarded] = useState(0);
  const [xpGain, setXpGain] = useState<XpGain | null>(null);
  const [settlePaid, setSettlePaid] = useState<number | null>(null);
  const [bankPaid, setBankPaid] = useState<number | null>(null);
  const [payoutNote, setPayoutNote] = useState<string | null>(null);
  const [needCoins, setNeedCoins] = useState(false);
  const xpKeyRef = useRef('');
  const settledRef = useRef(false);
  const gameplayStarted = useRef(Boolean(restored?.gameplayStarted));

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
  const bothReadyForAdvance = !finished && myReady && aiReady;

  // Boot: charge entry once. A restored snapshot already owns its match id.
  useEffect(() => {
    if (restored) {
      setBooting(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await h2hQuickStart({
          aiName: firstOpponent.current.name,
          aiLevel: firstOpponent.current.level,
          aiPersonality: firstOpponent.current.personality,
        });
        if (cancelRequested.current) {
          void refundEntry(res.match_id);
          return;
        }
        // Strict Mode remounts this effect. The second start resumes the same
        // active match, so a cancelled first start must not refund it.
        if (cancelled) return;
        if (res.resumed && res.ai_name) {
          // This entry was already paid for against someone: it stays that rival.
          setOpponent((o) => ({
            ...o,
            name: res.ai_name!,
            level: res.ai_level ?? o.level,
            personality: (res.ai_personality as H2HQuickOpponent['personality']) ?? o.personality,
          }));
        }
        if (res.entry_fee > 0 && res.pot > 0) setStake({ entry: res.entry_fee, pot: res.pot });
        setMatchId(res.match_id);
        writeActiveQuickMatch(res.match_id);
        if (typeof res.balance === 'number') {
          const { setXpCoins } = await import('@/lib/tradeup/xp/storage');
          setXpCoins(res.balance);
        } else {
          await syncCloudCoinsIntoLocal({ absolute: true });
        }
        setBooting(false);
      } catch (err) {
        if (cancelled) return;
        const code = err instanceof Error ? err.message : '';
        if (code === 'INSUFFICIENT_COINS') void syncCloudCoinsIntoLocal();
        setBootError(code === 'INSUFFICIENT_COINS' ? 'insufficient' : code === 'UNAVAILABLE' ? 'unavailable' : 'failed');
        setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restored]);

  useEffect(() => {
    if (!matchId || bootError) return;
    writeQuickSnapshot({
      matchId,
      opponent,
      myPicks,
      aiPicks,
      draftRound,
      myPhase,
      aiPhase,
      myQuota,
      aiQuota,
      myLocks,
      aiLocks,
      myDeadline,
      myRerolls,
      mySpin,
      aiSpin: aiSpin
        ? { teamId: aiSpin.team.id, teamName: aiSpin.team.fullName, era: aiSpin.era }
        : null,
      aiFreeRerolls,
      aiPaidRerolls,
      aiDdLeft,
      introDone,
      gameplayStarted: gameplayStarted.current,
    });
  }, [
    aiDdLeft,
    aiFreeRerolls,
    aiLocks,
    aiPaidRerolls,
    aiPhase,
    aiPicks,
    aiQuota,
    bootError,
    draftRound,
    introDone,
    matchId,
    myDeadline,
    myLocks,
    myPhase,
    myPicks,
    myQuota,
    myRerolls,
    mySpin,
    aiSpin,
    opponent,
  ]);

  // Advance simultaneous round when both sides ready.
  useEffect(() => {
    if (!bothReadyForAdvance) return;
    const t = window.setTimeout(() => {
      const myDone = myRef.current.length >= 5;
      const aiDone = aiRef.current.length >= 5;
      setDraftRound((r) => r + 1);
      setMyQuota(1);
      setAiQuota(1);
      setMyLocks(0);
      setAiLocks(0);
      setAiSpin(null);
      setMyRerolls(0);
      setMySpin(null);
      // Double Draft can finish one lineup early. The other side keeps drafting.
      setMyPhase(myDone ? 'ready' : 'spin');
      setAiPhase(aiDone ? 'ready' : 'spin');
      if (!myDone) setMyDeadline(Date.now() + SPIN_MS);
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
                // Double Draft: second seat stays on this same roll.
                setAiPhase('pick');
              }
            }, h2hQuickAiDelay('place')),
          );
        }, delay),
      );
    }

    return () => timers.forEach((t) => window.clearTimeout(t));
    // aiSpin drives the pick phase. aiLocks must be a dependency so a
    // Double Draft second seat reschedules while phase stays "pick".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    aiFreeRerolls,
    aiLocks,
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
    clearH2HDraftMeta(`quick:${matchId}`);
    const mine = myPicks.reduce((s, p) => s + p.raw_value, 0);
    const theirs = aiPicks.reduce((s, p) => s + p.raw_value, 0);
    const outcome: H2HQuickOutcome = mine > theirs ? 'win' : theirs > mine ? 'loss' : 'tie';
    const key = `h2h:quick:${matchId}`;
    let firstFinish = false;
    if (xpKeyRef.current !== key) {
      xpKeyRef.current = key;
      const result = awardH2HMatchXp(key, outcome);
      firstFinish = result.awarded;
      setXpAwarded(result.xp);
      setXpGain(h2hXpGain(result, outcome));
    }
    if (firstFinish) writeH2HQuickStreak(outcome);
    void (async () => {
      // Settling twice pays once, so a dropped reply is safe to ask again.
      let res: Awaited<ReturnType<typeof h2hQuickSettle>> | null = null;
      let closed = false;
      for (let attempt = 0; attempt < 3 && !res && !closed; attempt += 1) {
        try {
          if (attempt > 0) await wait(900 * attempt);
          res = await h2hQuickSettle(matchId, outcome, mine, theirs);
        } catch (err) {
          closed = err instanceof Error && err.message === 'MATCH_INVALID';
        }
      }
      if (!res) {
        // A finished match the server can't settle gives the entry back, once.
        if (!closed && (await refundEntry(matchId))) {
          setPayoutNote('We couldn’t record this match, so your entry was returned.');
        } else if (closed) {
          clearActiveQuickMatch();
          setPayoutNote('This match was already closed.');
          void syncCloudCoinsIntoLocal({ absolute: true });
        } else {
          // Snapshot stays: opening 1v1 again settles this same match.
          setPayoutNote('You’re offline. This match settles the next time you open 1v1.');
        }
        setBankPaid(0);
        return;
      }
      if (res.outcome && res.outcome !== outcome) {
        setPayoutNote('This match was already closed.');
      } else {
        setSettlePaid(typeof res.paid === 'number' ? res.paid : outcome === 'win' ? stake.pot : outcome === 'tie' ? stake.entry : 0);
      }
      const credited = typeof res.bank_paid === 'number' ? Math.max(0, Math.round(res.bank_paid)) : 0;
      setBankPaid(credited);
      if (credited > 0) {
        announceOptimisticBankCreditForRun(`h2h_quick:${matchId}:rollover`, credited, {
          source: 'other',
          verifiedAmount: credited,
          settledAmount: credited,
          submitOutcome: 'ok',
        });
        window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
      }
      clearActiveQuickMatch();
      if (typeof res.balance === 'number') {
        const { setXpCoins } = await import('@/lib/tradeup/xp/storage');
        setXpCoins(res.balance);
      } else {
        await syncCloudCoinsIntoLocal({ absolute: true });
      }
    })();
  }, [aiPicks, finished, matchId, myPicks, stake]);

  const onSpun = useCallback((pair: SpinPair) => {
    gameplayStarted.current = true;
    setMySpin({ teamId: pair.team.id, teamName: pair.team.fullName, era: pair.era });
    setMyPhase((p) => {
      if (p === 'pick') setMyRerolls((n) => n + 1);
      return p === 'spin' ? 'pick' : p;
    });
    setMyDeadline((prev) => (myPhaseRef.current === 'pick' ? Math.max(prev, Date.now() + 10_000) : Date.now() + PICK_MS));
  }, []);

  const completeMyLock = useCallback((next: SyncedH2HPick[]) => {
    setMyPicks(next);
    const locks = myLocksRef.current + 1;
    setMyLocks(locks);
    myLocksRef.current = locks;
    if (next.length >= 5 || locks >= myQuotaRef.current) {
      setMyPhase('ready');
      setMySpin(null);
    } else {
      // Double Draft: stay on this roll for the second seat, same as private rooms.
      setMyPhase('pick');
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
      if (myPhaseRef.current !== 'pick' || lockBusy.current) return;
      if (myRef.current.some((p) => p.position === position)) return;
      if (myRef.current.some((p) => normName(p.selection.name) === normName(selection.name))) return;
      if (myLocksRef.current >= myQuotaRef.current) return;
      lockBusy.current = true;
      const next = [
        ...myRef.current.filter((p) => p.position !== position),
        { position, selection, raw_value: rawValue },
      ];
      myRef.current = next;
      completeMyLock(next);
      window.setTimeout(() => {
        lockBusy.current = false;
      }, 320);
    },
    [completeMyLock],
  );

  const onReplace = useCallback(
    async (position: H2HPosition, selection: H2HPickSelection, rawValue: number) => {
      gameplayStarted.current = true;
      setMyPicks((prev) => [
        ...prev.filter((p) => p.position !== position),
        { position, selection, raw_value: rawValue },
      ]);
    },
    [],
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
    // The draft engine already charged this activation. Charging again here
    // spent a second perk or another 100 coins.
    setMyQuota(2);
    myQuotaRef.current = 2;
  }, []);

  const handleExit = useCallback(() => {
    const id = matchIdRef.current;
    if (!id) {
      cancelRequested.current = true;
    } else if (!settledRef.current) {
      if (gameplayStarted.current) {
        void h2hQuickAbandon(id)
          .then(() => clearActiveQuickMatch())
          .catch(() => undefined);
      } else {
        void refundEntry(id);
      }
    }
    onReturnLobby();
  }, [onReturnLobby]);

  const reveal = useCallback(() => {
    // The first clock starts when the court does, not while the intro was playing.
    if (!gameplayStarted.current) setMyDeadline(Date.now() + SPIN_MS + GO_MS);
    rememberRival(opponent.name);
    setIntroDone(true);
  }, [opponent.name]);

  if (finished) {
    const mine = myPicks.reduce((s, p) => s + p.raw_value, 0);
    const theirs = aiPicks.reduce((s, p) => s + p.raw_value, 0);
    const outcome: H2HQuickOutcome = mine > theirs ? 'win' : theirs > mine ? 'loss' : 'tie';
    const again = (next: H2HQuickOpponent | null) => {
      hapticLight();
      if (coins < H2H_QUICK_ENTRY_FEE) setNeedCoins(true);
      else onPlayAgain(next);
    };
    return (
      <>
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
          entryFee={stake.entry}
          potSettled={settlePaid != null}
          xpAwarded={xpAwarded}
          xpGain={xpGain}
          xpKey={xpKeyRef.current || null}
          payoutPending={settlePaid == null}
          payoutNote={payoutNote}
          payoutBank={bankPaid}
          payoutCoins={settlePaid}
          actions={
            <>
              <button type="button" className="vx-cta ui-tap" onClick={() => again(null)}>
                <span>
                  Play again
                  <RunCoinIcon size={26} glint={false} />
                  <b className="vx-cta__fee">{H2H_QUICK_ENTRY_FEE}</b>
                </span>
              </button>
              <div className="vx-end__pair">
                <button type="button" className="vx-quiet ui-tap" onClick={() => again(opponent)}>
                  Rematch
                </button>
                <button
                  type="button"
                  className="vx-quiet ui-tap"
                  onClick={() => {
                    hapticLight();
                    onExit();
                  }}
                >
                  Home
                </button>
              </div>
            </>
          }
        />
        {needCoins ? (
          <H2HCoinsSheet
            need={H2H_QUICK_ENTRY_FEE}
            onClose={() => setNeedCoins(false)}
            onGetCoins={onGetCoins}
            onPlayFriend={onPlayFriend}
          />
        ) : null}
      </>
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
    mySpin: myReady ? null : myPhase === 'pick' ? mySpin : null,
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
    <>
      {introDone && matchId ? (
        <H2HTurnMatchView
          matchKey={`quick:${matchId}`}
          myName={myName}
          opponentName={opponent.name}
          opponentIsAI={false}
          fullCourt={false}
          entryFee={stake.entry}
          iStart
          turn={turnState}
          myPicks={myPicks}
          opponentPicks={aiPicks}
          error={null}
          onLock={onLock}
          onReplace={onReplace}
          onMove={onMove}
          onSpun={onSpun}
          onActivateDoubleDraft={onActivateDoubleDraft}
          onExit={handleExit}
          skipVersusIntro
        />
      ) : null}
      {searchUp ? (
        <H2HQuickSearch
          myName={myName}
          myLevel={progression.level}
          opponent={opponent}
          rematch={Boolean(seedOpponent)}
          pot={stake.pot}
          secured={Boolean(matchId) && !booting}
          error={bootError}
          onCancel={handleExit}
          onGetCoins={onGetCoins}
          onReveal={reveal}
          onDone={() => setSearchUp(false)}
        />
      ) : null}
    </>
  );
}
