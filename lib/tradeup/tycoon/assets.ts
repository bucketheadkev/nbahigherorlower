/** Arena art tiers for Franchise Tycoon (levels → public asset). */

export type TycoonArenaTier = 'basic' | 'premium' | 'elite';

export const TYCOON_ARENA_IMAGES = {
  basic: '/images/franchise/arena-basic.png',
  premium: '/images/franchise/arena-premium.png',
  elite: '/images/franchise/arena-elite.png',
} as const satisfies Record<TycoonArenaTier, string>;

/** Levels 1–2 basic · 3–5 premium · 6–7 elite. Non-owners use basic as preview. */
export function tycoonArenaTierForLevel(level: number | null | undefined): TycoonArenaTier {
  const n = Math.floor(Number(level) || 0);
  if (n >= 6) return 'elite';
  if (n >= 3) return 'premium';
  return 'basic';
}

export function tycoonArenaImageForLevel(level: number | null | undefined): string {
  return TYCOON_ARENA_IMAGES[tycoonArenaTierForLevel(level)];
}
