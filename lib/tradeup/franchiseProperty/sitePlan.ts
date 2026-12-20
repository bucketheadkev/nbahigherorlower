/**
 * Franchise property — permanent site plan (world metres).
 *
 * Designed as a basketball entertainment district around the fixed arena:
 * left campus / media / HQ / parking, center arena + box office + advertising,
 * right store / entertainment / hotel / food court. Every zone is reserved at its
 * maximum footprint from Level 1 so facilities grow in place and never relocate.
 *
 * Arena court center, architecture footprints, and cohesive building master anchors
 * are unchanged.
 */

import type { WorldBox } from './projection';

/** Fixed regulation court (28.65 m × 15.24 m). Never moves between architectures. */
export const COURT_CENTER = { x: 120, y: 47 } as const;
export const COURT_BOX: WorldBox = {
  x0: COURT_CENTER.x - 14.325,
  x1: COURT_CENTER.x + 14.325,
  y0: COURT_CENTER.y - 7.62,
  y1: COURT_CENTER.y + 7.62,
  z0: 0,
  z1: 0.2,
};

export type ExteriorZoneId =
  | 'training'
  | 'media'
  | 'headquarters'
  | 'parking'
  | 'tickets'
  | 'advertising'
  | 'store'
  | 'food'
  | 'entertainment'
  | 'hotel';

export interface ExteriorZone {
  id: ExteriorZoneId;
  label: string;
  /** Maximum expansion boundary including the tallest stage. */
  box: WorldBox;
  /** Draw order band. Higher draws later (in front). */
  z: number;
  note: string;
}

/** Arena reservation: the Billionaire's Arena footprint plus its entry plaza. */
export const ARENA_RESERVATION: WorldBox = { x0: 70, x1: 170, y0: 12, y1: 82, z0: 0, z1: 45 };
export const ARENA_PLAZA: WorldBox = { x0: 70, x1: 170, y0: 82, y1: 90, z0: 0, z1: 0.3 };

/** Permanent infrastructure painted into the base environment layer. */
export const INFRASTRUCTURE = {
  serviceRoad: { x0: 0, x1: 240, y0: 0, y1: 8, z0: 0, z1: 0.1 },
  westServiceLane: { x0: 64, x1: 70, y0: 8, y1: 104, z0: 0, z1: 0.1 },
  eastServiceLane: { x0: 170, x1: 176, y0: 8, y1: 104, z0: 0, z1: 0.1 },
  frontSidewalk: { x0: 0, x1: 240, y0: 104, y1: 108, z0: 0, z1: 0.15 },
  boulevard: { x0: 0, x1: 240, y0: 108, y1: 120, z0: 0, z1: 0.1 },
  frontage: { x0: 0, x1: 240, y0: 120, y1: 125, z0: 0, z1: 0.5 },
  parkingDriveway: { x0: 20, x1: 36, y0: 100, y1: 108, z0: 0, z1: 0.1 },
  foodDriveway: { x0: 204, x1: 220, y0: 100, y1: 108, z0: 0, z1: 0.1 },
} as const satisfies Record<string, WorldBox>;

/**
 * District layout (world metres). Gaps of ≥2 m between neighbour footprints.
 * Box office sits on the arena plaza axis so it reads as the entrance path.
 */
export const EXTERIOR_ZONES: readonly ExteriorZone[] = [
  {
    id: 'training',
    label: 'Training Facility (left back)',
    box: { x0: 4, x1: 58, y0: 10, y1: 34, z0: 0, z1: 14 },
    z: 300,
    note: 'Practice gym campus west of the arena. Grows in place; stays clear of the west service lane.',
  },
  {
    id: 'media',
    label: 'Media Center (left mid)',
    box: { x0: 4, x1: 54, y0: 36, y1: 54, z0: 0, z1: 12 },
    z: 310,
    note: 'Broadcast / press building on the west campus spine.',
  },
  {
    id: 'headquarters',
    label: 'Team Headquarters (left mid-front)',
    box: { x0: 4, x1: 56, y0: 56, y1: 76, z0: 0, z1: 18 },
    z: 320,
    note: 'Franchise HQ tower/office west of the arena mid-block.',
  },
  {
    id: 'parking',
    label: 'Parking (front left)',
    box: { x0: 4, x1: 62, y0: 78, y1: 104, z0: 0, z1: 16 },
    z: 600,
    note: 'Vehicle entry from the boulevard driveway. Max garage stays west of the service lane.',
  },
  {
    id: 'tickets',
    label: 'Box Office (arena entrance)',
    box: { x0: 98, x1: 142, y0: 90, y1: 104, z0: 0, z1: 9 },
    z: 630,
    note: 'Centered on the arena doors; connects plaza walkway to the boulevard sidewalk.',
  },
  {
    id: 'advertising',
    label: 'Advertising (plaza pylons)',
    box: { x0: 76, x1: 164, y0: 87, y1: 90, z0: 0, z1: 4 },
    z: 615,
    note: 'LED / partner pylons on the arena plaza, north of the box office. Height stays below the max facade base.',
  },
  {
    id: 'store',
    label: 'Team Store (right back)',
    box: { x0: 182, x1: 236, y0: 10, y1: 34, z0: 0, z1: 14 },
    z: 300,
    note: 'Retail wing east of the arena, clear of the east service lane.',
  },
  {
    id: 'entertainment',
    label: 'Entertainment Center (right mid)',
    box: { x0: 182, x1: 236, y0: 36, y1: 56, z0: 0, z1: 14 },
    z: 310,
    note: 'Fan entertainment / experience venue on the east campus spine.',
  },
  {
    id: 'hotel',
    label: 'Luxury Hotel (right mid-front)',
    box: { x0: 180, x1: 236, y0: 58, y1: 80, z0: 0, z1: 24 },
    z: 320,
    note: 'Hotel tower east of the arena; tallest exterior facility.',
  },
  {
    id: 'food',
    label: 'Food Court (front right)',
    box: { x0: 182, x1: 236, y0: 82, y1: 104, z0: 0, z1: 10 },
    z: 610,
    note: 'Street-front food court with boulevard curb cut.',
  },
];

