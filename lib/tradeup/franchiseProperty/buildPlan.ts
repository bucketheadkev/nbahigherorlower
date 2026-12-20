/**
 * Franchise property — visual build plan for one confirmed purchase.
 *
 * Turns the construction events of a single purchase into what the renderer animates:
 * where the work happens (measured structure bounds, not whole zones), which scaffold
 * fits there, which old layers fade out and which new layers rise in. The confirmed
 * scene is already final; the plan is decoration only.
 */

import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { CONTENT_BOUNDS, SCAFFOLD_BOUNDS } from './contentBounds';
import type {
  ConstructionEvent,
  ConstructionKind,
  ConstructionPhase,
  ConstructionPhaseSpec,
  ConstructionTiming,
} from './construction';
import { rectUnion, type ScreenRect } from './projection';
import type { PropertyScene, SceneLayer } from './scene';

export type ScaffoldSize = 'small' | 'medium' | 'large';

export interface BuildSite {
  /** Master-px bounds of the structure being built. */
  rect: ScreenRect;
  scaffold: ScaffoldSize | null;
  /** Master-px placement of the scaffold sprite (full image rect, already scaled). */
  scaffoldRect: ScreenRect | null;
}

export interface BuildPlan {
  id: string;
  requestId: string;
  kind: ConstructionKind;
  category: TycoonCategoryCode | null;
  durationMs: number;
  phases: readonly ConstructionPhaseSpec[];
  sound: ConstructionTiming['sound'];
  haptic: ConstructionTiming['haptic'];
  reduced: boolean;
  /** Layers new in the confirmed scene. They rise in during the build. */
  revealLayerIds: string[];
  /** Layers from the previous scene that the confirmed scene no longer draws. */
  retireLayers: SceneLayer[];
  sites: BuildSite[];
  /** Union of every site, for highlights and the income chip anchor. */
  focus: ScreenRect;
  /** Arena name when the architecture advanced. */
  arenaName: string | null;
  fromArch: number;
  toArch: number;
}

export const SCAFFOLD_FILES: Record<ScaffoldSize, string> = {
  small: '/images/franchise-property/fx/scaffold-small.webp',
  medium: '/images/franchise-property/fx/scaffold-medium.webp',
  large: '/images/franchise-property/fx/scaffold-large.webp',
};
export const SCAFFOLD_IMAGE_SIZE: Record<ScaffoldSize, { w: number; h: number }> = {
  small: { w: 480, h: 420 },
  medium: { w: 900, h: 640 },
  large: { w: 1400, h: 900 },
};
export const DUST_SHEET = '/images/franchise-property/fx/dust-sheet.webp';
export const SPARKLE_SHEET = '/images/franchise-property/fx/sparkle-sheet.webp';
export const LIGHT_BLOOM = '/images/franchise-property/fx/light-bloom.webp';
export const FX_SHEET_FRAMES = 8;
export const FX_FRAME_PX = 256;

const KIND_RANK: Record<ConstructionKind, number> = { detail: 0, stage: 1, evolution: 2 };

function layerBounds(layer: SceneLayer): ScreenRect {
  const b = CONTENT_BOUNDS[layer.assetId];
  if (!b || layer.kind === 'prop') return layer.rect;
  return { x: b[0], y: b[1], w: b[2], h: b[3] };
}

export function scaffoldSizeFor(rect: ScreenRect): ScaffoldSize {
  if (rect.w < 300) return 'small';
  if (rect.w < 760) return 'medium';
  return 'large';
}

/** Scales the scaffold so its frame spans the structure footprint and stands on its base line. */
export function placeScaffold(size: ScaffoldSize, site: ScreenRect): ScreenRect {
  const img = SCAFFOLD_IMAGE_SIZE[size];
  const b = SCAFFOLD_BOUNDS[`fx.scaffold-${size}`] ?? [0, 0, img.w, img.h];
  const [bx, by, bw, bh] = b;
  const scale = Math.min((site.w * 0.9) / bw, (site.h * 0.96) / bh);
  const w = img.w * scale;
  const h = img.h * scale;
  const frameLeft = site.x + (site.w - bw * scale) / 2;
  const frameBottom = site.y + site.h + 2;
  return {
    x: Math.round(frameLeft - bx * scale),
    y: Math.round(frameBottom - (by + bh) * scale),
    w: Math.round(w),
    h: Math.round(h),
  };
}

