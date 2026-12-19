/**
 * Franchise property — independent facility catalogue.
 *
 * Each upgrade category owns one or more placements. A placement is either an
 * exterior zone (architecture-independent artwork) or an interior placement whose
 * artwork is shared by every architecture in the same interior size class.
 *
 * Visual stages are derived from the category's confirmed level (0–10). Levels that
 * do not cross a stage threshold add a detail prop inside the current stage, so
 * every purchase changes the picture.
 */

import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { TYCOON_CATEGORY_MAX_LEVEL, TYCOON_TOTAL_UPGRADES } from '@/lib/tradeup/tycoon/config';
import type { WorldBox, WorldPoint } from './projection';
import {
  ARENA_ARCHITECTURES,
  INTERIOR_CLASSES,
  exteriorZone,
  type ExteriorZoneId,
  type InteriorClass,
} from './sitePlan';

export interface VisualStage {
  stage: number;
  /** Category level at which this stage appears. */
  atLevel: number;
  name: string;
}

export type PlacementKind = 'exterior' | 'interior';

export interface PlacementDef {
  /** Unique within the category, used in asset ids. */
  key: string;
  kind: PlacementKind;
  /** Exterior only. */
  zone?: ExteriorZoneId;
  /** Interior box factors relative to the class bounds height. */
  interiorZ?: { z0: number; z1: number; rigOffset?: number };
  /** Lowest stage this placement renders. Below it, the placement is absent (exterior shows the stage-0 dressing). */
  fromStage: number;
  /** Draw order inside the arena stack (interior) or the zone band (exterior). */
  z: number;
  /** Exterior placements with a stage-0 undeveloped dressing. */
  hasDressing: boolean;
}

export interface DetailPropDef {
  prop: string;
  label: string;
}

export interface FacilityDef {
  category: TycoonCategoryCode;
  title: string;
  stages: readonly VisualStage[];
  placements: readonly PlacementDef[];
  detailProp: DetailPropDef;
}

const ext = (
  key: string,
  zone: ExteriorZoneId,
  fromStage = 1,
  hasDressing = true,
): PlacementDef => ({
  key,
  kind: 'exterior',
  zone,
  fromStage,
  z: exteriorZone(zone).z,
  hasDressing,
});

const int = (key: string, z: number, z0: number, z1: number, rigOffset?: number): PlacementDef => ({
  key,
  kind: 'interior',
  interiorZ: { z0, z1, rigOffset },
  fromStage: 1,
  z,
  hasDressing: false,
});

function stages(rows: ReadonlyArray<[number, string]>): VisualStage[] {
  return rows.map(([atLevel, name], i) => ({ stage: i + 1, atLevel, name }));
}

/** Interior draw order inside the arena stack (between floor 420 and front shell 500). */
export const INTERIOR_Z = {
  capacity: 440,
  sponsors: 450,
  suites: 460,
  broadcast: 480,
  entertainment: 490,
} as const;

