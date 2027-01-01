import { getTeam } from '@/lib/tradeup/teams';
import type { ArenaId, Card, CoachId, Pos, Result, Slot } from './store';

export const POSITIONS: Pos[] = ['PG', 'SG', 'SF', 'PF', 'C'];
/** Kept so a franchise that started on ten spots, and a later bench, still have names. */
export const BENCH = POSITIONS.map((p) => `B${p}` as Slot);
export const SLOTS: Slot[] = [...POSITIONS, ...BENCH];
/** New franchises are five starters. A run that already signed players keeps the spots it started with. */
export const rosterSlots = (slots?: number): Slot[] => ((slots ?? 10) <= 5 ? POSITIONS : SLOTS);
export const isBench = (s: Slot) => s.length > 1 && s.startsWith('B');
export const posOf = (s: Slot) => (isBench(s) ? s.slice(1) : s) as Pos;
export const slotName = (s: Slot) => (isBench(s) ? `Bench ${posOf(s)}` : `Starting ${s}`);

/** $1,000,000,000 */
export const full = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
/** $412M, $1B, $36.5M */
export function short(n: number): string {
  if (n <= 0) return '$0';
  if (n >= 1e9) return `$${Number((n / 1e9).toFixed(2))}B`;
  return `$${Number((Math.floor(n / 1e5) / 10).toFixed(1))}M`;
}

export const overall = (c: Card) => Math.round(c.r.reduce((a, b) => a + b, 0) / 5);
export const surname = (name: string) => {
  const parts = name.split(' ');
  return parts.length > 2 && /^(jr\.?|sr\.?|i{2,3}|iv)$/i.test(parts[parts.length - 1]!) ? parts.slice(-2).join(' ') : parts.slice(1).join(' ') || name;
};
export function teamName(id: string): { full: string; nick: string } {
  const t = getTeam(id);
  return { full: t?.fullName ?? id, nick: t?.name ?? id };
}

export const RATING_NAMES = ['Scoring', 'Shooting', 'Defense', 'Playmaking', 'Rebounding'] as const;
export const RATING_SHORT = ['SCO', 'SHO', 'DEF', 'PLY', 'REB'] as const;

export const ARENAS: Record<ArenaId, { name: string; line: string }> = {
  standard: { name: 'Standard Arena', line: 'A solid home floor' },
  premium: { name: 'Premium Arena', line: 'Glass, light and noise' },
  elite: { name: 'Elite Arena', line: 'Nobody wants to play here' },
};

export const COACHES: Record<CoachId, { name: string; line: string; fits: string }> = {
  balanced: { name: 'Balanced', line: 'A little better at everything', fits: 'Any roster' },
  offensive: { name: 'Offensive', line: 'Lifts scoring and shooting', fits: 'Scorers, shooters' },
  defensive: { name: 'Defensive', line: 'Lifts defense and rebounding', fits: 'Stoppers, rebounders' },
  pace: { name: 'Pace & Space', line: 'Threes and fast breaks', fits: 'Guards and wings' },
  interior: { name: 'Interior', line: 'Owns the paint', fits: 'Scoring big men' },
  elite: { name: 'Elite', line: 'Lifts the whole team', fits: 'Deep rosters' },
};

export const RESULTS: Record<Result, string> = {
  miss: 'Missed the playoffs',
  playin: 'Play-in exit',
  r1: 'First round exit',
  r2: 'Second round exit',
  cf: 'Conference Finals exit',
  finals: 'Lost in the Finals',
  champion: 'World Champions',
};
export const RESULT_ORDER: Result[] = ['champion', 'finals', 'cf', 'r2', 'r1', 'playin', 'miss'];
export const ROUNDS = ['First Round', 'Conference Semifinals', 'Conference Finals', 'The Finals'] as const;
