'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { playH2HVersusSound } from '@/lib/tradeup/gameAudio';
import { hapticSlam } from '@/lib/tradeup/haptics';
import { H2H_COIN_WAGERS_ENABLED } from '@/lib/multiplayer/h2hRelease';
import { entryFeeLabel } from '@/lib/multiplayer/h2hV2';

export const VERSUS_INTRO_MS = 3200;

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

/** Match open: names slam in from each side, VS hits, stakes and who spins first. */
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
    }, reduceMotion ? 0 : 520);
    const end = window.setTimeout(() => doneRef.current(), reduceMotion ? 1400 : VERSUS_INTRO_MS);
    return () => {
      window.clearTimeout(slam);
      window.clearTimeout(end);
    };
  }, [reduceMotion]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={`h2h-vs${reduceMotion ? ' is-still' : ''}`}
      role="dialog"
      aria-label={`${myName} versus ${opponentName}`}
      onClick={() => doneRef.current()}
    >
      <span className="h2h-vs__flare" aria-hidden />
      <div className="h2h-vs__side h2h-vs__side--me">
        <em>YOU</em>
        <strong>{myName}</strong>
      </div>
      <div className="h2h-vs__mark" aria-hidden>
        VS
      </div>
      <div className="h2h-vs__side h2h-vs__side--opp">
        <em>{opponentIsAI ? <i className="h2h-ai-badge">AI</i> : 'OPPONENT'}</em>
        <strong>{opponentName}</strong>
      </div>
      <div className="h2h-vs__stakes">
        <span
          className={`h2h-vs__pot${
            H2H_COIN_WAGERS_ENABLED && entryFee > 0 ? ' is-coins' : ''
          }`}
        >
          {H2H_COIN_WAGERS_ENABLED && entryFee > 0 ? (
            <>
              <i className="h2h-coin" aria-hidden />
              Winner takes {entryFeeLabel(entryFee * 2)}
            </>
          ) : (
            'Private match · XP on the line'
          )}
        </span>
        <span className="h2h-vs__meta">
          {fullCourt ? 'Full court' : 'Half court'} · {iStart ? 'You spin first' : `${opponentName} spins first`}
        </span>
      </div>
    </div>,
    document.body,
  );
}
