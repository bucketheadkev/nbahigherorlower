/** Arena art for Franchise Tycoon. Ten stages share three authored paintings. */

export type TycoonArenaTier = 'basic' | 'premium' | 'elite';

export const TYCOON_ARENA_IMAGES = {
  basic: '/images/franchise/arena-basic.png',
  premium: '/images/franchise/arena-premium.png',
  elite: '/images/franchise/arena-elite.png',
} as const satisfies Record<TycoonArenaTier, string>;

/**
 * Existing paintings cannot depict ten unique buildings.
 * Stages 1–3 use the community bowl, 4–6 the renovated bowl, 7–10 the elite bowl.
 * Stage-specific lighting, scale, and gold trim make each evolution readable.
 */
export function tycoonArenaTierForLevel(level: number | null | undefined): TycoonArenaTier {
  const n = Math.floor(Number(level) || 0);
  if (n >= 7) return 'elite';
  if (n >= 4) return 'premium';
  return 'basic';
}

export function tycoonArenaImageForLevel(level: number | null | undefined): string {
  return TYCOON_ARENA_IMAGES[tycoonArenaTierForLevel(level)];
}

export function tycoonArenaStageClass(level: number | null | undefined): string {
  const n = Math.min(10, Math.max(1, Math.floor(Number(level) || 1)));
  return `frx-stage--s${n}`;
}
