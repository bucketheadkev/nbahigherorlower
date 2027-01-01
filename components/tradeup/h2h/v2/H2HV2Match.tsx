'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useH2HMatch } from '@/hooks/useH2HMatch';
import { useH2HSpinSignal } from '@/hooks/useH2HSpinSignal';
import { useH2HV2State } from '@/hooks/useH2HV2State';
import { clearActiveRoom } from '@/lib/multiplayer/activeRoom';
import { clearPendingH2HJoinCode } from '@/lib/multiplayer/h2hInvite';
import { leaveRoom } from '@/lib/multiplayer/rooms';
import {
  H2H_COIN_WAGERS_ENABLED,
  H2H_PUBLIC_MATCHMAKING_ENABLED,
} from '@/lib/multiplayer/h2hRelease';
import {
  activateDoubleDraft,
  claimTurnTimeout,
  entryFeeLabel,
  reportSpin,
} from '@/lib/multiplayer/h2hV2';
import {
  formatH2HBankRewardLine,
  loadH2HBankRewardAfterFinish,
  type H2HBankRewardStatus,
} from '@/lib/multiplayer/h2hBankReward';
import { syncCloudCoinsIntoLocal } from '@/lib/tradeup/xp/cloudCoins';
import { syncH2HRerollCoins } from '@/lib/multiplayer/h2hRerollCoins';
import { awardH2HMatchXp } from '@/lib/tradeup/xp';
import { h2hXpGain, type XpGain } from '@/lib/tradeup/xp/gain';
import type { SpinPair } from '@/lib/tradeup/billionDollar';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HMatchState, H2HPickSelection } from '@/lib/multiplayer/h2hState';
import { MultiplayerApiError } from '@/lib/multiplayer/types';
import { hapticLight } from '@/lib/tradeup/haptics';
import { H2HLoadingScreen } from '../H2HLobbyChrome';
import { H2HTurnMatchView, type H2HTurnState } from './H2HTurnMatchView';
import { H2HV2Results } from './H2HV2Results';
import { clearH2HDraftMeta } from '@/lib/multiplayer/h2hDraftMeta';

interface H2HV2MatchProps {
  roomId: string;
  userId: string;
  onLeft: () => void;
  /** Matchmade games: leave and queue again at the same entry. */
  onFindAnother?: (entryFee: number) => void;
}

