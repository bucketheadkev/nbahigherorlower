/**
 * Franchise Hub visual trial — reversible preview switch.
 *
 * Enable (local / staging only):
 *   NEXT_PUBLIC_FRANCHISE_HUB_PREVIEW=1
 *   or localStorage.setItem('franchise_hub_preview','1') then reload
 *   or ?hubPreview=1
 *
 * Disable:
 *   NEXT_PUBLIC_FRANCHISE_HUB_PREVIEW=0
 *   or localStorage.removeItem('franchise_hub_preview')
 *
 * Never on Vercel production.
 */
/** Includes mirrored street edge extensions (see hubLayers.edgeExt). */
export const HUB_MAP_WIDTH = 1044;
export const HUB_MAP_HEIGHT = 1211;

/**
 * Permanent full-plate anchor for every arena stage sprite (602×381) on the
 * extended 1044×1211 hub map. Do not auto-crop or re-offset.
 */
export const HUB_ARENA_PLATE_RECT = [221, 366, 602, 381] as const;
/** Approximate entrance anchor in map px. */
export const HUB_ARENA_ENTRANCE = [522, 743] as const;

/** Visible bounds local to each 602×381 plate (effects / hit testing). */
export const HUB_ARENA_VISIBLE_LOCAL: ReadonlyArray<readonly [number, number, number, number]> = [
  [100, 219, 402, 158],
  [76, 170, 450, 207],
  [56, 120, 490, 257],
  [28, 92, 546, 285],
  [9, 4, 583, 373],
];

/**
 * Target share of viewport width occupied by the *visible* arena artwork.
 * Stage 5 aims for ~60–65% on portrait phones.
 */
export const HUB_ARENA_VIEW_SHARE: readonly number[] = [0.6, 0.58, 0.55, 0.58, 0.62];

export type HubArenaArtStage = 1 | 2 | 3 | 4 | 5;

export const HUB_TRAY_ORDER = [
  'arena_capacity',
  'ticket_sales',
  'concessions',
  'merchandise',
] as const;

export type HubTrayCode = (typeof HUB_TRAY_ORDER)[number] | 'arena';

export function isFranchiseHubPreviewEnabled(): boolean {
  if (typeof process !== 'undefined') {
    const flag = process.env.NEXT_PUBLIC_FRANCHISE_HUB_PREVIEW;
    if (flag === '0') return false;
    if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return false;
    if (flag === '1') return true;
  }
  if (typeof window !== 'undefined') {
    try {
      if (new URLSearchParams(window.location.search).get('hubPreview') === '1') return true;
      if (window.localStorage.getItem('franchise_hub_preview') === '1') return true;
      if (window.localStorage.getItem('franchise_hub_preview') === '0') return false;
    } catch (_err) {
      /* ignore */
    }
  }
  if (typeof process !== 'undefined' && process.env.NODE_ENV === 'development') return true;
  return false;
}

/** Map arena ladder level 1–10 → art plate 1–5 (pairs: 1–2, 3–4, …, 9–10). */
export function hubArenaArtStageForLevel(arenaLevel: number): HubArenaArtStage {
  const n = Math.max(1, Math.min(10, Math.floor(arenaLevel) || 1));
  return Math.ceil(n / 2) as HubArenaArtStage;
}

export function hubArenaStageFile(stage: HubArenaArtStage): string {
  return `/images/franchise-property/hub-preview/arena-stage-${stage}.webp`;
}

export function hubArenaVisibleMapRect(stage: HubArenaArtStage): readonly [number, number, number, number] {
  const [lx, ly, lw, lh] = HUB_ARENA_VISIBLE_LOCAL[stage - 1]!;
  const [px, py] = HUB_ARENA_PLATE_RECT;
  return [px + lx, py + ly, lw, lh];
}

/**
 * Overview camera centered on the visible arena artwork (+ plaza props),
 * with progressive zoom-out as stages grow. Early stages crop empty pad above.
 */
export function hubArenaOverview(
  stage: HubArenaArtStage,
  viewportW: number,
  viewportH: number,
): { cx: number; cy: number; scale: number } {
  const [vx, vy, aw, ah] = hubArenaVisibleMapRect(stage);
  // Plaza / screens sit below the plate — keep a slim strip, not a pavement field.
  const plazaBelow = stage <= 2 ? 88 : stage === 3 ? 118 : stage === 4 ? 110 : 100;
  // Early stages: include the top of the court circle; still crop distant empty pad.
  const padAbove = stage <= 2 ? 52 : stage === 3 ? 40 : stage === 4 ? 56 : 88;
  const frameTop = Math.max(0, vy - padAbove);
  const frameBottom = Math.min(HUB_MAP_HEIGHT, vy + ah + plazaBelow);
  const frameH = Math.max(1, frameBottom - frameTop);

  const share = HUB_ARENA_VIEW_SHARE[stage - 1]!;
  let scale = (viewportW * share) / Math.max(1, aw);
  // Fit the composed vertical frame
  scale = Math.min(scale, viewportH / frameH);

  // On short phones, prefer arena prominence over distant empty pad.
  if (viewportH / viewportW < 1.85 && stage <= 2) {
    scale = Math.max(scale, (viewportW * 0.62) / aw);
    scale = Math.min(scale, viewportH / frameH);
  }

  // Slight south bias so the court circle stays fully in frame without a plaza field.
  const biasY = stage <= 2 ? 10 : stage === 3 ? 0 : 0;

  // Never leave empty renderer letterboxing on the sides if the map can cover.
  const coverW = viewportW / HUB_MAP_WIDTH;
  if (scale < coverW * 0.98 && stage >= 4) {
    // Late stages may show more district; allow slight widen but keep cover intent.
    scale = Math.max(scale, coverW);
  }

  const cx = vx + aw / 2;
  const cy = frameTop + frameH / 2 + biasY;
  const clamped = clampHubCamera(cx, cy, scale, viewportW, viewportH);
  return { cx: clamped.cx, cy: clamped.cy, scale };
}

export function clampHubCamera(
  cx: number,
  cy: number,
  scale: number,
  viewportW: number,
  viewportH: number,
): { cx: number; cy: number } {
  const halfW = viewportW / (2 * Math.max(0.0001, scale));
  const halfH = viewportH / (2 * Math.max(0.0001, scale));
  const minX = halfW;
  const maxX = Math.max(halfW, HUB_MAP_WIDTH - halfW);
  const minY = halfH;
  const maxY = Math.max(halfH, HUB_MAP_HEIGHT - halfH);
  return {
    cx: Math.min(maxX, Math.max(minX, cx)),
    cy: Math.min(maxY, Math.max(minY, cy)),
  };
}
