/** The Classic arena plate and results stage, warmed before the draft opens. */
export const CLASSIC_ARENA_IMAGES = ['/images/classic/arena-court-v10.webp', '/images/classic/arena-eval-v7.webp'];

let warmed = false;

export function preloadClassicArena(): void {
  if (warmed || typeof window === 'undefined') return;
  warmed = true;
  for (const src of CLASSIC_ARENA_IMAGES) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
  }
  // The results total's face (app/classic-results.css), so the number never appears in a fallback.
  document.fonts?.load('80px "1BR Total"').catch(() => {});
}
