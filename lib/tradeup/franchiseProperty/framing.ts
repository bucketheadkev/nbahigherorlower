/**
 * Automatic starting view for the property. Projection, coordinates and ownership
 * stay identical to the full-property frame — only the focus rect changes.
 *
 * Rules:
 * - No exterior facilities owned → tighter uniform scale around the current gym / arena.
 * - Otherwise include the current gym and each purchased-stage footprint (not the
 *   zone's max future reservation / garage envelope, and not diagnostic overlay size).
 * - Never crop purchased items (focus is a union, never a crop of owned footprints).
 * - Callers ease the camera only when the focus bounds expand.
 *
 * Site-plan note: parking and concessions sit on the far left/right of the lot while
 * the gym is centred. Framing both in one uniform view must zoom out for that
 * horizontal span — that is a layout constraint, not unused expansion padding.
 */

import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { FACILITIES, type FacilityDef, type PlacementDef } from './facilities';
import { propertyAsset } from './registry';
import { categoryLayers, propertyFocusRect, type PropertyScene } from './scene';
import {
  COURT_CENTER,
  exteriorZone,
  type ExteriorZoneId,
} from './sitePlan';
import { artworkRect, rectUnion, type ScreenRect, type WorldBox } from './projection';
import type { ConstructionEvent } from './construction';

/** Categories whose placements sit outside the arena shell (all district facilities). */
export const EXTERIOR_FACILITY_CATEGORIES: readonly TycoonCategoryCode[] = [
  'arena_capacity',
  'ticket_sales',
  'concessions',
  'merchandise',
  'broadcasting',
  'sponsorships',
  'luxury_suites',
  'parking',
  'entertainment',
  'global_expansion',
];

/** Master-px pad around the owned content so edges never clip. */
export const STARTING_VIEW_PAD_PX = 56;

/** At stage 1, keep this fraction of the zone clustered on the arena-facing side. */
const STAGE1_ZONE_FRAC = 0.42;

export function ownsExteriorFacility(scene: PropertyScene): boolean {
  return EXTERIOR_FACILITY_CATEGORIES.some((c) => (scene.levels[c] ?? 0) > 0);
}

function padRect(r: ScreenRect, pad: number): ScreenRect {
  return {
    x: Math.max(0, r.x - pad),
    y: Math.max(0, r.y - pad),
    w: r.w + pad * 2,
    h: r.h + pad * 2,
  };
}

/**
 * Purchased exterior footprint for framing only. Asset registration still uses the
 * full reserved zone; early stages must not force the camera to the max garage /
 * food-court envelope. Grows from the arena-facing edge toward the zone's max.
 */
export function exteriorPurchasedFramingBox(
  zoneId: ExteriorZoneId,
  stage: number,
  stageCount: number,
): WorldBox {
  const b = exteriorZone(zoneId).box;
  const maxStage = Math.max(1, stageCount);
  const s = Math.max(1, Math.min(maxStage, Math.floor(stage)));
  const t = maxStage === 1 ? 1 : (s - 1) / (maxStage - 1);
  const frac = STAGE1_ZONE_FRAC + (1 - STAGE1_ZONE_FRAC) * t;
  const w = (b.x1 - b.x0) * frac;
  const d = (b.y1 - b.y0) * frac;
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;

  let x0: number;
  let x1: number;
  let y0: number;
  let y1: number;
  // Grow from the side that faces the court so early lots sit nearer the gym.
  if (cx < COURT_CENTER.x) {
    x1 = b.x1;
    x0 = x1 - w;
  } else {
    x0 = b.x0;
    x1 = x0 + w;
  }
  if (cy > COURT_CENTER.y) {
    y0 = b.y0;
    y1 = y0 + d;
  } else {
    y1 = b.y1;
    y0 = y1 - d;
  }

  const maxH = b.z1 - b.z0;
  // Flat / low structures until the final stage (garage, tower, food court crown).
  const z1 = s >= maxStage ? b.z1 : b.z0 + Math.min(maxH, 0.5 + t * 2);
  return { x0, x1, y0, y1, z0: b.z0, z1 };
}

