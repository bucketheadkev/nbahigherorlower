/**
 * Award Classic-run XP once per runRef. Safe to call from recordClassicRun.
 * Credits XP immediately. Coins: guests local; permanent accounts server-only.
 */

import { calculateClassicRunRewards, COINS_LEVEL_UP, XP_COMPLETED_RUN } from './config';
import {
  applyXpAward,
  getActiveXpOwner,
  hasAwardedXpRun,
  saveXpProfile,
  type PendingXpReveal,
  type XpProfile,
} from './storage';

/** Loser XP matches a completed Classic run flat award; winner gets 3×. Ties get the loser amount. */
export function h2hMatchXpForOutcome(outcome: 'win' | 'loss' | 'tie'): number {
  if (outcome === 'win') return XP_COMPLETED_RUN * 3;
  return XP_COMPLETED_RUN;
}

export interface H2HXpAwardResult {
  awarded: boolean;
  reason?: 'duplicate' | 'invalid' | 'empty';
  xp: number;
  profile?: XpProfile;
  fromLevel?: number;
  toLevel?: number;
}

/**
 * Credit 1V1 match XP once per matchRef. No coins — private matches are free.
 * Idempotent on `matchRef` (include room + match_seq so rematches pay again).
 */
export function awardH2HMatchXp(
  matchRef: string,
  outcome: 'win' | 'loss' | 'tie',
): H2HXpAwardResult {
  const ref = typeof matchRef === 'string' ? matchRef.trim() : '';
  if (!ref) return { awarded: false, reason: 'invalid', xp: 0 };
  if (hasAwardedXpRun(ref)) return { awarded: false, reason: 'duplicate', xp: h2hMatchXpForOutcome(outcome) };

  const xp = h2hMatchXpForOutcome(outcome);
  if (xp <= 0) return { awarded: false, reason: 'empty', xp: 0 };

  const applied = applyXpAward({ runRef: ref, xp, coins: 0 });
  if (!applied) return { awarded: false, reason: 'duplicate', xp };

  return {
    awarded: true,
    xp,
    profile: applied.profile,
    fromLevel: applied.fromLevel,
    toLevel: applied.toLevel,
  };
}

export interface ClassicXpAwardResult {
  awarded: boolean;
  reason?: 'duplicate' | 'invalid' | 'empty';
  breakdown?: ReturnType<typeof calculateClassicRunRewards>;
  profile?: XpProfile;
  fromLevel?: number;
  toLevel?: number;
  fromTotalXp?: number;
  toTotalXp?: number;
  /** Coins to present on Run Rewards (includes level-up coins); credit path may differ for permanent. */
  displayCoins?: number;
  pending?: PendingXpReveal | null;
}

/**
 * Credit XP (+ guest coins) for a finished Classic run.
 * Idempotent on `runRef` (same key as rollover / earnings).
 */
export function awardClassicRunXp(runRef: string, teamValue: number): ClassicXpAwardResult {
  const ref = typeof runRef === 'string' ? runRef.trim() : '';
  if (!ref) return { awarded: false, reason: 'invalid' };
  if (!Number.isFinite(teamValue) || teamValue < 0) return { awarded: false, reason: 'invalid' };
  if (hasAwardedXpRun(ref)) return { awarded: false, reason: 'duplicate' };

  const breakdown = calculateClassicRunRewards(teamValue);
  if (breakdown.total <= 0) return { awarded: false, reason: 'empty', breakdown };

  const permanent = getActiveXpOwner() !== 'guest';

  const applied = applyXpAward({
    runRef: ref,
    xp: breakdown.total,
    // Permanent coin mint is server-side; applyXpAward also zeros coins for permanent.
    coins: permanent ? 0 : breakdown.coins,
  });
  if (!applied) return { awarded: false, reason: 'duplicate', breakdown };

  const levelsGained = Math.max(0, applied.toLevel - applied.fromLevel);
  const levelCoins = permanent ? 0 : levelsGained * COINS_LEVEL_UP;
  let profile = applied.profile;
  if (levelCoins > 0) {
    profile = saveXpProfile({
      ...applied.profile,
      coins: applied.profile.coins + levelCoins,
    });
  }

  const displayCoins = breakdown.coins + levelsGained * COINS_LEVEL_UP;
  const coinsFromRun = permanent ? 0 : displayCoins;
  if (permanent && breakdown.coins > 0) {
    void import('./cloudCoins')
      .then((mod) => mod.awardClassicRunCoins(ref))
      .catch(() => {
        /* offline — server remains SST when connectivity returns */
      });
  }

  return {
    awarded: true,
    breakdown: { ...breakdown, coins: coinsFromRun },
    profile,
    fromLevel: applied.fromLevel,
    toLevel: applied.toLevel,
    fromTotalXp: applied.fromTotalXp,
    toTotalXp: applied.toTotalXp,
    displayCoins,
    pending: null,
  };
}
