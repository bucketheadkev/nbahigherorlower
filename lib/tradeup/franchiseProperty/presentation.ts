/**
 * Owner-dashboard presentation of a confirmed scene: plaza ground, structure-only exterior
 * cut-outs, cohesive arena building plates (stages 1–10), and no stage-0 dressing tiles.
 */
import { PRESENTATION_ASSETS } from './presentationAssets';
import type { PropertyScene, SceneLayer } from './scene';

/**
 * When a cohesive `arch.a0N.building` plate is registered, suppress the layered shell stack
 * for that architecture stage (all stages 1–10 once art lands).
 */
export const ENCLOSED_ARENA_FROM_ARCH = 1;

/** Exact master-px footprints for replacement cohesive arena art (ARENA_REPLACEMENT_SPECS). */
export const COHESIVE_ARENA_RECTS: Readonly<Record<number, readonly [number, number, number, number]>> = {
  1: [1354, 789, 486, 332],
  2: [1266, 729, 652, 429],
  3: [1204, 666, 774, 529],
  4: [1153, 607, 872, 615],
  5: [1104, 534, 964, 716],
  6: [1067, 484, 1039, 784],
  7: [1026, 435, 1114, 852],
  8: [999, 396, 1167, 900],
  9: [982, 363, 1198, 942],
  10: [968, 323, 1220, 991],
};

/** Filename contract for replacement cohesive arena art (master px, transparent). */
export function cohesiveArenaAssetId(arch: number): string {
  return `arch.a${String(arch).padStart(2, '0')}.building`;
}

function presentLayer(layer: SceneLayer): SceneLayer {
  const p = PRESENTATION_ASSETS[layer.assetId];
  if (!p) return layer;
  if (!p.rect || layer.kind === 'prop') return { ...layer, file: p.file };
  const [x, y, w, h] = p.rect;
  return { ...layer, file: p.file, rect: { x, y, w, h } };
}

/** Tiny / floating clutter props that fight the grounded district read. */
function isClutterProp(layer: SceneLayer): boolean {
  if (layer.kind !== 'prop') return false;
  // Keep parked cars and meaningful facility markers; drop micro pennants/arrows that float.
  if (/section-pennant|sponsor-banner|queue-rail|suite-glow|market-flag/i.test(layer.assetId)) return true;
  if (layer.rect.w < 48 && layer.rect.h < 48) return true;
  return false;
}

/** Layers replaced by a single cohesive building plate (never render overlapping old art). */
function suppressForCohesiveBuilding(layer: SceneLayer): boolean {
  if (layer.kind === 'court') return true;
  if (layer.kind === 'interior') return true;
  if (layer.kind === 'arch' && /\.(apron|apron_front|floor|roof_frame|shell_back|shell_front)$/.test(layer.assetId)) {
    return true;
  }
  return false;
}

export function presentScene(scene: PropertyScene): PropertyScene {
  const arch = scene.architecture.arch;
  const cohesiveId = cohesiveArenaAssetId(arch);
  const cohesive = PRESENTATION_ASSETS[cohesiveId];
  const useCohesive = Boolean(cohesive) && arch >= ENCLOSED_ARENA_FROM_ARCH;

  const layers: SceneLayer[] = [];
  for (const layer of scene.layers) {
    if (layer.kind === 'exterior' && (layer.stage ?? 0) === 0) continue;
    // Photographic foreground street dressing fights the plaza — drop it.
    if (layer.assetId === 'env.foreground') continue;
    if (isClutterProp(layer)) continue;
    if (useCohesive && suppressForCohesiveBuilding(layer)) continue;
    layers.push(presentLayer(layer));
  }

  if (useCohesive && cohesive) {
    const [x, y, w, h] = cohesive.rect ?? COHESIVE_ARENA_RECTS[arch] ?? [968, 323, 1220, 991];
    layers.push({
      id: cohesiveId,
      assetId: cohesiveId,
      kind: 'arch',
      file: cohesive.file,
      rect: { x, y, w, h },
      // Sit where the old shell/roof stack lived — above plaza, below floating FX.
      z: 480,
      worldBox: null,
      status: 'ready',
    });
  }

  return { ...scene, layers };
}