export function exteriorZone(id: ExteriorZoneId): ExteriorZone {
  const zone = EXTERIOR_ZONES.find((z) => z.id === id);
  if (!zone) throw new Error(`Unknown exterior zone ${id}`);
  return zone;
}

/** Interior size classes: interior artwork is shared by every architecture in a class. */
export type InteriorClass = 's' | 'm' | 'l' | 'xl';

export interface ArenaArchitecture {
  /** 1–10. Matches the server arena stage (`tycoon_ownership.level`). */
  arch: number;
  slug: string;
  name: string;
  /** Franchise Level at which this architecture appears. */
  franchiseLevel: number;
  /** Total purchased upgrades that unlock it (server `tycoon_arena_level`). */
  upgradesRequired: number;
  interiorClass: InteriorClass;
  /** Outer building footprint. */
  footprint: WorldBox;
  wallHeight: number;
  /** Roof frame crown height (open cutaway frame, not a closed roof). */
  roofHeight: number;
  /** Front (south) facade height. The interior is visible over it. */
  frontWallHeight: number;
}

function archBox(width: number, depth: number, roofHeight: number): WorldBox {
  return {
    x0: COURT_CENTER.x - width / 2,
    x1: COURT_CENTER.x + width / 2,
    y0: COURT_CENTER.y - depth / 2,
    y1: COURT_CENTER.y + depth / 2,
    z0: 0,
    z1: roofHeight,
  };
}

const ARCH_ROWS: ReadonlyArray<
  [number, string, string, number, number, InteriorClass, number, number, number, number, number]
> = [
  [1, 'neighborhood-gym', 'Neighborhood Gym', 1, 0, 's', 40, 28, 8, 10, 7],
  [2, 'community-center', 'Community Center', 5, 5, 's', 54, 36, 10, 13, 9],
  [3, 'high-school-arena', 'High School Arena', 10, 10, 'm', 64, 44, 12, 16, 11],
  [4, 'college-fieldhouse', 'College Fieldhouse', 15, 20, 'm', 72, 50, 14, 20, 13],
  [5, 'division-one-arena', 'Division I Arena', 20, 30, 'l', 80, 56, 18, 26, 15],
  [6, 'minor-league-arena', 'Minor League Arena', 25, 40, 'l', 86, 60, 20, 30, 16],
  [7, 'professional-arena', 'Professional Arena', 30, 50, 'l', 92, 64, 24, 34, 18],
  [8, 'luxury-arena', 'Luxury Arena', 35, 65, 'xl', 96, 66, 26, 38, 19],
  [9, 'championship-arena', 'Championship Arena', 40, 80, 'xl', 98, 68, 28, 41, 20],
  [10, 'billionaires-arena', "Billionaire's Arena", 50, 100, 'xl', 100, 70, 30, 45, 22],
];

export const ARENA_ARCHITECTURES: readonly ArenaArchitecture[] = ARCH_ROWS.map(
  ([arch, slug, name, franchiseLevel, upgradesRequired, interiorClass, w, d, wallH, roofH, frontH]) => ({
    arch,
    slug,
    name,
    franchiseLevel,
    upgradesRequired,
    interiorClass,
    footprint: archBox(w, d, roofH),
    wallHeight: wallH,
    roofHeight: roofH,
    frontWallHeight: frontH,
  }),
);

export function architecture(arch: number): ArenaArchitecture {
  const n = Math.min(10, Math.max(1, Math.floor(arch)));
  return ARENA_ARCHITECTURES[n - 1]!;
}

export function architectureForUpgrades(upgrades: number): ArenaArchitecture {
  const n = Math.max(0, Math.floor(upgrades));
  let found = ARENA_ARCHITECTURES[0]!;
  for (const a of ARENA_ARCHITECTURES) {
    if (n >= a.upgradesRequired) found = a;
  }
  return found;
}

const WALL_THICKNESS = 1.5;

export interface InteriorClassSpec {
  id: InteriorClass;
  /** Architectures that share this interior artwork. */
  arches: number[];
  /** Usable interior of the smallest architecture in the class. */
  bounds: WorldBox;
  /** Hang plane for jumbotron / lighting rigs. Each roof frame drops rigging to this height. */
  rigHeight: number;
}

function classSpec(id: InteriorClass, rigHeight: number): InteriorClassSpec {
  const arches = ARENA_ARCHITECTURES.filter((a) => a.interiorClass === id);
  const smallest = arches[0]!;
  const f = smallest.footprint;
  return {
    id,
    arches: arches.map((a) => a.arch),
    bounds: {
      x0: f.x0 + WALL_THICKNESS,
      x1: f.x1 - WALL_THICKNESS,
      y0: f.y0 + WALL_THICKNESS,
      y1: f.y1 - WALL_THICKNESS,
      z0: 0,
      z1: smallest.wallHeight,
    },
    rigHeight,
  };
}

export const INTERIOR_CLASSES: Readonly<Record<InteriorClass, InteriorClassSpec>> = {
  s: classSpec('s', 7),
  m: classSpec('m', 11),
  l: classSpec('l', 16),
  xl: classSpec('xl', 22),
};

export const INTERIOR_CLASS_ORDER: readonly InteriorClass[] = ['s', 'm', 'l', 'xl'];
