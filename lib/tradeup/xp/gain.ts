import { XP_COMPLETED_RUN } from './config';
import { getXpProfile } from './storage';
import { h2hMatchXpForOutcome, type H2HXpAwardResult } from './award';

/** What an evaluation screen's XP meter animates (presentation only — XP is already credited). */
export interface XpGain {
  fromTotalXp: number;
  toTotalXp: number;
  /** XP this result earned (shown even when the award was already credited earlier). */
  gained: number;
  /** e.g. { label: 'Win', factor: 3 } for a 1V1 win. */
  multiplier?: { label: string; factor: number } | null;
}

/** Meter input for a 1V1 finish. Already-credited matches show settled (no second fill). */
export function h2hXpGain(result: H2HXpAwardResult, outcome: 'win' | 'loss' | 'tie'): XpGain | null {
  if (result.xp <= 0) return null;
  // A win is 2x and Pro doubles whatever the match paid, so a member's win reads x4.
  const factor = Math.round(result.xp / XP_COMPLETED_RUN);
  const pro = result.xp > h2hMatchXpForOutcome(outcome);
  const label = outcome === 'win' ? (pro ? 'Pro win' : 'Win') : 'Pro';
  const multiplier = factor > 1 ? { label, factor } : null;
  if (result.awarded && result.fromTotalXp != null && result.toTotalXp != null) {
    return { fromTotalXp: result.fromTotalXp, toTotalXp: result.toTotalXp, gained: result.xp, multiplier };
  }
  const now = getXpProfile().totalXp;
  return { fromTotalXp: now, toTotalXp: now, gained: result.xp, multiplier };
}
