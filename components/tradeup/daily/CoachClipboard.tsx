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
import { DAILY_CHALLENGE_COPY, DAILY_LOGIN_COINS, DAILY_LOGIN_XP } from '@/lib/tradeup/triviaRun/config';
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
  if (state.challenges.some((c) => !c.claimed && c.progress >= c.goal)) return true;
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
    if (!open) return;
    void refresh();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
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
  }, [open, onClose, refresh]);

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

  const claimChallenge = async (kind: DailyChallengeKind) => {
    if (busy) return;
    unlockGameAudio();
    hapticTap();
    setBusy(kind);
    const res = await claimDailyChallenge(kind);
    setBusy(null);
    if ('state' in res && res.state) apply(res.state);
    if ('error' in res) {
      setToast(res.error === 'incomplete' ? 'Not finished yet.' : 'Couldn’t claim. Try again.');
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
        <div className="cc-paper">
          <header className="cc-head">
            <h2 id="cc-title" className="cc-head__title">
              Coach’s Clipboard
            </h2>
            <p className="cc-head__sub">
              {state ? `Resets in ${resetsIn(state.resets_at, state.server_now)}` : 'Today’s game plan'}
            </p>
          </header>

          {!state ? (
            <div className="cc-gate">
              <p>{loading ? 'Loading today’s plan…' : 'Daily rewards aren’t live on this server yet.'}</p>
            </div>
          ) : (
            <>
              <StreakRow state={state} busy={busy === 'login'} onClaim={() => void claimLogin()} />

              {isHalfCourtShotEnabled() && signedIn ? <HalfCourtDailyPrepRow /> : null}

              <section className="cc-sec" aria-label="Daily challenges">
                <h3 className="cc-sec__title">Today’s plays</h3>
                <ul className="cc-plays">
                  {state.challenges.map((c) => {
                    const done = c.progress >= c.goal;
                    const copy = DAILY_CHALLENGE_COPY[c.kind];
                    return (
                      <li key={c.kind} className={`cc-play${c.claimed ? ' is-claimed' : done ? ' is-ready' : ''}`}>
                        <span className="cc-play__box" aria-hidden>
                          {c.claimed ? (
                            <svg viewBox="0 0 24 24">
                              <path d="M5 12.5 10 17l9-10" />
                            </svg>
                          ) : null}
                        </span>
                        <span className="cc-play__copy">
                          <strong>{copy.title}</strong>
                          <span className="cc-play__bar" aria-hidden>
                            <i style={{ width: `${Math.round((Math.min(c.progress, c.goal) / c.goal) * 100)}%` }} />
                          </span>
                          <em>
                            {Math.min(c.progress, c.goal)}/{c.goal} · +{c.coins} coins · +{c.xp} XP
                          </em>
                        </span>
                        {c.claimed ? (
                          <span className="cc-play__done">Done</span>
                        ) : done ? (
                          <button
                            type="button"
                            className="cc-btn cc-btn--money cc-btn--sm ui-tap"
                            disabled={busy != null}
                            onClick={() => void claimChallenge(c.kind)}
                          >
                            Claim
                          </button>
                        ) : (
                          <button type="button" className="cc-btn cc-btn--cobalt cc-btn--sm ui-tap" onClick={() => playFor(c.kind)}>
                            Play
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>

              <DailyQuestion
                state={state}
                signedIn={signedIn}
                onSignIn={onSignIn}
                onState={apply}
                onToast={setToast}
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
    <section className="cc-sec" aria-label="Seven day login streak">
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
              <RunCoinIcon size={day === 7 ? 22 : 16} glint={day === 7} />
              <strong>{amt}</strong>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className={`cc-btn ${claimable ? 'cc-btn--money' : 'cc-btn--spent'} ui-tap`}
        disabled={!claimable || busy}
        onClick={onClaim}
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
}: {
  state: DailyEngagementState;
  signedIn: boolean;
  onSignIn?: () => void;
  onState: (s: DailyEngagementState | null) => void;
  onToast: (m: string) => void;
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
          <p>Sign in to play today’s shared question and keep your answer across devices.</p>
          {onSignIn ? (
            <button type="button" className="cc-btn cc-btn--orange ui-tap" onClick={onSignIn}>
              Sign in
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return <DailyQuestionLive state={state} onState={onState} onToast={onToast} />;
}

function DailyQuestionLive({
  state,
  onState,
  onToast,
}: {
  state: DailyEngagementState;
  onState: (s: DailyEngagementState | null) => void;
  onToast: (m: string) => void;
}) {
  const [q, setQ] = useState<DailyTriviaQuestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<{ correct: boolean; correctIndex: number | null; timeout: boolean } | null>(null);
  const [left, setLeft] = useState(0);
  const deadlineRef = useRef(0);
  const barRef = useRef<HTMLSpanElement | null>(null);
  const totalRef = useRef(30);
  const lockRef = useRef(false);
  const status = state.daily_trivia.status;

  const loadExisting = useCallback(async () => {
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
    } else {
      deadlineRef.current = performance.now() + res.question.seconds_left * 1000;
    }
  }, []);

  useEffect(() => {
    if (status !== 'unissued' && !q) void loadExisting();
  }, [status, q, loadExisting]);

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
      setResult({ correct: res.correct, correctIndex: res.correct_index ?? null, timeout: res.reason === 'timeout' });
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

  const open = q?.status === 'open' && !result;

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
    const res = await dailyTriviaIssue();
    setBusy(false);
    if (!('question' in res)) {
      onToast('Question of the day isn’t ready. Try again.');
      return;
    }
    totalRef.current = Math.max(1, state.daily_trivia.seconds || 30);
    deadlineRef.current = performance.now() + res.question.seconds_left * 1000;
    lockRef.current = false;
    setQ(res.question);
    if (res.question.status !== 'open') {
      setPicked(res.question.choice_index);
      setResult({
        correct: res.question.status === 'correct',
        correctIndex: res.question.correct_index,
        timeout: res.question.status === 'expired',
      });
    }
  };

  return (
    <section className="cc-sec cc-qotd" aria-label="Question of the day">
      <div className="cc-sec__row">
        <h3 className="cc-sec__title">Question of the day</h3>
        <span className="cc-sec__meta">
          +{state.daily_trivia.coins} coins · +{state.daily_trivia.xp} XP
        </span>
      </div>

      {!q && status === 'unissued' ? (
        <div className="cc-qotd__intro">
          <p>Every player gets the same question. {state.daily_trivia.seconds} seconds, one shot.</p>
          <button type="button" className="cc-btn cc-btn--orange ui-tap" disabled={busy} onClick={() => void start()}>
            Start the clock
          </button>
        </div>
      ) : q ? (
        <div className="cc-qotd__card">
          {open ? (
            <span ref={barRef} className={`cc-qotd__timer${left <= 5 ? ' is-low' : ''}`} style={{ '--cc-t': 1 } as CSSProperties}>
              <i />
              <b>{left}s</b>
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
              {result.correct ? 'Nailed it. ' : result.timeout ? 'Out of time. ' : 'Not this time. '}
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
    <button type="button" className="cc-entry ui-tap" onClick={onOpen} aria-label="Coach’s clipboard: daily rewards">
      <span className="cc-entry__icon" aria-hidden>
        <svg viewBox="0 0 32 32">
          <rect className="cc-entry__board" x="6" y="5" width="20" height="24" rx="3" />
          <rect className="cc-entry__paper" x="9" y="9" width="14" height="17" rx="1.5" />
          <rect className="cc-entry__clip" x="11" y="3" width="10" height="5" rx="1.5" />
          <path className="cc-entry__ink" d="M12 14h8M12 18h8M12 22h5" />
        </svg>
      </span>
      <span className="cc-entry__label">Daily</span>
      {attention ? <span className="cc-entry__dot" aria-hidden /> : null}
    </button>
  );
}
