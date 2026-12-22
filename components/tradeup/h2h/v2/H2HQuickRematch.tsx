'use client';

import { useEffect, useRef, useState } from 'react';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { H2H_QUICK_ENTRY_FEE } from '@/lib/multiplayer/h2hQuickMatch';
import type { H2HQuickOpponent } from '@/lib/multiplayer/h2hQuickAi';
import { JerseyShape } from '../../draft/CourtJersey';

type RematchPhase = 'waiting' | 'accepted' | 'declined';

interface H2HQuickRematchProps {
  myName: string;
  myLevel: number;
  opponent: H2HQuickOpponent;
  onAccepted: () => void;
  onDeclined: () => void;
}

/** After Play Again: the opponent decides whether to run it back. */
export function H2HQuickRematch({
  myName,
  myLevel,
  opponent,
  onAccepted,
  onDeclined,
}: H2HQuickRematchProps) {
  const reduce = getPrefersReducedMotion();
  const [phase, setPhase] = useState<RematchPhase>('waiting');
  const acceptedRef = useRef(false);
  const onAcceptedRef = useRef(onAccepted);
  const onDeclinedRef = useRef(onDeclined);
  onAcceptedRef.current = onAccepted;
  onDeclinedRef.current = onDeclined;

  useEffect(() => {
    const thinkMs = reduce ? 700 : 1800 + Math.round(Math.random() * 1400);
    const decide = window.setTimeout(() => {
      const agrees = Math.random() < 0.5;
      acceptedRef.current = agrees;
      setPhase(agrees ? 'accepted' : 'declined');
      if (agrees) {
        playUiConfirmSound();
        hapticSlam();
      } else {
        hapticMedium();
      }
    }, thinkMs);
    return () => window.clearTimeout(decide);
  }, [reduce]);

  useEffect(() => {
    if (phase !== 'accepted') return;
    const t = window.setTimeout(() => onAcceptedRef.current(), reduce ? 280 : 900);
    return () => window.clearTimeout(t);
  }, [phase, reduce]);

  const oppStatus =
    phase === 'waiting' ? 'Deciding…' : phase === 'accepted' ? 'Ready' : 'Not this time';

  return (
    <div className={`h2h-land h2h-search h2h-rematch is-${phase}`} aria-label="Play again">
      <header className="h2h-land__top">
        <span className="h2h-land__top-spacer" aria-hidden />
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
          <span className={`h2h-land__vs${phase === 'accepted' ? ' is-live' : ''}`}>
            {phase === 'accepted' ? 'VS' : '…'}
          </span>
          <figure className={`h2h-land__side h2h-land__side--opp${phase === 'waiting' ? ' is-seeking' : ' is-found'}`}>
            <span className="jersey h2h-land__jersey">
              <JerseyShape />
              <span className="h2h-land__mark">{opponent.name.slice(0, 1).toUpperCase()}</span>
            </span>
            <figcaption>
              {opponent.name}
              <small>LV {opponent.level}</small>
            </figcaption>
          </figure>
        </div>
      </div>

      <div className="h2h-search__foot">
        <p className="h2h-search__status" role="status">
          {phase === 'waiting'
            ? `${opponent.name} is deciding`
            : phase === 'accepted'
              ? `${opponent.name} wants a rematch`
              : `${opponent.name} declined`}
        </p>
        <dl className="h2h-land__stakes">
          <div>
            <dt>You</dt>
            <dd>Ready</dd>
          </div>
          <div>
            <dt>To enter</dt>
            <dd>
              <i className="h2h-coin" aria-hidden />
              {H2H_QUICK_ENTRY_FEE}
            </dd>
          </div>
          <div>
            <dt>{opponent.name}</dt>
            <dd>{oppStatus}</dd>
          </div>
        </dl>
        {phase === 'declined' ? (
          <button
            type="button"
            className="h2h-land__find ui-tap"
            onClick={() => {
              hapticLight();
              playUiBackSound();
              onDeclinedRef.current();
            }}
          >
            BACK TO 1V1
          </button>
        ) : null}
      </div>
    </div>
  );
}
