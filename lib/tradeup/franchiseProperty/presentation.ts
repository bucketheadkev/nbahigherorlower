/**
 * Owner-dashboard presentation of a confirmed scene: plaza ground, structure-only exterior
 * cut-outs, optional cohesive enclosed-arena override, and no stage-0 dressing tiles.
 */
import { PRESENTATION_ASSETS } from './presentationAssets';
import type { PropertyScene, SceneLayer } from './scene';

/** Architecture stages that use (or will use) a single enclosed building plate. */
export const ENCLOSED_ARENA_FROM_ARCH = 4;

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

function suppressForEnclosed(layer: SceneLayer): boolean {
  if (layer.kind === 'court') return true;
  if (layer.kind === 'interior') return true;
  if (layer.kind === 'arch' && /\.(floor|roof_frame|shell_back|shell_front)$/.test(layer.assetId)) return true;
  return false;
}

export function presentScene(scene: PropertyScene): PropertyScene {
  const arch = scene.architecture.arch;
  const cohesiveId = cohesiveArenaAssetId(arch);
  const cohesive = PRESENTATION_ASSETS[cohesiveId];
  const useEnclosed = Boolean(cohesive) && arch >= ENCLOSED_ARENA_FROM_ARCH;

  const layers: SceneLayer[] = [];
  for (const layer of scene.layers) {
    if (layer.kind === 'exterior' && (layer.stage ?? 0) === 0) continue;
    // Photographic foreground street dressing fights the plaza — drop it.
    if (layer.assetId === 'env.foreground') continue;
    if (isClutterProp(layer)) continue;
    if (useEnclosed && suppressForEnclosed(layer)) continue;
    layers.push(presentLayer(layer));
  }

  if (useEnclosed && cohesive) {
    const apronZ = scene.layers.find((l) => /\.apron$/.test(l.assetId))?.z ?? 400;
    const [x, y, w, h] = cohesive.rect ?? [968, 323, 1220, 991];
    layers.push({
      id: cohesiveId,
      assetId: cohesiveId,
      kind: 'arch',
      file: cohesive.file,
      rect: { x, y, w, h },
      z: apronZ + 10,
      worldBox: null,
      status: 'ready',
    });
  }

  return { ...scene, layers };
}
