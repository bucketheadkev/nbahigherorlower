/** Client mirrors of server defaults (authoritative values come from halfcourt_state). */

export const HALFCOURT_PRIZE_LADDER_USD = [
  25_000_000, // day 1
  35_000_000, // day 2
  45_000_000, // day 3
  55_000_000, // day 4
  65_000_000, // day 5+
] as const;

export const HALFCOURT_SECOND_CHANCE_COINS_DEFAULT = 100;

export const HALFCOURT_DEFAULT_DIFFICULTY = {
  /** One-way marker travel time (ms). Oscillation round-trip = 2× this. */
  chargeMs: 1100,
  periodMs: 1450,
  /** Half-width → total green zone = 4% of meter. */
  targetHalfWidth: 0.02,
  /** Long holds (60s+) need headroom after arm. */
  sessionTtlSec: 180,
} as const;

export function halfCourtPrizeForStreak(streak: number): number {
  if (streak <= 1) return HALFCOURT_PRIZE_LADDER_USD[0];
  if (streak === 2) return HALFCOURT_PRIZE_LADDER_USD[1];
  if (streak === 3) return HALFCOURT_PRIZE_LADDER_USD[2];
  if (streak === 4) return HALFCOURT_PRIZE_LADDER_USD[3];
  return HALFCOURT_PRIZE_LADDER_USD[4];
}
