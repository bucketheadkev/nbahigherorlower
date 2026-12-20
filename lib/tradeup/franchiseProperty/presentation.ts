/**
 * Owner-dashboard presentation of a confirmed scene: full-resolution art, structure-only
 * exterior cut-outs on a continuous lawn, and no stage-0 dressing tiles (undeveloped land
 * is plain lawn). Layer ids, z-order and facility state are unchanged.
 */
import { PRESENTATION_ASSETS } from './presentationAssets';
import type { PropertyScene, SceneLayer } from './scene';

function presentLayer(layer: SceneLayer): SceneLayer {
  const p = PRESENTATION_ASSETS[layer.assetId];
  if (!p) return layer;
  if (!p.rect || layer.kind === 'prop') return { ...layer, file: p.file };
  const [x, y, w, h] = p.rect;
  return { ...layer, file: p.file, rect: { x, y, w, h } };
}

export function presentScene(scene: PropertyScene): PropertyScene {
  const layers: SceneLayer[] = [];
  for (const layer of scene.layers) {
    if (layer.kind === 'exterior' && (layer.stage ?? 0) === 0) continue;
    layers.push(presentLayer(layer));
  }
  return { ...scene, layers };
}
