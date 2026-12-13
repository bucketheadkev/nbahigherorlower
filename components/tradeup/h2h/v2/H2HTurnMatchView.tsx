'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BillionTradeEngine } from '../../BillionTradeEngine';
import type { SpinPair } from '@/lib/tradeup/billionDollar';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import type { H2HTurnControl } from '@/lib/multiplayer/h2hTurnControl';
import type { SyncedH2HPick } from '@/lib/tradeup/h2hDraftBridge';
import { playH2HTurnSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { H2H_COIN_WAGERS_ENABLED } from '@/lib/multiplayer/h2hRelease';
import { entryFeeLabel } from '@/lib/multiplayer/h2hV2';
import { H2HTurnHud } from './H2HTurnHud';
import { H2HOpponentCourt } from './H2HOpponentCourt';
import { H2HOpponentLive } from './H2HOpponentLive';
import { H2HVersusIntro } from './H2HVersusIntro';

export interface H2HTurnState {
  myTurn: boolean;
  phase: 'spin' | 'pick' | null;
  /** Local-clock ms. */
  deadline: number | null;
  /** Unique per turn + phase. */
  key: string;
  totalMs: number;
  /** Server says the opponent holds the turn (false during my local pick hand-off). */
  opponentOnClock: boolean;
  /** The opponent's own landed spin for their current turn; never mine. */
  opponentSpin: { teamId: string; teamName: string; era: string } | null;
  /** Bumps when a spin report is rejected so the draft can clear and re-spin. */
  spinRejectToken?: number;
  /** My authoritative spin while I am in the pick phase (reconnect hydrate). */
  mySpin?: { teamId: string; teamName: string; era: string } | null;
  /** Mid-turn rerolls already accepted this turn (server cap 4). */
  turnRerollsUsed?: number;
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
  onOpponentOverdue?: () => void;
  onExit: () => void;
}

/** Timed alternating-turn draft on the Classic arena, shared by online and AI matches. */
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
  onOpponentOverdue,
  onExit,
}: H2HTurnMatchViewProps) {
  const reduceMotion = getPrefersReducedMotion();
  const [introDone, setIntroDone] = useState(() => myPicks.length + opponentPicks.length > 0);
  const [autoSpinToken, setAutoSpinToken] = useState(0);
  const [autoPickToken, setAutoPickToken] = useState(0);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const turnAnnounced = useRef('');

  useEffect(() => {
    setIntroDone(myPicks.length + opponentPicks.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey]);

  // Turn-change cue once the intro has cleared.
  const turnOwnerKey = `${turn.myTurn ? 'me' : 'opp'}:${myPicks.length + opponentPicks.length}`;
  useEffect(() => {
    if (!introDone || turn.done || !turn.phase) return;
    if (turnAnnounced.current === turnOwnerKey) return;
    turnAnnounced.current = turnOwnerKey;
    playH2HTurnSound(turn.myTurn);
    if (turn.myTurn) hapticMedium();
  }, [introDone, turn.done, turn.myTurn, turn.phase, turnOwnerKey]);

  const handleExpire = useCallback((phase: 'spin' | 'pick') => {
    if (phase === 'spin') setAutoSpinToken((n) => n + 1);
    else setAutoPickToken((n) => n + 1);
  }, []);

  const myTurnLive = turn.myTurn && introDone && !turn.done;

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
        opponentSpin={turn.opponentSpin}
        deadline={turn.deadline}
        done={turn.done}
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
      turnKey: turn.key,
      restoreSpin: myTurnLive && turn.phase === 'pick' ? (turn.mySpin ?? null) : null,
      turnRerollsUsed: turn.turnRerollsUsed ?? 0,
      fullCourt,
      courtOverlay,
      hud,
      onLocalBusy: setLocalBusy,
      spinRejectToken: turn.spinRejectToken ?? 0,
    }),
    // hud / overlay are fresh elements each render; that is intended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [autoPickToken, autoSpinToken, fullCourt, myTurnLive, onSpun, opponentPicks, turn, introDone, localBusy],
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
        onlineOpponentName={opponentIsAI ? `AI · ${opponentName}` : opponentName}
        onlineOpponentProgress={opponentPicks.length}
        syncedPicks={myPicks}
        deferOnlineReveal
        onlineDraftError={error}
        onPickLock={onLock}
        onPickReplace={onReplace ?? onLock}
        onPickMove={onMove}
        onExit={requestExit}
        turnControl={turnControl}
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
            // The intro already called who spins first.
            turnAnnounced.current = turnOwnerKey;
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
            <p className="h2h-confirm__body">
              {H2H_COIN_WAGERS_ENABLED && entryFee > 0
                ? `Leaving now counts as a loss and your ${entryFeeLabel(entryFee)}-coin entry goes to ${opponentName}.`
                : opponentIsAI
                  ? 'Your draft against the AI will end.'
                  : `Leaving now counts as a loss for you and a win for ${opponentName}.`}
            </p>
            <button
              type="button"
              className="h2h-cta h2h-cta--primary ui-tap"
              onClick={() => setConfirmLeave(false)}
            >
              Keep playing
            </button>
            <button
              type="button"
              className="h2h-cta h2h-cta--ghost ui-tap"
              onClick={() => {
                setConfirmLeave(false);
                onExit();
              }}
            >
              Forfeit &amp; leave
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
