'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatCash } from '@/lib/tradeup/bank';
import { hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { useProgression } from '@/hooks/useProgression';
import { isFranchiseTycoonUiEnabled } from '@/lib/tradeup/tycoon/featureFlag';
import { requestProgressionPresent } from '@/lib/tradeup/progression/state';
import { RewardGlyph } from '../progression/RewardGlyph';
import { rewardSummary } from '../progression/rewardCopy';
import { XpGainMeter } from '../xp/XpGainMeter';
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
  /** Franchise Tycoon Classic completion bonus (0 when not earned). */
  franchiseBonus: number;
  /** Bonus Bank money from trivia this run (0 if skipped/missed). */
  triviaBonus: number;
  /** XP meter play-once key (the evaluation screen already played it). */
  xpKey?: string;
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

  // The XP meter hands level-ups over itself; this picks up any other reward still waiting.
  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(() => requestProgressionPresent(), skipped ? 600 : 2800);
    return () => window.clearTimeout(id);
  }, [ready, skipped]);

  const leveled = model.toLevel > model.fromLevel;
  const franchiseBonus = isFranchiseTycoonUiEnabled()
    ? Math.max(0, Math.round(model.franchiseBonus || 0))
    : 0;
  const bankMoney =
    Math.max(0, model.bankRollover) + franchiseBonus + Math.max(0, model.triviaBonus);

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
              <span>Rollover {formatCash(Math.max(0, model.bankRollover))}</span>
              {franchiseBonus > 0 ? (
                <>
                  <span> · </span>
                  <span>Franchise {formatCash(franchiseBonus)}</span>
                </>
              ) : null}
              <span> · </span>
              <span>Shot {formatCash(Math.max(0, model.triviaBonus))}</span>
            </p>
          </div>

          <div className="cr-rewards-screen__xp-block">
            <p className="cr-rewards-screen__label">XP earned</p>
            <XpGainMeter
              gain={{ fromTotalXp: model.fromTotalXp, toTotalXp: model.toTotalXp, gained: model.xpGained }}
              playKey={model.xpKey ?? `rewards:${model.fromTotalXp}:${model.toTotalXp}`}
              active={ready}
              delayMs={0}
              className="cr-rewards-screen__xgm"
            />
            {leveled ? (
              <p className="cr-rewards-screen__levelup" role="status">
                Level {model.fromLevel} → {model.toLevel}
              </p>
            ) : null}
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
