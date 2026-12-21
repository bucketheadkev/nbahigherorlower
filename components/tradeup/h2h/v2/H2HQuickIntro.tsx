'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { playH2HVersusSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import type { H2HQuickOpponent } from '@/lib/multiplayer/h2hQuickAi';

type Phase = 'prep' | 'vs' | 'count' | 'go';

interface H2HQuickIntroProps {
  myName: string;
  myLevel: number;
  opponent: H2HQuickOpponent;
  onDone: () => void;
}

const PREP_MS = 1600;
const VS_MS = 1400;
const COUNT_STEP_MS = 520;

/**
 * Brief Quick Match introduction — AI prep → VS slam → 3-2-1-GO.
 * Not a fake online search.
 */
export function H2HQuickIntro({ myName, myLevel, opponent, onDone }: H2HQuickIntroProps) {
  const reduce = getPrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>(reduce ? 'go' : 'prep');
  const [count, setCount] = useState(3);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (reduce) {
      const t = window.setTimeout(() => doneRef.current(), 400);
      return () => window.clearTimeout(t);
    }
    const timers: number[] = [];
    timers.push(window.setTimeout(() => setPhase('vs'), PREP_MS));
    timers.push(
      window.setTimeout(() => {
        playH2HVersusSound();
        hapticSlam();
      }, PREP_MS + 280),
    );
    timers.push(
      window.setTimeout(() => {
        setPhase('count');
        setCount(3);
        hapticMedium();
      }, PREP_MS + VS_MS),
    );
    for (let i = 1; i <= 3; i += 1) {
      timers.push(
        window.setTimeout(
          () => {
            const n = 3 - i;
            if (n >= 1) {
              setCount(n);
              hapticLight();
            } else {
              setPhase('go');
              playUiConfirmSound();
              hapticSlam();
            }
          },
          PREP_MS + VS_MS + COUNT_STEP_MS * i,
        ),
      );
    }
    timers.push(
      window.setTimeout(
        () => doneRef.current(),
        PREP_MS + VS_MS + COUNT_STEP_MS * 4 + 280,
      ),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [reduce]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`h2h-qintro is-${phase}`}
      role="dialog"
      aria-label="Match introduction"
      onClick={() => doneRef.current()}
    >
      <span className="h2h-qintro__plate" aria-hidden />

      {phase === 'prep' ? (
        <div className="h2h-qintro__prep">
          <p className="h2h-qintro__kicker">PREPARING OPPONENT</p>
          <div className="h2h-qintro__pulse" aria-hidden />
          <strong className="h2h-qintro__ai-name">{opponent.name}</strong>
          <span className="h2h-qintro__badge">
            AI · LV {opponent.level}
          </span>
        </div>
      ) : null}

      {phase === 'vs' || phase === 'count' || phase === 'go' ? (
        <div className="h2h-qintro__vs">
          <div className="h2h-qintro__side is-me">
            <em>YOU</em>
            <strong>{myName}</strong>
            <span>LV {myLevel}</span>
          </div>
          <span className="h2h-qintro__vs-mark" aria-hidden>
            VS
          </span>
          <div className="h2h-qintro__side is-opp">
            <em>
              <i className="h2h-ai-badge">AI</i>
            </em>
            <strong>{opponent.name}</strong>
            <span>LV {opponent.level}</span>
          </div>
        </div>
      ) : null}

      {phase === 'count' ? (
        <p className="h2h-qintro__count" aria-live="assertive">
          {count}
        </p>
      ) : null}
      {phase === 'go' ? (
        <p className="h2h-qintro__go" aria-live="assertive">
          GO!
        </p>
      ) : null}
    </div>,
    document.body,
  );
}
