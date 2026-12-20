/**
 * Permanent progressive camera for the owner property.
 *
 * Earned overview widens with arena stage (content-bounds share of the viewport) and never
 * zooms back in after construction, purchases, or remounts. Manual pan/pinch is preserved
 * until the player recenters. Build framing only pans (and zooms out if needed) at the
 * current scale — it does not dive into individual buildings.
 */
import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { CONTENT_BOUNDS } from './contentBounds';
import { PROPERTY_MASTER_HEIGHT, PROPERTY_MASTER_WIDTH, rectUnion, type ScreenRect } from './projection';
import type { PropertyScene, SceneLayer } from './scene';

/**
 * Master-px area the camera may show. Taller/wider than the plaza art so stage-10's
 * ~40% arena share can zoom out; the progressive backdrop fills letterbox.
 */
export const CAMERA_LIMIT: ScreenRect = {
  x: -80,
  y: -480,
  w: PROPERTY_MASTER_WIDTH + 160,
  h: 4200,
};

/**
 * Target share of the viewport width filled by the arena's visible artwork (content bounds),
 * by architecture stage 1…10. Later stages earn a wider automatic overview.
 */
export const ARENA_VIEWPORT_SHARE: readonly number[] = [
  0,
  0.85,
  0.8,
  0.75,
  0.7,
  0.65,
  0.6,
  0.55,
  0.5,
  0.45,
  0.4,
];

/** Absolute widest overview (master px) — full developed district. */
const COMPLEX_WIDTH = 3000;
const PAD = 56;
/** Manual zoom may go this much tighter than the earned overview. */
const MANUAL_ZOOM_IN = 1.55;
/** Manual zoom may go this much wider than the earned overview (inspect whole lot). */
const MANUAL_ZOOM_OUT = 0.42;

export interface CameraView {
  /** Master-px point at the viewport centre. */
  cx: number;
  cy: number;
  /** CSS px per master px. */
  scale: number;
}

function bounds(layer: SceneLayer): ScreenRect {
  if (layer.kind === 'exterior' || layer.kind === 'prop') return layer.rect;
  const b = CONTENT_BOUNDS[layer.assetId];
  return b ? { x: b[0], y: b[1], w: b[2], h: b[3] } : layer.rect;
}

function pad(r: ScreenRect, px: number): ScreenRect {
  return { x: r.x - px, y: r.y - px, w: r.w + px * 2, h: r.h + px * 2 };
}

