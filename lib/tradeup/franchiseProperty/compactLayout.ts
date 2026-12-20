/**
 * Lab-only compact site-plan experiment.
 *
 * Early parking / concessions sit beside the gym (west/east apron) so starting-view
 * zoom stays readable. Later stages shift/expand into the production reserved lots
 * without covering service lanes, tickets, or billboards. Does not mutate the
 * production registry — remap a scene copy for lab visualization only.
 */

import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import type { ConstructionEvent } from './construction';
import { DETAIL_CONTINUITY } from './detailContinuity';
import { facilityDef } from './facilities';
import { exteriorPurchasedFramingBox, STARTING_VIEW_PAD_PX, startingViewFocus } from './framing';
import {
  artworkRect,
  fitFocus,
  footprintsOverlap,
  rectInside,
  rectUnion,
  type ScreenRect,
  type WorldBox,
} from './projection';
import { propertyAsset } from './registry';
import { buildPropertyScene, type PropertyScene, type SceneLayer } from './scene';
import {
  ARENA_ARCHITECTURES,
  EXTERIOR_ZONES,
  INFRASTRUCTURE,
  exteriorZone,
  type ExteriorZoneId,
} from './sitePlan';

export type PropertyLayoutVariant = 'production' | 'compact';

export const COMPACT_MOVED_CATEGORIES: readonly TycoonCategoryCode[] = ['parking', 'concessions'];

/**
 * Compact footprints by zone + visual stage (1-indexed arrays).
 * Parking/concessions: stage 1 on the apron beside the gym; later stages occupy
 * the production reserved lots (shift across the service lane — not nested).
 */
export const COMPACT_ZONE_STAGES: Record<ExteriorZoneId, readonly WorldBox[]> = {
  parking: [
    // s1 — near arena west apron (lab only); later stages jump into the reserved lot
    { x0: 72, x1: 92, y0: 70, y1: 84, z0: 0, z1: 0.5 },
    { x0: 36, x1: 62, y0: 80, y1: 100, z0: 0, z1: 0.5 },
    { x0: 10, x1: 62, y0: 78, y1: 104, z0: 0, z1: 1 },
    exteriorZone('parking').box,
  ],
  food: [
    { x0: 148, x1: 168, y0: 70, y1: 84, z0: 0, z1: 0.5 },
    { x0: 182, x1: 210, y0: 88, y1: 102, z0: 0, z1: 0.5 },
    { x0: 182, x1: 228, y0: 82, y1: 104, z0: 0, z1: 3 },
    exteriorZone('food').box,
  ],
  store: [
    { x0: 182, x1: 210, y0: 14, y1: 32, z0: 0, z1: 4 },
    { x0: 182, x1: 224, y0: 12, y1: 34, z0: 0, z1: 8 },
    { x0: 182, x1: 232, y0: 10, y1: 34, z0: 0, z1: 12 },
    exteriorZone('store').box,
  ],
  tickets: [
    { x0: 108, x1: 132, y0: 92, y1: 100, z0: 0, z1: 3 },
    { x0: 102, x1: 138, y0: 90, y1: 102, z0: 0, z1: 5 },
    { x0: 100, x1: 140, y0: 90, y1: 104, z0: 0, z1: 7 },
    exteriorZone('tickets').box,
  ],
  advertising: [
    { x0: 100, x1: 140, y0: 85, y1: 89, z0: 0, z1: 3 },
    { x0: 90, x1: 150, y0: 84, y1: 90, z0: 0, z1: 5 },
    { x0: 80, x1: 160, y0: 84, y1: 90, z0: 0, z1: 8 },
    exteriorZone('advertising').box,
  ],
  training: [
    { x0: 20, x1: 50, y0: 14, y1: 30, z0: 0, z1: 4 },
    { x0: 10, x1: 54, y0: 12, y1: 32, z0: 0, z1: 8 },
    { x0: 6, x1: 56, y0: 10, y1: 34, z0: 0, z1: 12 },
    exteriorZone('training').box,
  ],
  media: [
    { x0: 12, x1: 44, y0: 38, y1: 50, z0: 0, z1: 4 },
    { x0: 8, x1: 50, y0: 36, y1: 52, z0: 0, z1: 8 },
    { x0: 4, x1: 52, y0: 36, y1: 54, z0: 0, z1: 10 },
    exteriorZone('media').box,
  ],
  headquarters: [
    { x0: 12, x1: 46, y0: 58, y1: 72, z0: 0, z1: 6 },
    { x0: 8, x1: 52, y0: 56, y1: 74, z0: 0, z1: 12 },
    { x0: 4, x1: 54, y0: 56, y1: 76, z0: 0, z1: 16 },
    exteriorZone('headquarters').box,
  ],
  entertainment: [
    { x0: 190, x1: 224, y0: 38, y1: 52, z0: 0, z1: 4 },
    { x0: 186, x1: 230, y0: 36, y1: 54, z0: 0, z1: 8 },
    { x0: 182, x1: 234, y0: 36, y1: 56, z0: 0, z1: 12 },
    exteriorZone('entertainment').box,
  ],
  hotel: [
    { x0: 190, x1: 226, y0: 60, y1: 74, z0: 0, z1: 8 },
    { x0: 184, x1: 232, y0: 58, y1: 78, z0: 0, z1: 14 },
    { x0: 180, x1: 234, y0: 58, y1: 80, z0: 0, z1: 20 },
    exteriorZone('hotel').box,
  ],
};

