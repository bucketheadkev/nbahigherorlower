'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  triviaRunAbandon,
  triviaRunAnswer,
  triviaRunBegin,
  triviaRunContinue,
  type TriviaRunAnswerResult,
  type TriviaRunState,
} from '@/lib/tradeup/triviaRun/api';
import {
  TRIVIA_RUN_BLURBS,
  TRIVIA_RUN_DIFFICULTIES,
  TRIVIA_RUN_GOAL,
  TRIVIA_RUN_LABELS,
  TRIVIA_RUN_REWARD_COINS,
  TRIVIA_RUN_STEPS,
  type TriviaRunDifficulty,
} from '@/lib/tradeup/triviaRun/config';
import {
  playTriviaCorrectSound,
  playTriviaCountdownSound,
  playTriviaIncorrectSound,
  playTriviaMilestoneSound,
  playTriviaSelectSound,
  playTriviaVictorySound,
  unlockGameAudio,
} from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticSuccess, hapticTap, hapticWarning } from '@/lib/tradeup/haptics';

type Phase = 'pick' | 'play' | 'verify' | 'continue' | 'victory' | 'failed';

interface Props {
  onExit: () => void;
}

function formatLadder(n: number): string {
  if (n >= 1_000_000_000) return '$1B';
  const m = Math.round(n / 1_000_000);
  return `$${m}M`;
}

