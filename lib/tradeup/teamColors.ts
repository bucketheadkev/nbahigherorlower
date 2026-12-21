export type TeamColorPair = { primary: string; accent: string };

/** Official / era-accurate franchise primaries (modern 30 + historical aliases). */
export const TEAM_COLORS: Record<string, TeamColorPair> = {
  ATL: { primary: '#E03A3E', accent: '#C1D32F' },
  BOS: { primary: '#007A33', accent: '#BA9653' },
  // Charcoal (not pure black) so Nets cards / jerseys still read on navy UI.
  BKN: { primary: '#1D1D1D', accent: '#FFFFFF' },
  CHA: { primary: '#1D1160', accent: '#00788C' },
  CHI: { primary: '#CE1141', accent: '#000000' },
  CLE: { primary: '#860038', accent: '#FDBB30' },
  DET: { primary: '#C8102E', accent: '#1D42CA' },
  IND: { primary: '#002D62', accent: '#FDBB30' },
  MIA: { primary: '#98002E', accent: '#F9A01B' },
  MIL: { primary: '#00471B', accent: '#EEE1C6' },
  NYK: { primary: '#006BB6', accent: '#F58426' },
  ORL: { primary: '#0077C0', accent: '#C4CED4' },
  PHI: { primary: '#006BB6', accent: '#ED174C' },
  TOR: { primary: '#CE1141', accent: '#000000' },
  WAS: { primary: '#002B5C', accent: '#E31837' },
  DAL: { primary: '#00538C', accent: '#B8C4CA' },
  DEN: { primary: '#0E2240', accent: '#FEC524' },
  GSW: { primary: '#1D428A', accent: '#FFC72C' },
  HOU: { primary: '#CE1141', accent: '#000000' },
  LAC: { primary: '#C8102E', accent: '#1D428A' },
  LAL: { primary: '#552583', accent: '#FDB927' },
  MEM: { primary: '#12173F', accent: '#5D76A9' },
  MIN: { primary: '#0C2340', accent: '#236192' },
  NOP: { primary: '#0C2340', accent: '#C8102E' },
  OKC: { primary: '#007AC1', accent: '#EF3B24' },
  PHX: { primary: '#1D1160', accent: '#E56020' },
  POR: { primary: '#E03A3E', accent: '#000000' },
  SAC: { primary: '#5A2D81', accent: '#63727A' },
  // Spurs charcoal — pure #000 reads as an empty / uncolored card.
  SAS: { primary: '#1C252C', accent: '#C4CED4' },
  UTA: { primary: '#002B5C', accent: '#F9A01B' },

  // Historical franchises / prior abbreviations (when a card id uses them)
  SEA: { primary: '#00653A', accent: '#FFC200' }, // SuperSonics
  VAN: { primary: '#00B2A9', accent: '#1D2244' }, // Vancouver Grizzlies
  NJN: { primary: '#002A60', accent: '#D0103A' }, // New Jersey Nets
  NOH: { primary: '#00778B', accent: '#E31837' }, // New Orleans Hornets
  NOK: { primary: '#00778B', accent: '#E31837' }, // New Orleans/Oklahoma City Hornets
  CHH: { primary: '#1D1160', accent: '#00788C' }, // Charlotte Hornets (classic)
  WSB: { primary: '#E31837', accent: '#002B5C' }, // Washington Bullets
  BAL: { primary: '#E31837', accent: '#002B5C' }, // Baltimore Bullets
  SDC: { primary: '#1D428A', accent: '#C8102E' }, // San Diego Clippers → Clippers blue/red
  BUF: { primary: '#002D62', accent: '#FDBB30' }, // Buffalo Braves → Clippers lineage navy/gold
  KCK: { primary: '#5A2D81', accent: '#6B7A82' }, // Kansas City Kings
  SYR: { primary: '#006BB6', accent: '#ED174C' }, // Syracuse Nationals → 76ers
  PHW: { primary: '#006BB6', accent: '#ED174C' }, // Philadelphia Warriors → lineage
  MNL: { primary: '#552583', accent: '#FDB927' }, // Minneapolis Lakers
  ROC: { primary: '#C8102E', accent: '#1D42BA' }, // Rochester Royals → Kings/Pistons lineage
  FTW: { primary: '#C8102E', accent: '#1D42BA' }, // Fort Wayne Pistons
  CIN: { primary: '#860038', accent: '#FDBB30' }, // Cincinnati Royals
};

/** Map alternate codes onto a canonical TEAM_COLORS entry. */
const TEAM_COLOR_ALIASES: Record<string, string> = {
  BRK: 'BKN',
  PHO: 'PHX',
  UTH: 'UTA',
  GS: 'GSW',
  NO: 'NOP',
  NY: 'NYK',
  SA: 'SAS',
};

export function getTeamColors(teamId: string): TeamColorPair {
  if (teamId === 'USER') return { primary: '#B8860B', accent: '#F5E6A3' };
  const id = (teamId || '').trim().toUpperCase();
  const canonical = TEAM_COLOR_ALIASES[id] ?? id;
  return TEAM_COLORS[canonical] ?? { primary: '#1a2a6c', accent: '#7a92d8' };
}

