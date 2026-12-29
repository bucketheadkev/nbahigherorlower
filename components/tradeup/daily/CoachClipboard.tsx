'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  claimDailyChallenge,
  claimDailyLogin,
  dailyTriviaAnswer,
  dailyTriviaIssue,
  DAILY_STATE_EVENT,
  fetchDailyEngagement,
  type DailyChallengeKind,
  type DailyEngagementState,
  type DailyTriviaQuestion,
} from '@/lib/tradeup/triviaRun/api';
import {
  DAILY_CHALLENGE_COPY,
  DAILY_LOGIN_COINS,
  DAILY_LOGIN_XP,
  DAILY_PLAYS_BUNDLE_COINS,
  DAILY_PLAYS_BUNDLE_XP,
} from '@/lib/tradeup/triviaRun/config';
import {
  playTriviaClaimSound,
  playTriviaCorrectSound,
  playTriviaCountdownSound,
  playTriviaIncorrectSound,
  playTriviaSelectSound,
  unlockGameAudio,
} from '@/lib/tradeup/gameAudio';
import { hapticError, hapticLight, hapticSelection, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { RunCoinIcon } from '@/components/tradeup/xp/RunCoinIcon';
import { isHalfCourtShotEnabled } from '@/lib/tradeup/halfcourt/featureFlag';
import { HalfCourtDailyPrepRow } from '@/components/tradeup/halfcourt/HalfCourtDailyPrepRow';

export { DAILY_STATE_EVENT };

interface SheetProps {
  open: boolean;
  onClose: () => void;
  signedIn: boolean;
  onSignIn?: () => void;
  onPlayClassic?: () => void;
  onPlayTrivia?: () => void;
}

export function hasDailyAttention(state: DailyEngagementState | null): boolean {
  if (!state) return false;
  if (state.login.claimable) return true;
  // Challenge payout only after every play is cleared.
  const plays = state.challenges;
  if (
    plays.length > 0 &&
    plays.every((c) => c.progress >= c.goal) &&
    plays.some((c) => !c.claimed)
  ) {
    return true;
  }
  return state.daily_trivia.status === 'unissued';
}

function resetsIn(resetsAt: string | undefined, serverNow: string | undefined): string {
  if (!resetsAt) return '';
  const skew = serverNow ? Date.parse(serverNow) - Date.now() : 0;
  const ms = Math.max(0, Date.parse(resetsAt) - (Date.now() + skew));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function broadcast(state: DailyEngagementState | null) {
  if (typeof window === 'undefined' || !state) return;
  window.dispatchEvent(new CustomEvent(DAILY_STATE_EVENT, { detail: state }));
}

export function CoachClipboardSheet({ open, onClose, signedIn, onSignIn, onPlayClassic, onPlayTrivia }: SheetProps) {
  const [state, setState] = useState<DailyEngagementState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** Full-interior Question of the Day — hides Today’s Plays / streak while live. */
  const [qotdFocus, setQotdFocus] = useState(false);

  const apply = useCallback((next: DailyEngagementState | null | undefined) => {
    if (!next) return;
    setState(next);
    broadcast(next);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    const next = await fetchDailyEngagement();
    setLoading(false);
    if (next) apply(next);
  }, [apply]);

  useEffect(() => {
    if (!open) {
      setQotdFocus(false);
      return;
    }
    void refresh();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (qotdFocus) return; // finish the question first
        onClose();
      }
    };
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<DailyEngagementState | null>).detail;
      if (detail) setState(detail);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(DAILY_STATE_EVENT, onState);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(DAILY_STATE_EVENT, onState);
    };
  }, [open, onClose, refresh, qotdFocus]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const claimLogin = async () => {
    if (busy) return;
    unlockGameAudio();
    hapticTap();
    setBusy('login');
    const res = await claimDailyLogin();
    setBusy(null);
    if ('state' in res && res.state) apply(res.state);
    if ('error' in res) {
      setToast(res.error === 'already_claimed' ? 'Already claimed today.' : 'Couldn’t claim. Try again.');
      return;
    }
    playTriviaClaimSound();
    hapticSuccess();
    setToast(`Day ${res.day} · +${res.coins} coins · +${res.xp} XP`);
  };

  const claimChallenges = async () => {
    if (busy || !state) return;
    const plays = state.challenges;
    if (!plays.every((c) => c.progress >= c.goal) || !plays.some((c) => !c.claimed)) {
      setToast('Finish all 3 plays to claim.');
      return;
    }
    unlockGameAudio();
    hapticTap();
    setBusy('challenges');
    // Kind is ignored — payout requires the full set (guest + permanent).
    const res = await claimDailyChallenge(plays[0]!.kind);
    setBusy(null);
    if ('state' in res && res.state) apply(res.state);
    if ('error' in res) {
      setToast(
        res.error === 'incomplete'
          ? 'Finish all 3 plays to claim.'
          : res.error === 'already_claimed'
            ? 'Already claimed today.'
            : 'Couldn’t claim. Try again.',
      );
      return;
    }
    playTriviaClaimSound();
    hapticSuccess();
    setToast(`+${res.coins} coins · +${res.xp} XP`);
  };

  const playFor = (kind: DailyChallengeKind) => {
    hapticTap();
    onClose();
    if (kind === 'classic') onPlayClassic?.();
    else onPlayTrivia?.();
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="cc-sheet" role="dialog" aria-modal="true" aria-labelledby="cc-title">
      <div className="cc-sheet__scrim" aria-hidden onClick={onClose} />
      <section className="cc-board">
        <span className="cc-board__clip" aria-hidden>
          <span className="cc-board__clip-hole" />
        </span>
        <button type="button" className="cc-board__close ui-tap" onClick={onClose} aria-label="Close clipboard">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        <div className={`cc-paper${qotdFocus ? ' is-qotd-focus' : ''}`}>
          {!qotdFocus ? (
            <header className="cc-head">
              <h2 id="cc-title" className="cc-head__title">
                Coach’s Clipboard
              </h2>
              <p className="cc-head__sub">
                {state ? `Resets in ${resetsIn(state.resets_at, state.server_now)}` : 'Today’s game plan'}
              </p>
            </header>
          ) : null}

          {!state ? (
            <div className="cc-gate">
              <p>{loading ? 'Loading today’s plan…' : 'Daily rewards aren’t live on this server yet.'}</p>
            </div>
          ) : (
            <>
              <div className="cc-paper__home" aria-hidden={qotdFocus}>
                <StreakRow state={state} busy={busy === 'login'} onClaim={() => void claimLogin()} />

                {isHalfCourtShotEnabled() ? (
                  signedIn ? (
                    <HalfCourtDailyPrepRow />
                  ) : (
                    <section className="cc-sec" aria-label="Daily Shot">
                      <div className="cc-sec__row">
                        <h3 className="cc-sec__title">Daily Shot</h3>
                        <span className="cc-sec__meta">Sign in to play</span>
                      </div>
                      {onSignIn ? (
                        <button type="button" className="cc-btn cc-btn--orange ui-tap" onClick={onSignIn}>
                          Sign in to shoot
                        </button>
                      ) : null}
                    </section>
                  )
                ) : null}

                <section
                  className="cc-sec"
                  aria-label="Daily challenges"
                  onClick={() => {
                    const plays = state.challenges;
                    const ready = plays.length > 0 && plays.every((c) => c.progress >= c.goal) && plays.some((c) => !c.claimed);
                    if (ready && busy == null) void claimChallenges();
                  }}
                >
                  {(() => {
                    const plays = state.challenges;
                    const allClear = plays.length > 0 && plays.every((c) => c.progress >= c.goal);
                    const anyUnclaimed = plays.some((c) => !c.claimed);
                    const canClaim = allClear && anyUnclaimed;
                    const bundleCoins = plays.filter((c) => !c.claimed).reduce((sum, c) => sum + c.coins, 0);
                    return (
                      <>
                        <div className="cc-sec__row">
                          <h3 className="cc-sec__title">Today’s plays</h3>
                          {canClaim ? (
                            <button
                              type="button"
                              className="cc-btn cc-btn--money cc-btn--sm cc-plays__claim ui-tap"
                              disabled={busy != null}
                              onClick={(e) => {
                                e.stopPropagation();
                                void claimChallenges();
                              }}
                            >
                              Claim +{bundleCoins}
                            </button>
                          ) : (
                            <span className="cc-sec__meta">
                              +{DAILY_PLAYS_BUNDLE_COINS} coins · +{DAILY_PLAYS_BUNDLE_XP} XP
                            </span>
                          )}
                        </div>
                        <ul className="cc-plays">
                          {plays.map((c) => {
                            const done = c.progress >= c.goal;
                            const copy = DAILY_CHALLENGE_COPY[c.kind];
                            return (
                              <li
                                key={c.kind}
                                className={`cc-play${c.claimed ? ' is-claimed' : done ? ' is-ready' : ''}`}
                              >
                                <span className="cc-play__box" aria-hidden>
                                  {c.claimed || done ? (
                                    <svg viewBox="0 0 24 24">
                                      <path d="M5 12.5 10 17l9-10" />
                                    </svg>
                                  ) : null}
                                </span>
                                <span className="cc-play__copy">
                                  <strong>{copy.title}</strong>
                                  <span className="cc-play__bar" aria-hidden>
                                    <i
                                      style={{
                                        width: `${Math.round((Math.min(c.progress, c.goal) / c.goal) * 100)}%`,
                                      }}
                                    />
                                  </span>
                                  <em>
                                    {Math.min(c.progress, c.goal)}/{c.goal}
                                  </em>
                                </span>
                                {c.claimed ? (
                                  <span className="cc-play__done">Done</span>
                                ) : done ? (
                                  <span className="cc-play__done">Cleared</span>
                                ) : (
                                  <button
                                    type="button"
                                    className="cc-btn cc-btn--orange cc-btn--sm ui-tap"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      playFor(c.kind);
                                    }}
                                  >
                                    Play
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                        {anyUnclaimed && !canClaim ? (
                          <p className="cc-plays__hint">Finish all 3 plays to claim that reward.</p>
                        ) : null}
                      </>
                    );
                  })()}
                </section>
              </div>

              <DailyQuestion
                state={state}
                signedIn={signedIn}
                onSignIn={onSignIn}
                onState={apply}
                onToast={setToast}
                focus={qotdFocus}
                onFocusChange={setQotdFocus}
              />
            </>
          )}
        </div>
        {toast ? (
          <p className="cc-toast" role="status">
            {toast}
          </p>
        ) : null}
      </section>
    </div>,
    document.body,
  );
}

function StreakRow({ state, busy, onClaim }: { state: DailyEngagementState; busy: boolean; onClaim: () => void }) {
  const coins = state.login.rewards_coins?.length === 7 ? state.login.rewards_coins : [...DAILY_LOGIN_COINS];
  const xp = state.login.rewards_xp?.length === 7 ? state.login.rewards_xp : [...DAILY_LOGIN_XP];
  const claimable = state.login.claimable;
  const doneCount = claimable ? state.login.next_day - 1 : state.streak_day;
  const today = claimable ? state.login.next_day : state.streak_day;

  return (
    <section
      className="cc-sec"
      aria-label="Seven day login streak"
      onClick={() => {
        if (claimable && !busy) onClaim();
      }}
    >
      <div className="cc-sec__row">
        <h3 className="cc-sec__title">Login streak</h3>
        <span className="cc-sec__meta">{state.streak_day > 0 ? `${state.streak_day}-day streak` : 'Start your streak'}</span>
      </div>
      <ol className="cc-days">
        {coins.map((amt, i) => {
          const day = i + 1;
          const done = day <= doneCount;
          const isToday = day === today;
          return (
            <li
              key={day}
              className={`cc-day${done ? ' is-done' : ''}${isToday && claimable ? ' is-next' : ''}${
                isToday && !claimable ? ' is-today' : ''
              }${day === 7 ? ' is-big' : ''}`}
            >
              <span className="cc-day__n">{day === 7 ? 'Day 7' : `D${day}`}</span>
              <RunCoinIcon size={day === 7 ? 16 : 12} glint={day === 7} />
              <strong>{amt}</strong>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className={`cc-btn ${claimable ? 'cc-btn--money' : 'cc-btn--spent'} ui-tap`}
        disabled={!claimable || busy}
        onClick={(e) => {
          e.stopPropagation();
          onClaim();
        }}
      >
        {claimable
          ? `Claim +${coins[state.login.next_day - 1]} coins · +${xp[state.login.next_day - 1]} XP`
          : 'Claimed · back tomorrow'}
      </button>
    </section>
  );
}

function DailyQuestion({
  state,
  signedIn,
  onSignIn,
  onState,
  onToast,
  focus,
  onFocusChange,
}: {
  state: DailyEngagementState;
  signedIn: boolean;
  onSignIn?: () => void;
  onState: (s: DailyEngagementState | null) => void;
  onToast: (m: string) => void;
  focus: boolean;
  onFocusChange: (v: boolean) => void;
}) {
  if (!signedIn) {
    return (
      <section className="cc-sec cc-qotd" aria-label="Question of the day">
        <div className="cc-sec__row">
          <h3 className="cc-sec__title">Question of the day</h3>
          <span className="cc-sec__meta">
            +{state.daily_trivia.coins} coins · +{state.daily_trivia.xp} XP
          </span>
        </div>
        <div className="cc-qotd__intro">
          <p>Sign in for today’s shared question.</p>
          {onSignIn ? (
            <button type="button" className="cc-btn cc-btn--orange ui-tap" onClick={onSignIn}>
              Sign in
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <DailyQuestionLive
      state={state}
      onState={onState}
      onToast={onToast}
      focus={focus}
      onFocusChange={onFocusChange}
    />
  );
}

const QOTD_ENTER_MS = 180;
const QOTD_EXIT_HOLD_MS = 2600;

function DailyQuestionLive({
  state,
  onState,
  onToast,
  focus,
  onFocusChange,
}: {
  state: DailyEngagementState;
  onState: (s: DailyEngagementState | null) => void;
  onToast: (m: string) => void;
  focus: boolean;
  onFocusChange: (v: boolean) => void;
}) {
  const [q, setQ] = useState<DailyTriviaQuestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<{ correct: boolean; correctIndex: number | null; timeout: boolean; coins?: number; xp?: number } | null>(null);
  const [left, setLeft] = useState(0);
  const [clockArmed, setClockArmed] = useState(false);
  const deadlineRef = useRef(0);
  const barRef = useRef<HTMLSpanElement | null>(null);
  const totalRef = useRef(30);
  const lockRef = useRef(false);
  const issuedPerfRef = useRef(0);
  const secondsLeftAtIssueRef = useRef(30);
  const status = state.daily_trivia.status;

  const loadExisting = useCallback(async () => {
    const issuedAt = performance.now();
    const res = await dailyTriviaIssue();
    if (!('question' in res)) return;
    setQ(res.question);
    if (res.question.status !== 'open') {
      setPicked(res.question.choice_index);
      setResult({
        correct: res.question.status === 'correct',
        correctIndex: res.question.correct_index,
        timeout: res.question.status === 'expired',
      });
      onFocusChange(false);
      setClockArmed(false);
    } else {
      // Resume an open attempt inside the full clipboard experience.
      issuedPerfRef.current = issuedAt;
      secondsLeftAtIssueRef.current = res.question.seconds_left;
      totalRef.current = Math.max(1, state.daily_trivia.seconds || 30);
      onFocusChange(true);
      setClockArmed(false);
    }
  }, [onFocusChange, state.daily_trivia.seconds]);

  useEffect(() => {
    if (status !== 'unissued' && !q) void loadExisting();
  }, [status, q, loadExisting]);

  // Arm the visible countdown only after the focus transition lands.
  useEffect(() => {
    if (!focus || !q || q.status !== 'open' || result) return;
    if (clockArmed) return;
    const t = window.setTimeout(() => {
      const elapsedSec = (performance.now() - issuedPerfRef.current) / 1000;
      const remaining = Math.max(0.05, secondsLeftAtIssueRef.current - elapsedSec);
      deadlineRef.current = performance.now() + remaining * 1000;
      setLeft(Math.ceil(remaining));
      setClockArmed(true);
    }, QOTD_ENTER_MS);
    return () => window.clearTimeout(t);
  }, [focus, q, result, clockArmed]);

  // After feedback, hold long enough to read, then restore the clipboard home.
  useEffect(() => {
    if (!focus || !result) return;
    const t = window.setTimeout(() => {
      onFocusChange(false);
      setClockArmed(false);
    }, QOTD_EXIT_HOLD_MS);
    return () => window.clearTimeout(t);
  }, [focus, result, onFocusChange]);

  const answer = useCallback(
    async (choice: number) => {
      if (lockRef.current || !q) return;
      lockRef.current = true;
      setBusy(true);
      if (choice >= 0) {
        setPicked(choice);
        playTriviaSelectSound();
        hapticSelection();
      }
      const res = await dailyTriviaAnswer(choice);
      setBusy(false);
      if (!res.ok && res.error) {
        lockRef.current = false;
        onToast('Couldn’t submit. Try again.');
        return;
      }
      setResult({
        correct: res.correct,
        correctIndex: res.correct_index ?? null,
        timeout: res.reason === 'timeout',
        coins: res.coins,
        xp: res.xp,
      });
      if (res.correct) {
        playTriviaCorrectSound();
        hapticSuccess();
        onToast(`Correct · +${res.coins} coins · +${res.xp} XP`);
      } else {
        playTriviaIncorrectSound();
        hapticError();
      }
      const next = await fetchDailyEngagement();
      onState(next);
    },
    [onState, onToast, q],
  );

  const open = Boolean(q?.status === 'open' && !result && clockArmed);

  useEffect(() => {
    if (!open) return;
    let raf = 0;
    let last = -1;
    const frame = () => {
      const ms = Math.max(0, deadlineRef.current - performance.now());
      barRef.current?.style.setProperty('--cc-t', (ms / (totalRef.current * 1000)).toFixed(4));
      const whole = Math.ceil(ms / 1000);
      if (whole !== last) {
        last = whole;
        setLeft(whole);
        if (whole > 0 && whole <= 5) {
          playTriviaCountdownSound();
          if (whole <= 3) hapticLight();
        }
      }
      if (ms <= 0) {
        void answer(-1);
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [open, answer]);

  const start = async () => {
    if (busy) return;
    unlockGameAudio();
    hapticTap();
    setBusy(true);
    const issuedAt = performance.now();
    issuedPerfRef.current = issuedAt;
    const res = await dailyTriviaIssue();
    setBusy(false);
    if (!('question' in res)) {
      onToast('Question of the day isn’t ready. Try again.');
      return;
    }
    totalRef.current = Math.max(1, state.daily_trivia.seconds || 30);
    secondsLeftAtIssueRef.current = res.question.seconds_left;
    lockRef.current = false;
    setResult(null);
    setPicked(null);
    setClockArmed(false);
    setQ(res.question);
    if (res.question.status !== 'open') {
      setPicked(res.question.choice_index);
      setResult({
        correct: res.question.status === 'correct',
        correctIndex: res.question.correct_index,
        timeout: res.question.status === 'expired',
      });
      onFocusChange(false);
      return;
    }
    onFocusChange(true);
  };

  const live = focus && q;

  return (
    <section
      className={`cc-sec cc-qotd${focus ? ' is-focus' : ''}${live ? ' is-live' : ''}`}
      aria-label="Question of the day"
    >
      {!focus ? (
        <div className="cc-sec__row">
          <h3 className="cc-sec__title">Question of the day</h3>
          <span className="cc-sec__meta">
            +{state.daily_trivia.coins} coins · +{state.daily_trivia.xp} XP
          </span>
        </div>
      ) : (
        <header className="cc-qotd__focus-head">
          <h3 className="cc-qotd__focus-title">Question of the day</h3>
          <span className="cc-qotd__focus-meta">
            +{state.daily_trivia.coins} coins · +{state.daily_trivia.xp} XP
          </span>
        </header>
      )}

      {!q && status === 'unissued' ? (
        <div className="cc-qotd__intro">
          <p>{state.daily_trivia.seconds}s · one shot</p>
          <button type="button" className="cc-btn cc-btn--orange ui-tap" disabled={busy} onClick={() => void start()}>
            Start
          </button>
        </div>
      ) : q && !focus ? (
        result ? (
          <div className="cc-qotd__done">
            {q.category ? <span className="cc-qotd__cat">{q.category}</span> : null}
            <p className="cc-qotd__done-prompt">{q.prompt}</p>
            <p className={`cc-qotd__verdict${result.correct ? ' is-good' : ''}`}>
              {result.correct
                ? `Nailed it${result.coins != null ? ` · +${result.coins} coins · +${result.xp ?? 0} XP` : ''}. `
                : result.timeout
                  ? 'Out of time. '
                  : 'Not this time. '}
              {result.correctIndex != null && !result.correct
                ? `Answer: ${'ABCD'[result.correctIndex]}. `
                : null}
              New question at the daily reset.
            </p>
          </div>
        ) : (
          <p className="cc-qotd__intro">Loading…</p>
        )
      ) : q ? (
        <div className={`cc-qotd__card${focus ? ' is-focus' : ''}`}>
          {q.status === 'open' && !result ? (
            <span
              ref={barRef}
              className={`cc-qotd__timer${left <= 5 && clockArmed ? ' is-low' : ''}${!clockArmed ? ' is-arming' : ''}`}
              style={{ '--cc-t': clockArmed ? undefined : 1 } as CSSProperties}
            >
              <i />
              <b>{clockArmed ? `${left}s` : '…'}</b>
            </span>
          ) : null}
          {q.category ? <span className="cc-qotd__cat">{q.category}</span> : null}
          <p className="cc-qotd__prompt">{q.prompt}</p>
          <div className="cc-qotd__answers">
            {q.choices.map((label, i) => {
              const isPicked = picked === i;
              const isCorrect = result != null && result.correctIndex === i;
              const isWrong = result != null && isPicked && !result.correct;
              return (
                <button
                  key={i}
                  type="button"
                  className={`cc-ans ui-tap${isPicked ? ' is-picked' : ''}${isCorrect ? ' is-correct' : ''}${
                    isWrong ? ' is-wrong' : ''
                  }`}
                  disabled={!open || busy}
                  onClick={() => void answer(i)}
                >
                  <span>{'ABCD'[i]}</span>
                  {label}
                </button>
              );
            })}
          </div>
          {result ? (
            <p className={`cc-qotd__verdict${result.correct ? ' is-good' : ''}`}>
              {result.correct
                ? `Nailed it${result.coins != null ? ` · +${result.coins} coins · +${result.xp ?? 0} XP` : ''}. `
                : result.timeout
                  ? 'Out of time. '
                  : 'Not this time. '}
              {result.correctIndex != null && !result.correct
                ? `Answer: ${'ABCD'[result.correctIndex]}. `
                : null}
              New question at the daily reset.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="cc-qotd__intro">Loading…</p>
      )}
    </section>
  );
}

/** Small Home entry. Shows a dot when something is claimable today (guest + permanent). */
export function DailyClipboardButton({ onOpen }: { onOpen: (e: ReactMouseEvent<HTMLButtonElement>) => void; signedIn?: boolean }) {
  const [attention, setAttention] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchDailyEngagement().then((s) => {
      if (alive) setAttention(hasDailyAttention(s));
    });
    const onState = (e: Event) => setAttention(hasDailyAttention((e as CustomEvent<DailyEngagementState | null>).detail));
    window.addEventListener(DAILY_STATE_EVENT, onState);
    return () => {
      alive = false;
      window.removeEventListener(DAILY_STATE_EVENT, onState);
    };
  }, []);

  return (
    <button type="button" className="home-tile home-tile--daily ui-tap" onClick={onOpen} aria-label="Coach’s clipboard: daily rewards">
      <span className="home-tile__icon" aria-hidden>
        <svg viewBox="0 0 32 32">
          <rect className="cc-entry__board" x="6" y="5" width="20" height="24" rx="3" />
          <rect className="cc-entry__paper" x="9" y="9" width="14" height="17" rx="1.5" />
          <rect className="cc-entry__clip" x="11" y="3" width="10" height="5" rx="1.5" />
          <path className="cc-entry__ink" d="M12 14h8M12 18h8M12 22h5" />
        </svg>
      </span>
      <span className="home-tile__label">Daily</span>
      {attention ? <span className="home-tile__dot" aria-hidden /> : null}
    </button>
  );
}
