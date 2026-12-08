'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { formatCash } from '@/lib/tradeup/bank';
import type { ValuedPlayer } from '@/lib/tradeup/billionDollar';
import { hapticHeavy, hapticSuccess, hapticTap, hapticWarning } from '@/lib/tradeup/haptics';
import { shareClassicLineup } from '@/lib/tradeup/shareClassicLineup';
import { allowLocalTriviaBankCredit } from '@/lib/tradeup/bankOptimistic';
import {
  answerTriviaChallenge,
  issueTriviaChallenge,
  payTriviaBonus,
} from '@/lib/tradeup/trivia/bankTrivia';
import {
  pickTriviaQuestion,
  TIMER_SECONDS,
  triviaBonusFor,
  type TriviaDifficulty,
  type TriviaQuestion,
} from '@/lib/tradeup/trivia';
import { tickTriviaCountdown } from '@/lib/tradeup/trivia/timerSafety';
import type { Position } from '@/lib/tradeup/types';

type Phase = 'pick' | 'ready' | 'play' | 'result' | 'error';

type ShareRosterPlayer = ValuedPlayer & { seatedSlot?: Position };

export type ClassicTriviaDonePayload = {
  triviaBonus: number;
};

interface ClassicTriviaSheetProps {
  open: boolean;
  runRef: string;
  /** After skip / results CONTINUE — go to Run Rewards (not a new run). */
  onDone: (payload: ClassicTriviaDonePayload) => void;
  /** Completed Classic lineup for post-trivia SHARE LINEUP (optional). */
  shareRoster?: ShareRosterPlayer[];
  shareTeamValue?: number;
}

/**
 * Full-page post–$1B Trivia. Difficulty first, then the question on the same page.
 * Win → gold burst. Miss / timeout → red sink.
 */
