'use client';

import { useEffect, useRef, useState } from 'react';
import { playH2HVersusSound, playTriviaCountdownSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSlam } from '@/lib/tradeup/haptics';
import { CHALLENGER_BALL, rivalBall } from '@/lib/multiplayer/h2hRivals';
import { GO_MS, H2HFaceOff, VS_IMPACT_MS, type FaceOffPhase } from './H2HFaceOff';

/** The server pads the opening turn to cover this. A longer intro would eat the player's clock. */
export const VERSUS_INTRO_MS = 3400;
const COUNT_STEP_MS = 440;
const COUNT_AT = VERSUS_INTRO_MS - GO_MS - COUNT_STEP_MS * 3;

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

/** Private match open: the same face-off as public 1v1, over the court. Tap to skip. */
export function H2HVersusIntro({ myName, opponentName, opponentIsAI, entryFee, reduceMotion, onDone }: H2HVersusIntroProps) {
  const [phase, setPhase] = useState<FaceOffPhase>('found');
  const [count, setCount] = useState(3);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const tick = () => {
      playTriviaCountdownSound();
      hapticLight();
    };
    const steps: Array<[number, () => void]> = [
      [
        reduceMotion ? 0 : VS_IMPACT_MS,
        () => {
          playH2HVersusSound();
          hapticSlam();
        },
      ],
      [
        COUNT_AT,
        () => {
          setPhase('count');
          tick();
        },
      ],
      [
        COUNT_AT + COUNT_STEP_MS,
        () => {
          setCount(2);
          tick();
        },
      ],
      [
        COUNT_AT + COUNT_STEP_MS * 2,
        () => {
          setCount(1);
          tick();
        },
      ],
      [
        VERSUS_INTRO_MS - GO_MS,
        () => {
          setPhase('go');
          playUiConfirmSound();
        },
      ],
      [VERSUS_INTRO_MS, () => doneRef.current()],
    ];
    const timers = steps.map(([ms, fn]) => window.setTimeout(fn, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [reduceMotion]);

  return (
    <H2HFaceOff
      phase={phase}
      me={{ name: myName }}
      opponent={{
        name: opponentName,
        cpu: opponentIsAI,
        ball: opponentIsAI ? rivalBall(opponentName) : CHALLENGER_BALL,
      }}
      count={count}
      pot={entryFee > 0 ? entryFee * 2 : 0}
      label={`${myName} versus ${opponentName}`}
      onTap={() => doneRef.current()}
    />
  );
}