function placementFramingRect(def: FacilityDef, p: PlacementDef, stage: number, scene: PropertyScene): ScreenRect | null {
  if (p.kind === 'exterior') {
    if (stage < p.fromStage || !p.zone) return null;
    return artworkRect(exteriorPurchasedFramingBox(p.zone, stage, def.stages.length));
  }
  // Interior: use the live layer rect for the purchased stage (class-sized art).
  const idHint = `.${def.category}.${p.key}.`;
  const layer = scene.layers.find(
    (l) => l.category === def.category && l.kind === 'interior' && l.assetId.includes(idHint) && l.stage === stage,
  );
  return layer?.rect ?? null;
}

function installedFacilityRects(scene: PropertyScene): ScreenRect[] {
  const out: ScreenRect[] = [];
  for (const def of FACILITIES) {
    const f = scene.facilities.find((x) => x.category === def.category);
    if (!f || f.level <= 0) continue;
    for (const p of def.placements) {
      const rect = placementFramingRect(def, p, f.stage, scene);
      if (rect) out.push(rect);
    }
    // Detail props actually placed in the scene (small; keep them on screen).
    for (const layer of categoryLayers(scene, def.category)) {
      if (layer.kind === 'prop') out.push(layer.rect);
    }
  }
  return out;
}

/** Current arena mass + court (excludes the full reservation apron so empty lots can zoom in). */
function arenaCoreFocus(scene: PropertyScene): ScreenRect {
  const rects: ScreenRect[] = [artworkRect(scene.architecture.footprint)];
  const court = propertyAsset('court.hardwood');
  if (court) rects.push(court.rect);
  for (const layer of scene.layers) {
    if (layer.kind !== 'arch') continue;
    if (layer.assetId.endsWith('.apron') || layer.assetId.endsWith('.apron_front')) continue;
    rects.push(layer.rect);
  }
  return rectUnion(rects);
}

export function startingViewFocus(
  scene: PropertyScene,
  activeEvent: ConstructionEvent | null = null,
  pad = STARTING_VIEW_PAD_PX,
): ScreenRect {
  const rects: ScreenRect[] = [arenaCoreFocus(scene)];

  if (ownsExteriorFacility(scene)) {
    rects.push(...installedFacilityRects(scene));
  } else {
    // Interior-only purchases still belong on screen with the gym.
    for (const def of FACILITIES) {
      if (EXTERIOR_FACILITY_CATEGORIES.includes(def.category)) continue;
      const f = scene.facilities.find((x) => x.category === def.category);
      if (!f || f.level <= 0) continue;
      for (const p of def.placements) {
        const rect = placementFramingRect(def, p, f.stage, scene);
        if (rect) rects.push(rect);
      }
      for (const layer of categoryLayers(scene, def.category)) {
        if (layer.kind === 'prop') rects.push(layer.rect);
      }
    }
  }

  if (activeEvent) rects.push(activeEvent.focus);

  return padRect(rectUnion(rects), pad);
}

export function fullPropertyFocus(): ScreenRect {
  return propertyFocusRect();
}

/** True when `next` covers more area or extends beyond `prev` (camera should ease out). */
export function focusExpanded(prev: ScreenRect, next: ScreenRect): boolean {
  const prevArea = prev.w * prev.h;
  const nextArea = next.w * next.h;
  if (nextArea > prevArea + 1) return true;
  const prevRight = prev.x + prev.w;
  const prevBottom = prev.y + prev.h;
  const nextRight = next.x + next.w;
  const nextBottom = next.y + next.h;
  return next.x < prev.x - 0.5 || next.y < prev.y - 0.5 || nextRight > prevRight + 0.5 || nextBottom > prevBottom + 0.5;
}
