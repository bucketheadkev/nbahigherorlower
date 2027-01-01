/**
 * Central XP / leveling / coin rewards for Classic runs.
 * Tune values here — award logic reads only from this module.
 */

import { BILLION_GOAL } from '../billionDollar';

/** Flat XP for finishing a Classic board (not abandoned mid-run). */
export const XP_COMPLETED_RUN = 50;

/** Extra XP scaled by roster value / $1B, clamped to this max. */
export const XP_PERFORMANCE_BONUS_MAX = 100;

/** Extra XP when the roster clears $1B. */
export const XP_BILLION_BONUS = 100;

/**
 * @deprecated Coins are flat awards now (see COINS_*). Kept so older callers/tests compile.
 * Prefer COINS_COMPLETED_RUN / COINS_BILLION_BONUS / COINS_LEVEL_UP.
 */
export const XP_PER_COIN = 10;

/** Every finished Classic run pays this many coins, win or loss. */
export const COINS_LOSS_RUN = 15;

/** Every finished Classic run pays this many coins, win or loss. */
export const COINS_COMPLETED_RUN = 15;

/** No extra coins for clearing $1B. The run itself already pays COINS_COMPLETED_RUN. */
export const COINS_BILLION_BONUS = 0;

/**
 * @deprecated Level-ups no longer pay a flat amount — see LEVEL_REWARDS in
 * lib/tradeup/progression/config.ts. Kept so older imports compile.
 */
export const COINS_LEVEL_UP = 50;

/** Coin price for each perk activation and each paid Team/Era reroll. */
export const COINS_PERK_COST = 100;
export const COINS_REROLL_COST = 100;

/**
 * Free Team + free Era once each, then up to this many paid/ad rerolls shared
 * across Team and Era. Total max = FREE_REROLLS_PER_RUN + MAX_PAID_REROLLS_PER_RUN.
 */
export const FREE_TEAM_REROLLS_PER_RUN = 1;
export const FREE_ERA_REROLLS_PER_RUN = 1;
export const FREE_REROLLS_PER_RUN = FREE_TEAM_REROLLS_PER_RUN + FREE_ERA_REROLLS_PER_RUN;
export const MAX_PAID_REROLLS_PER_RUN = 4;
export const MAX_REROLLS_PER_RUN = FREE_REROLLS_PER_RUN + MAX_PAID_REROLLS_PER_RUN;

/**
 * One activation of each perk (Double Draft, X-Ray, Player Swap) per player per run.
 * Independent from the reroll budget.
 */
export const MAX_PERK_ACTIVATIONS_PER_RUN = 1;

/**
 * @deprecated Shared boost pool removed — use MAX_REROLLS_PER_RUN / MAX_PAID_REROLLS_PER_RUN
 * and per-perk MAX_PERK_ACTIVATIONS_PER_RUN instead.
 */
export const MAX_BOOSTS_PER_RUN = MAX_REROLLS_PER_RUN;

/** Players start at level 1. */
export const XP_STARTING_LEVEL = 1;

/**
 * XP required to advance from `level` → `level + 1`.
 * Curves gently upward so early levels feel quick and later ones grind.
 */
export function xpToAdvance(level: number): number {
  const safe = Math.max(1, Math.floor(level));
  return Math.round(100 * Math.pow(1.18, safe - 1));
}

/** Performance bonus XP for a finished Classic roster value. */
export function performanceBonusXp(teamValue: number): number {
  if (!Number.isFinite(teamValue) || teamValue <= 0) return 0;
  const ratio = Math.min(1, teamValue / BILLION_GOAL);
  return Math.round(ratio * XP_PERFORMANCE_BONUS_MAX);
}

/** 1B Run Pro earns this many times the XP in Classic, 1v1, and Trivia (the server applies the same). */
export const XP_PRO_MULTIPLIER = 2;

export interface ClassicXpBreakdown {
  completed: number;
  performance: number;
  billion: number;
  /** Extra XP from the Pro multiplier; 0 without it. */
  pro: number;
  total: number;
  coins: number;
}

/** Pure XP + base coin math for one completed Classic run (level-up coins applied in award). */
export function calculateClassicRunRewards(teamValue: number, multiplier = 1): ClassicXpBreakdown {
  const completed = XP_COMPLETED_RUN;
  const performance = performanceBonusXp(teamValue);
  const billion = teamValue >= BILLION_GOAL ? XP_BILLION_BONUS : 0;
  const pro = (completed + performance + billion) * (multiplier - 1);
  const total = completed + performance + billion + pro;
  const coins = COINS_COMPLETED_RUN + (teamValue >= BILLION_GOAL ? COINS_BILLION_BONUS : 0);
  return { completed, performance, billion, pro, total, coins };
}

export interface LevelProgress {
  level: number;
  /** XP already banked toward the next level. */
  xpIntoLevel: number;
  /** XP needed to leave the current level. */
  xpForNext: number;
  /** Lifetime XP. */
  totalXp: number;
  /** 0–1 fill for the current level segment. */
  fill: number;
}

/** Derive level progress from lifetime XP. */
export function progressFromTotalXp(totalXp: number): LevelProgress {
  const safeTotal = Math.max(0, Math.floor(totalXp));
  let level = XP_STARTING_LEVEL;
  let remaining = safeTotal;
  // Hard cap to avoid pathological loops on corrupt data.
  for (let i = 0; i < 10_000; i += 1) {
    const need = xpToAdvance(level);
    if (remaining < need) {
      return {
        level,
        xpIntoLevel: remaining,
        xpForNext: need,
        totalXp: safeTotal,
        fill: need > 0 ? remaining / need : 0,
      };
    }
    remaining -= need;
    level += 1;
  }
  const need = xpToAdvance(level);
  return {
    level,
    xpIntoLevel: remaining,
    xpForNext: need,
    totalXp: safeTotal,
    fill: need > 0 ? Math.min(1, remaining / need) : 1,
  };
}