export function compactStageBox(zoneId: ExteriorZoneId, stage: number): WorldBox {
  const rows = COMPACT_ZONE_STAGES[zoneId];
  if (!rows?.length) return exteriorZone(zoneId).box;
  const idx = Math.max(0, Math.min(rows.length - 1, Math.floor(stage) - 1));
  return rows[idx]!;
}

export function compactPurchasedFramingBox(zoneId: ExteriorZoneId, stage: number): WorldBox {
  return compactStageBox(zoneId, stage);
}

function hardObstacles(): WorldBox[] {
  return [
    INFRASTRUCTURE.westServiceLane,
    INFRASTRUCTURE.eastServiceLane,
    INFRASTRUCTURE.serviceRoad,
    INFRASTRUCTURE.boulevard,
    exteriorZone('tickets').box,
  ];
}

/** Max arena footprint — early apron pads may sit in the plaza band (Y 68–90) only. */
function inAllowedApronBand(box: WorldBox): boolean {
  return box.y0 >= 68 && box.y1 <= 90 && box.x0 >= 70 && box.x1 <= 170;
}

export interface CompactCollisionReport {
  ok: boolean;
  issues: string[];
  expansionNotes: string[];
}

export function validateCompactLayout(): CompactCollisionReport {
  const issues: string[] = [];
  const expansionNotes: string[] = [];
  const hard = hardObstacles();
  const maxArch = ARENA_ARCHITECTURES[ARENA_ARCHITECTURES.length - 1]!.footprint;

  for (const zone of EXTERIOR_ZONES) {
    const stages = COMPACT_ZONE_STAGES[zone.id];
    if (!stages?.length) continue;
    for (let i = 0; i < stages.length; i += 1) {
      const box = stages[i]!;
      const stage = i + 1;
      for (const h of hard) {
        if (footprintsOverlap(box, h)) {
          // A zone may use its own production envelope (tickets / billboards).
          if (h === exteriorZone(zone.id).box) continue;
          issues.push(`${zone.id} s${stage} overlaps ${obstacleLabel(h)}`);
        }
      }
      if (footprintsOverlap(box, maxArch) && !inAllowedApronBand(box)) {
        issues.push(`${zone.id} s${stage} overlaps max arena footprint outside the plaza band`);
      }
      if (i > 0) {
        const prev = stages[i - 1]!;
        const nested =
          box.x0 <= prev.x0 + 0.05 &&
          box.x1 >= prev.x1 - 0.05 &&
          box.y0 <= prev.y0 + 0.05 &&
          box.y1 >= prev.y1 - 0.05;
        if (!nested) {
          expansionNotes.push(
            `${zone.id}: s${i}→s${stage} shifts toward the production reservation (crosses service lane gap; not nested).`,
          );
        }
      }
    }
  }

  const park = COMPACT_ZONE_STAGES.parking;
  const food = COMPACT_ZONE_STAGES.food;
  for (let i = 0; i < park.length; i += 1) {
    for (let j = 0; j < food.length; j += 1) {
      if (footprintsOverlap(park[i]!, food[j]!)) {
        issues.push(`parking s${i + 1} overlaps food s${j + 1}`);
      }
    }
  }

  for (let i = 0; i < park.length; i += 1) {
    for (let j = 0; j < COMPACT_ZONE_STAGES.headquarters.length; j += 1) {
      if (footprintsOverlap(park[i]!, COMPACT_ZONE_STAGES.headquarters[j]!)) {
        issues.push(`parking s${i + 1} overlaps headquarters s${j + 1}`);
      }
    }
  }

  return { ok: issues.length === 0, issues: [...new Set(issues)], expansionNotes: [...new Set(expansionNotes)] };
}

