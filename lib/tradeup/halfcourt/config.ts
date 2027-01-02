/** Client mirrors of server defaults (authoritative values come from halfcourt_state). */

/** First five days. Each further consecutive day adds another $1M. */
export const HALFCOURT_PRIZE_LADDER_USD = [
  1_000_000, // day 1
  2_000_000, // day 2
  3_000_000, // day 3
  4_000_000, // day 4
  5_000_000, // day 5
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
  easy: { speed: 1, prize: 1_000_000, label: 'Easy' },
  medium: { speed: 3, prize: 5_000_000, label: 'Medium' },
  hard: { speed: 4.5, prize: 10_000_000, label: 'Hard' },
};

/** One-way sweep duration = baseline / speed multiplier. */
export function classicBonusChargeMs(difficulty: ClassicBonusDifficulty): number {
  const speed = CLASSIC_BONUS_DIFFICULTIES[difficulty].speed;
  return Math.max(40, Math.round(CLASSIC_BONUS_BASE_CHARGE_MS / speed));
}

export function classicBonusPrize(difficulty: ClassicBonusDifficulty): number {
  return CLASSIC_BONUS_DIFFICULTIES[difficulty].prize;
}

/** Highest Classic bonus-shot Bank payout (Hard). */
export function classicBonusMaxPrize(): number {
  return CLASSIC_BONUS_DIFFICULTIES.hard.prize;
}

export function halfCourtPrizeForStreak(streak: number): number {
  return Math.max(1, Math.floor(streak || 1)) * 1_000_000;
}