export const FACILITIES: readonly FacilityDef[] = [
  {
    category: 'arena_capacity',
    title: 'Capacity',
    stages: stages([
      [1, 'Basic wooden benches'],
      [3, 'Expanded bleachers'],
      [5, 'Individual stadium seating'],
      [8, 'Multiple seating tiers'],
      [10, 'Premium professional seating'],
    ]),
    placements: [int('bowl', INTERIOR_Z.capacity, 0, 0.55)],
    detailProp: { prop: 'section-pennant', label: 'Team-colour section pennant' },
  },
  {
    category: 'ticket_sales',
    title: 'Tickets',
    stages: stages([
      [1, 'Small ticket booth'],
      [4, 'Expanded ticket windows'],
      [7, 'Dedicated ticket office'],
      [10, 'Professional entrance gates'],
    ]),
    placements: [ext('gate', 'tickets')],
    detailProp: { prop: 'queue-rail', label: 'Queue rail with team flag' },
  },
  {
    category: 'concessions',
    title: 'Concessions',
    stages: stages([
      [1, 'Small popcorn stand'],
      [3, 'Food kiosk'],
      [5, 'Expanded concession building'],
      [8, 'Restaurant'],
      [10, 'Premium food court'],
    ]),
    placements: [ext('food', 'concessions')],
    detailProp: { prop: 'umbrella-table', label: 'Umbrella table' },
  },
  {
    category: 'merchandise',
    title: 'Merchandise',
    stages: stages([
      [1, 'Merchandise cart'],
      [4, 'Small merchandise kiosk'],
      [7, 'Team store'],
      [10, 'Flagship retail building'],
    ]),
    placements: [ext('retail', 'merchandise')],
    detailProp: { prop: 'display-rack', label: 'Jersey display rack' },
  },
  {
    category: 'broadcasting',
    title: 'Broadcast',
    stages: stages([
      [1, 'Courtside camera equipment'],
      [3, 'Basic digital scoreboard'],
      [5, 'Professional broadcasting equipment'],
      [8, 'Suspended jumbotron'],
      [10, 'Premium multi-screen display'],
    ]),
    placements: [int('rig', INTERIOR_Z.broadcast, 0, 0, 1)],
    detailProp: { prop: 'camera-rig', label: 'Extra camera position' },
  },
  {
    category: 'sponsorships',
    title: 'Sponsors',
    stages: stages([
      [1, 'Small advertising banners'],
      [4, 'Courtside advertisements'],
      [7, 'Professional advertising boards'],
      [10, 'Illuminated LED ribbons'],
    ]),
    placements: [
      int('bowl', INTERIOR_Z.sponsors, 0, 0.7),
      { ...ext('billboard-left', 'sponsor_billboard_left', 3), hasDressing: false },
      { ...ext('billboard-right', 'sponsor_billboard_right', 3), hasDressing: false },
    ],
    detailProp: { prop: 'sponsor-banner', label: 'Sponsor banner' },
  },
  {
    category: 'luxury_suites',
    title: 'Luxury Suites',
    stages: stages([
      [1, 'Reserved seating'],
      [4, 'Private viewing sections'],
      [7, 'Enclosed private boxes'],
      [10, 'Premium luxury suites'],
    ]),
    placements: [int('upper', INTERIOR_Z.suites, 0.3, 0.95)],
    detailProp: { prop: 'suite-glow', label: 'Lit suite window' },
  },
  {
    category: 'parking',
    title: 'Parking',
    stages: stages([
      [1, 'Small paved parking area'],
      [4, 'Expanded parking lot'],
      [7, 'Large organized parking facility'],
      [10, 'Multistory parking garage'],
    ]),
    placements: [ext('lot', 'parking')],
    detailProp: { prop: 'parked-car', label: 'Parked car' },
  },
  {
    category: 'entertainment',
    title: 'Entertainment',
    stages: stages([
      [1, 'Basic arena lighting'],
      [4, 'Improved lighting systems'],
      [7, 'Professional spotlights'],
      [10, 'Advanced arena production equipment'],
    ]),
    placements: [int('rig', INTERIOR_Z.entertainment, 0, 0, 2)],
    detailProp: { prop: 'light-rig', label: 'Extra light rig' },
  },
  {
    category: 'global_expansion',
    title: 'Global Reach',
    stages: stages([
      [1, 'Local branding'],
      [4, 'Regional branding'],
      [7, 'International flags'],
      [10, 'Global media displays'],
    ]),
    placements: [
      ext('plaza', 'global'),
      { ...ext('flags', 'global_perimeter', 3), hasDressing: false },
    ],
    detailProp: { prop: 'market-flag', label: 'New market flag' },
  },
];

export function facilityDef(category: string): FacilityDef | null {
  return FACILITIES.find((f) => f.category === category) ?? null;
}

export function clampCategoryLevel(level: unknown): number {
  const n = Math.floor(Number(level));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(TYCOON_CATEGORY_MAX_LEVEL, n));
}