function formatHsl(h: number, s: number, l: number): string {
  return `hsl(${Math.round(h * 3600) / 10} ${Math.round(Math.min(1, s) * 1000) / 10}% ${Math.round(Math.min(1, l) * 1000) / 10}%)`;
}

/**
 * Gloss shades of a team primary that keep saturation (same math as Classic
 * evaluation rows — never wash toward white).
 */
export function teamPrimaryShades(primary: string): { hi: string; lo: string } {
  const parsed = hexToHsl(primary) ?? ([0, 0, 0.22] as [number, number, number]);
  const [h, s, l] = parsed;
  const lift = Math.min(0.12, Math.max(0.08, l * 0.3 + 0.03));
  return {
    hi: formatHsl(h, Math.min(1, s * 1.1), Math.min(0.6, l + lift)),
    lo: formatHsl(h, s, l * 0.4),
  };
}

/**
 * Same CSS custom properties as Classic evaluation `cr-row` for the card's
 * franchise teamId (the team on that card, not a career "famous" team).
 */
export function votingCardTeamStyle(teamId: string): Record<string, string> {
  const { primary, accent } = getTeamColors(teamId);
  const { hi, lo } = teamPrimaryShades(primary);
  const ink = contrastOnPrimary(primary);
  return {
    '--p': primary,
    '--p-hi': hi,
    '--p-lo': lo,
    '--a': accent,
    '--ink': ink,
  };
}

/** True when every id has an explicit mapping (not the fallback gray/navy). */
export function hasMappedTeamColor(teamId: string): boolean {
  const id = (teamId || '').trim().toUpperCase();
  const canonical = TEAM_COLOR_ALIASES[id] ?? id;
  return canonical === 'USER' || Boolean(TEAM_COLORS[canonical]);
}

/** A team's primary, lightened just enough to read as a glowing ring on the app's dark navy. */
export function teamRingColor(teamId: string): string {
  const raw = getTeamColors(teamId).primary.replace('#', '');
  if (raw.length !== 6) return '#ffffff';
  const rgb = [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16));
  const lum = (0.299 * rgb[0]! + 0.587 * rgb[1]! + 0.114 * rgb[2]!) / 255;
  if (lum >= 0.3) return `#${raw}`;
  const lift = 0.58 - lum;
  const [r, g, b] = rgb.map((c) => Math.round(c + (255 - c) * lift));
  return `rgb(${r}, ${g}, ${b})`;
}

function hexToHsl(hex: string): [number, number, number] | null {
  const raw = hex.replace('#', '');
  if (raw.length !== 6) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
  return [h, s, l];
}

/**
 * The team's own hue as a vivid, bright glow for the dark court (dark navies, maroons and
 * purples keep their color instead of fading toward white). Black / gray primaries use the
 * team's accent, or silver if that is neutral too.
 */
export function teamGlowColor(teamId: string): string {
  const colors = getTeamColors(teamId);
  const pick = [colors.primary, colors.accent]
    .map(hexToHsl)
    .find((hsl): hsl is [number, number, number] => hsl != null && hsl[1] >= 0.18 && hsl[2] >= 0.08 && hsl[2] <= 0.92);
  if (!pick) return '#dfe6f2';
  const [h, s] = pick;
  return `hsl(${Math.round(h * 360)} ${Math.round(Math.max(s, 0.8) * 100)}% 58%)`;
}

/** Readable ink on a team primary fill. */
export function contrastOnPrimary(hex: string): string {
  const raw = hex.replace('#', '');
  if (raw.length !== 6) return '#ffffff';
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#0c0a09' : '#ffffff';
}

/** True when a hex reads as black / charcoal on dark navy UI. */
export function isNearBlackHex(hex: string): boolean {
  const hsl = hexToHsl(hex);
  if (!hsl) return true;
  const [, s, l] = hsl;
  return l < 0.14 || (l < 0.22 && s < 0.14);
}

/**
 * Draft-sheet player card body: team primary.
 * Near-black primaries (e.g. Brooklyn) stay primary — that is the real jersey color.
 */
export function teamPrimaryCardFill(teamId: string): string {
  return getTeamColors(teamId).primary;
}

/**
 * Player-selection sheet behind the cards: team alternate (accent).
 * If the accent is black/charcoal, lift it so the sheet never reads as the old black tray.
 */
export function teamAlternateBackFill(teamId: string): string {
  const { primary, accent } = getTeamColors(teamId);
  if (!isNearBlackHex(accent)) return accent;
  if (!isNearBlackHex(primary)) return teamRingColor(teamId);
  return '#C4CED4';
}

/** @deprecated Prefer teamAlternateBackFill — kept for any stale imports. */
export function teamAlternateCardFill(teamId: string): string {
  return teamAlternateBackFill(teamId);
}

/** Team-primary fill + readable ink for a player row (My Runs, guides). */
export function teamRowStyle(teamId: string | undefined): Record<string, string> {
  const primary = teamId ? getTeamColors(teamId).primary : '#333333';
  const ink = contrastOnPrimary(primary);
  return { '--row-accent': primary, '--row-ink': ink, backgroundColor: primary, color: ink };
}
