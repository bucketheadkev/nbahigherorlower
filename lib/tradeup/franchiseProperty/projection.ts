/**
 * Franchise property — shared world/screen coordinate system.
 *
 * World space is metres on a flat lot. +X runs east (screen right), +Y runs south
 * toward the camera (screen down), +Z is height. The camera is a fixed
 * orthographic view: yaw 0° (looking due north), pitch 50° below horizontal.
 *
 * Every artwork layer, debug overlay, diagram and animation focus box is derived
 * from these constants. Changing any of them invalidates all registered artwork.
 */

export const PROPERTY_MASTER_WIDTH = 3200;
export const PROPERTY_MASTER_HEIGHT = 2000;
/** Runtime assets ship at this fraction of the master canvas. */
export const PROPERTY_RUNTIME_SCALE = 0.5;

export const CAMERA_PITCH_DEG = 50;
export const CAMERA_YAW_DEG = 0;

export const PX_PER_METRE = 12;
const PITCH_RAD = (CAMERA_PITCH_DEG * Math.PI) / 180;
/** Screen px per metre of ground depth (Y) at master resolution. */
export const GROUND_DEPTH_PX = PX_PER_METRE * Math.sin(PITCH_RAD);
/** Screen px per metre of height (Z) at master resolution. */
export const HEIGHT_PX = PX_PER_METRE * Math.cos(PITCH_RAD);

/** Master-canvas pixel of world (0, 0, 0): north-west corner of the lot. */
export const WORLD_ORIGIN_PX = { x: 160, y: 560 } as const;

/** The developable lot. Everything permanent lives inside it. */
export const LOT = { x0: 0, x1: 240, y0: 0, y1: 125 } as const;

/**
 * Cast shadows fall toward the back (−Y) and slightly left (−X).
 * Key light: front-left, 55° elevation. Shadows must stay inside the caster's bbox.
 */
export const SHADOW_BACK_PER_HEIGHT = 0.45;
export const SHADOW_LEFT_PER_HEIGHT = 0.1;

export interface WorldPoint {
  x: number;
  y: number;
  z: number;
}

/** Axis-aligned world box in metres. */
export interface WorldBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Master-canvas pixel rect. */
export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function project(p: WorldPoint): ScreenPoint {
  return {
    x: WORLD_ORIGIN_PX.x + p.x * PX_PER_METRE,
    y: WORLD_ORIGIN_PX.y + p.y * GROUND_DEPTH_PX - p.z * HEIGHT_PX,
  };
}

/** Inverse for ground-plane points (z = 0). */
export function unprojectGround(s: ScreenPoint): { x: number; y: number } {
  return {
    x: (s.x - WORLD_ORIGIN_PX.x) / PX_PER_METRE,
    y: (s.y - WORLD_ORIGIN_PX.y) / GROUND_DEPTH_PX,
  };
}

export function boxCorners(b: WorldBox): WorldPoint[] {
  const out: WorldPoint[] = [];
  for (const x of [b.x0, b.x1]) {
    for (const y of [b.y0, b.y1]) {
      for (const z of [b.z0, b.z1]) out.push({ x, y, z });
    }
  }
  return out;
}

function roundRect(minX: number, minY: number, maxX: number, maxY: number): ScreenRect {
  const x = Math.floor(minX);
  const y = Math.floor(minY);
  return { x, y, w: Math.ceil(maxX) - x, h: Math.ceil(maxY) - y };
}

/** Screen bbox of a world box, without shadow padding. */
export function projectBox(b: WorldBox): ScreenRect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of boxCorners(b)) {
    const s = project(c);
    minX = Math.min(minX, s.x);
    minY = Math.min(minY, s.y);
    maxX = Math.max(maxX, s.x);
    maxY = Math.max(maxY, s.y);
  }
  return roundRect(minX, minY, maxX, maxY);
}

