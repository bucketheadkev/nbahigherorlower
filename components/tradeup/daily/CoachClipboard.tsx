'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  claimDailyChallenge,
  claimDailyLogin,
  dailyTriviaAnswer,
  dailyTriviaIssue,
  fetchDailyEngagement,
  type DailyEngagementState,
} from '@/lib/tradeup/triviaRun/api';
import { DAILY_LOGIN_COINS } from '@/lib/tradeup/triviaRun/config';
import { playTriviaClaimSound, playTriviaCorrectSound, playTriviaIncorrectSound, playTriviaSelectSound } from '@/lib/tradeup/gameAudio';
import { hapticSuccess, hapticTap, hapticWarning } from '@/lib/tradeup/haptics';

interface Props {
  active?: boolean;
  onPlayTrivia?: () => void;
}

export function CoachClipboard({ active = true, onPlayTrivia }: Props) {
  const [state, setState] = useState<DailyEngagementState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [dailyQ, setDailyQ] = useState<{
    challenge_id: string;
    prompt: string;
    choices: string[];
    status: string;
    claimed: boolean;
  } | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [reveal, setReveal] = useState<{ correct: boolean; index?: number } | null>(null);

  const refresh = useCallback(async () => {
    const next = await fetchDailyEngagement();
    setState(next);
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
  }, [active, refresh]);

  const onLogin = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    hapticTap();
    const res = await claimDailyLogin();
    setBusy(false);
    if (res.ok === false) {
      setMsg(res.error === 'sign_in_required' ? 'Sign in to claim daily rewards.' : res.error);
      return;
    }
    playTriviaClaimSound();
    hapticSuccess();
    setState(res.state);
    setMsg(`Day ${res.day} claimed · +${res.coins} coins · +${res.xp} XP`);
  };

  const onChallenge = async (kind: 'classic' | 'trivia') => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    hapticTap();
    const res = await claimDailyChallenge(kind);
    setBusy(false);
    if (res.ok === false) {
      setMsg(res.error === 'incomplete' ? 'Finish the challenge first.' : res.error);
      return;
    }
    playTriviaClaimSound();
    hapticSuccess();
    setState(res.state);
    setMsg(`Challenge claimed · +${res.coins} coins`);
  };

  const openDailyTrivia = async () => {
    setBusy(true);
    setMsg(null);
    const q = await dailyTriviaIssue();
    setBusy(false);
    if (!q) {
      setMsg('Sign in to play Daily NBA Trivia.');
      return;
    }
    setDailyQ(q);
    setPicked(null);
    setReveal(null);
  };

  const answerDaily = async (index: number) => {
    if (!dailyQ || busy || dailyQ.status !== 'open' || dailyQ.claimed) return;
    setBusy(true);
    setPicked(index);
    playTriviaSelectSound();
    hapticTap();
    const res = await dailyTriviaAnswer(dailyQ.challenge_id, index);
    setBusy(false);
    if (!res.ok) {
      setMsg(res.error || 'Answer failed');
      return;
    }
    setReveal({ correct: Boolean(res.correct), index: res.correct_index });
    if (res.correct) {
      playTriviaCorrectSound();
      hapticSuccess();
      setMsg(res.coins ? `Correct · +${res.coins} coins · +${res.xp} XP` : 'Correct');
      setDailyQ({ ...dailyQ, status: 'correct', claimed: true });
      void refresh();
    } else {
      playTriviaIncorrectSound();
      hapticWarning();
      setMsg('Not today — come back tomorrow for another shot.');
      setDailyQ({ ...dailyQ, status: 'incorrect', claimed: false });
    }
  };

  if (!state) {
    return (
      <section className="coach-clip" aria-label="Coach clipboard">
        <span className="coach-clip__clip" aria-hidden />
        <div className="coach-clip__paper">
          <div className="coach-clip__head">
            <strong>COACH CLIPBOARD</strong>
            <span>DAILY</span>
          </div>
          <p className="coach-clip__gate">Sign in to unlock login rewards, streaks, and daily challenges.</p>
          <button type="button" className="coach-clip__claim" style={{ marginTop: 10 }} onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      </section>
    );
  }

  const streak = state.streak_day;
  const nextDay = state.login.next_day;

  return (
    <section className="coach-clip" aria-label="Coach clipboard">
      <span className="coach-clip__clip" aria-hidden />
      <div className="coach-clip__paper">
        <div className="coach-clip__head">
          <strong>COACH CLIPBOARD</strong>
          <span>UTC {state.utc_today}</span>
        </div>

        <p style={{ margin: 0, fontSize: 12, fontWeight: 700 }}>7-Day Streak</p>
        <div className="coach-clip__streak" aria-label="Seven day streak">
          {DAILY_LOGIN_COINS.map((coins, i) => {
            const day = i + 1;
            const done = streak >= day && !state.login.claimable ? streak >= day : streak >= day;
            const isNext = state.login.claimable && nextDay === day;
            return (
              <span
                key={day}
                className={`coach-clip__day${done ? ' is-done' : ''}${isNext ? ' is-next' : ''}${
                  day === 7 ? ' is-special' : ''
                }`}
                title={`Day ${day}: ${coins} coins`}
              >
                {day === 7 ? 'D7' : day}
              </span>
            );
          })}
        </div>

        <button
          type="button"
          className="coach-clip__claim"
          disabled={busy || !state.login.claimable}
          onClick={() => void onLogin()}
        >
          {state.login.claimable
            ? `Claim Day ${state.login.next_day} · +${state.login.coins} coins`
            : 'Login reward claimed'}
        </button>

        <div className="coach-clip__rows">
          <div className="coach-clip__row">
            <p>
              Complete a Classic Run
              <em>
                {state.challenges.classic.progress}/{state.challenges.classic.goal}
                {state.challenges.classic.claimed ? ' · claimed' : ''}
              </em>
            </p>
            {state.challenges.classic.claimed ? (
              <span className="coach-clip__check">✓</span>
            ) : (
              <button
                type="button"
                disabled={
                  busy ||
                  state.challenges.classic.progress < state.challenges.classic.goal
                }
                onClick={() => void onChallenge('classic')}
              >
                Claim
              </button>
            )}
          </div>
          <div className="coach-clip__row">
            <p>
              Clear a Trivia Run
              <em>
                {state.challenges.trivia.progress}/{state.challenges.trivia.goal}
                {state.challenges.trivia.claimed ? ' · claimed' : ''}
              </em>
            </p>
            {state.challenges.trivia.claimed ? (
              <span className="coach-clip__check">✓</span>
            ) : state.challenges.trivia.progress < state.challenges.trivia.goal ? (
              <button type="button" onClick={() => onPlayTrivia?.()}>
                Play
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void onChallenge('trivia')}>
                Claim
              </button>
            )}
          </div>
          <div className="coach-clip__row">
            <p>
              Daily NBA Trivia
              <em>
                {state.daily_trivia.completed
                  ? 'Completed today'
                  : `+${state.daily_trivia.coins} coins · one per day`}
              </em>
            </p>
            {state.daily_trivia.completed ? (
              <span className="coach-clip__check">✓</span>
            ) : (
              <button type="button" disabled={busy} onClick={() => void openDailyTrivia()}>
                {dailyQ ? 'Open' : 'Start'}
              </button>
            )}
          </div>
        </div>

        {dailyQ && !state.daily_trivia.completed ? (
          <div style={{ marginTop: 12 }}>
            <p style={{ margin: '0 0 8px', fontWeight: 800, fontSize: 13 }}>{dailyQ.prompt}</p>
            <div style={{ display: 'grid', gap: 6 }}>
              {dailyQ.choices.map((c, i) => (
                <button
                  key={`${dailyQ.challenge_id}-${i}`}
                  type="button"
                  disabled={busy || dailyQ.status !== 'open'}
                  onClick={() => void answerDaily(i)}
                  style={{
                    textAlign: 'left',
                    border: 0,
                    borderRadius: 10,
                    padding: '10px 12px',
                    fontWeight: 700,
                    background:
                      reveal && reveal.index === i && reveal.correct
                        ? 'rgba(26,154,98,0.2)'
                        : picked === i && reveal && !reveal.correct
                          ? 'rgba(180,40,40,0.15)'
                          : 'rgba(26,36,56,0.06)',
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {msg ? (
          <p style={{ margin: '10px 0 0', fontSize: 12, fontWeight: 700, color: 'var(--cc-money)' }}>{msg}</p>
        ) : null}
      </div>
    </section>
  );
}
