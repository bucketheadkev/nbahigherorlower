'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import { BankDeposit, useBankBefore } from '../../progression/stage/BankDeposit';
import {
  playResultsDefeatSound,
  playResultsVictorySound,
} from '@/lib/tradeup/gameAudio';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import type { XpGain } from '@/lib/tradeup/xp/gain';
import { MoneyRain } from '../../MoneyRain';
import { CoinBalance } from '../../xp/CoinBalance';
import { XpGainMeter } from '../../xp/XpGainMeter';
import { GameBackground } from '../../game/GameBackground';

interface H2HTriviaResultsProps {
  myName: string;
  oppName: string;
  myScore: number;
  oppScore: number;
  questionCount: number;
  outcome: 'win' | 'loss' | 'tie';
  forfeit: 'me' | 'opponent' | null;
  xpAwarded?: number;
  xpGain?: XpGain | null;
  xpKey?: string | null;
  /** Server-confirmed private 1v1 Bank reward line (e.g. +$5M BANK · 1/3). */
  bankRewardLine?: string | null;
  bankRewardAwarded?: boolean;
  bankRewardAmount?: number;
  /** Preview only. Live results freeze the balance seen when the screen opens. */
  balanceBefore?: number | null;
  actions: ReactNode;
}

export function H2HTriviaResults({
  myName,
  oppName,
  myScore,
  oppScore,
  questionCount,
  outcome,
  forfeit,
  xpAwarded = 0,
  xpGain = null,
  xpKey = null,
  bankRewardLine = null,
  bankRewardAwarded = false,
  bankRewardAmount = 0,
  balanceBefore,
  actions,
}: H2HTriviaResultsProps) {
  const seenBank = useBankBefore();
  const bankBefore = balanceBefore === undefined ? seenBank : balanceBefore;
  const bankSource = useRef<Element | null>(null);
  const bankGain = bankRewardAwarded ? Math.max(0, Math.round(bankRewardAmount)) : 0;
  useEffect(() => holdInterruptions(), []);

  useEffect(() => {
    if (outcome === 'win') {
      playResultsVictorySound();
    } else if (outcome === 'loss') {
      playResultsDefeatSound();
    }
  }, [outcome]);

  const verdict =
    forfeit === 'me'
      ? 'You left'
      : forfeit === 'opponent'
        ? 'Opponent left'
        : outcome === 'win'
          ? 'You win'
          : outcome === 'loss'
            ? 'Defeat'
            : 'Draw';

  return (
    <div className={`h2h-triv-results is-${outcome}`} aria-label="Trivia results">
      <GameBackground />
      <span className="h2h-triv-results__wash" aria-hidden />
      {outcome === 'win' ? <MoneyRain mega /> : null}

      <CoinBalance className="coin-bal--corner" />
      <header className="h2h-triv-results__head">
        <p className="h2h-triv-results__kicker">1V1 TRIVIA</p>
        <h1 className="h2h-triv-results__verdict">{verdict}</h1>
      </header>

      <section className="h2h-triv-results__board" aria-label="Final scores">
        <div className={`h2h-triv-results__side${outcome === 'win' ? ' is-win' : ''}`}>
          <span className="h2h-triv-results__name">{myName}</span>
          <strong className="h2h-triv-results__score">{myScore}</strong>
          <em>You</em>
        </div>
        <span className="h2h-triv-results__dash" aria-hidden>
          —
        </span>
        <div className={`h2h-triv-results__side${outcome === 'loss' ? ' is-win' : ''}`}>
          <span className="h2h-triv-results__name">{oppName}</span>
          <strong className="h2h-triv-results__score">{oppScore}</strong>
          <em>Opponent</em>
        </div>
      </section>

      <p className="h2h-triv-results__meta">
        {myScore}–{oppScore} of {questionCount}
        {xpAwarded > 0 ? ` · +${xpAwarded} XP` : ''}
      </p>

      {bankRewardLine ? (
        <p
          ref={(el) => {
            bankSource.current = el;
          }}
          className={`h2h-triv-results__bank${bankRewardAwarded ? ' is-paid' : ' is-capped'}`}
          aria-live="polite"
        >
          {bankRewardLine}
        </p>
      ) : null}

      {bankGain > 0 ? (
        <BankDeposit
          amount={bankGain}
          confirmed
          balanceBefore={bankBefore}
          sourceRef={bankSource}
          play
        />
      ) : null}

      {xpGain && xpKey ? (
        <div className="h2h-triv-results__xp">
          <XpGainMeter gain={xpGain} playKey={xpKey} active presentOnLevelUp />
        </div>
      ) : null}

      <div className="h2h-triv-results__actions">{actions}</div>
    </div>
  );
}
