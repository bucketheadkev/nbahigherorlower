'use client';

import { useEffect, useRef, useState } from 'react';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import {
  playH2HMatchFoundSound,
  playH2HVersusSound,
  playTriviaCountdownSound,
  playUiBackSound,
  playUiConfirmSound,
} from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { rivalBall } from '@/lib/multiplayer/h2hRivals';
import type { H2HQuickOpponent } from '@/lib/multiplayer/h2hQuickAi';
import { GO_MS, H2HFaceOff, VS_IMPACT_MS, type FaceOffPhase } from './H2HFaceOff';

/** `insufficient` and `unavailable` never charged anything; `failed` may have (it resumes next time). */
export type H2HQuickError = 'insufficient' | 'unavailable' | 'failed';

interface H2HQuickSearchProps {
  myName: string;
  myLevel: number;
  opponent: H2HQuickOpponent;
  /** Same rival again: nobody to look for, so go almost straight to the face-off. */
  rematch?: boolean;
  pot: number;
  /** Entry RPC finished and the match is secured. */
  secured: boolean;
  error: H2HQuickError | null;
  onCancel: () => void;
  onGetCoins: () => void;
  /** The countdown is over: mount the court under this screen. */
  onReveal: () => void;
  /** The hand-off has finished: remove this screen. */
  onDone: () => void;
}

const FOUND_MS = 2500;
const COUNT_STEP_MS = 680;

const ERROR_TEXT: Record<H2HQuickError, [string, string]> = {
  insufficient: ['Not enough coins', 'You weren’t charged.'],
  unavailable: ['1v1 is being updated', 'You weren’t charged. Try again soon.'],
  failed: ['Couldn’t reach the arena', 'Check your connection. If your entry went through, the next try picks that match back up.'],
};

/** Finding a CPU rival, meeting them, 3-2-1, court. */
export function H2HQuickSearch({
  myName,
  myLevel,
  opponent,
  rematch = false,
  pot,
  secured,
  error,
  onCancel,
  onGetCoins,
  onReveal,
  onDone,
}: H2HQuickSearchProps) {
  const reduce = getPrefersReducedMotion();
  const [phase, setPhase] = useState<FaceOffPhase>('search');
  const [count, setCount] = useState(3);
  const [held, setHeld] = useState(false);
  // Never the same wait twice, never long.
  const [searchMs] = useState(() => (rematch ? 900 : 2100 + Math.round(Math.random() * 1500)));
  const cb = useRef({ onReveal, onDone });
  cb.current = { onReveal, onDone };

  useEffect(() => {
    const t = window.setTimeout(() => setHeld(true), reduce ? 200 : searchMs);
    return () => window.clearTimeout(t);
  }, [reduce, searchMs]);

  useEffect(() => {
    if (!error && secured && held && phase === 'search') setPhase('found');
  }, [error, held, phase, secured]);

  useEffect(() => {
    if (phase === 'found') {
      playH2HMatchFoundSound();
      hapticMedium();
      const slam = window.setTimeout(() => {
        playH2HVersusSound();
        hapticSlam();
      }, reduce ? 0 : VS_IMPACT_MS);
      const next = window.setTimeout(() => setPhase('count'), reduce ? 900 : FOUND_MS);
      return () => {
        window.clearTimeout(slam);
        window.clearTimeout(next);
      };
    }
    if (phase === 'count') {
      const tick = () => {
        playTriviaCountdownSound();
        hapticLight();
      };
      tick();
      const timers = [2, 1].map((n, i) =>
        window.setTimeout(() => {
          setCount(n);
          tick();
        }, COUNT_STEP_MS * (i + 1)),
      );
      timers.push(window.setTimeout(() => setPhase('go'), COUNT_STEP_MS * 3));
      return () => timers.forEach((t) => window.clearTimeout(t));
    }
    if (phase === 'go') {
      playUiConfirmSound();
      hapticSlam();
      cb.current.onReveal();
      const t = window.setTimeout(() => cb.current.onDone(), reduce ? 220 : GO_MS + 40);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [phase, reduce]);

  const failed = error && held ? ERROR_TEXT[error] : null;
  const cancel = () => {
    hapticLight();
    playUiBackSound();
    onCancel();
  };

  return (
    <H2HFaceOff
      phase={phase}
      me={{ name: myName, level: myLevel }}
      opponent={{ name: opponent.name, level: opponent.level, cpu: true, ball: rivalBall(opponent.name) }}
      count={count}
      pot={pot}
      label={phase === 'search' ? 'Finding opponent' : `${myName} versus ${opponent.name}, computer opponent`}
      footer={
        failed ? (
          <div className="vx-fo__fail" role="alert">
            <h2>{failed[0]}</h2>
            <p>{failed[1]}</p>
            {error === 'insufficient' ? (
              <button type="button" className="vx-cta ui-tap" onClick={onGetCoins}>
                <span>Get coins</span>
              </button>
            ) : null}
            <button type="button" className="vx-quiet ui-tap" onClick={cancel}>
              Back
            </button>
          </div>
        ) : phase === 'search' ? (
          <>
            <p className="vx-fo__status" role="status">
              {rematch ? 'Rematch' : 'Finding opponent'}
            </p>
            <button type="button" className="vx-quiet ui-tap" onClick={cancel}>
              Cancel
            </button>
          </>
        ) : null
      }
    />
  );
}