/** Ground footprint of the box's cast shadow (back + slightly left), at the box base. */
export function shadowFootprint(b: WorldBox): WorldBox {
  const h = Math.max(0, b.z1 - b.z0);
  return {
    x0: b.x0 - h * SHADOW_LEFT_PER_HEIGHT,
    x1: b.x1,
    y0: b.y0 - h * SHADOW_BACK_PER_HEIGHT,
    y1: b.y1,
    z0: b.z0,
    z1: b.z0,
  };
}

/** Registered artwork bbox: projected box plus its cast-shadow footprint. */
export function artworkRect(b: WorldBox): ScreenRect {
  return rectUnion([projectBox(b), projectBox(shadowFootprint(b))]);
}

/** Ground anchor (front-centre contact point) used to register an asset. */
export function groundAnchor(b: WorldBox): ScreenPoint {
  const s = project({ x: (b.x0 + b.x1) / 2, y: b.y1, z: b.z0 });
  return { x: Math.round(s.x), y: Math.round(s.y) };
}

export function rectUnion(rects: readonly ScreenRect[]): ScreenRect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return roundRect(minX, minY, maxX, maxY);
}

export function rectInside(inner: ScreenRect, outer: ScreenRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

export function footprintsOverlap(a: WorldBox, b: WorldBox): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

export function boxContains(outer: WorldBox, inner: WorldBox): boolean {
  return (
    inner.x0 >= outer.x0 &&
    inner.x1 <= outer.x1 &&
    inner.y0 >= outer.y0 &&
    inner.y1 <= outer.y1
  );
}

export const MASTER_RECT: ScreenRect = {
  x: 0,
  y: 0,
  w: PROPERTY_MASTER_WIDTH,
  h: PROPERTY_MASTER_HEIGHT,
};

export interface SceneFit {
  /** CSS px per master px. */
  scale: number;
  /** CSS translate of the master canvas origin inside the viewport. */
  offsetX: number;
  offsetY: number;
  /** True when the viewport is taller than the canvas allows and backdrop fill is visible. */
  letterboxed: boolean;
}

/**
 * Fit the master canvas into a viewport. Covers the canvas where possible, but never
 * crops the focus rect (all permanent facilities). Deterministic for a given size.
 */
export function fitScene(
  viewportW: number,
  viewportH: number,
  focus: ScreenRect,
): SceneFit {
  const cover = Math.max(viewportW / PROPERTY_MASTER_WIDTH, viewportH / PROPERTY_MASTER_HEIGHT);
  const containFocus = Math.min(viewportW / focus.w, viewportH / focus.h);
  const scale = Math.min(cover, containFocus);
  return placeFocus(viewportW, viewportH, focus, scale, /*clampToCanvas*/ true);
}

/**
 * Zoom uniformly so `focus` fills the viewport. May crop undeveloped master canvas
 * outside the focus — used by the automatic starting view. Never crops inside focus.
 */
export function fitFocus(
  viewportW: number,
  viewportH: number,
  focus: ScreenRect,
): SceneFit {
  const scale = Math.min(viewportW / focus.w, viewportH / focus.h);
  return placeFocus(viewportW, viewportH, focus, scale, /*clampToCanvas*/ false);
}

function placeFocus(
  viewportW: number,
  viewportH: number,
  focus: ScreenRect,
  scale: number,
  clampToCanvas: boolean,
): SceneFit {
  const cx = focus.x + focus.w / 2;
  const cy = focus.y + focus.h / 2;
  let offsetX = viewportW / 2 - cx * scale;
  let offsetY = viewportH / 2 - cy * scale;
  const canvasW = PROPERTY_MASTER_WIDTH * scale;
  const canvasH = PROPERTY_MASTER_HEIGHT * scale;
  if (clampToCanvas) {
    if (canvasW >= viewportW) offsetX = Math.min(0, Math.max(viewportW - canvasW, offsetX));
    if (canvasH >= viewportH) offsetY = Math.min(0, Math.max(viewportH - canvasH, offsetY));
  }
  return {
    scale,
    offsetX,
    offsetY,
    letterboxed: canvasW < viewportW - 0.5 || canvasH < viewportH - 0.5,
  };
}
