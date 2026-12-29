/** Pictures shared by the membership screen, Player Hub and Cash Cups (built by scripts/build-pro-art.mjs). */
export const PRO_ART = {
  arena: '/images/noads/arena.webp',
  emblem: '/images/pro/emblem.webp',
  emblemSmall: '/images/pro/emblem-sm.webp',
  xp: '/images/pro/xp2.webp',
  vote: '/images/pro/vote.webp',
  request: '/images/pro/request.webp',
  cup: '/images/cups/cup.webp',
  cupSmall: '/images/cups/cup-sm.webp',
  cupHero: '/images/cups/hero.webp',
  welcome: '/images/shop/tier-2600.webp',
  coin: '/images/coins/coin@2x.webp',
} as const;

/** Sparks off the gold lettering. */
export const GOLD = ['#ffffff', '#fff0bd', '#ffd05e', '#f0a92a'] as const;

/** Sparks off a win: silver and electric blue. */
export const STEEL = ['#ffffff', '#cfe2ff', '#6fb4ff', '#1a7dff'] as const;

export function preloadProArt(): void {
  for (const src of Object.values(PRO_ART)) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
  }
}