function site(rect: ScreenRect, withScaffold: boolean): BuildSite {
  if (!withScaffold) return { rect, scaffold: null, scaffoldRect: null };
  const size = scaffoldSizeFor(rect);
  return { rect, scaffold: size, scaffoldRect: placeScaffold(size, rect) };
}

function categorySites(layers: SceneLayer[], withScaffold: boolean): BuildSite[] {
  const byCategory = new Map<string, SceneLayer[]>();
  for (const l of layers) {
    const key = `${l.category ?? 'none'}:${l.kind}`;
    byCategory.set(key, [...(byCategory.get(key) ?? []), l]);
  }
  const out: BuildSite[] = [];
  for (const group of byCategory.values()) {
    const rect = rectUnion(group.map(layerBounds));
    if (rect.w > 0 && rect.h > 0) out.push(site(rect, withScaffold));
  }
  return out;
}

/**
 * One plan per purchase. A purchase that also advances the arena plays as a single
 * evolution build, never as a facility build followed by a second arena build.
 */
export function planPurchaseBuild(
  prev: PropertyScene,
  next: PropertyScene,
  events: readonly ConstructionEvent[],
): BuildPlan | null {
  if (!events.length) return null;
  const lead = [...events].sort((a, b) => KIND_RANK[b.kind] - KIND_RANK[a.kind])[0]!;
  const nextIds = new Set(next.layers.map((l) => l.id));
  const prevIds = new Set(prev.layers.map((l) => l.id));
  const revealLayerIds = next.layers.filter((l) => !prevIds.has(l.id)).map((l) => l.id);
  const retireLayers = prev.layers.filter((l) => !nextIds.has(l.id));
  const revealed = next.layers.filter((l) => !prevIds.has(l.id));
  const reduced = lead.timing.phases.length === 1;

  let sites: BuildSite[];
  if (lead.kind === 'evolution') {
    const arch = revealed.filter((l) => l.kind === 'arch');
    const archRect = rectUnion((arch.length ? arch : next.layers.filter((l) => l.kind === 'arch')).map(layerBounds));
    const purchased = events.find((e) => e.kind !== 'evolution');
    const purchasedLayers = purchased
      ? revealed.filter((l) => l.category === purchased.category && l.kind === 'exterior')
      : [];
    // An arena-sized scaffold would bury the court; the arena rises through dust and light instead.
    sites = [site(archRect, false), ...categorySites(purchasedLayers, purchased?.kind === 'stage')];
  } else {
    const own = revealed.filter((l) => l.category === lead.category);
    sites = categorySites(own, lead.kind === 'stage');
    if (!sites.length) sites = [site(lead.focus, false)];
  }

  return {
    id: lead.id,
    requestId: lead.requestId,
    kind: lead.kind,
    category: lead.kind === 'evolution' ? (events.find((e) => e.kind !== 'evolution')?.category ?? null) : lead.category,
    durationMs: lead.timing.durationMs,
    phases: lead.timing.phases,
    sound: lead.timing.sound,
    haptic: lead.timing.haptic,
    reduced,
    revealLayerIds,
    retireLayers,
    sites,
    focus: rectUnion(sites.map((s) => s.rect)),
    arenaName: lead.kind === 'evolution' ? next.architecture.name : null,
    fromArch: lead.fromArch,
    toArch: lead.toArch,
  };
}

export function phaseWindow(
  plan: Pick<BuildPlan, 'phases'>,
  phase: ConstructionPhase,
): { start: number; end: number } | null {
  const p = plan.phases.find((x) => x.phase === phase);
  return p ? { start: p.start, end: p.end } : null;
}