/** Visual stage (0 = undeveloped) for a confirmed category level. */
export function stageForLevel(def: FacilityDef, level: number): number {
  const n = clampCategoryLevel(level);
  let stage = 0;
  for (const s of def.stages) {
    if (n >= s.atLevel) stage = s.stage;
  }
  return stage;
}

/** Detail props shown inside the current stage (0 at a stage threshold). */
export function detailForLevel(def: FacilityDef, level: number): number {
  const n = clampCategoryLevel(level);
  const stage = stageForLevel(def, n);
  if (stage === 0) return 0;
  return n - def.stages[stage - 1]!.atLevel;
}

export function maxDetailForFacility(def: FacilityDef): number {
  let max = 0;
  for (let i = 0; i < def.stages.length; i += 1) {
    const next = def.stages[i + 1]?.atLevel ?? TYCOON_CATEGORY_MAX_LEVEL + 1;
    max = Math.max(max, next - def.stages[i]!.atLevel - 1);
  }
  return max;
}

/** World box of a placement for a given interior class (interior) or its zone (exterior). */
export function placementBox(p: PlacementDef, interiorClass: InteriorClass): WorldBox {
  if (p.kind === 'exterior') return exteriorZone(p.zone!).box;
  const spec = INTERIOR_CLASSES[interiorClass];
  const b = spec.bounds;
  const wall = b.z1;
  const iz = p.interiorZ!;
  const z1 = iz.rigOffset != null ? spec.rigHeight + iz.rigOffset : wall * iz.z1;
  return { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, z0: wall * iz.z0, z1 };
}

/** Deterministic detail-prop anchor points (world) for a placement. */
export function detailSlots(p: PlacementDef, interiorClass: InteriorClass, count: number): WorldPoint[] {
  const b = placementBox(p, interiorClass);
  const w = b.x1 - b.x0;
  const d = b.y1 - b.y0;
  const exterior = p.kind === 'exterior';
  const fractions: Array<[number, number]> = exterior
    ? [
        [0.22, 0.82],
        [0.78, 0.82],
        [0.5, 0.9],
      ]
    : [
        [0.3, 0.08],
        [0.7, 0.08],
        [0.5, 0.08],
      ];
  const z = exterior ? b.z0 : b.z0 + (b.z1 - b.z0) * 0.6;
  return fractions.slice(0, count).map(([fx, fy]) => ({
    x: Math.round((b.x0 + w * fx) * 10) / 10,
    y: Math.round((b.y0 + d * fy) * 10) / 10,
    z: Math.round(z * 10) / 10,
  }));
}

/** Highest category level reachable while the property is at the given architecture. */
export function maxCategoryLevelAtArch(arch: number): number {
  const next = ARENA_ARCHITECTURES[arch]; // arch is 1-based, so index `arch` is the next one
  const maxUpgrades = next ? next.upgradesRequired - 1 : TYCOON_TOTAL_UPGRADES;
  return Math.min(TYCOON_CATEGORY_MAX_LEVEL, maxUpgrades);
}

/** Lowest category level possible at an architecture (every category maxes out at 100 upgrades). */
export function minCategoryLevelAtArch(arch: number): number {
  const a = ARENA_ARCHITECTURES[arch - 1]!;
  const others = (FACILITIES.length - 1) * TYCOON_CATEGORY_MAX_LEVEL;
  return Math.max(0, a.upgradesRequired - others);
}

/** Stages of a facility reachable in an interior class. */
export function reachableStagesForClass(def: FacilityDef, interiorClass: InteriorClass): number[] {
  const arches = INTERIOR_CLASSES[interiorClass].arches;
  const out = new Set<number>();
  for (const arch of arches) {
    const lo = minCategoryLevelAtArch(arch);
    const hi = maxCategoryLevelAtArch(arch);
    for (let lv = lo; lv <= hi; lv += 1) {
      const s = stageForLevel(def, lv);
      if (s > 0) out.add(s);
    }
  }
  return [...out].sort((a, b) => a - b);
}
