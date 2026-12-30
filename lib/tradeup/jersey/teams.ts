import { getTeamColors, hasMappedTeamColor } from '../teamColors';
import { TEAMS } from '../teams';

/** One jersey: cloth, rib trim, side panel, lettering and its outline. */
export interface Colorway {
  body: string;
  trim: string;
  side: string;
  ink: string;
  edge: string;
}

/** A member who has not made a jersey yet wears the house one. */
export const HOUSE_TEAM = '1B';

const HOUSE: Colorway = { body: '#0a2a6e', trim: '#e55622', side: '#041439', ink: '#ffffff', edge: '#e55622' };

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (hex: string) => {
  const [r, g, b] = channels(hex) as [number, number, number];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
};
const deeper = (hex: string) => `#${channels(hex).map((c) => Math.round(c * 0.34).toString(16).padStart(2, '0')).join('')}`;

/**
 * The game's own team colours: primary for the cloth, alternate for the trim and side panels.
 * A light alternate is also the lettering; a dark one outlines white letters, so every name reads.
 */
export function colorway(team: string): Colorway {
  if (!hasMappedTeamColor(team)) return HOUSE;
  const { primary, accent } = getTeamColors(team);
  const lettered = light(accent);
  return { body: primary, trim: accent, side: accent, ink: lettered ? accent : '#ffffff', edge: lettered ? deeper(primary) : accent };
}
export const JERSEY_TEAMS = TEAMS.map((t) => ({ id: t.id, name: t.fullName }));
