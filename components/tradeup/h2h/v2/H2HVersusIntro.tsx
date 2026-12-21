'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { playH2HTurnSound, playH2HVersusSound } from '@/lib/tradeup/gameAudio';
import { hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { H2H_COIN_WAGERS_ENABLED } from '@/lib/multiplayer/h2hRelease';
import { entryFeeLabel } from '@/lib/multiplayer/h2hV2';

export const VERSUS_INTRO_MS = 3400;
const SLAM_MS = 560;
const FIRST_MS = 1500;

interface H2HVersusIntroProps {
  myName: string;
  opponentName: string;
  opponentIsAI: boolean;
  entryFee: number;
  fullCourt: boolean;
  iStart: boolean;
  reduceMotion: boolean;
  onDone: () => void;
}

/**
 * Match open: your cobalt side and their orange side slide together on the diagonal, VS slams
 * with a shockwave, then who spins first. Tap to skip; the server gives the opening turn
 * extra seconds to cover it.
 */
export function H2HVersusIntro({
  myName,
  opponentName,
  opponentIsAI,
  entryFee,
  fullCourt,
  iStart,
  reduceMotion,
  onDone,
}: H2HVersusIntroProps) {
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const slam = window.setTimeout(() => {
      playH2HVersusSound();
      hapticSlam();
    }, reduceMotion ? 0 : SLAM_MS);
    const first = window.setTimeout(() => {
      playH2HTurnSound(iStart);
      if (iStart) hapticMedium();
    }, reduceMotion ? 400 : FIRST_MS);
    const end = window.setTimeout(() => doneRef.current(), reduceMotion ? 1600 : VERSUS_INTRO_MS);
    return () => {
      window.clearTimeout(slam);
      window.clearTimeout(first);
      window.clearTimeout(end);
    };
  }, [iStart, reduceMotion]);

  if (typeof document === 'undefined') return null;
  const coins = entryFee > 0 && (H2H_COIN_WAGERS_ENABLED || opponentIsAI);
  return createPortal(
    <div
      className={`h2h-vs${reduceMotion ? ' is-still' : ''}`}
      role="dialog"
      aria-label={`${myName} versus ${opponentName}`}
      onClick={() => doneRef.current()}
    >
      <span className="h2h-vs__half h2h-vs__half--me" aria-hidden />
      <span className="h2h-vs__half h2h-vs__half--opp" aria-hidden />
      <span className="h2h-vs__seam" aria-hidden />
      <span className="h2h-vs__wave" aria-hidden />

      <header className="h2h-vs__crest">
        <span className="h2h-vs__badge">1V1</span>
        <em>
          {opponentIsAI
            ? entryFee > 0
              ? 'QUICK MATCH'
              : 'PRACTICE MATCH'
            : 'PRIVATE MATCH'}
        </em>
      </header>

      <div className="h2h-vs__side h2h-vs__side--me">
        <em>YOU</em>
        <strong>{myName}</strong>
      </div>
      <div className="h2h-vs__mark" aria-hidden>
        <span>VS</span>
      </div>
      <div className="h2h-vs__side h2h-vs__side--opp">
        <em>{opponentIsAI ? <i className="h2h-ai-badge">AI</i> : 'OPPONENT'}</em>
        <strong>{opponentName}</strong>
      </div>

      <footer className="h2h-vs__stakes">
        <span className={`h2h-vs__first${iStart ? ' is-me' : ''}`}>
          {iStart ? 'You spin first' : `${opponentName} spins first`}
        </span>
        <span className="h2h-vs__meta">
          {coins ? (
            <>
              <i className="h2h-coin" aria-hidden />
              Winner takes {entryFeeLabel(entryFee * 2)}
            </>
          ) : (
            `${fullCourt ? 'Full court' : 'Half court'} · 5 picks each · Highest five wins`
          )}
        </span>
      </footer>
    </div>,
    document.body,
  );
}
