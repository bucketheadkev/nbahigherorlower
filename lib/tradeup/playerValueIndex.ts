/**
 * Searchable Classic cards and the same current price the run uses.
 * Built from the decade rosters and the authoritative resolver.
 */

import { resolveAuthoritativePlayerValue } from './billionDollar';
import {
  DECADE_ERAS,
  decadePlayerToTradePlayer,
  getDecadeRoster,
  type DecadeEra,
} from './decadeRosters';
import { TEAMS } from './teams';
import { getPlayerTier, type PlayerTier } from './tiers';

export type PlayerValueCard = {
  id: string;
  name: string;
  teamId: string;
  teamName: string;
  era: DecadeEra;
  position: string;
  value: number;
  tier: PlayerTier;
  search: string;
};

const ERA_ORDER = new Map(DECADE_ERAS.map((era, i) => [era, i]));

let cache: PlayerValueCard[] | null = null;

export function foldPlayerSearch(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Every team-and-era appearance, priced the way Classic prices it now. */
export function getPlayerValueCards(): PlayerValueCard[] {
  if (cache) return cache;
  const seen = new Set<string>();
  const cards: PlayerValueCard[] = [];
  for (const era of DECADE_ERAS) {
    for (const team of TEAMS) {
      for (const raw of getDecadeRoster(team.id, era)) {
        const player = decadePlayerToTradePlayer(raw, team.id, era);
        if (seen.has(player.id)) continue;
        seen.add(player.id);
        cards.push({
          id: player.id,
          name: player.name,
          teamId: team.id,
          teamName: team.fullName,
          era,
          position: player.primaryPosition,
          value: resolveAuthoritativePlayerValue(player),
          tier: getPlayerTier(player),
          search: foldPlayerSearch(`${player.name} ${team.fullName} ${team.name} ${team.id} ${era}`),
        });
      }
    }
  }
  cards.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      (ERA_ORDER.get(a.era) ?? 0) - (ERA_ORDER.get(b.era) ?? 0) ||
      a.teamName.localeCompare(b.teamName),
  );
  cache = cards;
  return cards;
}

export function searchPlayerValues(query: string, era: DecadeEra | 'all'): PlayerValueCard[] {
  const q = foldPlayerSearch(query);
  if (q.length < 2) return [];
  const parts = q.split(' ').filter(Boolean);
  return getPlayerValueCards().filter((card) => {
    if (era !== 'all' && card.era !== era) return false;
    return parts.every((part) => card.search.includes(part));
  });
}
