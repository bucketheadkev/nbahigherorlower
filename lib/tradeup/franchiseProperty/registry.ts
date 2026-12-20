/**
 * Franchise property — asset registry.
 *
 * Every artwork layer is a transparent crop of the shared master canvas. Its rect,
 * anchor and draw order are computed from the site plan, never hand-entered, so
 * the manifest, debug renderer and diagrams always agree.
 */

import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import {
  FACILITIES,
  maxCategoryLevelAtArch,
  placementBox,
  reachableStagesForClass,
  stageForLevel,
  type FacilityDef,
  type PlacementDef,
} from './facilities';
import {
  MASTER_RECT,
  artworkRect,
  groundAnchor,
  projectBox,
  type ScreenPoint,
  type ScreenRect,
  type WorldBox,
} from './projection';
import {
  ARENA_ARCHITECTURES,
  ARENA_PLAZA,
  ARENA_RESERVATION,
  COURT_BOX,
  INTERIOR_CLASS_ORDER,
  exteriorZone,
  type ArenaArchitecture,
  type InteriorClass,
} from './sitePlan';

export const PROPERTY_ASSET_ROOT = '/images/franchise-property';
export const PROPERTY_MASTER_ROOT = 'design/franchise-property/masters';

export type AssetGroup = 'env' | 'court' | 'arch' | 'interior' | 'exterior' | 'prop' | 'fx' | 'icon';
export type AssetStatus = 'pending' | 'ready';

export type ArchLayerKind = 'apron' | 'shell_back' | 'floor' | 'roof_frame' | 'shell_front' | 'apron_front';

export interface AssetRegistration {
  /** Master-px correction applied after visual validation of generated art. */
  dx: number;
  dy: number;
  scale: number;
}

export interface PropertyAsset {
  id: string;
  group: AssetGroup;
  /** Runtime path (WebP) relative to /public. */
  file: string;
  /** Master source path (PNG, full resolution) relative to the repo root. */
  master: string;
  /** Registered master-canvas rect. Props, FX and icons use a local rect at (0,0). */
  rect: ScreenRect;
  /** Master-px point that must land on the world anchor (front-centre ground contact). */
  anchor: ScreenPoint;
  worldBox: WorldBox | null;
  z: number;
  transparent: boolean;
  status: AssetStatus;
  /** Required for the Level 1 Neighborhood Gym prototype. */
  prototype: boolean;
  registration: AssetRegistration | null;
  category?: TycoonCategoryCode;
  arch?: number;
  archLayer?: ArchLayerKind;
  interiorClass?: InteriorClass;
  placementKey?: string;
  stage?: number;
  prop?: string;
  note: string;
}

const ARCH_Z: Record<ArchLayerKind, number> = {
  apron: 400,
  shell_back: 410,
  floor: 420,
  roof_frame: 470,
  shell_front: 500,
  apron_front: 505,
};
export const COURT_Z = 430;
export const ENV_BASE_Z = 0;
export const ENV_FOREGROUND_Z = 800;

const runtime = (path: string) => `${PROPERTY_ASSET_ROOT}/${path}.webp`;
const master = (path: string) => `${PROPERTY_MASTER_ROOT}/${path}.png`;
const pad2 = (n: number) => String(n).padStart(2, '0');

export function archFolder(a: ArenaArchitecture): string {
  return `arch/a${pad2(a.arch)}-${a.slug}`;
}

function archLayerBox(a: ArenaArchitecture, kind: ArchLayerKind): WorldBox {
  const f = a.footprint;
  switch (kind) {
    case 'apron':
      return { x0: ARENA_RESERVATION.x0, x1: ARENA_RESERVATION.x1, y0: ARENA_RESERVATION.y0, y1: ARENA_PLAZA.y1, z0: 0, z1: 0.5 };
    case 'apron_front':
      return { x0: ARENA_RESERVATION.x0, x1: ARENA_RESERVATION.x1, y0: f.y1, y1: ARENA_PLAZA.y1, z0: 0, z1: 6 };
    case 'shell_back':
      return { ...f, z1: a.roofHeight };
    case 'floor':
      return { ...f, z1: 0.3 };
    case 'roof_frame':
      return { ...f, z1: a.roofHeight };
    case 'shell_front':
      return { x0: f.x0, x1: f.x1, y0: f.y1 - 4, y1: f.y1, z0: 0, z1: a.frontWallHeight };
  }
}