function obstacleLabel(b: WorldBox): string {
  if (b === INFRASTRUCTURE.westServiceLane) return 'west service lane';
  if (b === INFRASTRUCTURE.eastServiceLane) return 'east service lane';
  if (b === INFRASTRUCTURE.serviceRoad) return 'service road';
  if (b === INFRASTRUCTURE.boulevard) return 'boulevard';
  if (b === exteriorZone('tickets').box) return 'tickets';
  if (b === exteriorZone('advertising').box) return 'advertising';
  return 'obstacle';
}

function zoneForExteriorAssetId(assetId: string): ExteriorZoneId | null {
  const m = /^ext\.([a-z_]+)\./.exec(assetId);
  if (!m) return null;
  const def = facilityDef(m[1]!);
  if (!def) return null;
  const p = def.placements.find((x) => x.kind === 'exterior' && assetId.includes(`.${x.key}.`));
  return p?.zone ?? null;
}

function compactDetailAnchors(box: WorldBox, count: number): WorldBox[] {
  const w = box.x1 - box.x0;
  const d = box.y1 - box.y0;
  const fractions: Array<[number, number]> = [
    [0.28, 0.72],
    [0.72, 0.72],
    [0.5, 0.88],
  ];
  const out: WorldBox[] = [];
  for (let i = 0; i < count; i += 1) {
    const [fx, fy] = fractions[i % fractions.length]!;
    const cx = box.x0 + w * fx;
    const cy = box.y0 + d * fy;
    out.push({ x0: cx - 1.2, x1: cx + 1.2, y0: cy - 1, y1: cy + 1, z0: box.z0, z1: box.z0 + 1.5 });
  }
  return out;
}

/** Remap exterior purchased layers onto compact footprints (placeholders stay pending). */
export function applyCompactLayout(scene: PropertyScene): PropertyScene {
  const propCursor = new Map<string, number>();
  const layers: SceneLayer[] = scene.layers.map((layer) => {
    if (layer.kind === 'exterior' && layer.stage != null && layer.stage > 0) {
      const zone = zoneForExteriorAssetId(layer.assetId);
      if (!zone) return layer;
      const box = compactStageBox(zone, layer.stage);
      return { ...layer, worldBox: box, rect: artworkRect(box) };
    }
    if (layer.kind === 'prop' && layer.category) {
      const fac = scene.facilities.find((f) => f.category === layer.category);
      const def = facilityDef(layer.category);
      const zone = def?.placements.find((p) => p.kind === 'exterior')?.zone;
      if (!fac || fac.stage <= 0 || !zone) return layer;
      const box = compactStageBox(zone, fac.stage);
      const idx = propCursor.get(layer.category) ?? 0;
      propCursor.set(layer.category, idx + 1);
      const anchors = compactDetailAnchors(box, Math.max(fac.detail, idx + 1));
      const anchor = anchors[idx] ?? anchors[0]!;
      return { ...layer, worldBox: anchor, rect: artworkRect(anchor) };
    }
    return layer;
  });
  return { ...scene, layers, signature: `${scene.signature}|compact` };
}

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

