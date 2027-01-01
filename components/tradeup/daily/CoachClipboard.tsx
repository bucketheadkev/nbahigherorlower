'use client';

/* eslint-disable @next/next/no-img-element -- static-export art */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useSheetExit } from '@/hooks/useSheetExit';
import { useSound } from '@/hooks/useSound';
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
import { DAILY_CHALLENGE_COPY, DAILY_LOGIN_COINS } from '@/lib/tradeup/triviaRun/config';
import {
  playCoinDepositSound,
  playTriviaCorrectSound,
  playTriviaCountdownSound,
  playTriviaIncorrectSound,
  playTriviaSelectSound,
  unlockGameAudio,
} from '@/lib/tradeup/gameAudio';
import { hapticError, hapticLight, hapticSelection, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { holdCoinBalance, releaseCoinBalance } from '@/lib/tradeup/xp/coinFlight';
import { FxCanvas, type FxHandle } from '@/components/tradeup/progression/stage/FxCanvas';
import { CoinBalance } from '@/components/tradeup/xp/CoinBalance';
import { RunCoinIcon } from '@/components/tradeup/xp/RunCoinIcon';
import { isHalfCourtShotEnabled } from '@/lib/tradeup/halfcourt/featureFlag';
import { GuestDailyShot, HalfCourtDailyPrepRow } from '@/components/tradeup/halfcourt/HalfCourtDailyPrepRow';

export { DAILY_STATE_EVENT };

/** `cc-board-out` in app/clipboard.css (380 ms) plus a few frames, so the board is never cut off mid-fall. */
const EXIT_MS = 440;
/** The moment the clip snaps shut in `cc-clip-in`. */
const CLIP_SNAP_MS = 520;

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
  if (playsReady(state)) return true;
  return state.daily_trivia.status === 'unissued';
}

