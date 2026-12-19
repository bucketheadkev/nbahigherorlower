/**
 * Automatic starting view for the property. Projection, coordinates and ownership
 * stay identical to the full-property frame — only the focus rect changes.
 *
 * Rules:
 * - No exterior facilities owned → tighter uniform scale around the current gym / arena.
 * - Otherwise include every installed facility and the active construction site.
 * - Never crop purchased items (focus is a union, never a crop of owned layers).
 * - Callers ease the camera only when the focus bounds expand.
 */

import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { FACILITIES } from './facilities';
import { propertyAsset } from './registry';
import { categoryLayers, propertyFocusRect, type PropertyScene } from './scene';
import { artworkRect, rectUnion, type ScreenRect } from './projection';
import type { ConstructionEvent } from './construction';

/** Categories whose placements sit outside the arena reservation. */
export const EXTERIOR_FACILITY_CATEGORIES: readonly TycoonCategoryCode[] = [
  'ticket_sales',
  'concessions',
  'merchandise',
  'parking',
  'sponsorships',
  'global_expansion',
];

/** Master-px pad around the owned content so edges never clip. */
export const STARTING_VIEW_PAD_PX = 72;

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

function installedFacilityRects(scene: PropertyScene): ScreenRect[] {
  const out: ScreenRect[] = [];
  for (const def of FACILITIES) {
    const f = scene.facilities.find((x) => x.category === def.category);
    if (!f || (f.stage <= 0 && f.detail <= 0 && f.level <= 0)) continue;
    // Installed stages (and detail props) only — skip undeveloped stage-0 dressings.
    for (const layer of categoryLayers(scene, def.category)) {
      if (layer.stage === 0 && layer.kind !== 'prop') continue;
      out.push(layer.rect);
    }
  }
  return out;
}

/**
 * Focus rect for the automatic starting view. Includes the current architecture,
 * every purchased facility (and its detail props), and the active construction
 * site when present.
 */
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
      for (const layer of categoryLayers(scene, def.category)) {
        if (layer.stage === 0 && layer.kind !== 'prop') continue;
        rects.push(layer.rect);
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