function errText(err: unknown, fallback: string): string {
  if (err instanceof MultiplayerApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}

const EMPTY_MY_PICKS: H2HMatchState['my_picks'] = [];

/** Online timed 1V1 (matchmade full court or friend half court). */
export function H2HV2Match({ roomId, userId, onLeft, onFindAnother }: H2HV2MatchProps) {
  const match = useH2HMatch({ roomId, userId });
  const { state: v2, refetch: refetchV2 } = useH2HV2State(roomId);
  const [spinRejectToken, setSpinRejectToken] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const opponentNameRef = useRef('Opponent');
  const coinsSynced = useRef('');
  const xpAwardedRef = useRef('');
  const bankRewardRef = useRef('');
  const [xpAwarded, setXpAwarded] = useState(0);
  const [xpGain, setXpGain] = useState<XpGain | null>(null);
  const [xpKey, setXpKey] = useState<string | null>(null);
  const [bankReward, setBankReward] = useState<H2HBankRewardStatus | null>(null);

  const me = v2?.my_player_number ?? 1;
  const { oppSpin, announce: announceSpin } = useH2HSpinSignal(roomId, me);
  const oppRow = v2?.players.find((p) => p.player_number !== me) ?? null;
  if (oppRow?.display_name) opponentNameRef.current = oppRow.display_name;
  const opponentName = oppRow?.display_name ?? opponentNameRef.current;
  const myName = v2?.players.find((p) => p.player_number === me)?.display_name ?? match.myName;
  const finished = v2?.phase === 'finished';
  const displayEntryFee = H2H_COIN_WAGERS_ENABLED ? v2?.entry_fee ?? 0 : 0;

  useEffect(() => {
    if (!H2H_COIN_WAGERS_ENABLED) return;
    if (!v2 || !finished || v2.entry_fee <= 0) return;
    const key = `${roomId}:${v2.match_seq}:${v2.pot_status}`;
    if (coinsSynced.current === key) return;
    coinsSynced.current = key;
    void syncCloudCoinsIntoLocal();
  }, [finished, roomId, v2]);

  const rerollSyncSeq = v2?.match_seq;
  useEffect(() => {
    if (!finished || rerollSyncSeq === undefined) return;
    void syncH2HRerollCoins();
  }, [finished, roomId, rerollSyncSeq]);

  useEffect(() => {
    if (!v2 || !finished) return;
    clearH2HDraftMeta(`${roomId}:${v2.match_seq}`);
    const key = `h2h:${roomId}:m${v2.match_seq}`;
    if (xpAwardedRef.current === key) return;
    xpAwardedRef.current = key;
    const outcome = v2.winner_player === 0 ? 'tie' : v2.winner_player === me ? 'win' : 'loss';
    const result = awardH2HMatchXp(key, outcome);
    setXpAwarded(result.xp);
    setXpGain(h2hXpGain(result, outcome));
    setXpKey(key);
  }, [finished, me, roomId, v2]);

  useEffect(() => {
    if (!v2 || !finished) return;
    const key = `h2h_bank:classic:${roomId}:m${v2.match_seq}`;
    if (bankRewardRef.current === key) return;
    bankRewardRef.current = key;
    let cancelled = false;
    void loadH2HBankRewardAfterFinish('classic', roomId, v2.match_seq).then((status) => {
      if (!cancelled) setBankReward(status);
    });
    return () => {
      cancelled = true;
    };
  }, [finished, roomId, v2]);

  const myPhase = v2?.my_phase ?? v2?.turn_phase ?? null;
  const oppPhase = v2?.opponent_phase ?? null;
  const drafting = Boolean(v2 && v2.phase === 'selecting' && !finished);
  const myLineupFull = (match.state?.my_picks?.length ?? 0) >= 5;
  // Can act whenever this round still needs seats from me (not waiting / done).
  const myTurn = Boolean(
    drafting &&
      !myLineupFull &&
      (myPhase === 'spin' || myPhase === 'pick'),
  );
  const phase = myPhase === 'spin' || myPhase === 'pick' ? myPhase : null;
  const waitingForOpponent = Boolean(
    drafting && (myPhase === 'ready' || myLineupFull) && oppPhase !== 'ready' && oppPhase !== 'done',
  );
  const opponentDrafting = Boolean(
    drafting && (oppPhase === 'spin' || oppPhase === 'pick'),
  );
  const opponentReady = Boolean(drafting && (oppPhase === 'ready' || oppPhase === 'done'));

  const turn: H2HTurnState = useMemo(
    () => ({
      myTurn,
      phase,
      deadline:
        v2?.my_deadline != null
          ? v2.my_deadline + v2.clock_offset_ms
          : v2?.turn_deadline != null
            ? v2.turn_deadline + v2.clock_offset_ms
            : null,
      key: `${v2?.match_seq ?? 0}:${v2?.draft_round ?? 0}:${v2?.turn_seq ?? 0}:${myPhase ?? '-'}`,
      totalMs: ((phase === 'spin' ? v2?.spin_seconds : v2?.turn_seconds) ?? 20) * 1000,
      opponentOnClock: opponentDrafting,
      opponentSpinStart: opponentDrafting ? oppSpin : null,
      opponentSpin:
        opponentDrafting && oppPhase === 'pick' ? (v2?.opponent_spin ?? null) : null,
      mySpin: myTurn && phase === 'pick' ? (v2?.my_spin ?? v2?.turn_spin ?? null) : null,
      turnRerollsUsed: v2?.my_rerolls ?? 0,
      roundQuota: v2?.my_quota ?? 1,
      roundLocks: v2?.my_round_locks ?? 0,
      draftRound: v2?.draft_round ?? 1,
      waitingForOpponent,
      opponentReady,
      opponentDrafting,
      spinRejectToken,
      done: Boolean(finished),
    }),
    [
      finished,
      myPhase,
      myTurn,
      opponentDrafting,
      opponentReady,
      oppPhase,
      oppSpin,
      phase,
      spinRejectToken,
      v2,
      waitingForOpponent,
    ],
  );

  const onLock = useCallback(
    async (
      position: H2HPosition,
      selection: H2HPickSelection,
      rawValue: number,
      _opts?: { endTurn?: boolean },
    ) => {
      // Simultaneous: every seat locks immediately (Double Draft first pick included).
      try {
        await match.lockPick(position, selection, rawValue);
        setActionError(null);
      } catch (err) {
        setActionError(errText(err, 'Pick failed to sync.'));
        throw err;
      } finally {
        void refetchV2();
      }
    },
    [match, refetchV2],
  );

  const onReplace = useCallback(
    async (position: H2HPosition, selection: H2HPickSelection, rawValue: number) => {
      try {
        await match.replacePick(position, selection, rawValue);
        setActionError(null);
      } catch (err) {
        setActionError(errText(err, 'Swap failed to sync.'));
        throw err;
      } finally {
        void refetchV2();
      }
    },
    [match, refetchV2],
  );

  const onMove = useCallback(
    (from: H2HPosition, to: H2HPosition, selection: H2HPickSelection, rawValue: number) =>
      match.movePick(from, to, selection, rawValue),
    [match],
  );

  const onSpun = useCallback(
    async (pair: SpinPair) => {
      if (!myTurn || (myPhase !== 'spin' && myPhase !== 'pick')) {
        throw new Error('Finish this round before spinning again.');
      }
      try {
        await reportSpin(roomId, pair);
        setActionError(null);
        await refetchV2();
      } catch (err) {
        setActionError(errText(err, 'Spin failed to sync — tap SPIN again.'));
        setSpinRejectToken((n) => n + 1);
        throw err;
      }
    },
    [myPhase, myTurn, refetchV2, roomId],
  );

  const onActivateDoubleDraft = useCallback(async () => {
    try {
      await activateDoubleDraft(roomId);
      setActionError(null);
      await refetchV2();
    } catch (err) {
      setActionError(errText(err, 'Double Draft could not activate.'));
      throw err;
    }
  }, [refetchV2, roomId]);

  const onOpponentOverdue = useCallback(() => {
    void claimTurnTimeout(roomId)
      .then(() => refetchV2())
      .catch(() => undefined);
  }, [refetchV2, roomId]);

  const leave = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await leaveRoom(roomId);
    } catch {
      /* still exit */
    } finally {
      clearActiveRoom();
      clearPendingH2HJoinCode();
      onLeft();
    }
  }, [leaving, onLeft, roomId]);

  if (!v2 || !match.state) {
    return <H2HLoadingScreen status={match.error ?? 'Entering the arena…'} />;
  }

  // Friend half-court is the shared 1V1 presentation for public and private matches.
  const fullCourt = false;
  const iStart = (v2.match_seq % 2 === 1) === (me === 1);
  // Rematch race: v2 realtime often flips to selecting before get_h2h_state
  // clears my_picks. Never hydrate finished-game jerseys into a fresh draft.
  const myPicks =
    v2.phase === 'selecting' && match.state.phase !== 'selecting'
      ? EMPTY_MY_PICKS
      : (match.state.my_picks ?? EMPTY_MY_PICKS);

  if (finished) {
    const outcome = v2.winner_player === 0 ? 'tie' : v2.winner_player === me ? 'win' : 'loss';
    const forfeit = v2.forfeit_player ? (v2.forfeit_player === me ? 'me' : 'opponent') : null;
    const isHost = v2.host_user_id === userId;
    // A forfeit (left or timed out) ends the series; only a played-out game offers a rematch.
    const opponentHere = v2.players.length >= 2 && !forfeit;
    const bankLine = formatH2HBankRewardLine(bankReward, outcome, Boolean(forfeit));
    return (
      <H2HV2Results
        key={`${roomId}:${v2.match_seq}`}
        me={{
          name: myName,
          userId: userId ?? undefined,
          picks: myPicks.map((p) => ({ position: p.position, selection: p.selection, value: p.raw_value })),
        }}
        opponent={{
          name: opponentName,
          userId: oppRow?.user_id,
          picks: v2.opponent_picks.map((p) => ({
            position: p.position,
            selection: p.selection,
            value: p.raw_value,
          })),
        }}
        outcome={outcome}
        forfeit={forfeit}
        entryFee={displayEntryFee}
        potSettled={
          H2H_COIN_WAGERS_ENABLED &&
          (v2.pot_status === 'paid' || v2.pot_status === 'refunded')
        }
        xpAwarded={xpAwarded}
        xpGain={xpGain}
        xpKey={xpKey}
        bankRewardLine={bankLine}
        bankRewardAwarded={Boolean(bankReward?.awarded)}
        bankRewardAmount={bankReward?.awarded ? bankReward.amount : 0}
        footnote={
          actionError ??
          match.error ??
          (displayEntryFee > 0 ? 'Coins are virtual and have no cash value.' : null)
        }
        actions={
          <>
            {opponentHere && isHost ? (
              <button
                type="button"
                className="vx-cta ui-tap"
                disabled={match.rematchBusy}
                onClick={() => {
                  hapticLight();
                  setActionError(null);
                  void match
                    .ackRematch()
                    .then(() => refetchV2())
                    .catch((err) => setActionError(errText(err, 'Rematch failed.')));
                }}
              >
                
                <span>
                  {match.rematchBusy ? (
                    <i className="h2h-lobby__spinner" aria-hidden />
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden>
                      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.6M20 4v4.6h-4.6M20 12a8 8 0 0 1-13.7 5.6L4 15.4M4 20v-4.6h4.6" />
                    </svg>
                  )}
                  {displayEntryFee > 0 ? `Rematch · ${entryFeeLabel(displayEntryFee)}` : 'Rematch'}
                </span>
              </button>
            ) : opponentHere ? (
              <p className="vx-wait" role="status">
                <i className="h2h-lobby__spinner" aria-hidden />
                {opponentName} can start the rematch
              </p>
            ) : null}
            {H2H_PUBLIC_MATCHMAKING_ENABLED && fullCourt && onFindAnother ? (
              <button
                type="button"
                className={`h2h-cta ${opponentHere && isHost ? 'h2h-cta--ghost' : 'h2h-cta--primary'} ui-tap`}
                onClick={() => {
                  hapticLight();
                  void leaveRoom(roomId).catch(() => undefined);
                  clearActiveRoom();
                  onFindAnother(v2.entry_fee);
                }}
              >
                Find new match
              </button>
            ) : null}
            <button
              type="button"
              className="vx-quiet ui-tap"
              onClick={() => void leave()}
            >
              
              <span>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M4 11.2L12 4.5l8 6.7M6.4 9.4V19.5h4.1v-5.2h3v5.2h4.1V9.4" />
                </svg>
                {leaving ? 'Leaving…' : 'Back to 1V1'}
              </span>
            </button>
          </>
        }
      />
    );
  }

  return (
    <H2HTurnMatchView
      matchKey={`${roomId}:${v2.match_seq}`}
      myName={myName}
      opponentName={opponentName}
      opponentIsAI={false}
      fullCourt={fullCourt}
      entryFee={displayEntryFee}
      iStart={iStart}
      turn={turn}
      myPicks={myPicks}
      opponentPicks={v2.opponent_picks}
      error={actionError ?? match.error}
      onLock={onLock}
      onReplace={onReplace}
      onMove={onMove}
      onSpun={onSpun}
      onSpinStart={announceSpin}
      onActivateDoubleDraft={onActivateDoubleDraft}
      onOpponentOverdue={onOpponentOverdue}
      onExit={() => void leave()}
    />
  );
}