const centerOf = (r: ScreenRect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Visible arena structure (shell, roof, floor, court, or cohesive building) — not the apron. */
export function arenaCoreRect(scene: PropertyScene): ScreenRect {
  const rects = scene.layers
    .filter(
      (l) =>
        (l.kind === 'arch' && !/\.apron(_front)?$/.test(l.assetId)) ||
        l.kind === 'court' ||
        (l.kind === 'arch' && /\.building$/.test(l.assetId)),
    )
    .map(bounds);
  return rects.length ? rectUnion(rects) : { x: 1350, y: 790, w: 500, h: 330 };
}

/** Built exterior structures by category (cut-out rects). */
export function facilityRects(scene: PropertyScene): { category: TycoonCategoryCode; rect: ScreenRect }[] {
  const out: { category: TycoonCategoryCode; rect: ScreenRect }[] = [];
  for (const l of scene.layers) {
    if (l.kind !== 'exterior' || !l.category || (l.stage ?? 0) < 1) continue;
    out.push({ category: l.category, rect: bounds(l) });
  }
  return out;
}

export function arenaViewportShare(arch: number): number {
  const i = Math.max(1, Math.min(10, Math.round(arch)));
  return ARENA_VIEWPORT_SHARE[i] ?? 0.85;
}

/** Earned overview width in master px — stage share first; facilities only open modestly. */
export function earnedOverviewWidth(scene: PropertyScene): number {
  const core = arenaCoreRect(scene);
  const share = arenaViewportShare(scene.architecture.arch);
  const fromArena = core.w / share;
  const facilities = facilityRects(scene).map((f) => f.rect);
  if (!facilities.length) return Math.min(COMPLEX_WIDTH, fromArena);
  // Keep the arena near its stage share; players pan to inspect far wings.
  const open = 1 + Math.min(0.14, facilities.length * 0.018);
  return Math.min(COMPLEX_WIDTH, fromArena * open);
}

/** Smallest scale that keeps the viewport inside CAMERA_LIMIT. */
export function minCameraScale(vw: number, vh: number): number {
  return Math.max(vw / CAMERA_LIMIT.w, vh / CAMERA_LIMIT.h);
}

/** Scale limits for the current earned overview (manual pinch range). */
export function scaleLimits(earned: CameraView, vw: number, vh: number): { min: number; max: number } {
  const floor = minCameraScale(vw, vh);
  return {
    min: Math.max(floor, earned.scale * MANUAL_ZOOM_OUT),
    max: earned.scale * MANUAL_ZOOM_IN,
  };
}

export function clampView(view: CameraView, vw: number, vh: number, earned?: CameraView | null): CameraView {
  const limits = earned ? scaleLimits(earned, vw, vh) : { min: minCameraScale(vw, vh), max: Infinity };
  const scale = Math.min(limits.max, Math.max(limits.min, view.scale));
  const hw = vw / scale / 2;
  const hh = vh / scale / 2;
  const L = CAMERA_LIMIT;
  const cx = Math.min(L.x + L.w - hw, Math.max(L.x + hw, view.cx));
  const cy = Math.min(L.y + L.h - hh, Math.max(L.y + hh, view.cy));
  return { cx, cy, scale };
}

export function visibleRect(view: CameraView, vw: number, vh: number): ScreenRect {
  const w = vw / view.scale;
  const h = vh / view.scale;
  return { x: view.cx - w / 2, y: view.cy - h / 2, w, h };
}

/**
 * Resting earned overview for the current architecture + owned facilities.
 * Widens as the arena evolves; never used to zoom in past a prior earned view by callers.
 */
export function overviewView(scene: PropertyScene, vw: number, vh: number): CameraView {
  const core = arenaCoreRect(scene);
  const facilities = facilityRects(scene).map((f) => f.rect);
  const width = earnedOverviewWidth(scene);
  const want = rectUnion([pad(core, PAD), ...facilities.map((r) => pad(r, PAD * 0.55))]);

  let cx: number;
  if (want.w <= width) {
    cx = centerOf(want).x;
  } else {
    const c = centerOf(core);
    const facCx = facilities.length
      ? facilities.reduce((s, r) => s + centerOf(r).x * r.w * r.h, 0) /
        Math.max(1, facilities.reduce((s, r) => s + r.w * r.h, 0))
      : c.x;
    const target = c.x + (facCx - c.x) * 0.8;
    const arenaMin = c.x - (width - core.w) / 2 + PAD * 0.5;
    const arenaMax = c.x + (width - core.w) / 2 - PAD * 0.5;
    cx = Math.max(arenaMin, Math.min(arenaMax, target));
  }

  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  const inWindow = facilities.filter((r) => r.x < x1 && r.x + r.w > x0);
  const vert = rectUnion([pad(core, PAD), ...inWindow.map((r) => pad(r, PAD * 0.55))]);
  // Fit width first; if height clips the arena, open further so the structure stays fully visible.
  let scale = Math.min(vw / width, vh / vert.h);
  const arenaFit = Math.min(vw / (core.w + PAD * 1.2), vh / (core.h + PAD * 1.2));
  // Never tighter than the stage share target for the arena alone.
  const share = arenaViewportShare(scene.architecture.arch);
  const stageScale = vw / (core.w / share);
  scale = Math.min(scale, stageScale, arenaFit);
  const cy = centerOf(vert).y + vert.h * 0.02;
  return clampView({ cx, cy, scale }, vw, vh);
}

/**
 * Build framing: keep the player's current scale, pan so the site is on screen, and zoom out
 * only when the site cannot fit. Never zoom in toward a building.
 */
export function buildView(
  site: ScreenRect,
  current: CameraView,
  vw: number,
  vh: number,
  _kind: 'detail' | 'stage' | 'evolution',
  earned?: CameraView | null,
): CameraView {
  const vis = visibleRect(current, vw, vh);
  const margin = Math.min(vis.w, vis.h) * 0.1;
  const inside =
    site.x >= vis.x + margin &&
    site.y >= vis.y + margin &&
    site.x + site.w <= vis.x + vis.w - margin &&
    site.y + site.h <= vis.y + vis.h - margin;
  if (inside) return clampView(current, vw, vh, earned);

  const needW = site.w + PAD * 2;
  const needH = site.h + PAD * 2;
  const fitScale = Math.min(vw / needW, vh / needH);
  // Only zoom out (smaller scale); never above current.
  const scale = Math.min(current.scale, Math.max(fitScale, earned ? scaleLimits(earned, vw, vh).min : minCameraScale(vw, vh)));
  const c = centerOf(site);
  // Pan most of the way to the site; keep some context.
  const blend = 0.85;
  return clampView(
    {
      cx: current.cx + (c.x - current.cx) * blend,
      cy: current.cy + (c.y - current.cy) * blend,
      scale,
    },
    vw,
    vh,
    earned,
  );
}

/** Pan just enough to bring a rect on screen (keeps scale; zooms out only if still clipped). */
export function revealView(rect: ScreenRect, view: CameraView, vw: number, vh: number, earned?: CameraView | null): CameraView {
  let next = view;
  const vis = visibleRect(next, vw, vh);
  const m = 28 / next.scale;
  let dx = 0;
  let dy = 0;
  if (rect.x < vis.x + m) dx = rect.x - (vis.x + m);
  else if (rect.x + rect.w > vis.x + vis.w - m) dx = rect.x + rect.w - (vis.x + vis.w - m);
  if (rect.y < vis.y + m) dy = rect.y - (vis.y + m);
  else if (rect.y + rect.h > vis.y + vis.h - m) dy = rect.y + rect.h - (vis.y + vis.h - m);
  if (dx || dy) next = { cx: next.cx + dx, cy: next.cy + dy, scale: next.scale };

  const vis2 = visibleRect(next, vw, vh);
  const fits =
    rect.x >= vis2.x &&
    rect.y >= vis2.y &&
    rect.x + rect.w <= vis2.x + vis2.w &&
    rect.y + rect.h <= vis2.y + vis2.h;
  if (!fits) {
    const fit = Math.min(vw / (rect.w + PAD * 2), vh / (rect.h + PAD * 2));
    next = { ...next, scale: Math.min(next.scale, fit) };
    const c = centerOf(rect);
    next = { cx: c.x, cy: c.y, scale: next.scale };
  }
  return clampView(next, vw, vh, earned);
}

/** True when `next` is at least as zoomed-out as `prev` (earned zoom-out never reverses). */
export function isWiderOrEqual(next: CameraView, prev: CameraView): boolean {
  return next.scale <= prev.scale + 0.0008;
}

/** Merge a new earned overview with the live camera without zooming in. */
export function applyEarnedOverview(live: CameraView, earned: CameraView, vw: number, vh: number): CameraView {
  const scale = Math.min(live.scale, earned.scale);
  return clampView({ cx: earned.cx, cy: earned.cy, scale }, vw, vh, earned);
}

/** Category under a master-px point (owned structures first, then the arena). */
export function categoryAt(scene: PropertyScene, x: number, y: number): TycoonCategoryCode | null {
  const hit = (r: ScreenRect, slop: number) =>
    x >= r.x - slop && x <= r.x + r.w + slop && y >= r.y - slop && y <= r.y + r.h + slop;
  const layers = [...scene.layers].sort((a, b) => b.z - a.z);
  for (const l of layers) {
    if (!l.category || (l.kind !== 'exterior' && l.kind !== 'prop')) continue;
    if (l.kind === 'exterior' && (l.stage ?? 0) < 1) continue;
    if (hit(bounds(l), l.kind === 'prop' ? 18 : 6)) return l.category;
  }
  if (hit(arenaCoreRect(scene), 0)) return 'arena_capacity';
  return null;
}

/** Structure rect for a category (exterior structure, else the arena). */
export function categorySiteRect(scene: PropertyScene, category: TycoonCategoryCode): ScreenRect | null {
  const rects = facilityRects(scene)
    .filter((f) => f.category === category)
    .map((f) => f.rect);
  if (rects.length) return rectUnion(rects);
  const interior = scene.layers.some((l) => l.category === category && l.kind === 'interior');
  return interior || category === 'arena_capacity' ? arenaCoreRect(scene) : null;
}
