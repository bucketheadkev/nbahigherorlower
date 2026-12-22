'use client';

import { useEffect, useRef, useState } from 'react';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { playH2HVersusSound, playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import {
  H2H_QUICK_ENTRY_FEE,
  H2H_QUICK_WIN_PAYOUT,
} from '@/lib/multiplayer/h2hQuickMatch';
import type { H2HQuickOpponent } from '@/lib/multiplayer/h2hQuickAi';
import { JerseyShape } from '../../draft/CourtJersey';

type Phase = 'search' | 'ready' | 'count' | 'go';

interface H2HQuickSearchProps {
  myName: string;
  myLevel: number;
  opponent: H2HQuickOpponent;
  /** Entry RPC finished and the match is secured. */
  secured: boolean;
  error: string | null;
  onCancel: () => void;
  onGetCoins: () => void;
  onDone: () => void;
}

const SEARCH_MIN_MS = 1400;
const READY_MS = 1600;
const COUNT_STEP_MS = 520;

/** Find Opponent — searching, reveal, stakes, then the shared court. */
export function H2HQuickSearch({
  myName,
  myLevel,
  opponent,
  secured,
  error,
  onCancel,
  onGetCoins,
  onDone,
}: H2HQuickSearchProps) {
  const reduce = getPrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>('search');
  const [count, setCount] = useState(3);
  const [searchHeld, setSearchHeld] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const t = window.setTimeout(() => setSearchHeld(true), reduce ? 200 : SEARCH_MIN_MS);
    return () => window.clearTimeout(t);
  }, [reduce]);

  useEffect(() => {
    if (error || !secured || !searchHeld || phase !== 'search') return;
    setPhase('ready');
    playH2HVersusSound();
    hapticSlam();
  }, [error, phase, searchHeld, secured]);

  useEffect(() => {
    if (phase !== 'ready') return;
    const t = window.setTimeout(() => {
      setPhase('count');
      setCount(3);
      hapticMedium();
    }, reduce ? 280 : READY_MS);
    return () => window.clearTimeout(t);
  }, [phase, reduce]);

  useEffect(() => {
    if (phase !== 'count') return;
    const timers: number[] = [];
    for (let i = 1; i <= 3; i += 1) {
      timers.push(
        window.setTimeout(() => {
          const n = 3 - i;
          if (n >= 1) {
            setCount(n);
            hapticLight();
          } else {
            setPhase('go');
            playUiConfirmSound();
            hapticSlam();
          }
        }, (reduce ? 180 : COUNT_STEP_MS) * i),
      );
    }
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [phase, reduce]);

  // GO is its own phase, so the handoff timer cannot live inside the countdown
  // effect — leaving "count" would clear that timer and freeze the intro.
  useEffect(() => {
    if (phase !== 'go') return;
    const t = window.setTimeout(() => doneRef.current(), reduce ? 160 : 420);
    return () => window.clearTimeout(t);
  }, [phase, reduce]);

  const showError = Boolean(error) && searchHeld;
  const insufficient = error === 'Not enough coins.';
  const showOpponent = phase !== 'search';

  return (
    <div className={`h2h-land h2h-search is-${phase}`} aria-label="Finding opponent">
      <header className="h2h-land__top">
        {phase === 'search' || showError ? (
          <button
            type="button"
            className="h2h-land__back ui-tap"
            onClick={() => {
              hapticLight();
              playUiBackSound();
              onCancel();
            }}
            aria-label="Cancel search"
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M15 5 8 12l7 7" />
            </svg>
          </button>
        ) : (
          <span className="h2h-land__top-spacer" aria-hidden />
        )}
        <h1 className="h2h-land__title">1V1</h1>
        <span className="h2h-land__top-spacer" aria-hidden />
      </header>

      <div className="h2h-land__stage">
        <div className="h2h-land__matchup">
          <span className="h2h-land__light" />
          <figure className="h2h-land__side h2h-land__side--you">
            <span className="jersey h2h-land__jersey">
              <JerseyShape />
              <span className="h2h-land__mark">1</span>
            </span>
            <figcaption>
              {myName}
              <small>LV {myLevel}</small>
            </figcaption>
          </figure>
          <span
            key={phase === 'count' ? `count-${count}` : phase}
            className={`h2h-land__vs${showOpponent ? ' is-live' : ''}${phase === 'count' || phase === 'go' ? ' is-count' : ''}`}
          >
            {phase === 'count' ? count : phase === 'go' ? 'GO' : 'VS'}
          </span>
          <figure className={`h2h-land__side h2h-land__side--opp${showOpponent ? ' is-found' : ' is-seeking'}`}>
            <span className={`jersey h2h-land__jersey${showOpponent ? '' : ' h2h-land__jersey--unknown'}`}>
              <JerseyShape />
              <span className="h2h-land__mark">{showOpponent ? opponent.name.slice(0, 1).toUpperCase() : '?'}</span>
            </span>
            <figcaption>
              {showOpponent ? opponent.name : 'SEARCHING'}
              <small>{showOpponent ? `LV ${opponent.level}` : 'Finding opponent'}</small>
            </figcaption>
          </figure>
        </div>
      </div>

      <div className="h2h-search__foot">
        {showError ? (
          <>
            <p className="h2h-search__status" role="alert">{error}</p>
            {insufficient ? (
              <button type="button" className="h2h-land__find ui-tap" onClick={onGetCoins}>
                GET COINS
              </button>
            ) : (
              <button type="button" className="h2h-land__find ui-tap" onClick={onCancel}>
                BACK
              </button>
            )}
          </>
        ) : (
          <>
            <p className="h2h-search__status" role="status">
              {phase === 'search'
                ? 'Finding an opponent'
                : phase === 'ready'
                  ? 'Opponent ready'
                  : phase === 'go'
                    ? 'Tip-off'
                    : 'Get ready'}
            </p>
            <dl className="h2h-land__stakes">
              <div>
                <dt>To enter</dt>
                <dd>
                  <i className="h2h-coin" aria-hidden />
                  {H2H_QUICK_ENTRY_FEE}
                </dd>
              </div>
              <div>
                <dt>To win</dt>
                <dd>
                  <i className="h2h-coin" aria-hidden />
                  {H2H_QUICK_WIN_PAYOUT}
                </dd>
              </div>
              <div>
                <dt>Opponent</dt>
                <dd>{phase === 'search' ? '—' : opponent.name}</dd>
              </div>
            </dl>
            {phase === 'search' ? (
              <button type="button" className="h2h-land__friends ui-tap" onClick={onCancel}>
                CANCEL
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
