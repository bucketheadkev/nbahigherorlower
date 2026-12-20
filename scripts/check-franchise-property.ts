/**
 * Franchise property v2 — architecture regression checks (no network, no DB).
 * Run: npm run check:franchise-property
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TYCOON_ARENA_STAGES,
  TYCOON_CATEGORIES,
  TYCOON_CATEGORY_MAX_LEVEL,
  tycoonArenaLevelForUpgrades,
  type TycoonCategoryCode,
} from '../lib/tradeup/tycoon/config';
import {
  ARENA_ARCHITECTURES,
  ARENA_RESERVATION,
  ConstructionDirector,
  COURT_BOX,
  EXTERIOR_ZONES,
  FACILITIES,
  FRANCHISE_LEVEL_MIN_UPGRADES,
  FRANCHISE_QA_VIEWPORTS,
  GROUND_DEPTH_PX,
  HEIGHT_PX,
  INFRASTRUCTURE,
  INTERIOR_CLASSES,
  INTERIOR_CLASS_ORDER,
  LOT,
  MASTER_RECT,
  PROPERTY_ASSETS,
  boxContains,
  buildPropertyScene,
  diffConfirmedScenes,
  footprintsOverlap,
  franchiseLevelForUpgrades,
  franchiseLevelProgress,
  isFranchisePropertyV2Enabled,
  maxDetailForFacility,
  planFranchiseLayout,
  project,
  a01CourtCutaway,
  artworkRect,
  analyzeCompactStageReplay,
  compactScaleGain,
  concessions2to3,
  exteriorPurchasedFramingBox,
  fitFocus,
  fitScene,
  focusExpanded,
  fullPropertyFocus,
  ownsExteriorFacility,
  parking3to4,
  propReadability,
  propertyAsset,
  reachableStagesForClass,
  rectInside,
  registrySignature,
  startingViewFocus,
  validateCompactLayout,
  sceneInputFromSnapshot,
  stageForLevel,
  uniqueAssetFiles,
  PRESENTATION_ASSETS,
  COHESIVE_ARENA_RECTS,
  cohesiveArenaAssetId,
  presentScene,
  type PropertyScene,
} from '../lib/tradeup/franchiseProperty/index';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const CODES = TYCOON_CATEGORIES.map((c) => c.code);
const prefs = { reducedMotion: false, soundEnabled: true, hapticsEnabled: true };
const scene = (levels: Partial<Record<TycoonCategoryCode, number>>, owned = true) =>
  buildPropertyScene({ owned, upgradeLevels: levels });

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

console.log('Franchise level');
check('50 levels, strictly increasing, 0 → 100', () => {
  assert.equal(FRANCHISE_LEVEL_MIN_UPGRADES.length, 50);
  assert.equal(FRANCHISE_LEVEL_MIN_UPGRADES[0], 0);
  assert.equal(FRANCHISE_LEVEL_MIN_UPGRADES[49], 100);
  for (let i = 1; i < 50; i += 1) assert.ok(FRANCHISE_LEVEL_MIN_UPGRADES[i]! > FRANCHISE_LEVEL_MIN_UPGRADES[i - 1]!);
});
check('every level 1–50 reachable from some upgrade count', () => {
  const seen = new Set<number>();
  for (let u = 0; u <= 100; u += 1) seen.add(franchiseLevelForUpgrades(u));
  for (let l = 1; l <= 50; l += 1) assert.ok(seen.has(l), `level ${l}`);
});
check('franchise level is monotonic in upgrades', () => {
  for (let u = 1; u <= 100; u += 1) assert.ok(franchiseLevelForUpgrades(u) >= franchiseLevelForUpgrades(u - 1));
});
check('evolutions land on server arena thresholds exactly', () => {
  for (const a of ARENA_ARCHITECTURES) {
    const stage = TYCOON_ARENA_STAGES.find((s) => s.level === a.arch)!;
    assert.equal(a.upgradesRequired, stage.upgradesRequired, a.name);
    assert.equal(franchiseLevelForUpgrades(a.upgradesRequired), a.franchiseLevel, a.name);
  }
  for (let u = 0; u <= 100; u += 1) {
    assert.equal(scene(spread(u)).architecture.arch, tycoonArenaLevelForUpgrades(u), `u=${u}`);
  }
});
check('evolution Franchise Levels are 1/5/10/15/20/25/30/35/40/50', () => {
  assert.deepEqual(ARENA_ARCHITECTURES.map((a) => a.franchiseLevel), [1, 5, 10, 15, 20, 25, 30, 35, 40, 50]);
});
check('progress bar values are sane', () => {
  for (let u = 0; u <= 100; u += 1) {
    const p = franchiseLevelProgress(u);
    assert.ok(p.progress >= 0 && p.progress <= 1);
    if (p.nextAt != null) assert.ok(p.nextAt > u);
  }
  assert.equal(franchiseLevelProgress(100).maxed, true);
});

function spread(u: number): Record<TycoonCategoryCode, number> {
  const levels = Object.fromEntries(CODES.map((c) => [c, 0])) as Record<TycoonCategoryCode, number>;
  for (let i = 0; i < u; i += 1) levels[CODES[i % CODES.length]!] += 1;
  return levels;
}

console.log('Site plan');
check('architectures strictly nest and stay inside the arena reservation', () => {
  for (let i = 0; i < ARENA_ARCHITECTURES.length; i += 1) {
    const a = ARENA_ARCHITECTURES[i]!;
    assert.ok(boxContains(ARENA_RESERVATION, a.footprint), a.name);
    assert.ok(boxContains(a.footprint, COURT_BOX), `${a.name} court`);
    assert.ok(a.frontWallHeight < a.roofHeight && a.wallHeight <= a.roofHeight);
    if (i > 0) {
      const p = ARENA_ARCHITECTURES[i - 1]!;
      assert.ok(boxContains(a.footprint, p.footprint), `${a.name} ⊇ ${p.name}`);
      assert.ok(a.roofHeight > p.roofHeight && a.frontWallHeight >= p.frontWallHeight);
    }
  }
});
check('interior class bounds fit every architecture in the class', () => {
  for (const cls of INTERIOR_CLASS_ORDER) {
    const spec = INTERIOR_CLASSES[cls];
    for (const arch of spec.arches) {
      const a = ARENA_ARCHITECTURES[arch - 1]!;
      assert.ok(boxContains(a.footprint, spec.bounds), `${cls} in ${a.name}`);
      assert.ok(spec.rigHeight < a.roofHeight, `${cls} rig under ${a.name} roof`);
    }
    assert.ok(boxContains(spec.bounds, COURT_BOX));
  }
});
check('exterior zones stay inside the lot and never overlap each other or the arena', () => {
  const zones = EXTERIOR_ZONES.filter((z) => z.id !== 'global_perimeter');
  for (const z of EXTERIOR_ZONES) {
    assert.ok(z.box.x0 >= LOT.x0 && z.box.x1 <= LOT.x1 && z.box.y0 >= LOT.y0 && z.box.y1 <= LOT.y1, z.id);
  }
  for (const z of zones) assert.ok(!footprintsOverlap(z.box, ARENA_RESERVATION), `${z.id} vs arena`);
  for (let i = 0; i < zones.length; i += 1) {
    for (let j = i + 1; j < zones.length; j += 1) {
      assert.ok(!footprintsOverlap(zones[i]!.box, zones[j]!.box), `${zones[i]!.id} vs ${zones[j]!.id}`);
    }
  }
});
check('service lanes, sidewalk and boulevard stay clear of every facility', () => {
  const clear = [INFRASTRUCTURE.serviceRoad, INFRASTRUCTURE.westServiceLane, INFRASTRUCTURE.eastServiceLane, INFRASTRUCTURE.boulevard];
  for (const road of clear) {
    for (const z of EXTERIOR_ZONES.filter((zz) => zz.id !== 'global_perimeter')) {
      assert.ok(!footprintsOverlap(road, z.box), `${z.id} blocks a road`);
    }
    assert.ok(!footprintsOverlap(road, ARENA_RESERVATION) || road === INFRASTRUCTURE.serviceRoad);
  }
  assert.ok(!footprintsOverlap(INFRASTRUCTURE.serviceRoad, ARENA_RESERVATION));
});
check('front facilities never cover the max arena facade (occlusion budget)', () => {
  const max = ARENA_ARCHITECTURES[9]!;
  const facadeBase = project({ x: 120, y: max.footprint.y1, z: 0 }).y;
  for (const id of ['tickets', 'sponsor_billboard_left', 'sponsor_billboard_right'] as const) {
    const z = EXTERIOR_ZONES.find((zz) => zz.id === id)!;
    const top = project({ x: 120, y: z.box.y0, z: z.box.z1 }).y;
    assert.ok(top >= facadeBase, `${id} top ${top.toFixed(0)} above facade base ${facadeBase.toFixed(0)}`);
  }
});
check('court stays visible over every front facade', () => {
  for (const a of ARENA_ARCHITECTURES) {
    const hiddenDepth = a.frontWallHeight * (HEIGHT_PX / GROUND_DEPTH_PX);
    assert.ok(a.footprint.y1 - hiddenDepth >= COURT_BOX.y1 - 0.6, `${a.name} facade hides the court`);
  }
});
check('merchandise base stays visible over the max food court; global plaza over the max garage', () => {
  const food = project({ x: 200, y: 62, z: 10 }).y;
  const merchBase = project({ x: 200, y: 50, z: 0 }).y;
  assert.ok(merchBase <= food);
  const garageTop = project({ x: 30, y: 60, z: 18 }).y;
  const globalFront = project({ x: 30, y: 40, z: 0 }).y;
  assert.ok(globalFront <= garageTop);
});

console.log('Registry');
check('every registered rect sits inside the master canvas; ids and placed files are unique', () => {
  const ids = new Set<string>();
  for (const a of PROPERTY_ASSETS) {
    assert.ok(!ids.has(a.id), `duplicate ${a.id}`);
    ids.add(a.id);
    if (a.group !== 'prop' && a.group !== 'fx' && a.group !== 'icon') {
      assert.ok(rectInside(a.rect, MASTER_RECT), `${a.id} outside canvas`);
    }
    assert.match(a.file, /^\/images\/franchise-property\/[a-z0-9_/.-]+\.webp$/);
    assert.match(a.master, /^design\/franchise-property\/masters\/[a-z0-9_/.-]+\.png$/);
  }
  const placed = PROPERTY_ASSETS.filter((a) => !a.id.includes('billboard-right'));
  assert.equal(new Set(placed.map((a) => a.file)).size, placed.length, 'only billboard slots share a file');
});
check('artwork exists for every stage reachable in every interior class', () => {
  for (const def of FACILITIES) {
    for (const p of def.placements.filter((pp) => pp.kind === 'interior')) {
      for (const cls of INTERIOR_CLASS_ORDER) {
        for (const stage of reachableStagesForClass(def, cls)) {
          assert.ok(propertyAsset(`int.${cls}.${def.category}.${p.key}.s${stage}`), `${cls} ${def.category} s${stage}`);
        }
      }
    }
  }
});
check('visual stages are monotonic and ≤ 2 detail props sit between stages', () => {
  for (const def of FACILITIES) {
    let last = 0;
    for (let lv = 0; lv <= TYCOON_CATEGORY_MAX_LEVEL; lv += 1) {
      const s = stageForLevel(def, lv);
      assert.ok(s >= last);
      last = s;
    }
    assert.equal(stageForLevel(def, 10), def.stages.length, `${def.category} final stage at level 10`);
    assert.ok(maxDetailForFacility(def) <= 2, def.category);
  }
});

console.log('Permanent ownership');
check('Player A vs Player B at Franchise Level 20 render different, owned-only facilities', () => {
  const a = scene({ parking: 10, concessions: 10, merchandise: 10 });
  const b = scene({ arena_capacity: 10, broadcasting: 10, luxury_suites: 10 });
  assert.equal(a.franchise.level, 20);
  assert.equal(b.franchise.level, 20);
  assert.equal(a.architecture.arch, b.architecture.arch);
  assert.notEqual(a.signature, b.signature);
  const cats = (s: PropertyScene) =>
    new Set(s.layers.filter((l) => l.category && (l.stage ?? 0) > 0).map((l) => l.category));
  assert.deepEqual([...cats(a)].sort(), ['concessions', 'merchandise', 'parking']);
  assert.deepEqual([...cats(b)].sort(), ['arena_capacity', 'broadcasting', 'luxury_suites']);
});
check('Player A keeps every facility across the Neighborhood Gym → Community Center evolution', () => {
  const before = scene({ parking: 2, concessions: 1, merchandise: 1 });
  const after = scene({ parking: 2, concessions: 2, merchandise: 1 });
  assert.equal(before.architecture.arch, 1);
  assert.equal(after.architecture.arch, 2);
  for (const id of before.layers.filter((l) => l.kind === 'exterior' && (l.stage ?? 0) > 0).map((l) => l.id)) {
    assert.ok(after.layers.some((l) => l.id === id), `${id} disappeared`);
  }
});
check('2,000 random purchase orders: stages, details and architecture never regress', () => {
  const r = rng(20261218);
  for (let run = 0; run < 2000; run += 1) {
    const levels = Object.fromEntries(CODES.map((c) => [c, 0])) as Record<TycoonCategoryCode, number>;
    let prev = scene(levels);
    for (let step = 0; step < 100; step += 1) {
      const open = CODES.filter((c) => levels[c] < 10);
      const pick = open[Math.floor(r() * open.length)]!;
      levels[pick] += 1;
      const next = scene(levels);
      assert.ok(next.architecture.arch >= prev.architecture.arch);
      assert.ok(
        INTERIOR_CLASS_ORDER.indexOf(next.interiorClass) >= INTERIOR_CLASS_ORDER.indexOf(prev.interiorClass),
      );
      for (const f of next.facilities) {
        const p = prev.facilities.find((x) => x.category === f.category)!;
        assert.ok(f.stage >= p.stage, `${f.category} stage regressed`);
        if (f.stage === p.stage) assert.ok(f.detail >= p.detail, `${f.category} detail regressed`);
      }
      for (const f of next.facilities.filter((x) => x.stage > 0)) {
        assert.ok(
          next.layers.some((l) => l.category === f.category && l.stage === f.stage),
          `${f.category} stage ${f.stage} not rendered`,
        );
      }
      for (const f of next.facilities.filter((x) => x.level === 0)) {
        assert.ok(
          !next.layers.some((l) => l.category === f.category && ((l.stage ?? 0) > 0 || l.kind === 'prop')),
          `${f.category} rendered unpaid`,
        );
      }
      prev = next;
    }
    assert.equal(prev.franchise.level, 50);
    assert.equal(prev.architecture.arch, 10);
  }
});
check('scene generation is deterministic and depth-ordered', () => {
  const levels = { arena_capacity: 7, parking: 3, sponsorships: 8, global_expansion: 9 };
  const a = scene(levels);
  const b = scene({ ...levels });
  assert.equal(a.signature, b.signature);
  assert.deepEqual(a.layers.map((l) => l.id), b.layers.map((l) => l.id));
  for (let i = 1; i < a.layers.length; i += 1) assert.ok(a.layers[i]!.z >= a.layers[i - 1]!.z);
  assert.equal(new Set(a.layers.map((l) => l.id)).size, a.layers.length);
});
check('all ten arena transitions keep every owned facility', () => {
  for (const a of ARENA_ARCHITECTURES.slice(1)) {
    const before = scene(spread(a.upgradesRequired - 1));
    const after = scene(spread(a.upgradesRequired));
    assert.equal(after.architecture.arch, a.arch);
    for (const f of before.facilities) {
      const g = after.facilities.find((x) => x.category === f.category)!;
      assert.ok(g.stage >= f.stage && g.level >= f.level);
    }
    const kinds = new Set(after.layers.filter((l) => l.kind === 'arch').map((l) => l.assetId));
    assert.ok([...kinds].every((id) => id.startsWith(`arch.a${String(a.arch).padStart(2, '0')}.`)));
  }
});

console.log('Existing accounts');
check('production-shaped snapshot maps to the expected scene', () => {
  const s = buildPropertyScene(
    sceneInputFromSnapshot({
      owned: {
        level: 1,
        upgradeLevels: { arena_capacity: 2, ticket_sales: 1, concessions: 1, parking: 0 },
      },
    } as never),
  );
  assert.equal(s.upgrades, 4);
  assert.equal(s.franchise.level, 4);
  assert.equal(s.architecture.slug, 'neighborhood-gym');
  assert.deepEqual(s.warnings, []);
  assert.ok(s.layers.some((l) => l.assetId === 'int.s.arena_capacity.bowl.s1'));
  assert.ok(s.layers.some((l) => l.assetId === 'prop.section-pennant'));
  assert.ok(s.layers.some((l) => l.assetId === 'ext.parking.lot.s0'));
});
check('junk / unknown keys are clamped or ignored; non-owners see the undeveloped gym', () => {
  const s = buildPropertyScene({ owned: true, upgradeLevels: { parking: 99, concessions: -4, legacy: 7, merchandise: '3' } });
  assert.equal(s.levels.parking, 10);
  assert.equal(s.levels.concessions, 0);
  assert.equal(s.levels.merchandise, 3);
  const empty = buildPropertyScene({ owned: false, upgradeLevels: { parking: 10 } });
  assert.equal(empty.upgrades, 0);
  assert.equal(empty.architecture.arch, 1);
});
check('server arena drift is flagged, never trusted over upgrade_levels', () => {
  const s = buildPropertyScene({ owned: true, upgradeLevels: spread(12), serverArenaLevel: 7 });
  assert.equal(s.architecture.arch, 3);
  assert.equal(s.warnings.length, 1);
});

console.log('Construction animation');
check('detail vs stage vs evolution classification and localized focus', () => {
  const a = scene({ parking: 1 });
  const detail = diffConfirmedScenes(a, scene({ parking: 2 }), 'req-detail-1', prefs).events;
  assert.equal(detail.length, 1);
  assert.equal(detail[0]!.kind, 'detail');
  const stage = diffConfirmedScenes(scene({ parking: 3 }), scene({ parking: 4 }), 'req-stage-1', prefs).events;
  assert.equal(stage[0]!.kind, 'stage');
  assert.ok(stage[0]!.timing.durationMs >= 1000 && stage[0]!.timing.durationMs <= 2000);
  const parkingRect = propertyAsset('ext.parking.lot.s2')!.rect;
  assert.ok(rectInside(stage[0]!.focus, { x: parkingRect.x - 1, y: parkingRect.y - 1, w: parkingRect.w + 2, h: parkingRect.h + 2 }));
  const evo = diffConfirmedScenes(scene(spread(4)), scene(spread(5)), 'req-evo-1', prefs).events;
  assert.deepEqual(evo.map((e) => e.kind), ['stage', 'evolution']);
});
check('baseline never animates; request ids never replay; account switch resets', () => {
  const d = new ConstructionDirector();
  d.setBaseline(scene({ parking: 3 }), 'user-a');
  assert.equal(d.pending().length, 0);
  d.setBaseline(scene({ parking: 5 }), 'user-a');
  assert.equal(d.pending().length, 0, 'refresh with newer state must not animate');
  const e1 = d.confirmPurchase('req-1', scene({ parking: 6 }), prefs);
  assert.equal(e1.length, 1);
  assert.equal(d.confirmPurchase('req-1', scene({ parking: 6 }), prefs).length, 0, 'duplicate RPC reply');
  d.setBaseline(scene({ parking: 0 }), 'user-b');
  assert.equal(d.pending().length, 0);
});
check('regression from the server emits nothing; consecutive purchases queue and compact', () => {
  const d = new ConstructionDirector();
  d.setBaseline(scene({ parking: 5 }), 'u');
  assert.equal(d.confirmPurchase('req-down', scene({ parking: 4 }), prefs).length, 0);
  d.setBaseline(scene({}), 'u');
  const lv = Object.fromEntries(CODES.map((c) => [c, 0])) as Record<TycoonCategoryCode, number>;
  for (let i = 0; i < 9; i += 1) {
    lv.parking += 1;
    d.confirmPurchase(`req-${i}`, scene(lv), prefs);
  }
  assert.ok(d.pending().length <= 4);
  assert.ok(d.pending().some((e) => e.kind === 'stage'));
  d.interrupt();
  assert.equal(d.pending().length, 0);
  assert.equal(d.current()!.levels.parking, 9, 'interrupt keeps the confirmed scene');
});
check('reduced motion / sound / haptics preferences are honoured', () => {
  const ev = diffConfirmedScenes(scene({ parking: 3 }), scene({ parking: 4 }), 'req-rm', {
    reducedMotion: true,
    soundEnabled: false,
    hapticsEnabled: false,
  }).events[0]!;
  assert.ok(ev.timing.durationMs <= 200);
  assert.equal(ev.timing.sound.length, 0);
  assert.equal(ev.timing.haptic.length, 0);
});

console.log('Layout (QA viewports)');
for (const v of FRANCHISE_QA_VIEWPORTS) {
  check(`${v.name}: fits without scrolling, property ≥ 150 px, 44 px+ touch rows`, () => {
    const plan = planFranchiseLayout(v);
    assert.ok(plan.fits, JSON.stringify({ property: plan.property, grid: plan.grid, nav: plan.nav }));
    assert.ok(plan.gridRowHeight >= 44);
    assert.ok(plan.gridCellWidth >= 160, `cell ${plan.gridCellWidth}`);
    assert.ok(plan.propertyAspect >= 1.5 && plan.propertyAspect <= 2.4, `aspect ${plan.propertyAspect.toFixed(2)}`);
    assert.ok(!plan.fit.letterboxed, 'property backdrop must fill the frame');
    console.log(
      `       property ${plan.property.w}×${plan.property.h} (${plan.propertyAspect.toFixed(2)}:1) · rows ${plan.gridRowHeight}px · scene scale ${plan.fit.scale.toFixed(3)} · arena ${Math.round(100 * 12 * plan.fit.scale)}px · gym ${Math.round(40 * 12 * plan.fit.scale)}px`,
    );
  });
}

console.log('Scale test (two assets + framing + continuity)');
check('registry signature still 151j5mp after marking scale-test assets ready', () => {
  assert.equal(registrySignature(), '151j5mp');
  assert.equal(propertyAsset('court.hardwood')!.status, 'ready');
  assert.equal(propertyAsset('arch.a01.floor')!.status, 'ready');
  assert.deepEqual(propertyAsset('court.hardwood')!.rect, { x: 1428, y: 920, w: 344, h: 143 });
  assert.deepEqual(propertyAsset('arch.a01.floor')!.rect, { x: 1359, y: 861, w: 481, h: 260 });
});
check('half-size WebPs and masters exist at registry paths', () => {
  const root = path.resolve(import.meta.dirname, '..');
  for (const id of ['court.hardwood', 'arch.a01.floor'] as const) {
    const a = propertyAsset(id)!;
    assert.ok(fs.existsSync(path.join(root, 'public', a.file.replace(/^\//, ''))), a.file);
    assert.ok(fs.existsSync(path.join(root, a.master)), a.master);
  }
});
check('starting view tightens on empty lot and expands for exterior facilities', () => {
  const empty = buildPropertyScene({ owned: true, upgradeLevels: {} });
  const parking = buildPropertyScene({ owned: true, upgradeLevels: { parking: 1 } });
  const both = buildPropertyScene({ owned: true, upgradeLevels: { parking: 1, concessions: 1 } });
  assert.equal(ownsExteriorFacility(empty), false);
  assert.equal(ownsExteriorFacility(parking), true);
  const e = startingViewFocus(empty);
  const p = startingViewFocus(parking);
  const b = startingViewFocus(both);
  assert.ok(e.w * e.h < p.w * p.h, 'parking widens the starting view');
  assert.ok(focusExpanded(e, p));
  assert.ok(b.w * b.h >= p.w * p.h);
  const full = fitScene(375, 161, fullPropertyFocus());
  const start = fitFocus(375, 161, e);
  assert.ok(start.scale > full.scale * 1.2, `starting ${start.scale} should zoom past full ${full.scale}`);
});
check('Parking-only framing uses purchased stage footprint, not max garage reservation', () => {
  const parking = buildPropertyScene({ owned: true, upgradeLevels: { parking: 1 } });
  const garage = buildPropertyScene({ owned: true, upgradeLevels: { parking: 10 } });
  const p1 = startingViewFocus(parking);
  const p10 = startingViewFocus(garage);
  const maxOverlay = propertyAsset('ext.parking.lot.s1')!.rect;
  // Stage-1 focus must stay tighter than unioning the gym with the registered max-zone overlay.
  assert.ok(p1.w < maxOverlay.w + 900, `p1 width ${p1.w} still near max-zone span`);
  assert.ok(p1.w * p1.h < p10.w * p10.h, 'garage stage must widen framing vs small lot');
  const scale390 = fitFocus(390, 260, p1).scale;
  assert.ok(scale390 > 0.25, `Parking-only starting scale ${scale390} still near max-zone 0.22`);
  // Purchased stage-1 framing box stays inside the focus.
  const box = exteriorPurchasedFramingBox('parking', 1, 4);
  const foot = artworkRect(box);
  assert.ok(foot.x >= p1.x - 1 && foot.y >= p1.y - 1);
  assert.ok(foot.x + foot.w <= p1.x + p1.w + 1 && foot.y + foot.h <= p1.y + p1.h + 1);
});
check('detail continuity contracts for Parking 3→4 and Concessions 2→3 (visual pending)', () => {
  const p = parking3to4();
  assert.equal(p.propsBefore, 2);
  assert.equal(p.propsAfter, 0);
  assert.equal(p.policy, 'absorb');
  assert.equal(p.visualTest, 'pending');
  const c = concessions2to3();
  assert.equal(c.propsBefore, 1);
  assert.equal(c.propsAfter, 0);
  assert.equal(c.visualTest, 'pending');
});
check('a01 cutaway overlap band and prop phone sizes are documented', () => {
  const band = a01CourtCutaway();
  assert.equal(band.frontY0, 1029);
  assert.equal(band.courtY1, 1063);
  assert.equal(band.overlapPx, 34);
  const pennant = propReadability('section-pennant', 375, 161);
  const car = propReadability('parked-car', 375, 161);
  assert.equal(pennant.master.w, 18);
  assert.equal(pennant.master.h, 19);
  assert.equal(car.master.w, 58);
  assert.equal(car.master.h, 31);
  assert.ok(pennant.fullPropertyCss.w < 4, 'pennant unreadably small at full framing');
});
check('compact lab layout: no collisions; early stages tighten zoom; registry untouched', () => {
  const report = validateCompactLayout();
  assert.equal(report.ok, true, report.issues.join('; '));
  assert.ok(report.expansionNotes.some((n) => n.includes('parking')));
  assert.equal(registrySignature(), '151j5mp');
  const both = buildPropertyScene({ owned: true, upgradeLevels: { parking: 1, concessions: 1 } });
  const gain = compactScaleGain(both, 390, 260);
  assert.ok(gain.compact > gain.production + 0.05, `compact ${gain.compact} vs prod ${gain.production}`);
  assert.ok(gain.compact >= 0.3, `compact both should stay near 0.32, got ${gain.compact}`);
});
check('compact s1→s2 replay: no lane overlap, no clip, props absorbed', () => {
  for (const cat of ['parking', 'concessions'] as const) {
    const r = analyzeCompactStageReplay(cat);
    assert.equal(r.ok, true, r.issues.join('; '));
    assert.equal(r.overlapsLane, false);
    assert.equal(r.footprintsOverlapEachOther, false);
    assert.equal(r.clippedAt375, false);
    assert.ok(r.propsAbsorbed >= 1, `${cat} should absorb detail props`);
  }
});

console.log('Cohesive arena presentation');
check('all ten cohesive buildings registered with exact footprints', () => {
  for (let arch = 1; arch <= 10; arch += 1) {
    const id = cohesiveArenaAssetId(arch);
    const asset = PRESENTATION_ASSETS[id];
    assert.ok(asset, `missing ${id}`);
    assert.ok(asset.file.includes(`a${String(arch).padStart(2, '0')}-`), asset.file);
    assert.deepEqual([...asset.rect!], [...COHESIVE_ARENA_RECTS[arch]!]);
    const root = path.resolve(import.meta.dirname, '..');
    assert.ok(fs.existsSync(path.join(root, 'public', asset.file.replace(/^\//, ''))), asset.file);
  }
});
check('presentScene suppresses layered arena + apron when building exists', () => {
  for (const arch of [1, 3, 4, 10]) {
    const u = ARENA_ARCHITECTURES[arch - 1]!.upgradesRequired;
    const raw = scene(spread(u));
    assert.equal(raw.architecture.arch, arch);
    const shown = presentScene(raw);
    const ids = shown.layers.map((l) => l.assetId);
    assert.ok(ids.includes(`arch.a${String(arch).padStart(2, '0')}.building`), ids.join(','));
    assert.equal(ids.some((id) => /\.(apron|apron_front|floor|roof_frame|shell_back|shell_front)$/.test(id)), false, ids.join(','));
    assert.equal(ids.some((id) => id.startsWith('court.') || id.startsWith('int.')), false, ids.join(','));
  }
});

console.log('Flags + docs');
check('property flag: off in release builds unless opted in, never on Vercel production', () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = {
    NODE_ENV: env.NODE_ENV,
    NEXT_PUBLIC_FRANCHISE_PROPERTY_V2: env.NEXT_PUBLIC_FRANCHISE_PROPERTY_V2,
    NEXT_PUBLIC_VERCEL_ENV: env.NEXT_PUBLIC_VERCEL_ENV,
  };
  const run = (vars: Partial<typeof saved>) => {
    for (const k of Object.keys(saved) as (keyof typeof saved)[]) {
      if (vars[k] === undefined) delete env[k];
      else env[k] = vars[k];
    }
    return isFranchisePropertyV2Enabled();
  };
  try {
    assert.equal(run({ NODE_ENV: 'production' }), false);
    assert.equal(run({ NODE_ENV: 'production', NEXT_PUBLIC_FRANCHISE_PROPERTY_V2: '1' }), true);
    assert.equal(
      run({ NODE_ENV: 'production', NEXT_PUBLIC_FRANCHISE_PROPERTY_V2: '1', NEXT_PUBLIC_VERCEL_ENV: 'production' }),
      false,
    );
    assert.equal(run({ NODE_ENV: 'development', NEXT_PUBLIC_FRANCHISE_PROPERTY_V2: '0' }), false);
  } finally {
    for (const k of Object.keys(saved) as (keyof typeof saved)[]) {
      if (saved[k] === undefined) delete env[k];
      else env[k] = saved[k];
    }
  }
});
check('manifest + diagrams exist and generated blocks are current', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const manifest = path.join(root, 'docs/franchise-property/FRANCHISE_ART_MANIFEST.md');
  assert.ok(fs.existsSync(manifest), 'manifest missing');
  for (const f of ['FRANCHISE_LEVEL_1_LAYOUT.svg', 'FRANCHISE_LEVEL_50_LAYOUT.svg', 'FRANCHISE_LEVEL_1_LAYOUT.png', 'FRANCHISE_LEVEL_50_LAYOUT.png']) {
    assert.ok(fs.existsSync(path.join(root, 'docs/franchise-property', f)), `${f} missing`);
  }
  const text = fs.readFileSync(manifest, 'utf8');
  const stamp = text.match(/registry-signature: ([a-z0-9]+)/)?.[1];
  assert.equal(stamp, registrySignature(), 'run npm run franchise:property-docs');
});

console.log(`\nAssets: ${PROPERTY_ASSETS.length} registry entries, ${uniqueAssetFiles().length} unique files, ${PROPERTY_ASSETS.filter((a) => a.prototype).length} Level-1 prototype files.`);
console.log(`${passed} checks passed.`);