export function ClassicTriviaSheet({
  open,
  runRef,
  onDone,
  shareRoster,
  shareTeamValue = 0,
}: ClassicTriviaSheetProps) {
  const { state: account } = useAccountAuth();
  const permanent = account.status === 'permanent';
  const [phase, setPhase] = useState<Phase>('pick');
  const [difficulty, setDifficulty] = useState<TriviaDifficulty | null>(null);
  const [question, setQuestion] = useState<TriviaQuestion | null>(null);
  const [seconds, setSeconds] = useState(TIMER_SECONDS);
  const [picked, setPicked] = useState<number | null>(null);
  const [correct, setCorrect] = useState(false);
  const [bonus, setBonus] = useState(0);
  const [readyVisible, setReadyVisible] = useState(false);
  const [fxOn, setFxOn] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** Permanent answer RPC in flight — hold CONTINUE so bank total is accurate. */
  const [answerPending, setAnswerPending] = useState(false);
  /** Difficulty → trivia_issue in flight. */
  const [issuing, setIssuing] = useState(false);
  /** Soft sync hint on pick — modes stay clickable. */
  const [syncHint, setSyncHint] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const usedIds = useRef<string[]>([]);
  /** Sheet dismissed (Skip / Continue) — onDone once. */
  const doneRef = useRef(false);
  /** Answer or timeout already settled — finish() once (sync, not via setState). */
  const settledRef = useRef(false);
  const difficultyRef = useRef<TriviaDifficulty | null>(null);
  const questionRef = useRef<TriviaQuestion | null>(null);
  const challengeIdRef = useRef<string | null>(null);
  const bonusRef = useRef(0);
  const finishRef = useRef<(choiceIndex: number | null) => void>(() => {});

  difficultyRef.current = difficulty;
  questionRef.current = question;
  bonusRef.current = bonus;

  const clearTimer = () => {
    if (timerRef.current != null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      setPhase('pick');
      setDifficulty(null);
      setQuestion(null);
      setSeconds(TIMER_SECONDS);
      setPicked(null);
      setCorrect(false);
      setBonus(0);
      setReadyVisible(false);
      setFxOn(false);
      setAnswerPending(false);
      setIssuing(false);
      setSyncHint(null);
      doneRef.current = false;
      settledRef.current = false;
      clearTimer();
      return;
    }
    doneRef.current = false;
    settledRef.current = false;
    setSyncHint(null);
  }, [open]);

  const closeSafe = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    clearTimer();
    onDone({ triviaBonus: Math.max(0, bonusRef.current) });
  };

  const handleShare = useCallback(async () => {
    if (sharing || !shareRoster?.length) return;
    setSharing(true);
    hapticTap();
    try {
      await shareClassicLineup(shareRoster, shareTeamValue);
    } finally {
      setSharing(false);
    }
  }, [shareRoster, shareTeamValue, sharing]);

  useEffect(() => {
    if (phase !== 'ready' || !question) return;
    setReadyVisible(false);
    const show = window.setTimeout(() => setReadyVisible(true), 80);
    const start = window.setTimeout(() => {
      setPhase('play');
      setSeconds(TIMER_SECONDS);
    }, 900);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(start);
    };
  }, [phase, question]);

  useEffect(() => {
    if (phase !== 'result') return;
    setFxOn(false);
    const id = window.requestAnimationFrame(() => setFxOn(true));
    return () => window.cancelAnimationFrame(id);
  }, [phase, correct]);

  const chooseDifficulty = (d: TriviaDifficulty) => {
    if (issuing) return;
    hapticTap();
    settledRef.current = false;
    setDifficulty(d);
    setPicked(null);
    challengeIdRef.current = null;
    setSyncHint(null);
    setIssuing(true);
    void (async () => {
      try {
        // Permanent: only a server challenge can pay Bank. Bound retries, then error UI.
        // Guests: fall through to the local pack (device ledger only).
        const maxAttempts = permanent ? 8 : 1;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          const issued = await issueTriviaChallenge(runRef, d);
          if (issued?.challengeId && issued.prompt && issued.choices?.length === 4) {
            challengeIdRef.current = issued.challengeId;
            usedIds.current = [...usedIds.current, issued.questionId].slice(-80);
            const q: TriviaQuestion = {
              id: issued.questionId,
              difficulty: d,
              prompt: issued.prompt,
              choices: issued.choices,
              // Not authoritative — permanent pay uses trivia_answer.
              correctIndex: 0,
            };
            setSyncHint(null);
            setQuestion(q);
            setPhase('ready');
            return;
          }
          if (!permanent) break;
          if (attempt === 0) {
            setSyncHint('Starting bonus round…');
          } else if (attempt >= 3) {
            setSyncHint('Still linking your Classic finish…');
          }
          await new Promise((r) => window.setTimeout(r, 180 + attempt * 160));
        }

        if (permanent) {
          // Never present an unpaid local question as reward-bearing.
          challengeIdRef.current = null;
          setQuestion(null);
          setSyncHint(null);
          setPhase('error');
          return;
        }

        const q = pickTriviaQuestion(d, usedIds.current);
        if (!q) {
          closeSafe();
          return;
        }
        usedIds.current = [...usedIds.current, q.id].slice(-80);
        setQuestion(q);
        setPhase('ready');
      } finally {
        setIssuing(false);
      }
    })();
  };

  const finish = (choiceIndex: number | null) => {
    // Sync guard — never rely on phase state alone (stale closures / double taps / timer).
    if (settledRef.current || doneRef.current) return;
    settledRef.current = true;
    clearTimer();

    const d = difficultyRef.current;
    const q = questionRef.current;
    if (!d || !q) {
      closeSafe();
      return;
    }

    const challengeId = challengeIdRef.current;
    if (challengeId) {
      setPicked(choiceIndex);
      // Hold on play until the server verdict lands — never show money before confirm.
      setAnswerPending(true);
      void answerTriviaChallenge(challengeId, choiceIndex, runRef, d).then((paid) => {
        const isCorrect = paid > 0;
        setCorrect(isCorrect);
        setBonus(paid);
        bonusRef.current = paid;
        setAnswerPending(false);
        setPhase('result');
        if (isCorrect) {
          hapticHeavy();
          window.setTimeout(() => hapticSuccess(), 220);
        } else {
          hapticWarning();
        }
      });
      return;
    }

    // Permanent must never settle a reward-bearing result without a challenge.
    if (permanent) {
      settledRef.current = false;
      setQuestion(null);
      setPhase('error');
      return;
    }

    // Guest local pack only (device ledger). Permanent uses trivia_answer exclusively.
    const isCorrect = choiceIndex != null && choiceIndex === q.correctIndex;
    setPicked(choiceIndex);
    setCorrect(isCorrect);
    const paid = allowLocalTriviaBankCredit(permanent) ? payTriviaBonus(runRef, d, isCorrect) : 0;
    setBonus(paid);
    bonusRef.current = paid;
    if (isCorrect) {
      hapticHeavy();
      window.setTimeout(() => hapticSuccess(), 220);
    } else {
      hapticWarning();
    }
    setPhase('result');
  };
  finishRef.current = finish;

  useEffect(() => {
    if (phase !== 'play') return;
    settledRef.current = false;
    setSeconds(TIMER_SECONDS);

    // Countdown lives outside setState updaters so expiration never calls finish inside one.
    let remaining = TIMER_SECONDS;
    clearTimer();
    timerRef.current = window.setInterval(() => {
      const { next, expired } = tickTriviaCountdown(remaining);
      remaining = next;
      setSeconds(next);
      if (!expired) return;
      clearTimer();
      // Timeout result — outside the updater; settle guard ensures once-only.
      finishRef.current(null);
    }, 1000);

    return () => {
      clearTimer();
    };
  }, [phase]);

  if (!open || typeof document === 'undefined') return null;

  const resultClass = correct ? ' is-win' : ' is-lose';

  return createPortal(
    <div
      className={`trivia-page${phase === 'result' ? resultClass : ''}${fxOn ? ' is-fx' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="trivia-title"
    >
      <div className="trivia-page__bg" aria-hidden />
      <div className="trivia-page__fx" aria-hidden>
        {phase === 'result' && correct ? (
          <>
            <span className="trivia-page__burst" />
            <span className="trivia-page__burst trivia-page__burst--2" />
            <span className="trivia-page__spark trivia-page__spark--a" />
            <span className="trivia-page__spark trivia-page__spark--b" />
            <span className="trivia-page__spark trivia-page__spark--c" />
          </>
        ) : null}
        {phase === 'result' && !correct ? (
          <>
            <span className="trivia-page__bleed" />
            <span className="trivia-page__sink" />
          </>
        ) : null}
      </div>

      <div className="trivia-page__body">
        {phase === 'pick' ? (
          <div className="trivia-page__panel trivia-page__panel--pick">
            <p className="trivia-page__eyebrow">Bonus Round Unlocked</p>
            <h1 id="trivia-title" className="trivia-page__title">
              Bonus Trivia
            </h1>
            <p className="trivia-page__copy">
              Correct = extra Bank Money. Wrong keeps your rollover.
            </p>
            {syncHint ? <p className="trivia-page__copy trivia-page__copy--hint">{syncHint}</p> : null}
            <div className="trivia-page__diffs">
              {(
                [
                  ['easy', 'Easy', triviaBonusFor('easy')],
                  ['medium', 'Medium', triviaBonusFor('medium')],
                  ['hard', 'Hard', triviaBonusFor('hard')],
                ] as const
              ).map(([id, label, amount]) => (
                <button
                  key={id}
                  type="button"
                  className={`trivia-diff trivia-diff--${id}`}
                  disabled={issuing}
                  onClick={() => chooseDifficulty(id)}
                >
                  <strong>{issuing && difficulty === id ? 'Linking…' : label}</strong>
                  <em>+{formatCash(amount)}</em>
                </button>
              ))}
            </div>
            <button type="button" className="trivia-page__skip" onClick={closeSafe} disabled={issuing}>
              Skip Bonus Round
            </button>
          </div>
        ) : null}

        {phase === 'error' ? (
          <div className="trivia-page__panel trivia-page__panel--pick">
            <p className="trivia-page__eyebrow">Bonus Trivia</p>
            <h1 id="trivia-title" className="trivia-page__title">
              Couldn’t start bonus round
            </h1>
            <p className="trivia-page__copy">
              Your Classic finish is still syncing, so Trivia can’t pay Bank Money yet.
              Retry when ready — your bonus opportunity is kept. Rollover still applies
              once the run is saved.
            </p>
            <div className="trivia-page__diffs">
              {(
                [
                  ['easy', 'Easy', triviaBonusFor('easy')],
                  ['medium', 'Medium', triviaBonusFor('medium')],
                  ['hard', 'Hard', triviaBonusFor('hard')],
                ] as const
              ).map(([id, label, amount]) => (
                <button
                  key={id}
                  type="button"
                  className={`trivia-diff trivia-diff--${id}`}
                  disabled={issuing}
                  onClick={() => {
                    settledRef.current = false;
                    chooseDifficulty(id);
                  }}
                >
                  <strong>{issuing && difficulty === id ? 'Linking…' : `Retry ${label}`}</strong>
                  <em>+{formatCash(amount)}</em>
                </button>
              ))}
            </div>
            <button type="button" className="trivia-page__skip" onClick={closeSafe} disabled={issuing}>
              Skip Bonus Round
            </button>
          </div>
        ) : null}

        {(phase === 'ready' || phase === 'play') && question ? (
          <div className="trivia-page__panel trivia-page__panel--play">
            <div className="trivia-page__meta">
              <span className="trivia-page__diff-tag">{difficulty}</span>
              <span
                className={`trivia-page__timer${phase === 'play' && seconds <= 5 ? ' is-low' : ''}`}
              >
                {answerPending ? 'Checking…' : phase === 'play' ? `${seconds}s` : 'Get ready'}
              </span>
            </div>
            <h1 id="trivia-title" className="trivia-page__prompt">
              {question.prompt}
            </h1>
            <div
              className={`trivia-page__choices${readyVisible || phase === 'play' ? ' is-shown' : ''}`}
            >
              {question.choices.map((choice, i) => (
                <button
                  key={`${question.id}-${i}`}
                  type="button"
                  className="trivia-choice"
                  disabled={phase !== 'play' || answerPending}
                  onClick={() => finish(i)}
                >
                  <span className="trivia-choice__letter">{String.fromCharCode(65 + i)}</span>
                  <span>{choice}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {phase === 'result' && question ? (
          <div className={`trivia-page__panel trivia-page__panel--result${resultClass}`}>
            <p className="trivia-page__eyebrow">{correct ? 'Correct' : 'No bonus'}</p>
            <h1 id="trivia-title" className="trivia-page__title">
              {correct ? `+${formatCash(bonus)}` : 'Rollover kept'}
            </h1>
            <p className="trivia-page__copy">
              {correct
                ? 'Extra Bank Money added.'
                : picked == null
                  ? 'Time ran out — no trivia bonus.'
                  : // Server challenges never expose correctIndex to the client.
                    challengeIdRef.current
                    ? 'That answer missed — rollover kept.'
                    : `Answer was ${question.choices[question.correctIndex]}.`}
            </p>
            <button
              type="button"
              className="trivia-page__continue"
              disabled={answerPending}
              onClick={closeSafe}
            >
              {answerPending ? 'SAVING…' : 'CONTINUE'}
            </button>
            {shareRoster && shareRoster.length > 0 ? (
              <button
                type="button"
                className="trivia-page__skip"
                disabled={sharing}
                onClick={() => void handleShare()}
              >
                {sharing ? 'PREPARING…' : 'SHARE LINEUP'}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
