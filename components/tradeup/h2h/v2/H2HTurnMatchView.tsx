'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BillionTradeEngine } from '../../BillionTradeEngine';
import type { SpinPair } from '@/lib/tradeup/billionDollar';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import type { H2HOppSpin, H2HTurnControl } from '@/lib/multiplayer/h2hTurnControl';
import type { SyncedH2HPick } from '@/lib/tradeup/h2hDraftBridge';
import { playH2HTurnSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { entryFeeLabel } from '@/lib/multiplayer/h2hV2';
import { H2HTurnHud } from './H2HTurnHud';
import { H2HOpponentCourt } from './H2HOpponentCourt';
import { H2HOpponentLive } from './H2HOpponentLive';
import { H2HVersusIntro } from './H2HVersusIntro';
import { clearH2HDraftMeta } from '@/lib/multiplayer/h2hDraftMeta';

export interface H2HTurnState {
  myTurn: boolean;
  phase: 'spin' | 'pick' | null;
  /** Local-clock ms. */
  deadline: number | null;
  /** Unique per round + phase. */
  key: string;
  totalMs: number;
  /** Opponent is still spinning/picking this round. */
  opponentOnClock: boolean;
  /** The opponent's landed spin for their current pick; never mine. */
  opponentSpin: { teamId: string; teamName: string; era: string } | null;
  /** The opponent's reels, from the moment they really start turning. */
  opponentSpinStart?: H2HOppSpin | null;
  /** Spin the seat open without a tap. Quick match leaves this off so the player presses SPIN. */
  autoSpin?: boolean;
  /** Public quick match: no shared rounds, one clock for spin and pick. */
  freePace?: boolean;
  /** Seats already filled, used for the free-pace seat label. */
  mySeat?: number;
  /** Bumps when a spin report is rejected so the draft can clear and re-spin. */
  spinRejectToken?: number;
  /** My authoritative spin while I am in the pick phase (reconnect hydrate). */
  mySpin?: { teamId: string; teamName: string; era: string } | null;
  /** Mid-round rerolls already accepted this round (server cap 4). */
  turnRerollsUsed?: number;
  roundQuota?: number;
  roundLocks?: number;
  draftRound?: number;
  waitingForOpponent?: boolean;
  opponentReady?: boolean;
  opponentDrafting?: boolean;
  done: boolean;
}

interface H2HTurnMatchViewProps {
  matchKey: string;
  myName: string;
  opponentName: string;
  opponentIsAI: boolean;
  fullCourt: boolean;
  entryFee: number;
  iStart: boolean;
  turn: H2HTurnState;
  myPicks: SyncedH2HPick[];
  opponentPicks: Array<{ position: H2HPosition; selection: H2HPickSelection }>;
  error: string | null;
  onLock: (
    position: H2HPosition,
    selection: H2HPickSelection,
    rawValue: number,
    opts?: { endTurn?: boolean },
  ) => Promise<void>;
  onReplace?: (
    position: H2HPosition,
    selection: H2HPickSelection,
    rawValue: number,
  ) => Promise<void>;
  onMove: (from: H2HPosition, to: H2HPosition, selection: H2HPickSelection, rawValue: number) => Promise<void>;
  onSpun: (pair: SpinPair) => void;
  /** My reels just started: tell the other side. */
  onSpinStart?: H2HTurnControl['onSpinStart'];
  onActivateDoubleDraft?: () => void | Promise<void>;
  onOpponentOverdue?: () => void;
  onExit: () => void;
  /** When true, skip the built-in VS splash (caller already ran a custom intro). */
  skipVersusIntro?: boolean;
}

/** Timed simultaneous-round draft on the Classic arena, shared by online and AI matches. */
export function H2HTurnMatchView({
  matchKey,
  myName,
  opponentName,
  opponentIsAI,
  fullCourt,
  entryFee,
  iStart,
  turn,
  myPicks,
  opponentPicks,
  error,
  onLock,
  onReplace,
  onMove,
  onSpun,
  onSpinStart,
  onActivateDoubleDraft,
  onOpponentOverdue,
  onExit,
  skipVersusIntro = false,
}: H2HTurnMatchViewProps) {
  const reduceMotion = getPrefersReducedMotion();
  const [introDone, setIntroDone] = useState(
    () => skipVersusIntro || myPicks.length + opponentPicks.length > 0,
  );
  const [autoSpinToken, setAutoSpinToken] = useState(0);
  const [autoPickToken, setAutoPickToken] = useState(0);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const roundAnnounced = useRef('');

  useEffect(() => {
    setIntroDone(skipVersusIntro || myPicks.length + opponentPicks.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey, skipVersusIntro]);

  useEffect(() => {
    if (turn.done) clearH2HDraftMeta(matchKey);
  }, [matchKey, turn.done]);

  // Soft cue when a new shared round opens and we can act again.
  const roundKey = `${turn.draftRound ?? 1}:${turn.myTurn ? 'act' : 'wait'}`;
  useEffect(() => {
    if (!introDone || turn.done || !turn.myTurn) return;
    if (roundAnnounced.current === roundKey) return;
    roundAnnounced.current = roundKey;
    playH2HTurnSound(true);
    hapticMedium();
  }, [introDone, roundKey, turn.done, turn.myTurn]);

  const handleExpire = useCallback((phase: 'spin' | 'pick') => {
    if (phase === 'spin') setAutoSpinToken((n) => n + 1);
    else setAutoPickToken((n) => n + 1);
  }, []);

  const myTurnLive = turn.myTurn && introDone && !turn.done;
  const autoSpun = useRef('');

  useEffect(() => {
    if (!turn.autoSpin || !myTurnLive || turn.phase !== 'spin') return;
    if (autoSpun.current === turn.key) return;
    autoSpun.current = turn.key;
    setAutoSpinToken((n) => n + 1);
  }, [myTurnLive, turn.autoSpin, turn.key, turn.phase]);

  const hud = (
    <>
      <H2HTurnHud
        myTurn={turn.myTurn}
        phase={introDone ? turn.phase : null}
        deadline={turn.deadline}
        turnKey={turn.key}
        totalMs={turn.totalMs}
        opponentName={opponentName}
        opponentIsAI={opponentIsAI}
        done={turn.done}
        paused={localBusy}
        draftRound={turn.draftRound ?? 1}
        roundQuota={turn.roundQuota ?? 1}
        roundLocks={turn.roundLocks ?? 0}
        freePace={Boolean(turn.freePace)}
        mySeat={turn.mySeat ?? 0}
        waitingForOpponent={Boolean(turn.waitingForOpponent)}
        opponentReady={Boolean(turn.opponentReady)}
        opponentDrafting={Boolean(turn.opponentDrafting)}
        onExpire={handleExpire}
        onOpponentOverdue={onOpponentOverdue}
      />
      <H2HOpponentLive
        opponentName={opponentName}
        opponentIsAI={opponentIsAI}
        picks={opponentPicks}
        myTurn={turn.myTurn}
        onClock={turn.opponentOnClock}
        phase={introDone ? turn.phase : null}
        opponentSpinStart={introDone ? (turn.opponentSpinStart ?? null) : null}
        opponentSpin={turn.opponentSpin}
        deadline={turn.deadline}
        done={turn.done}
        ready={Boolean(turn.opponentReady)}
        reduceMotion={reduceMotion}
      />
    </>
  );

  const courtOverlay = fullCourt ? (
    <H2HOpponentCourt picks={opponentPicks} opponentName={opponentName} />
  ) : null;

  const turnControl = useMemo<H2HTurnControl>(
    () => ({
      myTurn: myTurnLive,
      autoSpinToken,
      autoPickToken,
      onSpun,
      onSpinStart,
      turnKey: turn.key,
      restoreSpin: myTurnLive && turn.phase === 'pick' ? (turn.mySpin ?? null) : null,
      turnRerollsUsed: turn.turnRerollsUsed ?? 0,
      roundQuota: turn.roundQuota ?? 1,
      roundLocks: turn.roundLocks ?? 0,
      fullCourt,
      courtOverlay,
      hud,
      onLocalBusy: setLocalBusy,
      spinRejectToken: turn.spinRejectToken ?? 0,
      onActivateDoubleDraft,
    }),
    // hud / overlay are fresh elements each render; that is intended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      autoPickToken,
      autoSpinToken,
      fullCourt,
      myTurnLive,
      onActivateDoubleDraft,
      onSpun,
      onSpinStart,
      opponentPicks,
      turn,
      introDone,
      localBusy,
    ],
  );

  const requestExit = useCallback(() => {
    if (turn.done) {
      onExit();
      return;
    }
    hapticLight();
    setConfirmLeave(true);
  }, [onExit, turn.done]);

  return (
    <>
      <BillionTradeEngine
        key={matchKey}
        challengeMode="online"
        onlineOpponentName={opponentName}
        onlineOpponentProgress={opponentPicks.length}
        syncedPicks={myPicks}
        deferOnlineReveal
        onlineDraftError={error}
        onPickLock={onLock}
        onPickReplace={onReplace ?? onLock}
        onPickMove={onMove}
        onExit={requestExit}
        turnControl={turnControl}
        draftPersistKey={matchKey}
      />
      {!introDone ? (
        <H2HVersusIntro
          myName={myName}
          opponentName={opponentName}
          opponentIsAI={opponentIsAI}
          entryFee={entryFee}
          fullCourt={fullCourt}
          iStart={iStart}
          reduceMotion={reduceMotion}
          onDone={() => {
            roundAnnounced.current = roundKey;
            setIntroDone(true);
          }}
        />
      ) : null}
      {confirmLeave ? (
        <div className="h2h-confirm" role="alertdialog" aria-labelledby="h2h-confirm-title">
          <div className="h2h-confirm__card">
            <p className="h2h-confirm__kicker">LEAVE MATCH</p>
            <h2 id="h2h-confirm-title" className="h2h-confirm__title">
              Forfeit this game?
            </h2>
            <p className="h2h-confirm__copy">
              {entryFee > 0
                ? `Leaving now ends the match. Your ${entryFeeLabel(entryFee)}-coin entry will not be returned.`
                : 'Leaving now ends the match.'}
            </p>
            <div className="h2h-confirm__actions">
              <button
                type="button"
                className="h2h-cta h2h-cta--ghost ui-tap"
                onClick={() => setConfirmLeave(false)}
              >
                Keep playing
              </button>
              <button
                type="button"
                className="h2h-cta h2h-cta--primary ui-tap"
                onClick={() => {
                  setConfirmLeave(false);
                  onExit();
                }}
              >
                Forfeit
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