const ARCH_LAYER_NOTES: Record<ArchLayerKind, string> = {
  apron: 'Flat ground for the whole arena reservation + plaza: lawn, paths, planting ≤ 0.5 m. Unbuilt reservation must read as a finished park.',
  shell_back: 'Back + side walls and back-of-house mass. Nothing in front of the court line.',
  floor: 'Interior floor surround inside the walls. The shared court is drawn on top.',
  roof_frame: 'Open cutaway roof frame / truss. Drops rigging to the class rig plane at the court centre.',
  shell_front:
    'Front (south) facade, entrance and marquee. Must stay ≤ the front wall height so the bowl stays visible. ' +
    'CUTAWAY: a01 shell_front starts y1029 while court.hardwood ends y1063 — opaque facade paint is forbidden in the court X band (≈1428–1772) above the court front edge. Use a transparent cutaway / mask so the court floor stays visible through the open bowl. Bounding-box overlap is not proof of obstruction.',
  apron_front: 'Trees, lamps and planters between the facade and the plaza edge (≤ 6 m). Drawn over the facade base.',
};

const PROTOTYPE_ARCH = 1;

function archAssets(): PropertyAsset[] {
  const kinds = Object.keys(ARCH_Z) as ArchLayerKind[];
  const out: PropertyAsset[] = [];
  for (const a of ARENA_ARCHITECTURES) {
    for (const kind of kinds) {
      const box = archLayerBox(a, kind);
      const path = `${archFolder(a)}/${kind}`;
      const id = `arch.a${pad2(a.arch)}.${kind}`;
      out.push({
        id,
        group: 'arch',
        file: runtime(path),
        master: master(path),
        rect: artworkRect(box),
        anchor: groundAnchor(box),
        worldBox: box,
        z: ARCH_Z[kind],
        transparent: true,
        status: id === 'arch.a01.floor' ? 'ready' : 'pending',
        prototype: a.arch === PROTOTYPE_ARCH,
        registration: null,
        arch: a.arch,
        archLayer: kind,
        note: ARCH_LAYER_NOTES[kind],
      });
    }
  }
  return out;
}

/** Stages a placement needs artwork for (stage 0 = undeveloped dressing). */
function exteriorStagesNeeded(def: FacilityDef, p: PlacementDef): number[] {
  const all = def.stages.map((s) => s.stage).filter((s) => s >= p.fromStage);
  return p.hasDressing ? [0, ...all] : all;
}

function isPrototypeLevelStage(def: FacilityDef, stage: number): boolean {
  if (stage === 0) return true;
  return stageForLevel(def, maxCategoryLevelAtArch(PROTOTYPE_ARCH)) >= stage;
}

function exteriorAssets(): PropertyAsset[] {
  const out: PropertyAsset[] = [];
  for (const def of FACILITIES) {
    for (const p of def.placements) {
      if (p.kind !== 'exterior') continue;
      const zone = exteriorZone(p.zone!);
      const shared = p.key.startsWith('billboard') ? 'billboard' : p.key;
      for (const stage of exteriorStagesNeeded(def, p)) {
        const path = `exterior/${def.category}/${shared}_s${stage}`;
        out.push({
          id: `ext.${def.category}.${p.key}.s${stage}`,
          group: 'exterior',
          file: runtime(path),
          master: master(path),
          rect: artworkRect(zone.box),
          anchor: groundAnchor(zone.box),
          worldBox: zone.box,
          z: p.z,
          transparent: true,
          status: 'pending',
          prototype: isPrototypeLevelStage(def, stage),
          registration: null,
          category: def.category,
          placementKey: p.key,
          stage,
          note:
            stage === 0
              ? `Undeveloped ${zone.label}: finished landscaping, never an empty construction grid.`
              : `${def.stages[stage - 1]!.name}. Painted as a full zone tile (ground + structure).`,
        });
      }
    }
  }
  return out;
}