function padRect(r: ScreenRect, pad: number): ScreenRect {
  return {
    x: Math.max(0, r.x - pad),
    y: Math.max(0, r.y - pad),
    w: r.w + pad * 2,
    h: r.h + pad * 2,
  };
}

/** Starting-view focus using compact purchased footprints (lab experiment). */
export function startingViewFocusCompact(
  scene: PropertyScene,
  activeEvent: ConstructionEvent | null = null,
  pad = STARTING_VIEW_PAD_PX,
): ScreenRect {
  const remapped = applyCompactLayout(scene);
  const rects: ScreenRect[] = [arenaCoreFocus(remapped)];
  for (const f of remapped.facilities) {
    if (f.level <= 0 || f.stage <= 0) continue;
    const def = facilityDef(f.category);
    if (!def) continue;
    for (const p of def.placements) {
      if (p.kind === 'exterior' && p.zone && f.stage >= p.fromStage) {
        rects.push(artworkRect(compactStageBox(p.zone, f.stage)));
      }
    }
    for (const layer of remapped.layers) {
      if (layer.category === f.category && layer.kind === 'prop') rects.push(layer.rect);
      if (layer.category === f.category && layer.kind === 'interior' && layer.stage === f.stage) {
        rects.push(layer.rect);
      }
    }
  }
  if (activeEvent) rects.push(activeEvent.focus);
  return padRect(rectUnion(rects), pad);
}

export function framingBoxForLayout(
  layout: PropertyLayoutVariant,
  zoneId: ExteriorZoneId,
  stage: number,
  stageCount: number,
): WorldBox {
  return layout === 'compact'
    ? compactPurchasedFramingBox(zoneId, stage)
    : exteriorPurchasedFramingBox(zoneId, stage, stageCount);
}

/** Scale comparison helper for the lab. */
export function compactScaleGain(
  scene: PropertyScene,
  viewportW: number,
  viewportH: number,
): { production: number; compact: number } {
  const prod = fitFocus(viewportW, viewportH, startingViewFocus(scene));
  const comp = fitFocus(viewportW, viewportH, startingViewFocusCompact(scene));
  return { production: prod.scale, compact: comp.scale };
}

export interface CompactStageReplaySpec {
  category: 'parking' | 'concessions';
  zone: ExteriorZoneId;
  /** Category level at the end of stage 1 (includes detail props). */
  fromLevel: number;
  /** Category level that unlocks stage 2. */
  toLevel: number;
  fromStage: number;
  toStage: number;
  fromBox: WorldBox;
  toBox: WorldBox;
  propsAbsorbed: number;
  prop: string;
  /** Stages do not nest — footprint relocates across the service lane. */
  relocates: boolean;
}

/** Lab replay: Parking L3→L4 (stage 1→2) and Concessions L2→L3 (stage 1→2). */
export function compactStageReplaySpec(category: 'parking' | 'concessions'): CompactStageReplaySpec {
  const def = facilityDef(category)!;
  const continuity = DETAIL_CONTINUITY.find((t) => t.category === category && t.fromStage === 1 && t.toStage === 2)!;
  const zone = def.placements.find((p) => p.kind === 'exterior')!.zone!;
  return {
    category,
    zone,
    fromLevel: continuity.fromLevel,
    toLevel: continuity.toLevel,
    fromStage: 1,
    toStage: 2,
    fromBox: compactStageBox(zone, 1),
    toBox: compactStageBox(zone, 2),
    propsAbsorbed: continuity.propsBefore,
    prop: continuity.prop,
    relocates: true,
  };
}

