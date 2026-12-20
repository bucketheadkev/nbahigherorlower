/**
 * Progression camera for the owner property.
 *
 * Frames what is actually built — the arena's visible structure plus owned facility
 * structures — never the full 3200×2000 master. A new franchise opens tight on the gym;
 * the reachable view widens smoothly with total upgrades, so one early purchase on the far
 * side of the lot never forces a full zoom-out (the camera visits it, then returns).
 * The camera limit matches the presentation lawn, which extends past the master (forest
 * above, verge below) so portrait phones can widen toward the whole complex.
 */
import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { CONTENT_BOUNDS } from './contentBounds';
import { PROPERTY_MASTER_HEIGHT, PROPERTY_MASTER_WIDTH, rectUnion, type ScreenRect } from './projection';
import type { PropertyScene, SceneLayer } from './scene';

/** Master-px area the camera may show (the extended presentation lawn). */
export const CAMERA_LIMIT: ScreenRect = { x: 0, y: -400, w: PROPERTY_MASTER_WIDTH, h: PROPERTY_MASTER_HEIGHT + 700 };
/** Share of the view width the arena structure fills before any expansion. */
const ARENA_WIDTH_SHARE = 0.76;
/** Widest overview the developed complex ever needs (master px). */
const COMPLEX_WIDTH = 2860;
/** Upgrades at which ~63% of the extra reach has been unlocked. */
const REACH_UPGRADES = 16;
const PAD = 70;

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

/** Visible arena structure (shell, roof, floor, court) — not the lawn apron. */
export function arenaCoreRect(scene: PropertyScene): ScreenRect {
  const rects = scene.layers
    .filter((l) => (l.kind === 'arch' && !/\.apron(_front)?$/.test(l.assetId)) || l.kind === 'court')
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

/** Overview width the franchise has "earned" at this many upgrades (master px). */
const growth = (scene: PropertyScene) => 1 - Math.exp(-scene.upgrades / REACH_UPGRADES);

export function reachWidth(scene: PropertyScene): { min: number; max: number } {
  const core = arenaCoreRect(scene);
  const min = core.w / ARENA_WIDTH_SHARE;
  return { min, max: Math.max(min, min + (COMPLEX_WIDTH - min) * growth(scene)) };
}

/** Smallest scale that keeps the viewport inside CAMERA_LIMIT. */
export function minCameraScale(vw: number, vh: number): number {
  return Math.max(vw / CAMERA_LIMIT.w, vh / CAMERA_LIMIT.h);
}

export function clampView(view: CameraView, vw: number, vh: number): CameraView {
  const scale = Math.max(view.scale, minCameraScale(vw, vh));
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

/** Resting overview for the current progression. */
export function overviewView(scene: PropertyScene, vw: number, vh: number): CameraView {
  const core = arenaCoreRect(scene);
  const reach = reachWidth(scene);
  const facilities = facilityRects(scene).map((f) => f.rect);
  const want = rectUnion([pad(core, PAD), ...facilities.map((r) => pad(r, PAD * 0.6))]);

  const width = Math.min(reach.max, Math.max(reach.min, want.w));
  let cx: number;
  if (want.w <= width) {
    cx = centerOf(want).x;
  } else {
    // Can't fit everything yet: keep the arena on screen, slide hard toward owned facilities.
    const c = centerOf(core);
    // Area-weighted so a large parking wing isn't cancelled by a tiny concessions kiosk.
    const facCx = facilities.length
      ? facilities.reduce((s, r) => s + centerOf(r).x * r.w * r.h, 0) /
        facilities.reduce((s, r) => s + r.w * r.h, 0)
      : c.x;
    const target = c.x + (facCx - c.x) * 0.85;
    const minCx = want.x + width / 2;
    const maxCx = want.x + want.w - width / 2;
    const arenaMin = c.x - (width - core.w) / 2 + PAD;
    const arenaMax = c.x + (width - core.w) / 2 - PAD;
    cx = Math.max(Math.max(minCx, arenaMin), Math.min(Math.min(maxCx, arenaMax), target));
  }
  // Vertical: prefer structures that fall inside the earned width; when both wings are owned,
  // still account for their height so the scale can open up to the earned reach.
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  const inWindow = facilities.filter((r) => r.x < x1 && r.x + r.w > x0);
  const vert = rectUnion([
    pad(core, PAD),
    ...(inWindow.length ? inWindow : facilities).map((r) => pad(r, PAD * 0.6)),
  ]);
  // Honour the earned width. Early gym stays ~76% of view width via reach.min; later the
  // complex widens. Do not re-zoom in with a height fill — that hid bilateral facilities.
  const scale = Math.min(vw / width, vh / vert.h);
  const cy = centerOf(vert).y + vert.h * 0.04;
  return clampView({ cx, cy, scale }, vw, vh);
}

/**
 * Where the camera looks while a build plays. Small builds keep the overview scale and only
 * pan when the site isn't comfortably on screen; large builds frame the site.
 */
export function buildView(
  site: ScreenRect,
  overview: CameraView,
  vw: number,
  vh: number,
  kind: 'detail' | 'stage' | 'evolution',
): CameraView {
  const vis = visibleRect(overview, vw, vh);
  const margin = Math.min(vis.w, vis.h) * 0.08;
  const inside =
    site.x >= vis.x + margin &&
    site.y >= vis.y + margin &&
    site.x + site.w <= vis.x + vis.w - margin &&
    site.y + site.h <= vis.y + vis.h - margin;
  if (kind === 'detail' && inside) return overview;
  const fit = Math.min(vw / (site.w + PAD * 2), vh / (site.h + PAD * 2));
  const push = kind === 'evolution' ? 1.04 : 1.14;
  const scale = Math.max(overview.scale * 0.92, Math.min(overview.scale * push, fit));
  const c = centerOf(site);
  const blend = inside ? 0.45 : 1;
  return clampView(
    { cx: overview.cx + (c.x - overview.cx) * blend, cy: overview.cy + (c.y - overview.cy) * blend, scale },
    vw,
    vh,
  );
}

/** Pan the camera just enough to bring a rect on screen (keeps scale). */
export function revealView(rect: ScreenRect, view: CameraView, vw: number, vh: number): CameraView {
  const vis = visibleRect(view, vw, vh);
  const m = 24 / view.scale;
  let dx = 0;
  let dy = 0;
  if (rect.x < vis.x + m) dx = rect.x - (vis.x + m);
  else if (rect.x + rect.w > vis.x + vis.w - m) dx = rect.x + rect.w - (vis.x + vis.w - m);
  if (rect.y < vis.y + m) dy = rect.y - (vis.y + m);
  else if (rect.y + rect.h > vis.y + vis.h - m) dy = rect.y + rect.h - (vis.y + vis.h - m);
  if (!dx && !dy) return view;
  return clampView({ cx: view.cx + dx, cy: view.cy + dy, scale: view.scale }, vw, vh);
}

/** Category under a master-px point (owned structures first, then the arena). */
export function categoryAt(scene: PropertyScene, x: number, y: number): TycoonCategoryCode | null {
  const hit = (r: ScreenRect, slop: number) => x >= r.x - slop && x <= r.x + r.w + slop && y >= r.y - slop && y <= r.y + r.h + slop;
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