function interiorAssets(): PropertyAsset[] {
  const out: PropertyAsset[] = [];
  for (const def of FACILITIES) {
    for (const p of def.placements) {
      if (p.kind !== 'interior') continue;
      for (const cls of INTERIOR_CLASS_ORDER) {
        const box = placementBox(p, cls);
        for (const stage of reachableStagesForClass(def, cls)) {
          const path = `interior/${cls}/${def.category}/${p.key}_s${stage}`;
          out.push({
            id: `int.${cls}.${def.category}.${p.key}.s${stage}`,
            group: 'interior',
            file: runtime(path),
            master: master(path),
            rect: artworkRect(box),
            anchor: groundAnchor(box),
            worldBox: box,
            z: p.z,
            transparent: true,
            status: 'pending',
            prototype: cls === 's' && isPrototypeLevelStage(def, stage),
            registration: null,
            category: def.category,
            placementKey: p.key,
            interiorClass: cls,
            stage,
            note: `${def.stages[stage - 1]!.name} — shared by arches ${ARENA_ARCHITECTURES.filter((a) => a.interiorClass === cls)
              .map((a) => a.arch)
              .join(', ')}.`,
          });
        }
      }
    }
  }
  return out;
}

/** Real-world prop sizes (metres): width × depth × height. */
export const PROP_SIZES: Record<string, [number, number, number]> = {
  'section-pennant': [1.2, 0.2, 2.2],
  'queue-rail': [4, 1, 1.6],
  'umbrella-table': [3, 3, 2.6],
  'display-rack': [2.4, 1, 2],
  'camera-rig': [1.6, 1.6, 2.4],
  'sponsor-banner': [3, 0.2, 1.4],
  'suite-glow': [3, 0.4, 2],
  'parked-car': [4.6, 2, 1.5],
  'light-rig': [3, 1, 1.2],
  'market-flag': [1.6, 0.2, 6],
};

export function propLocalBox(prop: string): WorldBox {
  const [w, d, h] = PROP_SIZES[prop] ?? [2, 2, 2];
  return { x0: -w / 2, x1: w / 2, y0: -d / 2, y1: d / 2, z0: 0, z1: h };
}

function localize(rect: ScreenRect, anchor: ScreenPoint): { rect: ScreenRect; anchor: ScreenPoint } {
  return {
    rect: { x: 0, y: 0, w: rect.w, h: rect.h },
    anchor: { x: anchor.x - rect.x, y: anchor.y - rect.y },
  };
}

function propAssets(): PropertyAsset[] {
  return FACILITIES.map((def) => {
    const prop = def.detailProp.prop;
    const box = propLocalBox(prop);
    const { rect, anchor } = localize(artworkRect(box), groundAnchor(box));
    const path = `props/${prop}`;
    return {
      id: `prop.${prop}`,
      group: 'prop' as const,
      file: runtime(path),
      master: master(path),
      rect,
      anchor,
      worldBox: box,
      z: 0,
      transparent: true,
      status: 'pending' as const,
      prototype: true,
      registration: null,
      category: def.category,
      prop,
      note: `${def.detailProp.label}. Placed at deterministic detail slots for in-between levels.`,
    };
  });
}

const FX_SPECS: ReadonlyArray<[string, number, number, boolean, string]> = [
  ['dust-sheet', 2048, 256, true, '8-frame horizontal sheet, 256×256 per frame. Warm beige construction dust puff.'],
  ['sparkle-sheet', 2048, 256, true, '8-frame completion sparkle, white/gold, additive-friendly on dark and light ground.'],
  ['light-bloom', 512, 512, true, 'Soft radial bloom for lights switching on. Premultiplied alpha.'],
  ['scaffold-small', 480, 420, true, 'Scaffold frame for small exterior builds (≤ 12 m wide).'],
  ['scaffold-medium', 900, 640, false, 'Scaffold frame for mid builds (12–30 m wide).'],
  ['scaffold-large', 1400, 900, false, 'Scaffold + crane silhouette for large builds and arena evolutions.'],
];

function fxAssets(): PropertyAsset[] {
  return FX_SPECS.map(([name, w, h, prototype, note]) => {
    const path = `fx/${name}`;
    return {
      id: `fx.${name}`,
      group: 'fx' as const,
      file: runtime(path),
      master: master(path),
      rect: { x: 0, y: 0, w, h },
      anchor: { x: Math.round(w / 2), y: h },
      worldBox: null,
      z: 0,
      transparent: true,
      status: 'pending' as const,
      prototype,
      registration: null,
      note,
    };
  });
}

