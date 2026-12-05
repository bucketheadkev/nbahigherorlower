'use client';

import { motion } from 'framer-motion';
import type { LevelProgress } from '@/lib/tradeup/xp';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import type { RewardDef } from '@/lib/tradeup/progression/config';
import { RewardGlyph } from '../progression/RewardGlyph';

interface HomeProfileXpProps {
  progress: LevelProgress;
  /** Upcoming level reward, shown as a chip after the bar. */
  nextReward?: RewardDef | null;
  /** Rewards reached but not claimed — the chip turns into CLAIM. */
  ready?: number;
}

/** Compact LV + orange fill under the home username, with the next reward on deck. */
export function HomeProfileXp({ progress, nextReward = null, ready = 0 }: HomeProfileXpProps) {
  const reduce = getPrefersReducedMotion();
  const fill = Math.max(0.04, Math.min(1, progress.fill));

  return (
    <div className="rh4-pxp">
      <span
        className="rh4-pxp__lvl"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={progress.xpForNext}
        aria-valuenow={progress.xpIntoLevel}
        aria-label={`Level ${progress.level}`}
      >
        LV. {progress.level}
      </span>
      <span className="rh4-pxp__track" aria-hidden>
        <motion.span
          className="rh4-pxp__fill"
          initial={false}
          animate={{ scaleX: fill }}
          transition={reduce ? { duration: 0 } : { duration: 0.7, ease: [0.22, 0.9, 0.28, 1] }}
          style={{ transformOrigin: 'left center' }}
        />
      </span>
      {ready > 0 ? (
        <span className="rh4-pxp__next is-ready">Claim</span>
      ) : nextReward ? (
        <span className="rh4-pxp__next" aria-label={`Next reward at level ${nextReward.index}`}>
          <RewardGlyph def={nextReward} size={13} />
          <span>LV {nextReward.index}</span>
        </span>
      ) : null}
    </div>
  );
}
