/**
 * Franchise Level (1–50) — a visual progression label derived only from confirmed
 * purchased upgrades (0–100). It is not account XP and has no economic effect.
 *
 * Architectural evolutions land exactly on the server arena-stage thresholds
 * (`tycoon_arena_level`): 0/5/10/20/30/40/50/65/80/100 upgrades.
 */

import { TYCOON_TOTAL_UPGRADES } from '@/lib/tradeup/tycoon/config';

export const FRANCHISE_MAX_LEVEL = 50;

/** Minimum total upgrades for each Franchise Level. Index 0 = Level 1. */
export const FRANCHISE_LEVEL_MIN_UPGRADES: readonly number[] = [
  0, 1, 2, 3, 5, // 1–5   Neighborhood Gym → Community Center at 5
  6, 7, 8, 9, 10, // 6–10  High School Arena at 10
  12, 14, 16, 18, 20, // 11–15 College Fieldhouse at 15
  22, 24, 26, 28, 30, // 16–20 Division I Arena at 20
  32, 34, 36, 38, 40, // 21–25 Minor League Arena at 25
  42, 44, 46, 48, 50, // 26–30 Professional Arena at 30
  53, 56, 59, 62, 65, // 31–35 Luxury Arena at 35
  68, 71, 74, 77, 80, // 36–40 Championship Arena at 40
  82, 84, 86, 88, 90, // 41–45
  92, 94, 96, 98, 100, // 46–50 Billionaire's Arena at 50
];

export interface FranchiseLevelProgress {
  level: number;
  upgrades: number;
  /** Upgrades required for the current level. */
  levelFloor: number;
  /** Upgrades required for the next level, or null at Level 50. */
  nextAt: number | null;
  /** 0–1 fill toward the next level. */
  progress: number;
  maxed: boolean;
}

export function franchiseLevelForUpgrades(upgrades: number): number {
  const n = Math.max(0, Math.min(TYCOON_TOTAL_UPGRADES, Math.floor(Number(upgrades) || 0)));
  let level = 1;
  for (let i = 0; i < FRANCHISE_LEVEL_MIN_UPGRADES.length; i += 1) {
    if (n >= FRANCHISE_LEVEL_MIN_UPGRADES[i]!) level = i + 1;
  }
  return level;
}

export function franchiseLevelProgress(upgrades: number): FranchiseLevelProgress {
  const n = Math.max(0, Math.min(TYCOON_TOTAL_UPGRADES, Math.floor(Number(upgrades) || 0)));
  const level = franchiseLevelForUpgrades(n);
  const floor = FRANCHISE_LEVEL_MIN_UPGRADES[level - 1]!;
  if (level >= FRANCHISE_MAX_LEVEL) {
    return { level, upgrades: n, levelFloor: floor, nextAt: null, progress: 1, maxed: true };
  }
  const nextAt = FRANCHISE_LEVEL_MIN_UPGRADES[level]!;
  const span = nextAt - floor;
  return {
    level,
    upgrades: n,
    levelFloor: floor,
    nextAt,
    progress: span > 0 ? Math.min(1, (n - floor) / span) : 1,
    maxed: false,
  };
}