function iconAssets(): PropertyAsset[] {
  return FACILITIES.map((def) => {
    const path = `icons/${def.category}`;
    return {
      id: `icon.${def.category}`,
      group: 'icon' as const,
      file: runtime(path),
      master: master(path),
      rect: { x: 0, y: 0, w: 512, h: 512 },
      anchor: { x: 256, y: 256 },
      worldBox: null,
      z: 0,
      transparent: true,
      status: 'pending' as const,
      prototype: true,
      registration: null,
      category: def.category,
      note: `Upgrade button icon for ${def.title}. Colourful, dimensional, readable at 32 pt.`,
    };
  });
}

function envAssets(): PropertyAsset[] {
  const foregroundBox: WorldBox = { x0: -14, x1: 254, y0: 118, y1: 150, z0: 0, z1: 6 };
  const fgRect = projectBox(foregroundBox);
  const clip = (r: ScreenRect): ScreenRect => {
    const x = Math.max(0, r.x);
    const y = Math.max(0, r.y);
    return {
      x,
      y,
      w: Math.min(MASTER_RECT.w, r.x + r.w) - x,
      h: Math.min(MASTER_RECT.h, r.y + r.h) - y,
    };
  };
  return [
    {
      id: 'env.base',
      group: 'env',
      file: runtime('env/base'),
      master: master('env/base'),
      rect: { ...MASTER_RECT },
      anchor: { x: 0, y: 0 },
      worldBox: null,
      z: ENV_BASE_Z,
      transparent: false,
      status: 'pending',
      prototype: true,
      registration: null,
      note: 'Opaque full canvas: sky + distant skyline, lot ground, roads, lanes, sidewalks, perimeter planting.',
    },
    {
      id: 'env.foreground',
      group: 'env',
      file: runtime('env/foreground'),
      master: master('env/foreground'),
      rect: clip(fgRect),
      anchor: groundAnchor(foregroundBox),
      worldBox: foregroundBox,
      z: ENV_FOREGROUND_Z,
      transparent: true,
      status: 'pending',
      prototype: true,
      registration: null,
      note: 'Street trees, lamps and hedges along the near side of the boulevard (Y ≥ 118, ≤ 6 m).',
    },
  ];
}

function courtAsset(): PropertyAsset {
  return {
    id: 'court.hardwood',
    group: 'court',
    file: runtime('court/hardwood'),
    master: master('court/hardwood'),
    rect: projectBox(COURT_BOX),
    anchor: groundAnchor(COURT_BOX),
    worldBox: COURT_BOX,
    z: COURT_Z,
    transparent: true,
    status: 'ready',
    prototype: true,
    registration: null,
    note: 'Regulation hardwood court, long axis horizontal. Shared by all ten architectures. Opaque interior; transparent outside the court outline. Scale-test asset installed.',
  };
}

/** Every master + runtime file is installed. Status is not part of the registry signature. */
function buildRegistry(): PropertyAsset[] {
  return [
    ...envAssets(),
    courtAsset(),
    ...archAssets(),
    ...interiorAssets(),
    ...exteriorAssets(),
    ...propAssets(),
    ...fxAssets(),
    ...iconAssets(),
  ].map((a) => ({ ...a, status: 'ready' as const }));
}

export const PROPERTY_ASSETS: readonly PropertyAsset[] = buildRegistry();

const BY_ID = new Map(PROPERTY_ASSETS.map((a) => [a.id, a]));

export function propertyAsset(id: string): PropertyAsset | null {
  return BY_ID.get(id) ?? null;
}

export function interiorAssetId(cls: InteriorClass, category: string, key: string, stage: number): string {
  return `int.${cls}.${category}.${key}.s${stage}`;
}

export function exteriorAssetId(category: string, key: string, stage: number): string {
  return `ext.${category}.${key}.s${stage}`;
}

export function archAssetId(arch: number, kind: ArchLayerKind): string {
  return `arch.a${pad2(arch)}.${kind}`;
}

export const ARCH_LAYER_KINDS = Object.keys(ARCH_Z) as ArchLayerKind[];

/** Changes whenever any id, file, rect or draw order changes. Stamped into the manifest. */
export function registrySignature(assets: readonly PropertyAsset[] = PROPERTY_ASSETS): string {
  const text = assets
    .map((a) => `${a.id}|${a.file}|${a.rect.x},${a.rect.y},${a.rect.w},${a.rect.h}|${a.z}`)
    .join('\n');
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Unique runtime files (billboards share one file across both slots). */
export function uniqueAssetFiles(assets: readonly PropertyAsset[] = PROPERTY_ASSETS): string[] {
  return [...new Set(assets.map((a) => a.file))];
}
