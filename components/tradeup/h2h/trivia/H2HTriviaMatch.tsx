'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useH2HTriviaMatch } from '@/hooks/useH2HTriviaMatch';
import { leaveRoom } from '@/lib/multiplayer/rooms';
import { clearActiveRoom } from '@/lib/multiplayer/activeRoom';
import {
  playTriviaCorrectSound,
  playTriviaCountdownSound,
  playTriviaIncorrectSound,
  playTriviaSelectSound,
  playUiBackSound,
  playUiConfirmSound,
} from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium, hapticSuccess, hapticWarning } from '@/lib/tradeup/haptics';
import {
  formatH2HBankRewardLine,
  loadH2HBankRewardAfterFinish,
  type H2HBankRewardStatus,
} from '@/lib/multiplayer/h2hBankReward';
import { awardH2HMatchXp } from '@/lib/tradeup/xp';
import { h2hXpGain, type XpGain } from '@/lib/tradeup/xp/gain';
import { GameBackground } from '../../game/GameBackground';
import { H2HLoadingScreen } from '../H2HLobbyChrome';
import { H2HTriviaResults } from './H2HTriviaResults';

interface H2HTriviaMatchProps {
  roomId: string;
  userId: string;
  onLeft: () => void;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export function H2HTriviaMatch({ roomId, userId, onLeft }: H2HTriviaMatchProps) {
  const { state, loading, error, answerBusy, rematchBusy, answer, rematch, forfeit, refetch } =
    useH2HTriviaMatch({ roomId, userId });
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [xpAwarded, setXpAwarded] = useState(0);
  const [xpGain, setXpGain] = useState<XpGain | null>(null);
  const [xpKey, setXpKey] = useState<string | null>(null);
  const [bankReward, setBankReward] = useState<H2HBankRewardStatus | null>(null);
  const xpAwardedRef = useRef<string | null>(null);
  const bankRewardRef = useRef<string | null>(null);
  const revealCueRef = useRef<string | null>(null);
  const countdownCueRef = useRef<number | null>(null);

  const me = state?.my_player_number ?? 1;
  const myRow = state?.players.find((p) => p.player_number === me);
  const oppRow = state?.players.find((p) => p.player_number !== me);
  const myName = myRow?.display_name ?? 'You';
  const oppName = oppRow?.display_name ?? 'Opponent';
  const myScore = me === 1 ? state?.p1_score ?? 0 : state?.p2_score ?? 0;
  const oppScore = me === 1 ? state?.p2_score ?? 0 : state?.p1_score ?? 0;
  const finished = state?.phase === 'finished';
  const revealing = state?.phase === 'reveal';

  const outcome = useMemo(() => {
    if (!state || state.winner_player == null) return 'tie' as const;
    if (state.winner_player === 0) return 'tie' as const;
    return state.winner_player === me ? 'win' : 'loss';
  }, [me, state]);

  const forfeitSide =
    state?.forfeit_player == null ? null : state.forfeit_player === me ? 'me' : 'opponent';

  // Local countdown synced to server deadline + clock offset.
  useEffect(() => {
    if (!state || state.phase !== 'question' || state.question_deadline == null) {
      setSecondsLeft(null);
      countdownCueRef.current = null;
      return;
    }
    const tick = () => {
      const deadline = state.question_deadline! + state.clock_offset_ms;
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 5 && left > 0 && countdownCueRef.current !== left) {
        countdownCueRef.current = left;
        playTriviaCountdownSound();
      }
      if (left <= 0) void refetch();
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [refetch, state]);

  // Reveal SFX once per question.
  useEffect(() => {
    if (!state || state.phase !== 'reveal') return;
    const key = `${state.match_seq}:${state.current_q}`;
    if (revealCueRef.current === key) return;
    revealCueRef.current = key;
    if (state.my_correct) {
      playTriviaCorrectSound();
      hapticSuccess();
    } else {
      playTriviaIncorrectSound();
      hapticWarning();
    }
  }, [state]);

  // XP once per finished match_seq (same amounts as Classic 1v1). Forfeit = no XP.
  useEffect(() => {
    if (!state || state.phase !== 'finished') return;
    const key = `h2h_trivia:${roomId}:m${state.match_seq}`;
    if (xpAwardedRef.current === key) return;
    xpAwardedRef.current = key;
    if (forfeitSide === 'me') {
      setXpAwarded(0);
      setXpGain(null);
      setXpKey(null);
      return;
    }
    const result = awardH2HMatchXp(key, outcome);
    setXpAwarded(result.xp);
    setXpGain(h2hXpGain(result, outcome));
    setXpKey(key);
  }, [forfeitSide, outcome, roomId, state]);

  useEffect(() => {
    if (!state || state.phase !== 'finished') return;
    const key = `h2h_bank:trivia:${roomId}:m${state.match_seq}`;
    if (bankRewardRef.current === key) return;
    bankRewardRef.current = key;
    let cancelled = false;
    void loadH2HBankRewardAfterFinish('trivia', roomId, state.match_seq).then((status) => {
      if (!cancelled) setBankReward(status);
    });
    return () => {
      cancelled = true;
    };
  }, [roomId, state]);

  const onPick = (index: number) => {
    if (!state || state.phase !== 'question' || state.my_answered || answerBusy) return;
    playTriviaSelectSound();
    hapticLight();
    void answer(index);
  };

  const handleLeave = async () => {
    if (leaving) return;
    setLeaving(true);
    playUiBackSound();
    try {
      if (state && state.phase !== 'finished') {
        await forfeit();
      }
    } catch {
      /* still leave */
    }
    try {
      await leaveRoom(roomId);
    } catch {
      /* already gone */
    }
    clearActiveRoom();
    onLeft();
  };

  const handleRematch = () => {
    hapticMedium();
    playUiConfirmSound();
    void rematch();
  };

  if (loading && !state) {
    return <H2HLoadingScreen status="Loading Trivia…" onBack={onLeft} />;
  }

  if (error && !state) {
    return (
      <H2HLoadingScreen status={error} onBack={onLeft} />
    );
  }

  if (finished && state) {
    const iAsked = me === 1 ? state.p1_rematch : state.p2_rematch;
    const theyAsked = me === 1 ? state.p2_rematch : state.p1_rematch;
    const bankLine = formatH2HBankRewardLine(bankReward, outcome, Boolean(forfeitSide));
    return (
      <H2HTriviaResults
        myName={myName}
        oppName={oppName}
        myScore={myScore}
        oppScore={oppScore}
        questionCount={state.question_count}
        outcome={outcome}
        forfeit={forfeitSide}
        xpAwarded={xpAwarded}
        xpGain={xpGain}
        xpKey={xpKey}
        bankRewardLine={bankLine}
        bankRewardAwarded={Boolean(bankReward?.awarded)}
        actions={
          <>
            <button
              type="button"
              className="h2h-cta h2h-cta--primary ui-tap"
              disabled={rematchBusy || iAsked}
              onClick={handleRematch}
            >
              {rematchBusy ? '…' : iAsked ? (theyAsked ? 'Starting…' : 'Waiting…') : 'Rematch'}
            </button>
            <button type="button" className="h2h-cta h2h-cta--ghost ui-tap" onClick={() => void handleLeave()}>
              Return
            </button>
          </>
        }
      />
    );
  }

  const q = state?.question;
  const correctIdx = revealing ? q?.correct_index ?? null : null;
  const low = secondsLeft != null && secondsLeft <= 5;

  return (
    <div
      className={`h2h-triv${revealing ? (state?.my_correct ? ' is-win' : ' is-lose') : ''}${
        revealing ? ' is-reveal' : ''
      }`}
      aria-label="1v1 Trivia"
    >
      <GameBackground />
      <span className="h2h-triv__wash" aria-hidden />

      <header className="h2h-triv__hud">
        <div className="h2h-triv__seat h2h-triv__seat--me">
          <span className="h2h-triv__avatar" aria-hidden>
            {initials(myName)}
          </span>
          <div className="h2h-triv__seat-meta">
            <strong>{myName}</strong>
            <em>You</em>
          </div>
          <span className="h2h-triv__score">{myScore}</span>
        </div>

        <div className="h2h-triv__mid">
          <p className="h2h-triv__progress">
            Q{(state?.current_q ?? 0) + 1}/{state?.question_count ?? 10}
          </p>
          <span className={`h2h-triv__timer${low ? ' is-low' : ''}`}>
            {revealing ? 'Reveal' : secondsLeft != null ? `${secondsLeft}s` : '—'}
          </span>
        </div>

        <div className="h2h-triv__seat h2h-triv__seat--opp">
          <span className="h2h-triv__score">{oppScore}</span>
          <div className="h2h-triv__seat-meta">
            <strong>{oppName}</strong>
            <em className={state?.opponent_answered ? 'is-on' : undefined}>
              {state?.opponent_answered ? 'Answered' : 'Thinking…'}
            </em>
          </div>
          <span className="h2h-triv__avatar" aria-hidden>
            {initials(oppName)}
          </span>
        </div>
      </header>

      <section className="h2h-triv__panel">
        <p className="h2h-triv__eyebrow">1V1 Trivia</p>
        <h1 className="h2h-triv__prompt">{q?.prompt ?? '…'}</h1>

        <div className={`h2h-triv__choices${q ? ' is-shown' : ''}`}>
          {(q?.choices ?? []).map((choice, i) => {
            const mine = state?.my_choice === i;
            const isCorrect = correctIdx === i;
            const isWrongMine = revealing && mine && correctIdx != null && correctIdx !== i;
            return (
              <button
                key={`${q?.id ?? 'q'}-${i}`}
                type="button"
                className={`h2h-triv__choice ui-tap${mine ? ' is-mine' : ''}${
                  isCorrect ? ' is-correct' : ''
                }${isWrongMine ? ' is-wrong' : ''}`}
                disabled={!state || state.phase !== 'question' || state.my_answered || answerBusy}
                onClick={() => onPick(i)}
              >
                <span className="h2h-triv__choice-letter" aria-hidden>
                  {String.fromCharCode(65 + i)}
                </span>
                <span className="h2h-triv__choice-text">{choice}</span>
              </button>
            );
          })}
        </div>

        {state?.my_answered && state.phase === 'question' ? (
          <p className="h2h-triv__wait" role="status">
            Locked in — waiting for {state.opponent_answered ? 'reveal' : 'opponent'}…
          </p>
        ) : null}

        {error ? (
          <p className="h2h-triv__error" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      <button
        type="button"
        className="h2h-triv__leave ui-tap"
        disabled={leaving}
        onClick={() => void handleLeave()}
      >
        {leaving ? 'Leaving…' : 'Leave'}
      </button>
    </div>
  );
}