export function TriviaRunScreen({ onExit }: Props) {
  const [phase, setPhase] = useState<Phase>('pick');
  const [difficulty, setDifficulty] = useState<TriviaRunDifficulty | null>(null);
  const [state, setState] = useState<TriviaRunState | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [correctIndex, setCorrectIndex] = useState<number | null>(null);
  const [wasCorrect, setWasCorrect] = useState<boolean | null>(null);
  const [seconds, setSeconds] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rewardCoins, setRewardCoins] = useState(0);
  const [rewardXp, setRewardXp] = useState(0);
  const [displayLadder, setDisplayLadder] = useState(0);
  const timerRef = useRef<number | null>(null);
  const answeringRef = useRef(false);
  const runIdRef = useRef<string | null>(null);

  const clearTimer = () => {
    if (timerRef.current != null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => () => {
    clearTimer();
    if (runIdRef.current) void triviaRunAbandon(runIdRef.current);
  }, []);

  useEffect(() => {
    if (phase !== 'play' || !state?.question?.expires_at) {
      clearTimer();
      return;
    }
    const tick = () => {
      const left = Math.max(
        0,
        Math.ceil((new Date(state.question!.expires_at).getTime() - Date.now()) / 1000),
      );
      setSeconds(left);
      if (left <= 5 && left > 0) playTriviaCountdownSound();
      if (left <= 0) void submitAnswer(null);
    };
    tick();
    timerRef.current = window.setInterval(tick, 250);
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, state?.question?.expires_at, state?.run_id, state?.step]);

  useEffect(() => {
    if (!state) return;
    const target = state.ladder;
    if (Math.abs(displayLadder - target) < 1) {
      setDisplayLadder(target);
      return;
    }
    let raf = 0;
    const start = displayLadder;
    const t0 = performance.now();
    const dur = 420;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplayLadder(Math.round(start + (target - start) * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.ladder]);

  const intensity = useMemo(() => {
    const step = state?.step ?? 0;
    return Math.min(1, step / TRIVIA_RUN_STEPS);
  }, [state?.step]);

  const startRun = async (diff: TriviaRunDifficulty) => {
    setBusy(true);
    setError(null);
    unlockGameAudio();
    hapticTap();
    const res = await triviaRunBegin(diff);
    setBusy(false);
    if (res.ok === false) {
      setError(
        res.error === 'sign_in_required'
          ? 'Sign in to play $1B Trivia Run and earn coins.'
          : res.error === 'rpc_missing'
            ? 'Trivia Run is not live on this backend yet.'
            : res.error.includes('daily_cap')
              ? 'Daily Trivia Run limit reached. Come back tomorrow.'
              : 'Could not start run. Try again.',
      );
      return;
    }
    setDifficulty(diff);
    setState(res.state);
    runIdRef.current = res.state.run_id;
    setDisplayLadder(0);
    setPicked(null);
    setCorrectIndex(null);
    setWasCorrect(null);
    setPhase('play');
  };

  const submitAnswer = useCallback(
    async (choice: number | null) => {
      if (!state || answeringRef.current || phase !== 'play') return;
      answeringRef.current = true;
      clearTimer();
      const index = choice == null ? -1 : choice;
      if (choice != null) {
        setPicked(choice);
        playTriviaSelectSound();
        hapticTap();
      }
      setPhase('verify');
      const res = await triviaRunAnswer(state.run_id, index < 0 ? 0 : index);
      answeringRef.current = false;
      if (!res || !('run_id' in res)) {
        setError(
          res && 'error' in res ? String(res.error) : 'Answer failed. Check connection and try again.',
        );
        setPhase('play');
        return;
      }
      const result = res as TriviaRunAnswerResult;

      setCorrectIndex(typeof result.correct_index === 'number' ? result.correct_index : null);
      setWasCorrect(Boolean(result.correct));
      setState(result);

      if (result.correct) {
        playTriviaCorrectSound();
        hapticSuccess();
        playTriviaMilestoneSound(result.step);
        if (result.completed) {
          setRewardCoins(Number(result.coins_awarded) || result.reward_coins || 0);
          setRewardXp(Number(result.xp_awarded) || result.reward_xp || 0);
          window.setTimeout(() => {
            playTriviaVictorySound();
            hapticHeavy();
            setPhase('victory');
          }, 700);
          return;
        }
        window.setTimeout(() => {
          setPicked(null);
          setCorrectIndex(null);
          setWasCorrect(null);
          setPhase('play');
        }, 850);
        return;
      }

      playTriviaIncorrectSound();
      hapticWarning();
      if (result.failed) {
        window.setTimeout(() => setPhase('failed'), 700);
        return;
      }
      window.setTimeout(() => setPhase('continue'), 700);
    },
    [phase, state],
  );

  const onContinueCoins = async () => {
    if (!state || busy) return;
    setBusy(true);
    setError(null);
    hapticTap();
    const res = await triviaRunContinue(state.run_id, 'coins');
    setBusy(false);
    if (!res || ('error' in res && res.ok === false)) {
      setError(
        res && 'error' in res
          ? String(res.error).includes('insufficient')
            ? 'Not enough coins for a continue.'
            : String(res.error)
          : 'Continue failed.',
      );
      return;
    }
    if (!res.ok) {
      setError(
        res.reason === 'ad_unavailable'
          ? res.message || 'Rewarded ads are not available yet.'
          : res.reason || 'Continue failed.',
      );
      return;
    }
    setState(res);
    setPicked(null);
    setCorrectIndex(null);
    setWasCorrect(null);
    setPhase('play');
  };

  const onContinueAd = async () => {
    if (!state || busy) return;
    setBusy(true);
    const res = await triviaRunContinue(state.run_id, 'ad');
    setBusy(false);
    setError(
      (res && 'message' in res && res.message) ||
        'Rewarded ads are not available yet. Use 100 coins to continue.',
    );
  };

  const leave = () => {
    clearTimer();
    if (runIdRef.current) void triviaRunAbandon(runIdRef.current);
    runIdRef.current = null;
    onExit();
  };

  const question = state?.question;
  const choices = question?.choices ?? [];

  return (
    <div
      className={`tr-run${phase === 'victory' ? ' is-victory' : ''}${phase === 'failed' ? ' is-failed' : ''}`}
      style={{ ['--tr-heat' as string]: String(intensity) }}
    >
      <div className="tr-run__bg" aria-hidden />
      <header className="tr-run__top">
        <button type="button" className="tr-run__back" onClick={leave} aria-label="Back">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15.2 4.8 8 12l7.2 7.2" />
          </svg>
        </button>
        <div className="tr-run__brand">
          <p className="tr-run__eyebrow">1B RUN</p>
          <h1 className="tr-run__title">$1B Trivia</h1>
        </div>
        <p className="tr-run__ladder" aria-live="polite">
          {formatLadder(displayLadder)}
        </p>
      </header>

      <ol className="tr-ladder" aria-label="Million-dollar ladder">
        {Array.from({ length: TRIVIA_RUN_STEPS }, (_, i) => {
          const step = i + 1;
          const value = step * (TRIVIA_RUN_GOAL / TRIVIA_RUN_STEPS);
          const filled = (state?.step ?? 0) >= step;
          const current = (state?.step ?? 0) + 1 === step && phase === 'play';
          return (
            <li
              key={step}
              className={`tr-ladder__rung${filled ? ' is-filled' : ''}${current ? ' is-current' : ''}${
                step === TRIVIA_RUN_STEPS ? ' is-goal' : ''
              }`}
            >
              <span>{formatLadder(value)}</span>
            </li>
          );
        }).reverse()}
      </ol>

      <main className="tr-run__stage">
        {phase === 'pick' ? (
          <section className="tr-pick">
            <p className="tr-pick__lead">Ten questions. One billion. Coins only — never bank money.</p>
            <div className="tr-pick__list">
              {TRIVIA_RUN_DIFFICULTIES.map((diff) => (
                <button
                  key={diff}
                  type="button"
                  className={`tr-pick__card tr-pick__card--${diff}`}
                  disabled={busy}
                  onClick={() => void startRun(diff)}
                >
                  <strong>{TRIVIA_RUN_LABELS[diff]}</strong>
                  <em>{TRIVIA_RUN_BLURBS[diff]}</em>
                  <span>+{TRIVIA_RUN_REWARD_COINS[diff]} coins</span>
                </button>
              ))}
            </div>
            {error ? (
              <p className="tr-run__error" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        ) : null}

        {(phase === 'play' || phase === 'verify') && question ? (
          <section className={`tr-quiz${phase === 'verify' ? ' is-verify' : ''}`}>
            <div className="tr-quiz__meta">
              <span>
                Q{(state?.step ?? 0) + 1}/{TRIVIA_RUN_STEPS}
              </span>
              <span className={`tr-quiz__timer${seconds <= 5 ? ' is-low' : ''}`}>{seconds}s</span>
              {difficulty ? <span>{TRIVIA_RUN_LABELS[difficulty]}</span> : null}
            </div>
            <h2 className="tr-quiz__prompt">{question.prompt}</h2>
            <div className="tr-quiz__choices">
              {choices.map((label, index) => {
                const selected = picked === index;
                const showCorrect = phase === 'verify' && correctIndex === index;
                const showWrong = phase === 'verify' && selected && wasCorrect === false;
                return (
                  <button
                    key={`${question.question_id}-${index}`}
                    type="button"
                    className={`tr-choice${selected ? ' is-picked' : ''}${showCorrect ? ' is-correct' : ''}${
                      showWrong ? ' is-wrong' : ''
                    }`}
                    disabled={phase !== 'play' || busy}
                    onClick={() => void submitAnswer(index)}
                  >
                    <i>{String.fromCharCode(65 + index)}</i>
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {phase === 'continue' ? (
          <section className="tr-continue">
            <h2>Keep climbing?</h2>
            <p>
              Wrong answer. Continue for {state?.continue_coin_cost ?? 100} coins
              ({(state?.continues_max ?? 2) - (state?.continues_used ?? 0)} left), or end the run.
            </p>
            <button type="button" className="tr-continue__coins" disabled={busy} onClick={() => void onContinueCoins()}>
              Continue · {state?.continue_coin_cost ?? 100} coins
            </button>
            <button type="button" className="tr-continue__ad" disabled={busy} onClick={() => void onContinueAd()}>
              Watch ad (coming soon)
            </button>
            <button type="button" className="tr-continue__quit" onClick={() => setPhase('failed')}>
              End run
            </button>
            {error ? (
              <p className="tr-run__error" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        ) : null}

        {phase === 'victory' ? (
          <section className="tr-victory">
            <p className="tr-victory__eyebrow">Ladder cleared</p>
            <h2>$1,000,000,000</h2>
            <p className="tr-victory__sub">Internal run complete — coin reward secured.</p>
            <div className="tr-victory__loot">
              <span>+{rewardCoins} coins</span>
              <span>+{rewardXp} XP</span>
            </div>
            <button type="button" className="tr-victory__done" onClick={leave}>
              Back to home
            </button>
          </section>
        ) : null}

        {phase === 'failed' ? (
          <section className="tr-failed">
            <h2>Run over</h2>
            <p>
              You reached {formatLadder(state?.ladder ?? 0)}. Sharpen up and chase the billion again.
            </p>
            <button type="button" className="tr-failed__again" onClick={() => {
              setPhase('pick');
              setState(null);
              runIdRef.current = null;
              setError(null);
            }}>
              Try another difficulty
            </button>
            <button type="button" className="tr-failed__home" onClick={leave}>
              Home
            </button>
          </section>
        ) : null}
      </main>
    </div>
  );
}
