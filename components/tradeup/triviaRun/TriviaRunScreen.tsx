'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useXpProfile } from '@/hooks/useXpProfile';
import {
  fetchTriviaRunOverview,
  refreshAndBroadcastDailyEngagement,
  triviaRunAbandon,
  triviaRunAnswer,
  triviaRunBegin,
  triviaRunContinue,
  type TriviaRunAnswerResult,
  type TriviaRunOverview,
  type TriviaRunState,
} from '@/lib/tradeup/triviaRun/api';
import {
  formatLadder,
  formatTriviaBankPrize,
  TRIVIA_RUN_ART,
  TRIVIA_RUN_CONTINUE_COST,
  TRIVIA_RUN_CONTINUES_MAX,
  TRIVIA_RUN_DIFFICULTIES,
  TRIVIA_RUN_LABELS,
  TRIVIA_RUN_REWARD_BANK,
  TRIVIA_RUN_REWARD_XP,
  TRIVIA_RUN_STEP_VALUE,
  TRIVIA_RUN_STEPS,
  TRIVIA_RUN_TIMER_SECONDS,
  type TriviaRunDifficulty,
} from '@/lib/tradeup/triviaRun/config';
import { formatCash } from '@/lib/tradeup/bank';
import { BankDeposit, useBankBefore } from '@/components/tradeup/progression/stage/BankDeposit';
import { fitText } from '@/components/tradeup/progression/stage/fitText';
import {
  playTriviaCorrectSound,
  playTriviaCountdownSound,
  playTriviaIncorrectSound,
  playTriviaMilestoneSound,
  playTriviaClaimSound,
  playTriviaSelectSound,
  playTriviaVictorySound,
  unlockGameAudio,
} from '@/lib/tradeup/gameAudio';
import {
  hapticError,
  hapticHeavy,
  hapticLight,
  hapticSelection,
  hapticSuccess,
  hapticTap,
  hapticValueComplete,
} from '@/lib/tradeup/haptics';
import { RunCoinIcon } from '@/components/tradeup/xp/RunCoinIcon';
import { playedXpMultiplier } from '@/lib/tradeup/xp/proBoost';

/** Flip once rewarded ads have server-verified receipts; the server refuses ad continues until then. */
const REWARDED_AD_CONTINUE_READY = false;
const LOCK_SUSPENSE_MS = 750;
const REVEAL_CORRECT_MS = 1050;
const REVEAL_WRONG_MS = 1500;

const CONFETTI: CSSProperties[] = Array.from({ length: 28 }, (_, i) => ({
  '--x': `${(i * 37) % 100}%`,
  '--d': `${0.3 + ((i * 7) % 11) * 0.09}s`,
  '--dx': `${(((i * 13) % 5) - 2) * 18}px`,
  '--r': `${i * 47 + 540}deg`,
}) as CSSProperties);

type Phase = 'lobby' | 'countdown' | 'play' | 'lock' | 'reveal' | 'continue' | 'victory' | 'over';

interface Props {
  onExit: () => void;
}

interface Reveal {
  picked: number;
  correctIndex: number | null;
  correct: boolean;
  timeout: boolean;
}

function errorCopy(code: string): string {
  if (code === 'sign_in_required') return 'Sign in to play 1B Trivia and earn Bank money.';
  if (code === 'rpc_missing') return 'Trivia Run isn’t live on this server yet.';
  if (code.includes('daily_cap')) return 'You’ve hit today’s Trivia Run limit. Back after the daily reset.';
  if (code.includes('insufficient')) return 'Not enough coins to continue.';
  if (code.includes('not_authenticated') || code.includes('permanent')) return 'Sign in to play 1B Trivia.';
  return 'Connection hiccup. Try again.';
}

