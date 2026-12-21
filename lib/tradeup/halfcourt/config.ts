/** Client mirrors of server defaults (authoritative values come from halfcourt_state). */

export const HALFCOURT_PRIZE_LADDER_USD = [
  25_000_000, // day 1
  35_000_000, // day 2
  45_000_000, // day 3
  55_000_000, // day 4
  65_000_000, // day 5+
] as const;

export const HALFCOURT_SECOND_CHANCE_COINS_DEFAULT = 100;

/** Paid Daily Shot retries after a miss (100 coins each), capped per Pacific day. */
export const HALFCOURT_PAID_RETRIES_MAX = 2;

/** Classic $1B+ bonus miss retry — same price as Daily Shot second chance. */
export const CLASSIC_BONUS_RETRY_COINS_DEFAULT = 100;

export const HALFCOURT_DEFAULT_DIFFICULTY = {
  /** One-way marker travel time (ms). Oscillation round-trip = 2× this. */
  chargeMs: 1100,
  periodMs: 1450,
  /** Half-width → total green zone = 4% of meter. */
  targetHalfWidth: 0.02,
  /** Long holds (60s+) need headroom after arm. */
  sessionTtlSec: 180,
} as const;

export type ClassicBonusDifficulty = 'easy' | 'medium' | 'hard';

export const CLASSIC_BONUS_BASE_CHARGE_MS = HALFCOURT_DEFAULT_DIFFICULTY.chargeMs;

export const CLASSIC_BONUS_DIFFICULTIES: Record<
  ClassicBonusDifficulty,
  { speed: number; prize: number; label: string }
> = {
  easy: { speed: 1, prize: 10_000_000, label: 'Easy' },
  medium: { speed: 3, prize: 25_000_000, label: 'Medium' },
  hard: { speed: 4.5, prize: 50_000_000, label: 'Hard' },
};

/** One-way sweep duration = baseline / speed multiplier. */
export function classicBonusChargeMs(difficulty: ClassicBonusDifficulty): number {
  const speed = CLASSIC_BONUS_DIFFICULTIES[difficulty].speed;
  return Math.max(40, Math.round(CLASSIC_BONUS_BASE_CHARGE_MS / speed));
}

export function classicBonusPrize(difficulty: ClassicBonusDifficulty): number {
  return CLASSIC_BONUS_DIFFICULTIES[difficulty].prize;
}

export function halfCourtPrizeForStreak(streak: number): number {
  if (streak <= 1) return HALFCOURT_PRIZE_LADDER_USD[0];
  if (streak === 2) return HALFCOURT_PRIZE_LADDER_USD[1];
  if (streak === 3) return HALFCOURT_PRIZE_LADDER_USD[2];
  if (streak === 4) return HALFCOURT_PRIZE_LADDER_USD[3];
  return HALFCOURT_PRIZE_LADDER_USD[4];
}
