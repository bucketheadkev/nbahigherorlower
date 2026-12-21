/**
 * Community Voting card pool — built live from the Classic decade rosters and
 * the authoritative pricing engine, so manual value edits re-tier automatically.
 * Voting tiers are display buckets only; they never feed back into pricing.
 */

import { resolveAuthoritativePlayerValue } from '../billionDollar';
import {
  DECADE_ERAS,
  decadePlayerToTradePlayer,
  getDecadeRoster,
  type DecadeEra,
} from '../decadeRosters';
import { TEAMS } from '../teams';

export type VotingTier = 'GOAT' | 'S' | 'A';

export const VOTING_TIER_ORDER: VotingTier[] = ['GOAT', 'S', 'A'];

export const VOTING_TIER_RANGES: Record<VotingTier, { min: number; max: number }> = {
  A: { min: 112_000_000, max: 160_000_000 },
  S: { min: 161_000_000, max: 199_000_000 },
  /** Published GOAT ceiling stays $225M (values above $210M are not cut). */
  GOAT: { min: 200_000_000, max: 225_000_000 },
}

export const VOTING_MIN_VALUE = VOTING_TIER_RANGES.A.min;

/** Contiguous buckets: anything in a $1M gap rounds into the tier below it. */
export function votingTierForValue(dollars: number): VotingTier | null {
  if (!Number.isFinite(dollars) || dollars < VOTING_MIN_VALUE) return null;
  if (dollars >= VOTING_TIER_RANGES.GOAT.min) return 'GOAT';
  if (dollars >= VOTING_TIER_RANGES.S.min) return 'S';
  return 'A';
}

export interface VotingCard {
  id: string;
  name: string;
  teamId: string;
  teamName: string;
  /** Nickname only ("Lakers") for compact rows. */
  teamShort: string;
  era: DecadeEra;
  position: string;
  value: number;
  tier: VotingTier;
  /** Lower-cased name + team for search. */
  search: string;
}

let cache: VotingCard[] | null = null;
const eraCache = new Map<DecadeEra, VotingCard[]>();

export function getVotingCards(): VotingCard[] {
  if (cache) return cache;
  const seen = new Set<string>();
  const cards: VotingCard[] = [];
  for (const era of DECADE_ERAS) {
    for (const team of TEAMS) {
      for (const raw of getDecadeRoster(team.id, era)) {
        const player = decadePlayerToTradePlayer(raw, team.id, era);
        if (seen.has(player.id)) continue;
        seen.add(player.id);
        const value = resolveAuthoritativePlayerValue(player);
        const tier = votingTierForValue(value);
        if (!tier) continue;
        cards.push({
          id: player.id,
          name: player.name,
          teamId: team.id,
          teamName: team.fullName,
          teamShort: team.name,
          era,
          position: player.primaryPosition,
          value,
          tier,
          search: `${player.name} ${team.fullName} ${team.id}`.toLowerCase(),
        });
      }
    }
  }
  cards.sort(
    (a, b) =>
      VOTING_TIER_ORDER.indexOf(a.tier) - VOTING_TIER_ORDER.indexOf(b.tier) ||
      b.value - a.value ||
      a.name.localeCompare(b.name) ||
      a.era.localeCompare(b.era) ||
      a.teamId.localeCompare(b.teamId),
  );
  cache = cards;
  return cards;
}

/** Cards for one decade board (daily Community Vote rotation). */
export function getVotingCardsForEra(era: DecadeEra): VotingCard[] {
  const hit = eraCache.get(era);
  if (hit) return hit;
  const cards = getVotingCards().filter((c) => c.era === era);
  eraCache.set(era, cards);
  return cards;
}
