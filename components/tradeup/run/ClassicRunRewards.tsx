'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatCash } from '@/lib/tradeup/bank';
import { hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { progressFromTotalXp } from '@/lib/tradeup/xp/config';
import { XpProgressBar } from '../xp/XpProgressBar';
import { RunCoinIcon } from '../xp/RunCoinIcon';

export type ClassicRunRewardsModel = {
  coins: number;
  xpGained: number;
  fromTotalXp: number;
  toTotalXp: number;
  fromLevel: number;
  toLevel: number;
  bankRollover: number;
};

type Props = {
  model: ClassicRunRewardsModel;
  /** True when next step is bonus trivia (strictly above $1B + eligible). */
  continueToTrivia: boolean;
  /** Waiting on verified submit before trivia can open. */
  triviaWaiting?: boolean;
  reduceMotion?: boolean;
  onContinue: () => void;
  onBuildAnother: () => void;
};

/**
 * Full-screen Classic Run Rewards — same shell geometry as evaluation (.cr).
 * XP/coins are already credited once before this mounts; this only presents them.
 */
export function ClassicRunRewards({
  model,
  continueToTrivia,
  triviaWaiting = false,
  reduceMotion: reduceMotionProp,
  onContinue,
  onBuildAnother,
}: Props) {
  const reduceMotion = reduceMotionProp ?? getPrefersReducedMotion();
  const [skipped, setSkipped] = useState(reduceMotion);
  const [ready, setReady] = useState(reduceMotion);

  useEffect(() => holdInterruptions(), []);

  useEffect(() => {
    if (reduceMotion) {
      setSkipped(true);
      setReady(true);
      return;
    }
    const arm = window.setTimeout(() => setReady(true), 80);
    return () => window.clearTimeout(arm);
  }, [reduceMotion]);

  useEffect(() => {
    if (!ready || skipped) return;
    if (model.toLevel > model.fromLevel) {
      hapticSuccess();
    }
  }, [ready, skipped, model.fromLevel, model.toLevel]);

  const endProgress = useMemo(() => progressFromTotalXp(model.toTotalXp), [model.toTotalXp]);
  const leveled = model.toLevel > model.fromLevel;
  const xpRemaining = Math.max(0, endProgress.xpForNext - endProgress.xpIntoLevel);

  const skip = useCallback(() => {
    if (skipped) return;
    setSkipped(true);
    setReady(true);
    hapticTap();
  }, [skipped]);

  const primary = () => {
    hapticTap();
    if (continueToTrivia) onContinue();
    else onBuildAnother();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`cr cr-rewards-screen is-done is-run-rewards${skipped || reduceMotion ? ' is-skipped' : ''}${ready ? ' is-live' : ''}`}
      aria-label="Run rewards"
    >
      <div className="cr__world">
        <div className="cr__bg" aria-hidden />
        <div className="cr__stage cr-rewards-screen__stage">
          <p className="cr__title">1B RUN</p>
          <p className="cr-rewards-screen__heading">Run Rewards</p>

          <div className="cr-rewards-screen__coins">
            <RunCoinIcon size={56} glint={!reduceMotion && !skipped} />
            <div>
              <p className="cr-rewards-screen__label">Coins earned</p>
              <p className="cr-rewards-screen__value">+{model.coins.toLocaleString('en-US')}</p>
            </div>
          </div>

          <div className="cr-rewards-screen__xp-block">
            <p className="cr-rewards-screen__label">XP earned</p>
            <p className="cr-rewards-screen__value">+{model.xpGained.toLocaleString('en-US')} XP</p>
            <XpProgressBar
              progress={endProgress}
              levelLabel="LVL"
              gainedXp={model.xpGained}
              animateFromTotalXp={skipped ? model.toTotalXp : model.fromTotalXp}
              animateToTotalXp={model.toTotalXp}
              className="cr-rewards-screen__meter"
            />
            <p className="cr-rewards-screen__remaining">
              {xpRemaining.toLocaleString('en-US')} XP to level {endProgress.level + 1}
            </p>
            {leveled ? (
              <p className="cr-rewards-screen__levelup" role="status">
                Level up! LVL {model.fromLevel} → LVL {model.toLevel}
              </p>
            ) : (
              <p className="cr-rewards-screen__level">Level {endProgress.level}</p>
            )}
          </div>

          {model.bankRollover > 0 ? (
            <p className="cr-rewards-screen__rollover">
              Bank rollover <strong>+{formatCash(model.bankRollover)}</strong>
            </p>
          ) : null}

          <div className="cr-rewards-screen__actions">
            {!skipped && !reduceMotion ? (
              <button type="button" className="cr-rewards-screen__skip" onClick={skip}>
                Skip animation
              </button>
            ) : null}
            <button
              type="button"
              className="cr-rewards__begin"
              disabled={continueToTrivia && triviaWaiting}
              onClick={primary}
            >
              {continueToTrivia
                ? triviaWaiting
                  ? 'SAVING RUN…'
                  : 'CONTINUE'
                : 'BUILD ANOTHER'}
            </button>
          </div>
        </div>
      </div>
      <div className="cr__fx" aria-hidden>
        <span className="cr__bloom" />
        <span className="cr__spot" />
        <span className="cr__dark" />
      </div>
    </div>,
    document.body,
  );
}