export interface CompactReplayVisualReport {
  category: 'parking' | 'concessions';
  overlapsLane: boolean;
  footprintsOverlapEachOther: boolean;
  clippedAt375: boolean;
  clippedAt390: boolean;
  propsAbsorbed: number;
  prop: string;
  propAccounting: string;
  issues: string[];
  ok: boolean;
}

/** Overlap / clipping / absorbed-prop accounting for a compact stage 1→2 replay. */
export function analyzeCompactStageReplay(category: 'parking' | 'concessions'): CompactReplayVisualReport {
  const spec = compactStageReplaySpec(category);
  const issues: string[] = [];
  const overlapsLane =
    footprintsOverlap(spec.toBox, INFRASTRUCTURE.westServiceLane) ||
    footprintsOverlap(spec.toBox, INFRASTRUCTURE.eastServiceLane) ||
    footprintsOverlap(spec.fromBox, INFRASTRUCTURE.westServiceLane) ||
    footprintsOverlap(spec.fromBox, INFRASTRUCTURE.eastServiceLane);
  if (overlapsLane) issues.push(`${category}: footprint overlaps a service lane`);

  const footprintsOverlapEachOther = footprintsOverlap(spec.fromBox, spec.toBox);
  // Relocation is expected to be non-overlapping; overlapping would hide the move.
  if (footprintsOverlapEachOther) {
    issues.push(`${category}: s1 and s2 footprints overlap — relocation will be hard to read`);
  }

  const before = buildPropertyScene({
    owned: true,
    upgradeLevels: { [category]: spec.fromLevel },
  });
  const after = buildPropertyScene({
    owned: true,
    upgradeLevels: { [category]: spec.toLevel },
  });
  const focusBefore = startingViewFocusCompact(before);
  const focusAfter = startingViewFocusCompact(after);
  const fromRect = artworkRect(spec.fromBox);
  const toRect = artworkRect(spec.toBox);
  // Focus is in master px — purchased footprints must stay inside it (no crop).
  const clippedAt375 = !rectInside(fromRect, focusBefore) || !rectInside(toRect, focusAfter);
  const clippedAt390 = clippedAt375; // same master focus; phone size only changes fit scale
  if (!rectInside(fromRect, focusBefore)) {
    issues.push(`${category}: stage-1 footprint clips outside compact starting focus`);
  }
  if (!rectInside(toRect, focusAfter)) {
    issues.push(`${category}: stage-2 footprint clips outside compact starting focus`);
  }

  const fBefore = before.facilities.find((f) => f.category === category)!;
  const fAfter = after.facilities.find((f) => f.category === category)!;
  if (fBefore.stage !== 1 || fAfter.stage !== 2) {
    issues.push(`${category}: expected stages 1→2, got ${fBefore.stage}→${fAfter.stage}`);
  }
  if (fBefore.detail !== spec.propsAbsorbed) {
    issues.push(`${category}: expected ${spec.propsAbsorbed} detail props before, got ${fBefore.detail}`);
  }
  if (fAfter.detail !== 0) {
    issues.push(`${category}: stage-2 should reset detail props to 0 (absorb), got ${fAfter.detail}`);
  }

  const propAccounting =
    spec.propsAbsorbed === 0
      ? `No detail props at L${spec.fromLevel}; stage-2 plate replaces stage-1 with no absorb.`
      : `${spec.propsAbsorbed}× ${spec.prop} visible at L${spec.fromLevel} must be painted into compact stage-2 art (absorbed). Runtime drops detail layers at the threshold. Visual art test still pending.`;

  const issuesUnique = [...new Set(issues)];
  return {
    category,
    overlapsLane,
    footprintsOverlapEachOther,
    clippedAt375,
    clippedAt390,
    propsAbsorbed: spec.propsAbsorbed,
    prop: spec.prop,
    propAccounting,
    issues: issuesUnique,
    ok: issuesUnique.length === 0,
  };
}
