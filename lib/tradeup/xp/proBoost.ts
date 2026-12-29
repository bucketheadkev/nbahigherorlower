import { hasProActive } from '@/lib/purchases/entitlements';
import { XP_PRO_MULTIPLIER } from './config';

/** What a finished Classic run, 1v1, or Trivia run is multiplied by for this player right now. */
export function playedXpMultiplier(): number {
  return hasProActive() ? XP_PRO_MULTIPLIER : 1;
}
