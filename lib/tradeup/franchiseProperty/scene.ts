/**
 * Franchise property — deterministic scene generation.
 *
 * The rendered property is a pure function of the server-confirmed
 * `tycoon_ownership.upgrade_levels`. No client-only state contributes to which
 * facilities exist, so account switches, restarts, device changes and offline
 * recovery all rebuild the identical scene from the same snapshot.
 */

import type { TycoonSnapshot } from '@/lib/account/tycoonCloud';
import { TYCOON_CATEGORIES, type TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import {
  FACILITIES,
  clampCategoryLevel,
  detailForLevel,
  detailSlots,
  stageForLevel,
  type FacilityDef,
} from './facilities';
import { franchiseLevelProgress, type FranchiseLevelProgress } from './franchiseLevel';
import { CONTENT_BOUNDS } from './contentBounds';
import { project, rectUnion, type ScreenRect, type WorldBox, type WorldPoint } from './projection';
import {
  ARCH_LAYER_KINDS,
  archAssetId,
  exteriorAssetId,
  interiorAssetId,
  propertyAsset,
  type PropertyAsset,
} from './registry';
import { architectureForUpgrades, type ArenaArchitecture, type InteriorClass } from './sitePlan';

export type SceneLayerKind = 'env' | 'court' | 'arch' | 'interior' | 'exterior' | 'prop';

export interface SceneLayer {
  /** Stable layer id (unique within a scene). */
  id: string;
  assetId: string;
  file: string;
  kind: SceneLayerKind;
  /** Placed master-canvas rect. */
  rect: ScreenRect;
  z: number;
  worldBox: WorldBox | null;
  category?: TycoonCategoryCode;
  stage?: number;
  status: PropertyAsset['status'];
}

export interface FacilityState {
  category: TycoonCategoryCode;
  title: string;
  level: number;
  stage: number;
  stageName: string | null;
  detail: number;
}

export interface PropertySceneInput {
  owned: boolean;
  upgradeLevels: Readonly<Record<string, unknown>> | null | undefined;
  /** Server arena stage, used only to flag drift. */
  serverArenaLevel?: number | null;
}

export interface PropertyScene {
  owned: boolean;
  upgrades: number;
  levels: Record<TycoonCategoryCode, number>;
  franchise: FranchiseLevelProgress;
  architecture: ArenaArchitecture;
  interiorClass: InteriorClass;
  facilities: FacilityState[];
  layers: SceneLayer[];
  /** Stable hash of the layer list. Equal scenes always share a signature. */
  signature: string;
  warnings: string[];
}

export function normalizeUpgradeLevels(
  raw: Readonly<Record<string, unknown>> | null | undefined,
): Record<TycoonCategoryCode, number> {
  const out = {} as Record<TycoonCategoryCode, number>;
  for (const c of TYCOON_CATEGORIES) out[c.code] = clampCategoryLevel(raw?.[c.code] ?? 0);
  return out;
}

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function layerFromAsset(assetId: string, layerId = assetId, extra?: Partial<SceneLayer>): SceneLayer {
  const asset = propertyAsset(assetId);
  if (!asset) throw new Error(`Missing property asset ${assetId}`);
  return {
    id: layerId,
    assetId,
    file: asset.file,
    kind: asset.group as SceneLayerKind,
    rect: asset.rect,
    z: asset.z,
    worldBox: asset.worldBox,
    category: asset.category,
    stage: asset.stage,
    status: asset.status,
    ...extra,
  };
}

function propLayer(def: FacilityDef, slot: WorldPoint, index: number, z: number): SceneLayer {
  const assetId = `prop.${def.detailProp.prop}`;
  const asset = propertyAsset(assetId)!;
  const at = project(slot);
  return layerFromAsset(assetId, `${assetId}@${def.category}.${index}`, {
    kind: 'prop',
    rect: {
      x: Math.round(at.x - asset.anchor.x),
      y: Math.round(at.y - asset.anchor.y),
      w: asset.rect.w,
      h: asset.rect.h,
    },
    z: z + 1,
    worldBox: {
      x0: slot.x + asset.worldBox!.x0,
      x1: slot.x + asset.worldBox!.x1,
      y0: slot.y + asset.worldBox!.y0,
      y1: slot.y + asset.worldBox!.y1,
      z0: slot.z,
      z1: slot.z + asset.worldBox!.z1,
    },
    category: def.category,
  });
}

export function buildPropertyScene(input: PropertySceneInput): PropertyScene {
  const levels = input.owned ? normalizeUpgradeLevels(input.upgradeLevels) : normalizeUpgradeLevels(null);
  const upgrades = Object.values(levels).reduce((s, n) => s + n, 0);
  const architecture = architectureForUpgrades(upgrades);
  const interiorClass = architecture.interiorClass;
  const warnings: string[] = [];
  if (
    input.owned &&
    input.serverArenaLevel != null &&
    Math.floor(input.serverArenaLevel) !== architecture.arch
  ) {
    warnings.push(
      `server arena level ${input.serverArenaLevel} ≠ derived ${architecture.arch}; rendering from upgrade_levels`,
    );
  }

  const layers: SceneLayer[] = [layerFromAsset('env.base'), layerFromAsset('court.hardwood')];
  for (const kind of ARCH_LAYER_KINDS) layers.push(layerFromAsset(archAssetId(architecture.arch, kind)));

  const facilities: FacilityState[] = [];
  for (const def of FACILITIES) {
    const level = levels[def.category];
    const stage = stageForLevel(def, level);
    const detail = detailForLevel(def, level);
    facilities.push({
      category: def.category,
      title: def.title,
      level,
      stage,
      stageName: stage > 0 ? def.stages[stage - 1]!.name : null,
      detail,
    });

    def.placements.forEach((p, i) => {
      if (p.kind === 'interior') {
        if (stage >= p.fromStage) layers.push(layerFromAsset(interiorAssetId(interiorClass, def.category, p.key, stage)));
      } else if (stage >= p.fromStage) {
        layers.push(layerFromAsset(exteriorAssetId(def.category, p.key, stage)));
      } else if (p.hasDressing) {
        layers.push(layerFromAsset(exteriorAssetId(def.category, p.key, 0)));
      }
      if (i === 0 && detail > 0) {
        detailSlots(p, interiorClass, detail).forEach((slot, n) => layers.push(propLayer(def, slot, n, p.z)));
      }
    });
  }

  layers.push(layerFromAsset('env.foreground'));
  layers.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return {
    owned: input.owned,
    upgrades,
    levels,
    franchise: franchiseLevelProgress(upgrades),
    architecture,
    interiorClass,
    facilities,
    layers,
    signature: hash(layers.map((l) => `${l.id}:${l.rect.x},${l.rect.y}`).join('|')),
    warnings,
  };
}

export function sceneInputFromSnapshot(state: TycoonSnapshot | null | undefined): PropertySceneInput {
  const owned = state?.owned ?? null;
  return {
    owned: Boolean(owned),
    upgradeLevels: owned?.upgradeLevels ?? null,
    serverArenaLevel: owned?.level ?? null,
  };
}

export function categoryLayers(scene: PropertyScene, category: TycoonCategoryCode): SceneLayer[] {
  return scene.layers.filter((l) => l.category === category);
}

/** Master-px rect that a localized animation for this category may touch. */
export function categoryFocusRect(scene: PropertyScene, category: TycoonCategoryCode): ScreenRect | null {
  const rects = categoryLayers(scene, category).map((l) => {
    const b = CONTENT_BOUNDS[l.assetId];
    return b ? { x: b[0], y: b[1], w: b[2], h: b[3] } : l.rect;
  });
  return rects.length ? rectUnion(rects) : null;
}

export function architectureFocusRect(scene: PropertyScene): ScreenRect {
  return rectUnion(scene.layers.filter((l) => l.kind === 'arch').map((l) => l.rect));
}

/** Everything permanent that must stay on screen at any viewport (max footprints). */
export function propertyFocusRect(): ScreenRect {
  const ids = [
    'arch.a10.shell_back',
    'ext.parking.lot.s4',
    'ext.concessions.food.s4',
    'ext.merchandise.retail.s4',
    'ext.ticket_sales.gate.s4',
    'ext.arena_capacity.building.s4',
    'ext.broadcasting.building.s4',
    'ext.global_expansion.building.s4',
    'ext.luxury_suites.building.s4',
    'ext.entertainment.building.s4',
    'ext.sponsorships.boards.s4',
  ];
  const rects = ids.map((id) => propertyAsset(id)?.rect).filter(Boolean) as import('./projection').ScreenRect[];
  if (!rects.length) return propertyAsset('arch.a10.shell_back')!.rect;
  return rectUnion(rects);
}
