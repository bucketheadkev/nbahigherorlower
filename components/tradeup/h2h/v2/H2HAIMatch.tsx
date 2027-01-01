'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildEraRoster,
  getDollarValueForSlot,
  listValidSpinPairs,
  type EraOfferPlayer,
  type SpinPair,
} from '@/lib/tradeup/billionDollar';
import { playerFitsSlot } from '@/lib/tradeup/alternatePositions';
import { playerToH2HPick, type SyncedH2HPick } from '@/lib/tradeup/h2hDraftBridge';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import {
  H2H_AI_OPPONENTS_ENABLED,
  H2H_PUBLIC_MATCHMAKING_ENABLED,
} from '@/lib/multiplayer/h2hRelease';
import { awardH2HMatchXp } from '@/lib/tradeup/xp';
import { h2hXpGain, type XpGain } from '@/lib/tradeup/xp/gain';
import type { H2HOppSpin } from '@/lib/multiplayer/h2hTurnControl';
import { SPIN_MS as REEL_MS } from '@/lib/tradeup/spinCurve';
import { hapticLight } from '@/lib/tradeup/haptics';
import { H2HTurnMatchView, type H2HTurnState } from './H2HTurnMatchView';
import { H2HV2Results } from './H2HV2Results';
import { VERSUS_INTRO_MS } from './H2HVersusIntro';

const SPIN_MS = 12_000;
const PICK_MS = 25_000;
const POSITIONS: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const AI_NAMES = ['Rim Runner', 'Glass Cleaner', 'Pick & Roll', 'Fast Break', 'Bank Shot', 'Iso Joe'];

type Turn = { who: 'me' | 'ai'; phase: 'spin' | 'pick'; deadline: number; seq: number };
type AIPick = { position: H2HPosition; selection: H2HPickSelection; raw_value: number };

function normName(name: string): string {
  return name.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
}

const PICK_WEIGHTS = [0.34, 0.24, 0.18, 0.13, 0.11];

/** Medium difficulty: one of the best five fits on the rolled board, weighted to the top. */
function aiChoose(
  pair: SpinPair,
  open: H2HPosition[],
  owned: Set<string>,
): { player: EraOfferPlayer; slot: H2HPosition } | null {
  const pool = buildEraRoster(pair.team, pair.era)
    .filter((p) => !owned.has(normName(p.name)))
    .filter((p) => open.some((pos) => playerFitsSlot(p, pos)))
    .sort((a, b) => b.dollarValue - a.dollarValue);
  if (!pool.length) return null;
  let r = Math.random();
  let idx = 0;
  while (idx < PICK_WEIGHTS.length - 1 && r > PICK_WEIGHTS[idx]!) {
    r -= PICK_WEIGHTS[idx]!;
    idx += 1;
  }
  const player = pool[Math.min(pool.length - 1, idx)]!;
  const slot =
    open.find((pos) => pos === player.primaryPosition && playerFitsSlot(player, pos)) ??
    open.find((pos) => playerFitsSlot(player, pos))!;
  return { player, slot };
}

interface H2HAIMatchProps {
  myName: string;
  onExit: () => void;
  onFindRealMatch: () => void;
}