export function TriviaRunScreen({ onExit }: Props) {
  const [phase, setPhase] = useState<Phase>('lobby');
  const [overview, setOverview] = useState<TriviaRunOverview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<TriviaRunDifficulty>('rookie');
  const [state, setState] = useState<TriviaRunState | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [shown, setShown] = useState<TriviaRunState['question']>(null);
  const [countdown, setCountdown] = useState(3);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [loot, setLoot] = useState<{ bank: number; xp: number; full: boolean }>({ bank: 0, xp: 0, full: true });
  const bankBefore = useBankBefore();
  const triviaBankRef = useRef<Element | null>(null);

  useLayoutEffect(() => {
    if (phase !== 'victory') return;
    const el = triviaBankRef.current;
    if (el instanceof HTMLElement) fitText(el, `+${formatCash(loot.bank)}`, 23);
  }, [loot.bank, phase]);

  const ringRef = useRef<HTMLDivElement | null>(null);
  const deadlineRef = useRef(0);
  const timerSecsRef = useRef(20);
  const rafRef = useRef(0);
  const lockedRef = useRef(false);
  const runIdRef = useRef<string | null>(null);
  const lastTickRef = useRef(-1);
  const timeoutsRef = useRef<number[]>([]);
  const submitRef = useRef<(choice: number) => void>(() => undefined);

  const later = useCallback((fn: () => void, ms: number) => {
    timeoutsRef.current.push(window.setTimeout(fn, ms));
  }, []);

  const stopClock = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }, []);

  const loadOverview = useCallback(async () => {
    const res = await fetchTriviaRunOverview();
    if ('overview' in res) {
      setOverview(res.overview);
      setOverviewError(null);
      return res.overview;
    }
    setOverviewError(res.error);
    return null;
  }, []);

  useEffect(() => {
    void loadOverview();
    const timeouts = timeoutsRef.current;
    return () => {
      stopClock();
      timeouts.forEach((t) => window.clearTimeout(t));
      if (runIdRef.current) void triviaRunAbandon(runIdRef.current);
    };
  }, [loadOverview, stopClock]);

  /** Arms the local clock from the server's remaining seconds (immune to device clock skew). */
  const armQuestion = useCallback(
    (next: TriviaRunState) => {
      const q = next.question;
      if (!q) return;
      timerSecsRef.current = Math.max(1, q.timer_seconds || TRIVIA_RUN_TIMER_SECONDS[next.difficulty]);
      deadlineRef.current = performance.now() + Math.max(0, q.seconds_left) * 1000;
      lastTickRef.current = -1;
      lockedRef.current = false;
      setShown(q);
      setReveal(null);
      setError(null);
      setPhase('play');
    },
    [],
  );

  useEffect(() => {
    if (phase !== 'play') {
      stopClock();
      return;
    }
    const frame = () => {
      const leftMs = Math.max(0, deadlineRef.current - performance.now());
      const frac = Math.min(1, leftMs / (timerSecsRef.current * 1000));
      ringRef.current?.style.setProperty('--tq-t', frac.toFixed(4));
      const whole = Math.ceil(leftMs / 1000);
      if (whole !== lastTickRef.current) {
        lastTickRef.current = whole;
        setSeconds(whole);
        if (whole > 0 && whole <= 5) {
          playTriviaCountdownSound();
          if (whole <= 3) hapticLight();
        }
      }
      if (leftMs <= 0) {
        submitRef.current(-1);
        return;
      }
      rafRef.current = requestAnimationFrame(frame);
    };
    rafRef.current = requestAnimationFrame(frame);
    return stopClock;
  }, [phase, state?.question?.question_id, stopClock]);

  const beginRun = useCallback(
    async (diff: TriviaRunDifficulty) => {
      const res = await triviaRunBegin(diff);
      if (!('state' in res)) {
        setError(errorCopy(res.error));
        setPhase('lobby');
        return;
      }
      runIdRef.current = res.state.run_id;
      setState(res.state);
      armQuestion(res.state);
    },
    [armQuestion],
  );

  const startCountdown = (diff: TriviaRunDifficulty) => {
    unlockGameAudio();
    setError(null);
    setShown(null);
    setReveal(null);
    setDifficulty(diff);
    setState(null);
    setCountdown(3);
    setPhase('countdown');
    playTriviaCountdownSound();
    later(() => {
      setCountdown(2);
      playTriviaCountdownSound();
      hapticLight();
    }, 700);
    later(() => {
      setCountdown(1);
      playTriviaCountdownSound();
      hapticLight();
    }, 1400);
    later(() => {
      setCountdown(0);
      playTriviaMilestoneSound(0);
      hapticSelection();
      void beginRun(diff);
    }, 2100);
  };

  const resumeRun = (run: TriviaRunState) => {
    unlockGameAudio();
    hapticTap();
    runIdRef.current = run.run_id;
    setDifficulty(run.difficulty);
    setState(run);
    if (run.status === 'awaiting_continue') {
      setReveal({ picked: -1, correctIndex: run.last_correct_index, correct: false, timeout: false });
      setPhase('continue');
    } else if (run.question) {
      armQuestion(run);
    }
  };

  const finishVictory = useCallback(
    (result: TriviaRunAnswerResult) => {
      runIdRef.current = null;
      setLoot({
        bank: Number(result.bank_awarded) || 0,
        xp: Number(result.xp_granted) || 0,
        full: result.reward_kind !== 'replay',
      });
      playTriviaVictorySound();
      hapticHeavy();
      later(() => hapticValueComplete(), 900);
      setPhase('victory');
      void loadOverview();
    },
    [later, loadOverview],
  );

  const submit = useCallback(
    async (choice: number) => {
      if (!state || lockedRef.current) return;
      lockedRef.current = true;
      stopClock();
      const timeout = choice < 0;
      if (!timeout) {
        playTriviaSelectSound();
        hapticSelection();
      }
      setReveal({ picked: choice, correctIndex: null, correct: false, timeout });
      setPhase('lock');

      const startedAt = performance.now();
      const res = await triviaRunAnswer(state.run_id, choice);
      const wait = Math.max(0, LOCK_SUSPENSE_MS - (performance.now() - startedAt));
      await new Promise((r) => window.setTimeout(r, timeout ? 150 : wait));

      if (!('run_id' in res)) {
        lockedRef.current = false;
        setError(errorCopy(res.error));
        if (deadlineRef.current > performance.now()) {
          setReveal(null);
          setPhase('play');
        } else {
          submitRef.current(-1);
        }
        return;
      }

      const correctIndex = typeof res.correct_index === 'number' ? res.correct_index : null;
      const correct = Boolean(res.correct);
      setReveal({ picked: choice, correctIndex, correct, timeout: res.reason === 'timeout' });
      setPhase('reveal');

      if (correct) {
        playTriviaCorrectSound();
        hapticSuccess();
        void refreshAndBroadcastDailyEngagement();
        later(() => {
          setState(res);
          playTriviaMilestoneSound(res.step);
        }, 320);
        if (res.completed) {
          later(() => finishVictory(res), REVEAL_CORRECT_MS + 250);
        } else {
          later(() => armQuestion(res), REVEAL_CORRECT_MS);
        }
        return;
      }

      playTriviaIncorrectSound();
      hapticError();
      setState(res);
      if (res.failed) {
        runIdRef.current = null;
        later(() => setPhase('over'), REVEAL_WRONG_MS);
      } else {
        later(() => setPhase('continue'), REVEAL_WRONG_MS);
      }
    },
    [armQuestion, finishVictory, later, state, stopClock],
  );

  useEffect(() => {
    submitRef.current = (choice: number) => void submit(choice);
  }, [submit]);

  const continueWithCoins = async () => {
    if (!state || busy) return;
    setBusy(true);
    setError(null);
    hapticTap();
    const res = await triviaRunContinue(
      state.run_id,
      'coins',
      state.continue_coin_cost ?? overview?.continue_coin_cost ?? TRIVIA_RUN_CONTINUE_COST,
    );
    setBusy(false);
    if (!('run_id' in res)) {
      setError(errorCopy(res.error));
      return;
    }
    if (overview && typeof res.coin_balance === 'number') {
      setOverview({ ...overview, coin_balance: res.coin_balance });
    }
    if (!res.ok) {
      if (res.reason === 'no_continues') {
        setState(res);
        runIdRef.current = null;
        setPhase('over');
        return;
      }
      setError(errorCopy(res.reason || 'continue_failed'));
      return;
    }
    playTriviaClaimSound();
    hapticSuccess();
    setState(res);
    armQuestion(res);
  };

  const continueWithAd = async () => {
    if (!state || busy || !REWARDED_AD_CONTINUE_READY) return;
    setBusy(true);
    const res = await triviaRunContinue(state.run_id, 'ad');
    setBusy(false);
    if ('run_id' in res && res.ok) {
      setState(res);
      armQuestion(res);
      return;
    }
    setError('Rewarded ads aren’t available yet.');
  };

  const endRun = async () => {
    if (state && runIdRef.current) {
      const id = runIdRef.current;
      runIdRef.current = null;
      await triviaRunAbandon(id);
    }
    hapticTap();
    setPhase('over');
  };

  const backToLobby = () => {
    hapticTap();
    runIdRef.current = null;
    setState(null);
    setReveal(null);
    setError(null);
    setPhase('lobby');
    void loadOverview();
  };

  const pickDifficulty = (diff: TriviaRunDifficulty) => {
    if (busy || phase !== 'lobby') return;
    hapticTap();
    if (overviewError === 'sign_in_required') {
      setError(errorCopy('sign_in_required'));
      return;
    }
    startCountdown(diff);
  };

  const playAgain = () => {
    hapticTap();
    runIdRef.current = null;
    startCountdown(difficulty);
  };

  const inRun = phase === 'play' || phase === 'lock' || phase === 'reveal' || phase === 'continue';

  const requestLeave = () => {
    hapticTap();
    if (inRun) {
      setConfirmLeave(true);
      return;
    }
    onExit();
  };

  const confirmLeaveRun = () => {
    setConfirmLeave(false);
    stopClock();
    if (runIdRef.current) void triviaRunAbandon(runIdRef.current);
    runIdRef.current = null;
    onExit();
  };

  const step = state?.step ?? 0;
  const question = shown;
  const continuesLeft = Math.max(0, (state?.continues_max ?? TRIVIA_RUN_CONTINUES_MAX) - (state?.continues_used ?? 0));
  const continueCost = state?.continue_coin_cost ?? overview?.continue_coin_cost ?? TRIVIA_RUN_CONTINUE_COST;
  const { coins: liveCoins } = useXpProfile();
  const balance = overview?.coin_balance != null ? liveCoins : null;
  const showBoard = phase === 'play' || phase === 'lock' || phase === 'reveal' || phase === 'continue';
  const heat = Math.min(1, step / TRIVIA_RUN_STEPS);

  return (
    <div
      className={`tq tq--${phase} tq--${difficulty}`}
      style={{ '--tq-heat': heat.toFixed(2) } as CSSProperties}
      role="application"
      aria-label="1B Trivia"
    >
      <div className="tq__plate" aria-hidden />
      <div className="tq__rig" aria-hidden>
        <span className="tq__beam tq__beam--l" />
        <span className="tq__beam tq__beam--r" />
      </div>

      <header className="tq-top">
        <button type="button" className="tq-top__back ui-tap" onClick={requestLeave} aria-label="Back">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M14.8 5.2 8 12l6.8 6.8" />
          </svg>
        </button>
        <div className="tq-top__brand">
          <strong className="tq-top__title">1B Trivia</strong>
        </div>
        <div className="tq-top__coins" aria-label={balance == null ? 'Coins' : `${balance} coins`}>
          <RunCoinIcon size={20} />
          <span>{balance == null ? '—' : balance.toLocaleString('en-US')}</span>
        </div>
      </header>

      {phase === 'lobby' ? (
        <main className="tq-lobby">
          <div className="tq-lobby__hero">
            <p className="tq-lobby__sub">Every correct answer climbs $100 million.</p>
            <p className="tq-lobby__sub">Clear all ten to win the cash prize.</p>
          </div>

          {overview?.active_run ? (
            <button type="button" className="tq-resume ui-tap" onClick={() => resumeRun(overview.active_run!)}>
              <span className="tq-resume__dot" aria-hidden />
              <span className="tq-resume__copy">
                <strong>Resume {TRIVIA_RUN_LABELS[overview.active_run.difficulty]} run</strong>
                <em>Sitting at {formatLadder(overview.active_run.ladder)}</em>
              </span>
              <span className="tq-resume__go">Go</span>
            </button>
          ) : null}

          <div className="tq-diffs">
            {TRIVIA_RUN_DIFFICULTIES.map((diff, i) => {
              const info = overview?.difficulties?.[diff];
              const dayOpen = Boolean(overview) && overview!.runs_today < overview!.daily_start_cap;
              const bank = info?.reward_bank ?? TRIVIA_RUN_REWARD_BANK[diff];
              const xp = overview && dayOpen ? (info?.reward_xp ?? TRIVIA_RUN_REWARD_XP[diff]) * playedXpMultiplier() : 0;
              const timer = info?.timer_seconds ?? TRIVIA_RUN_TIMER_SECONDS[diff];
              return (
                <button
                  key={diff}
                  type="button"
                  className={`tq-diff tq-diff--${diff} ui-tap`}
                  style={{ '--tq-i': i } as CSSProperties}
                  onClick={() => pickDifficulty(diff)}
                  disabled={busy || !overview || !dayOpen}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="tq-diff__art" src={TRIVIA_RUN_ART[diff]} alt="" aria-hidden decoding="async" draggable={false} />
                  <span className="tq-diff__shade" aria-hidden />
                  <span className="tq-diff__copy">
                    <strong className="tq-diff__name">{TRIVIA_RUN_LABELS[diff]}</strong>
                    <span className="tq-diff__meta">{timer}s per question</span>
                  </span>
                  <span className="tq-diff__prize">
                    {!overview ? (
                      <span className="tq-diff__replay">Loading</span>
                    ) : dayOpen ? (
                      <span className="tq-diff__cash">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="/images/home-v2/money.png" alt="" width={18} height={14} draggable={false} />
                        {formatTriviaBankPrize(bank)}
                      </span>
                    ) : (
                      <span className="tq-diff__replay">Claimed</span>
                    )}
                    {overview && dayOpen ? <span className="tq-diff__xp">+{xp} XP</span> : null}
                  </span>
                  {info && info.best_step > 0 ? (
                    <span className="tq-diff__best">Best {formatLadder(info.best_step * TRIVIA_RUN_STEP_VALUE)}</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {error ? (
            <p className="tq-alert" role="alert">
              {error}
            </p>
          ) : null}
        </main>
      ) : null}

      {phase === 'countdown' ? (
        <main className="tq-count" aria-live="assertive">
          <p className="tq-count__label">{TRIVIA_RUN_LABELS[difficulty]}</p>
          <p className="tq-count__for">Question 1 for {formatLadder(TRIVIA_RUN_STEP_VALUE)}</p>
          <span key={countdown} className={`tq-count__num${countdown === 0 ? ' is-go' : ''}`}>
            {countdown === 0 ? 'GO' : countdown}
          </span>
        </main>
      ) : null}

      {showBoard && state ? (
        <main className="tq-play">
          <section className="tq-board" aria-live="polite">
            <div className="tq-board__status">
              <span className="tq-board__q">
                Q{Math.min(TRIVIA_RUN_STEPS, step + 1)}
                <small>/{TRIVIA_RUN_STEPS}</small>
              </span>
              <span className="tq-board__for">
                for <b>{formatLadder((step + 1) * TRIVIA_RUN_STEP_VALUE)}</b>
              </span>
              <div
                ref={ringRef}
                className={`tq-ring${seconds <= 5 && phase === 'play' ? ' is-low' : ''}${phase !== 'play' ? ' is-held' : ''}`}
                aria-label={`${seconds} seconds left`}
              >
                <svg viewBox="0 0 44 44" aria-hidden>
                  <circle className="tq-ring__track" cx="22" cy="22" r="19" />
                  <circle className="tq-ring__arc" cx="22" cy="22" r="19" pathLength="100" />
                </svg>
                <span>{phase === 'play' ? seconds : reveal?.timeout ? 0 : seconds}</span>
              </div>
            </div>

            {question || reveal ? (
              <div key={question?.question_id ?? 'held'} className="tq-card">
                {question?.category ? <span className="tq-card__cat">{question.category}</span> : null}
                <h2 className="tq-card__prompt">{question?.prompt ?? ''}</h2>
              </div>
            ) : null}

            <div className="tq-answers" role="group" aria-label="Answers">
              {(question?.choices ?? []).map((label, index) => {
                const picked = reveal?.picked === index;
                const isCorrect = phase === 'reveal' && reveal?.correctIndex === index;
                const isWrong = phase === 'reveal' && picked && reveal && !reveal.correct;
                const dim = (phase === 'lock' || phase === 'reveal') && !picked && !isCorrect;
                return (
                  <button
                    key={`${question?.question_id}-${index}`}
                    type="button"
                    className={`tq-answer ui-tap${picked && phase === 'lock' ? ' is-locked' : ''}${
                      isCorrect ? ' is-correct' : ''
                    }${isWrong ? ' is-wrong' : ''}${dim ? ' is-dim' : ''}`}
                    style={{ '--tq-i': index } as CSSProperties}
                    disabled={phase !== 'play'}
                    onClick={() => void submit(index)}
                  >
                    <span className="tq-answer__key">{'ABCD'[index]}</span>
                    <span className="tq-answer__label">{label}</span>
                  </button>
                );
              })}
            </div>
            {reveal?.timeout && phase === 'reveal' ? <p className="tq-board__flash is-timeout">Time’s up</p> : null}
            {error && phase === 'play' ? (
              <p className="tq-alert" role="alert">
                {error}
              </p>
            ) : null}
          </section>

          <Ladder step={step} active={phase === 'play' || phase === 'lock'} />
        </main>
      ) : null}

      {phase === 'continue' && state ? (
        <div className="tq-sheet" role="dialog" aria-modal="true" aria-labelledby="tq-cont-title">
          <div className="tq-sheet__panel">
            <p className="tq-sheet__kicker">{reveal?.timeout ? 'Time’s up' : 'Wrong answer'}</p>
            <h2 id="tq-cont-title" className="tq-sheet__title">
              Stay alive at <span className="tq-money">{formatLadder(state.ladder)}</span>
            </h2>
            <p className="tq-sheet__copy">
              {continuesLeft} continue{continuesLeft === 1 ? '' : 's'} left this run. Your next question is fresh.
            </p>
            <button type="button" className="tq-btn tq-btn--money ui-tap" disabled={busy} onClick={() => void continueWithCoins()}>
              <RunCoinIcon size={20} glint={false} />
              Continue · {continueCost}
            </button>
            <button
              type="button"
              className="tq-btn tq-btn--ghost"
              disabled={!REWARDED_AD_CONTINUE_READY || busy}
              onClick={() => void continueWithAd()}
            >
              Watch ad to continue
              <small>Coming soon</small>
            </button>
            <button type="button" className="tq-btn tq-btn--text ui-tap" disabled={busy} onClick={() => void endRun()}>
              End run
            </button>
            {error ? (
              <p className="tq-alert" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {phase === 'victory' ? (
        <main className="tq-win" aria-live="assertive">
          <div className="tq-win__burst" aria-hidden />
          <div className="tq-win__confetti" aria-hidden>
            {CONFETTI.map((c, i) => (
              <i key={i} style={c} />
            ))}
          </div>
          <p className="tq-win__kicker">{TRIVIA_RUN_LABELS[difficulty]} · Ladder cleared</p>
          <h1 className="tq-win__amount">
            <span className="tq-money">$1,000,000,000</span>
          </h1>
          <p className="tq-win__slam">Billion-dollar mind</p>
          <div className="tq-win__loot">
            <div className="tq-loot">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="tq-loot__cash" src="/images/home-v2/money.png" alt="" width={34} height={26} draggable={false} />
              <strong
                ref={(el) => {
                  triviaBankRef.current = el;
                }}
              >
                +{formatCash(loot.bank)}
              </strong>
              <em>{loot.full ? 'Bank money' : 'Daily prize claimed'}</em>
            </div>
            <div className="tq-loot tq-loot--xp">
              <span className="tq-loot__xp" aria-hidden>
                XP
              </span>
              <strong>+{loot.xp}</strong>
              <em>Experience</em>
            </div>
          </div>
          {loot.bank > 0 ? (
            <BankDeposit
              amount={loot.bank}
              confirmed
              balanceBefore={bankBefore}
              sourceRef={triviaBankRef}
              play={phase === 'victory'}
            />
          ) : null}
          <p className="tq-win__note">Clear all ten to win the cash prize.</p>
          <div className="tq-win__actions">
            <button type="button" className="tq-btn tq-btn--orange ui-tap" onClick={playAgain}>
              Play again
            </button>
            <button type="button" className="tq-btn tq-btn--cobalt ui-tap" onClick={backToLobby}>
              Change difficulty
            </button>
          </div>
        </main>
      ) : null}

      {phase === 'over' ? (
        <main className="tq-over">
          <p className="tq-over__kicker">Run over · {TRIVIA_RUN_LABELS[difficulty]}</p>
          <h1 className="tq-over__amount">
            <span className="tq-money">{formatLadder(state?.ladder ?? 0)}</span>
          </h1>
          <p className="tq-over__sub">
            {state?.correct_count ?? 0} correct · {Math.max(0, TRIVIA_RUN_STEPS - step)} rung
            {TRIVIA_RUN_STEPS - step === 1 ? '' : 's'} from the billion
          </p>
          <div className="tq-over__meter" aria-hidden>
            {Array.from({ length: TRIVIA_RUN_STEPS }, (_, i) => (
              <span key={i} className={i < step ? 'is-on' : ''} />
            ))}
          </div>
          {reveal?.correctIndex != null && state?.status === 'failed' ? (
            <p className="tq-over__hint">Clear all ten to win the cash prize.</p>
          ) : null}
          <div className="tq-win__actions">
            <button type="button" className="tq-btn tq-btn--orange ui-tap" onClick={playAgain}>
              Try again
            </button>
            <button type="button" className="tq-btn tq-btn--cobalt ui-tap" onClick={backToLobby}>
              Change difficulty
            </button>
            <button type="button" className="tq-btn tq-btn--text ui-tap" onClick={onExit}>
              Home
            </button>
          </div>
        </main>
      ) : null}

      {confirmLeave ? (
        <div className="tq-sheet" role="dialog" aria-modal="true" aria-labelledby="tq-leave-title">
          <div className="tq-sheet__panel">
            <h2 id="tq-leave-title" className="tq-sheet__title">
              Leave this run?
            </h2>
            <p className="tq-sheet__copy">Your climb ends here and no prize is paid.</p>
            <button type="button" className="tq-btn tq-btn--orange ui-tap" onClick={() => setConfirmLeave(false)}>
              Keep playing
            </button>
            <button type="button" className="tq-btn tq-btn--text ui-tap" onClick={confirmLeaveRun}>
              Leave run
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Ladder({ step, active }: { step: number; active: boolean }) {
  return (
    <ol className="tq-ladder" aria-label={`Ladder at ${formatLadder(step * TRIVIA_RUN_STEP_VALUE)}`}>
      {Array.from({ length: TRIVIA_RUN_STEPS }, (_, i) => TRIVIA_RUN_STEPS - i).map((rung) => {
        const filled = step >= rung;
        const current = active && step + 1 === rung;
        const milestone = rung === 5 || rung === 10;
        return (
          <li
            key={rung}
            className={`tq-rung${filled ? ' is-filled' : ''}${current ? ' is-current' : ''}${
              milestone ? ' is-milestone' : ''
            }${rung === TRIVIA_RUN_STEPS ? ' is-goal' : ''}`}
          >
            <span>{formatLadder(rung * TRIVIA_RUN_STEP_VALUE)}</span>
          </li>
        );
      })}
    </ol>
  );
}
