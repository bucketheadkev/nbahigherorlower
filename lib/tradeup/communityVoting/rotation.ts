/**
 * Community Vote decade rotation — one decade per UTC day, Monday → Sunday,
 * looping 1960s → 2020s every week. Matches Postgres date_trunc('week', … UTC).
 */

import { DECADE_ERAS, type DecadeEra } from '../decadeRosters';

export const COMMUNITY_VOTE_DAY_MS = 86_400_000;

/** Fixed order: Mon=1960s … Sun=2020s. */
export const COMMUNITY_VOTE_ERA_ORDER: readonly DecadeEra[] = DECADE_ERAS;

export interface CommunityVoteRotation {
  weekStartMs: number;
  dayIndex: number;
  era: DecadeEra;
  nextEra: DecadeEra;
  /** Instant the active decade flips (UTC midnight of the next day). */
  eraResetsAtMs: number;
  /** Instant the weekly cycle restarts (next Monday 00:00 UTC). */
  weekResetsAtMs: number;
}

/** Monday 00:00 UTC for the ISO week containing `atMs`. */
export function communityVoteWeekStartMs(atMs: number = Date.now()): number {
  const d = new Date(atMs);
  const day = d.getUTCDay(); // Sun=0 … Sat=6
  const daysFromMonday = (day + 6) % 7; // Mon=0 … Sun=6
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysFromMonday);
}

export function communityVoteDayIndex(atMs: number = Date.now()): number {
  const weekStart = communityVoteWeekStartMs(atMs);
  const idx = Math.floor((atMs - weekStart) / COMMUNITY_VOTE_DAY_MS);
  return Math.max(0, Math.min(6, idx));
}

export function communityVoteActiveEra(atMs: number = Date.now()): DecadeEra {
  return COMMUNITY_VOTE_ERA_ORDER[communityVoteDayIndex(atMs)]!;
}

export function getCommunityVoteRotation(atMs: number = Date.now()): CommunityVoteRotation {
  const weekStartMs = communityVoteWeekStartMs(atMs);
  const dayIndex = communityVoteDayIndex(atMs);
  const era = COMMUNITY_VOTE_ERA_ORDER[dayIndex]!;
  const nextEra = COMMUNITY_VOTE_ERA_ORDER[(dayIndex + 1) % 7]!;
  const eraResetsAtMs = weekStartMs + (dayIndex + 1) * COMMUNITY_VOTE_DAY_MS;
  const weekResetsAtMs = weekStartMs + 7 * COMMUNITY_VOTE_DAY_MS;
  return { weekStartMs, dayIndex, era, nextEra, eraResetsAtMs, weekResetsAtMs };
}

/** hist_1960s_LAL_… → 1960s */
export function eraFromCommunityPlayerId(playerId: string): DecadeEra | null {
  const part = String(playerId).split('_')[1];
  return (COMMUNITY_VOTE_ERA_ORDER as readonly string[]).includes(part ?? '')
    ? (part as DecadeEra)
    : null;
}
