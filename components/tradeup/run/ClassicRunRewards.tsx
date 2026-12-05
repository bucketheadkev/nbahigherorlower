'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatCash } from '@/lib/tradeup/bank';
import { hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { progressFromTotalXp } from '@/lib/tradeup/xp/config';
import { useProgression } from '@/hooks/useProgression';
import { PROGRESSION_PRESENT_EVENT } from '@/lib/tradeup/progression/state';
import { RewardGlyph } from '../progression/RewardGlyph';
import { rewardSummary } from '../progression/rewardCopy';
import { XpProgressBar } from '../xp/XpProgressBar';
import { RunCoinIcon } from '../xp/RunCoinIcon';

export type ClassicRunRewardsModel = {
  coins: number;
  xpGained: number;
  fromTotalXp: number;
  toTotalXp: number;
  fromLevel: number;
  toLevel: number;
  /** Rollover from the Classic finish (above $1B). */
  bankRollover: number;
  /** Bonus Bank money from trivia this run (0 if skipped/missed). */
  triviaBonus: number;
};

type Props = {
  model: ClassicRunRewardsModel;
  reduceMotion?: boolean;
  onBuildAnother: () => void;
};

/**
 * Full-screen Classic Run Rewards — final post-run step (after trivia when unlocked).
 * XP/coins/bank are already credited; this only presents them.
 */
export function ClassicRunRewards({
  model,
  reduceMotion: reduceMotionProp,
  onBuildAnother,
}: Props) {
  const reduceMotion = reduceMotionProp ?? getPrefersReducedMotion();
  const [skipped, setSkipped] = useState(reduceMotion);
  const [ready, setReady] = useState(reduceMotion);
  const progression = useProgression();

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

  // After the XP fill lands, hand the level-up / reward claims to the progression host.
  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(
      () => window.dispatchEvent(new Event(PROGRESSION_PRESENT_EVENT)),
      skipped ? 350 : 1500,
    );
    return () => window.clearTimeout(id);
  }, [ready, skipped]);

  const endProgress = useMemo(() => progressFromTotalXp(model.toTotalXp), [model.toTotalXp]);
  const leveled = model.toLevel > model.fromLevel;
  const xpRemaining = Math.max(0, endProgress.xpForNext - endProgress.xpIntoLevel);
  const bankMoney = Math.max(0, model.bankRollover) + Math.max(0, model.triviaBonus);

  const skip = useCallback(() => {
    if (skipped) return;
    setSkipped(true);
    setReady(true);
    hapticTap();
  }, [skipped]);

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

          <div className="cr-rewards-screen__bank">
            <p className="cr-rewards-screen__label">Bank money</p>
            <p className="cr-rewards-screen__value cr-rewards-screen__value--bank">
              {bankMoney > 0 ? `+${formatCash(bankMoney)}` : `+${formatCash(0)}`}
            </p>
            <p className="cr-rewards-screen__bank-breakdown">
              {model.bankRollover > 0 ? (
                <span>Rollover {formatCash(model.bankRollover)}</span>
              ) : (
                <span>Rollover {formatCash(0)}</span>
              )}
              <span> · </span>
              {model.triviaBonus > 0 ? (
                <span>Trivia {formatCash(model.triviaBonus)}</span>
              ) : (
                <span>Trivia {formatCash(0)}</span>
              )}
            </p>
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
            {progression.nextLevelReward ? (
              <p className="cr-next-reward">
                <RewardGlyph def={progression.nextLevelReward} size={22} />
                <span className="cr-next-reward__text">
                  <span className="cr-next-reward__kicker">Next reward · LV {progression.nextLevelReward.index}</span>
                  <span className="cr-next-reward__what">{rewardSummary(progression.nextLevelReward)}</span>
                </span>
              </p>
            ) : null}
          </div>

          {model.coins > 0 ? (
            <div className="cr-rewards-screen__coins">
              <RunCoinIcon size={48} glint={!reduceMotion && !skipped} />
              <div>
                <p className="cr-rewards-screen__label">Coins earned</p>
                <p className="cr-rewards-screen__value">+{model.coins.toLocaleString('en-US')}</p>
              </div>
            </div>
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
              onClick={() => {
                hapticTap();
                onBuildAnother();
              }}
            >
              BUILD ANOTHER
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