function playsReady(state: DailyEngagementState): boolean {
  const plays = state.challenges;
  return plays.length > 0 && plays.every((c) => c.progress >= c.goal) && plays.some((c) => !c.claimed);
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

function Reward({ coins, xp }: { coins: number; xp: number }) {
  return (
    <span className="cc-reward" aria-label={`${coins} coins and ${xp} XP`}>
      <RunCoinIcon size={18} glint={false} />
      <strong>{coins}</strong>
      <span>+{xp} XP</span>
    </span>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M5.5 12.5 10 17l8.5-9.5" />
    </svg>
  );
}

function Claimed() {
  return (
    <span className="cc-claimed">
      <Check />
      Claimed
    </span>
  );
}

/** No handler of its own: the section around it claims, so a tap anywhere in there counts. */
function ClaimButton({ coins, busy }: { coins: number; busy: boolean }) {
  return (
    <button type="button" className="cc-btn cc-btn--money ui-tap" disabled={busy} aria-label={`Claim ${coins} coins`}>
      Claim
      <RunCoinIcon size={20} glint={false} />
      {coins}
    </button>
  );
}

export function CoachClipboardSheet({ open, onClose, signedIn, onSignIn, onPlayClassic, onPlayTrivia }: SheetProps) {
  const phase = useSheetExit(open, EXIT_MS);
  const { playUiBack } = useSound();
  const [state, setState] = useState<DailyEngagementState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** The question takes over the whole paper while it is live. */
  const [qotdFocus, setQotdFocus] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);

  const coinPill = useCallback(() => sheet.current?.querySelector('.coin-bal') ?? null, []);
  /** Keeps the old balance up until the coins land in it. Call before the reward is credited. */
  const holdCoins = useCallback(() => (getPrefersReducedMotion() ? null : holdCoinBalance(coinPill())), [coinPill]);
  /** Settles a hold: coins fly from `from` into the balance, or the balance just updates when nothing was paid. */
  const settleCoins = useCallback(
    (token: number | null, from: string | null, coins: number) => {
      const pill = coinPill();
      const start = from ? sheet.current?.querySelector(from) : null;
      if (coins <= 0 || token == null || !pill || !start || !fx.current) {
        releaseCoinBalance(pill, token);
        if (coins > 0) playCoinDepositSound();
        return;
      }
      fx.current.stream({
        from: fx.current.point(start),
        to: fx.current.point(pill, 0.2, 0.5),
        target: pill,
        holdToken: token,
        count: 11,
        sprite: 'coin',
        size: 24,
        duration: 0.62,
        stagger: 0.045,
        arc: 50,
        spread: 16,
      });
    },
    [coinPill],
  );

  const apply = useCallback((next: DailyEngagementState | null | undefined) => {
    if (!next) return;
    setState(next);
    broadcast(next);
  }, []);

  // Home's Daily tile loads the day first, so the board swings up already filled in.
  useEffect(() => {
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<DailyEngagementState | null>).detail;
      if (detail) setState(detail);
    };
    window.addEventListener(DAILY_STATE_EVENT, onState);
    return () => window.removeEventListener(DAILY_STATE_EVENT, onState);
  }, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    void fetchDailyEngagement().then((next) => {
      if (!alive) return;
      setLoading(false);
      apply(next);
    });
    const snap = getPrefersReducedMotion() ? 0 : window.setTimeout(hapticLight, CLIP_SNAP_MS);
    return () => {
      alive = false;
      window.clearTimeout(snap);
    };
  }, [open, apply]);

  useEffect(() => {
    if (phase !== 'closed') return;
    setQotdFocus(false);
    setToast(null);
  }, [phase]);

  const close = useCallback(() => {
    playUiBack();
    onClose();
  }, [onClose, playUiBack]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A live question has to be finished first.
      if (e.key === 'Escape' && !qotdFocus) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close, qotdFocus]);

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
    const token = holdCoins();
    const res = await claimDailyLogin();
    setBusy(null);
    if ('state' in res && res.state) apply(res.state);
    if ('error' in res) {
      settleCoins(token, null, 0);
      setToast(res.error === 'already_claimed' ? 'Already claimed today.' : 'Couldn’t claim. Try again.');
      return;
    }
    settleCoins(token, `.cc-day:nth-child(${res.day}) .cc-day__disc`, res.coins);
    hapticSuccess();
    setToast(`+${res.coins} coins and ${res.xp} XP`);
  };

  const claimChallenges = async () => {
    if (busy || !state || !playsReady(state)) return;
    unlockGameAudio();
    hapticTap();
    setBusy('challenges');
    const token = holdCoins();
    // Kind is ignored — payout requires the full set (guest + permanent).
    const res = await claimDailyChallenge(state.challenges[0]!.kind);
    setBusy(null);
    if ('state' in res && res.state) apply(res.state);
    if ('error' in res) {
      settleCoins(token, null, 0);
      setToast(
        res.error === 'incomplete'
          ? 'Finish all 3 plays first.'
          : res.error === 'already_claimed'
            ? 'Already claimed today.'
            : 'Couldn’t claim. Try again.',
      );
      return;
    }
    settleCoins(token, '.cc-plays', res.coins);
    hapticSuccess();
    setToast(`+${res.coins} coins and ${res.xp} XP`);
  };

  const playFor = (kind: DailyChallengeKind) => {
    hapticTap();
    onClose();
    if (kind === 'classic') onPlayClassic?.();
    else onPlayTrivia?.();
  };

  if (phase === 'closed' || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={sheet}
      className="cc-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cc-title"
      data-closing={phase === 'closing' ? '' : undefined}
    >
      <div className="cc-sheet__scrim" aria-hidden onClick={close} />
      <section className="cc-board">
        <img className="cc-board__clip" src="/images/clipboard/clip.webp" alt="" draggable={false} />
        <div className={`cc-paper${qotdFocus ? ' is-qotd-focus' : ''}`}>
          <header className="cc-head">
            <div>
              <h2 id="cc-title" className="cc-head__title">
                {qotdFocus ? 'Question of the day' : 'Coach’s Clipboard'}
              </h2>
              <div className="cc-head__sub">
                <CoinBalance />
                {state && !qotdFocus ? <p>Resets in {resetsIn(state.resets_at, state.server_now)}</p> : null}
              </div>
            </div>
            <button type="button" className="cc-head__close ui-tap" onClick={close} aria-label="Close clipboard">
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </header>

          {!state ? (
            <p className="cc-gate">{loading ? 'Loading today’s plan…' : 'Couldn’t load today’s plan. Close this and try again.'}</p>
          ) : (
            <>
              <div className="cc-paper__home" aria-hidden={qotdFocus}>
                {isHalfCourtShotEnabled() ? signedIn ? <HalfCourtDailyPrepRow /> : <GuestDailyShot onSignIn={onSignIn} /> : null}
                <StreakRow state={state} busy={busy === 'login'} onClaim={() => void claimLogin()} />
                <PlaysList state={state} busy={busy != null} onClaim={() => void claimChallenges()} onPlay={playFor} />
              </div>
              <DailyQuestion
                state={state}
                signedIn={signedIn}
                onSignIn={onSignIn}
                onState={apply}
                onToast={setToast}
                holdCoins={holdCoins}
                settleCoins={settleCoins}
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
      <FxCanvas ref={fx} className="bd-fx" />
    </div>,
    document.body,
  );
}

function StreakRow({ state, busy, onClaim }: { state: DailyEngagementState; busy: boolean; onClaim: () => void }) {
  const coins = state.login.rewards_coins?.length === 7 ? state.login.rewards_coins : [...DAILY_LOGIN_COINS];
  const claimable = state.login.claimable;
  const doneCount = claimable ? state.login.next_day - 1 : state.streak_day;
  const today = claimable ? state.login.next_day : state.streak_day;

  return (
    <section className="cc-sec" aria-label="Login streak" onClick={claimable && !busy ? onClaim : undefined}>
      <div className="cc-sec__row">
        <div>
          <h3 className="cc-sec__title">Login streak</h3>
          <p className="cc-streak">
            Day <b>{today}</b> of 7
          </p>
        </div>
        {claimable ? <ClaimButton coins={coins[state.login.next_day - 1] ?? state.login.coins} busy={busy} /> : <Claimed />}
      </div>
      <ol className="cc-days">
        {coins.map((amt, i) => {
          const day = i + 1;
          const done = day <= doneCount;
          const now = day === today;
          return (
            <li
              key={day}
              className={`cc-day${done ? ' is-done' : ''}${now ? ' is-now' : ''}`}
              aria-label={`Day ${day}${now ? ', today' : ''}, ${amt} coins${done ? ', claimed' : now ? ', ready' : ''}`}
              aria-current={now ? 'date' : undefined}
            >
              <span className="cc-day__name">{now ? 'Today' : `Day ${day}`}</span>
              <span className="cc-day__disc">{done ? <Check /> : <RunCoinIcon size={26} glint={false} />}</span>
              <strong>{amt}</strong>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function PlaysList({
  state,
  busy,
  onClaim,
  onPlay,
}: {
  state: DailyEngagementState;
  busy: boolean;
  onClaim: () => void;
  onPlay: (kind: DailyChallengeKind) => void;
}) {
  const plays = state.challenges;
  const ready = playsReady(state);
  const allClaimed = plays.length > 0 && plays.every((c) => c.claimed);
  const owed = plays.filter((c) => !c.claimed);
  const coins = owed.reduce((n, c) => n + c.coins, 0);

  return (
    <section className="cc-sec" aria-label="Today’s plays" onClick={ready && !busy ? onClaim : undefined}>
      <div className="cc-sec__row">
        <h3 className="cc-sec__title">Today’s plays</h3>
        {allClaimed ? <Claimed /> : ready ? <ClaimButton coins={coins} busy={busy} /> : <Reward coins={coins} xp={owed.reduce((n, c) => n + c.xp, 0)} />}
      </div>
      <ul className="cc-plays">
        {plays.map((c) => {
          const done = c.claimed || c.progress >= c.goal;
          const face = (
            <>
              <span className="cc-tick">{done ? <Check /> : null}</span>
              <span className="cc-play__name">{DAILY_CHALLENGE_COPY[c.kind].title}</span>
              {!done && c.goal > 1 ? (
                <span className="cc-play__count">
                  {c.progress} of {c.goal}
                </span>
              ) : null}
            </>
          );
          return (
            <li key={c.kind}>
              {done ? (
                <div className="cc-play is-done">{face}</div>
              ) : (
                <button type="button" className="cc-play ui-tap" onClick={() => onPlay(c.kind)}>
                  {face}
                  <svg className="cc-play__go" viewBox="0 0 24 24" aria-hidden>
                    <path d="M9 5.5 15.5 12 9 18.5" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function DailyQuestion({
  state,
  signedIn,
  onSignIn,
  onState,
  onToast,
  holdCoins,
  settleCoins,
  focus,
  onFocusChange,
}: {
  state: DailyEngagementState;
  signedIn: boolean;
  onSignIn?: () => void;
  onState: (s: DailyEngagementState | null) => void;
  onToast: (m: string) => void;
  holdCoins: () => number | null;
  settleCoins: (token: number | null, from: string | null, coins: number) => void;
  focus: boolean;
  onFocusChange: (v: boolean) => void;
}) {
  if (!signedIn) {
    return (
      <section className="cc-sec cc-qotd" aria-label="Question of the day">
        <div className="cc-qotd__row">
          <div>
            <h3 className="cc-sec__title">Question of the day</h3>
            <Reward coins={state.daily_trivia.coins} xp={state.daily_trivia.xp} />
          </div>
          {onSignIn ? (
            <button type="button" className="cc-btn cc-btn--quiet ui-tap" onClick={onSignIn}>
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
      holdCoins={holdCoins}
      settleCoins={settleCoins}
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
  holdCoins,
  settleCoins,
  focus,
  onFocusChange,
}: {
  state: DailyEngagementState;
  onState: (s: DailyEngagementState | null) => void;
  onToast: (m: string) => void;
  holdCoins: () => number | null;
  settleCoins: (token: number | null, from: string | null, coins: number) => void;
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
      const token = holdCoins();
      const res = await dailyTriviaAnswer(choice);
      setBusy(false);
      if (!res.correct || res.coins <= 0) settleCoins(token, null, 0);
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
        // The coins drop in behind the correct chime.
        if (res.coins > 0) settleCoins(token, `.cc-ans:nth-child(${choice + 1})`, res.coins);
        onToast(`Correct · +${res.coins} coins · +${res.xp} XP`);
      } else {
        playTriviaIncorrectSound();
        hapticError();
      }
      const next = await fetchDailyEngagement();
      onState(next);
    },
    [holdCoins, onState, onToast, q, settleCoins],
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

  if (!focus || !q) {
    const settled = result ? (result.correct ? 'correct' : result.timeout ? 'expired' : 'incorrect') : status;
    const answerText = result?.correctIndex != null ? q?.choices[result.correctIndex] : null;
    const missed = settled === 'expired' ? 'Out of time.' : 'Missed.';
    return (
      <section className="cc-sec cc-qotd" aria-label="Question of the day">
        <div className="cc-qotd__row">
          <div>
            <h3 className="cc-sec__title">Question of the day</h3>
            {settled === 'unissued' || settled === 'open' ? (
              <Reward coins={state.daily_trivia.coins} xp={state.daily_trivia.xp} />
            ) : settled === 'correct' ? (
              <p className="cc-qotd__result is-good">Nailed it</p>
            ) : (
              <p className="cc-qotd__result">
                {missed}
                {answerText ? ` It was ${answerText}` : ''}
              </p>
            )}
          </div>
          {settled === 'unissued' ? (
            <button type="button" className="cc-btn cc-btn--quiet ui-tap" disabled={busy} onClick={() => void start()}>
              Start
            </button>
          ) : settled === 'correct' ? (
            <span className="cc-tick is-on">
              <Check />
            </span>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="cc-sec cc-qotd is-focus" aria-label="Question of the day">
      <div className="cc-qotd__bar">
        <Reward coins={state.daily_trivia.coins} xp={state.daily_trivia.xp} />
        {q.status === 'open' && !result ? (
          <span
            ref={barRef}
            className={`cc-qotd__timer${left <= 5 && clockArmed ? ' is-low' : ''}`}
            style={{ '--cc-t': clockArmed ? undefined : 1 } as CSSProperties}
          >
            <i />
            <b>{clockArmed ? left : ''}</b>
          </span>
        ) : null}
      </div>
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
              className={`cc-ans ui-tap${isPicked ? ' is-picked' : ''}${isCorrect ? ' is-correct' : ''}${isWrong ? ' is-wrong' : ''}`}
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
          {result.correct ? 'Nailed it' : result.timeout ? 'Out of time' : 'Not this time'}
        </p>
      ) : null}
    </section>
  );
}

/** Small Home entry. Shows a dot when something is claimable today (guest + permanent). */
export function DailyClipboardButton({ onOpen }: { onOpen: (e: ReactMouseEvent<HTMLButtonElement>) => void; signedIn?: boolean }) {
  const [attention, setAttention] = useState(false);

  useEffect(() => {
    let alive = true;
    const onState = (e: Event) => setAttention(hasDailyAttention((e as CustomEvent<DailyEngagementState | null>).detail));
    window.addEventListener(DAILY_STATE_EVENT, onState);
    void fetchDailyEngagement().then((s) => {
      if (alive) broadcast(s);
    });
    return () => {
      alive = false;
      window.removeEventListener(DAILY_STATE_EVENT, onState);
    };
  }, []);

  return (
    <button type="button" className="home-tile home-tile--daily ui-tap" onClick={onOpen} aria-label="Coach’s clipboard: daily rewards">
      <span className="home-tile__icon" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="home-tile__art" src="/images/home-v2/daily.webp" alt="" width={148} height={192} draggable={false} />
      </span>
      <span className="home-tile__label">Daily</span>
      {attention ? <span className="home-tile__dot" aria-hidden /> : null}
    </button>
  );
}