/** Local match against a clearly-labelled AI. Free only — coins never ride on an AI game. */
export function H2HAIMatch({ myName, onExit, onFindRealMatch }: H2HAIMatchProps) {
  const [round, setRound] = useState(1);
  const aiName = useMemo(() => AI_NAMES[Math.floor(Math.random() * AI_NAMES.length)]!, []);
  const [myPicks, setMyPicks] = useState<SyncedH2HPick[]>([]);
  const [aiPicks, setAiPicks] = useState<AIPick[]>([]);
  const [aiSpin, setAiSpin] = useState<SpinPair | null>(null);
  const [aiSpinStart, setAiSpinStart] = useState<H2HOppSpin | null>(null);
  const [xpAwarded, setXpAwarded] = useState(0);
  const [xpGain, setXpGain] = useState<XpGain | null>(null);
  const xpKeyRef = useRef('');
  const matchIdRef = useRef(
    `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const iStart = round % 2 === 1;
  const [turn, setTurn] = useState<Turn>(() => ({
    who: 'me',
    phase: 'spin',
    deadline: Date.now() + SPIN_MS + VERSUS_INTRO_MS,
    seq: 0,
  }));
  const myRef = useRef(myPicks);
  myRef.current = myPicks;
  const aiRef = useRef(aiPicks);
  aiRef.current = aiPicks;
  const turnWhoRef = useRef(turn.who);
  turnWhoRef.current = turn.who;

  const finished = myPicks.length >= 5 && aiPicks.length >= 5;

  useEffect(() => {
    if (!finished) return;
    const key = `h2h:ai:${matchIdRef.current}:r${round}`;
    if (xpKeyRef.current === key) return;
    xpKeyRef.current = key;
    const mine = myPicks.reduce((s, p) => s + p.raw_value, 0);
    const theirs = aiPicks.reduce((s, p) => s + p.raw_value, 0);
    const outcome = mine > theirs ? 'win' : theirs > mine ? 'loss' : 'tie';
    const result = awardH2HMatchXp(key, outcome);
    setXpAwarded(result.xp);
    setXpGain(h2hXpGain(result, outcome));
  }, [aiPicks, finished, myPicks, round]);

  const passTurn = useCallback((from: 'me' | 'ai', mine: number, theirs: number) => {
    const other = from === 'me' ? 'ai' : 'me';
    const otherCount = from === 'me' ? theirs : mine;
    const next: 'me' | 'ai' = otherCount < 5 ? other : from;
    setAiSpin(null);
    setTurn((t) => ({ who: next, phase: 'spin', deadline: Date.now() + SPIN_MS, seq: t.seq + 1 }));
  }, []);

  // AI turn: spin, think, then seat a player.
  useEffect(() => {
    if (finished || turn.who !== 'ai') return;
    const timers: number[] = [];
    if (turn.phase === 'spin') {
      timers.push(
        window.setTimeout(() => {
          const pairs = listValidSpinPairs();
          const owned = new Set(aiRef.current.map((p) => normName(p.selection.name)));
          const open = POSITIONS.filter((pos) => !aiRef.current.some((p) => p.position === pos));
          let pair = pairs[Math.floor(Math.random() * pairs.length)]!;
          for (let i = 0; i < 30 && !aiChoose(pair, open, owned); i += 1) {
            pair = pairs[Math.floor(Math.random() * pairs.length)]!;
          }
          const at = performance.now();
          setAiSpinStart({
            id: `ai:${Math.round(at)}`,
            teamId: pair.team.id,
            teamName: pair.team.fullName,
            era: pair.era,
            team: true,
            eraReel: true,
            at,
          });
          timers.push(
            window.setTimeout(() => {
              setAiSpin(pair);
              setTurn((t) => ({ ...t, phase: 'pick', deadline: Date.now() + PICK_MS }));
            }, REEL_MS),
          );
        }, (turn.seq === 0 ? VERSUS_INTRO_MS : 0) + 500 + Math.random() * 900),
      );
    } else if (aiSpin) {
      timers.push(
        window.setTimeout(() => {
          const owned = new Set(aiRef.current.map((p) => normName(p.selection.name)));
          const open = POSITIONS.filter((pos) => !aiRef.current.some((p) => p.position === pos));
          const choice = aiChoose(aiSpin, open, owned);
          if (!choice) {
            setTurn((t) => ({ ...t, phase: 'spin' }));
            return;
          }
          const { selection, rawValue } = playerToH2HPick(
            { ...choice.player, dollarValue: getDollarValueForSlot(choice.player, choice.slot) },
            choice.slot,
            aiSpin.era,
            aiSpin.team,
          );
          const next = [...aiRef.current, { position: choice.slot, selection, raw_value: rawValue }];
          setAiPicks(next);
          passTurn('ai', myRef.current.length, next.length);
        }, 1900 + Math.random() * 2200),
      );
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [aiSpin, finished, passTurn, turn.phase, turn.seq, turn.who]);

  const onSpun = useCallback((_pair: SpinPair) => {
    setTurn((t) =>
      t.who !== 'me'
        ? t
        : t.phase === 'spin'
          ? { ...t, phase: 'pick', deadline: Date.now() + PICK_MS }
          : { ...t, deadline: Math.max(t.deadline, Date.now() + 10_000) },
    );
  }, []);

  const passTimer = useRef<number | null>(null);
  const onLock = useCallback(
    async (
      position: H2HPosition,
      selection: H2HPickSelection,
      rawValue: number,
      _opts?: { endTurn?: boolean },
    ) => {
      const next = [
        ...myRef.current.filter((p) => p.position !== position),
        { position, selection, raw_value: rawValue },
      ];
      setMyPicks(next);
      // Debounce handoff so Double Draft's second seat can land on the same round.
      if (turnWhoRef.current !== 'me') return;
      if (passTimer.current) window.clearTimeout(passTimer.current);
      passTimer.current = window.setTimeout(() => {
        passTimer.current = null;
        if (turnWhoRef.current !== 'me') return;
        passTurn('me', next.length, aiRef.current.length);
      }, 450);
    },
    [passTurn],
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

  const rematch = () => {
    hapticLight();
    const nextRound = round + 1;
    setRound(nextRound);
    setXpAwarded(0);
    xpKeyRef.current = '';
    setMyPicks([]);
    setAiPicks([]);
    setAiSpin(null);
    setTurn({
      who: nextRound % 2 === 1 ? 'me' : 'ai',
      phase: 'spin',
      deadline: Date.now() + SPIN_MS + VERSUS_INTRO_MS,
      seq: 0,
    });
  };

  const opponentName = `${aiName}`;

  if (finished) {
    const mine = myPicks.reduce((s, p) => s + p.raw_value, 0);
    const theirs = aiPicks.reduce((s, p) => s + p.raw_value, 0);
    const outcome = mine > theirs ? 'win' : theirs > mine ? 'loss' : 'tie';
    return (
      <H2HV2Results
        key={`ai:${round}`}
        me={{ name: myName, picks: myPicks.map((p) => ({ ...p, value: p.raw_value })) }}
        opponent={{ name: opponentName, isAI: true, picks: aiPicks.map((p) => ({ ...p, value: p.raw_value })) }}
        outcome={outcome}
        forfeit={null}
        entryFee={0}
        potSettled={false}
        xpAwarded={xpAwarded}
        xpGain={xpGain}
        xpKey={xpKeyRef.current || null}
        footnote="AI match · free play"
        actions={
          <>
            <button type="button" className="h2h-cta h2h-cta--primary ui-tap" onClick={rematch}>
              Run it back
            </button>
            {H2H_PUBLIC_MATCHMAKING_ENABLED || H2H_AI_OPPONENTS_ENABLED ? (
              <button
                type="button"
                className="h2h-cta h2h-cta--ghost ui-tap"
                onClick={() => {
                  hapticLight();
                  onFindRealMatch();
                }}
              >
                Find a real player
              </button>
            ) : null}
            <button type="button" className="h2h-cta h2h-cta--quiet ui-tap" onClick={onExit}>
              Leave
            </button>
          </>
        }
      />
    );
  }

  const turnState: H2HTurnState = {
    myTurn: turn.who === 'me',
    phase: turn.phase,
    deadline: turn.deadline,
    key: `${round}:${turn.seq}:${turn.phase}`,
    totalMs: turn.phase === 'spin' ? SPIN_MS : PICK_MS,
    opponentOnClock: turn.who === 'ai',
    opponentSpinStart: turn.who === 'ai' ? aiSpinStart : null,
    opponentSpin:
      turn.who === 'ai' && turn.phase === 'pick' && aiSpin
        ? { teamId: aiSpin.team.id, teamName: aiSpin.team.fullName, era: aiSpin.era }
        : null,
    mySpin: null,
    turnRerollsUsed: 0,
    draftRound: Math.min(5, Math.floor((myPicks.length + aiPicks.length) / 2) + 1),
    roundQuota: 1,
    roundLocks: 0,
    waitingForOpponent: false,
    opponentReady: turn.who === 'me',
    opponentDrafting: turn.who === 'ai',
    done: false,
  };

  return (
    <H2HTurnMatchView
      matchKey={`ai:${round}`}
      myName={myName}
      opponentName={opponentName}
      opponentIsAI
      fullCourt={false}
      entryFee={0}
      iStart={iStart}
      turn={turnState}
      myPicks={myPicks}
      opponentPicks={aiPicks}
      error={null}
      onLock={onLock}
      onReplace={async (position, selection, rawValue) => {
        setMyPicks((prev) => [
          ...prev.filter((p) => p.position !== position),
          { position, selection, raw_value: rawValue },
        ]);
      }}
      onMove={onMove}
      onSpun={onSpun}
      onExit={onExit}
    />
  );
}
