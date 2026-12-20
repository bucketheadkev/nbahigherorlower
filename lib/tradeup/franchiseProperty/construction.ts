/**
 * Franchise property — localized construction animation contract.
 *
 * Animations are decoration over an already-final scene. The renderer always
 * draws the server-confirmed scene; an event only describes which rect to
 * animate and how. Interrupting, skipping or never playing an event cannot
 * change what the player owns.
 */

import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { rectUnion, type ScreenRect } from './projection';
import { architectureFocusRect, categoryFocusRect, type PropertyScene } from './scene';

export type ConstructionKind = 'detail' | 'stage' | 'evolution';

export type ConstructionSoundCue =
  | 'frx_build_tick'
  | 'frx_build_construct'
  | 'frx_build_complete'
  | 'frx_arena_evolve';

export type ConstructionHaptic = 'light' | 'medium' | 'success' | 'heavy';

export type ConstructionPhase = 'dust' | 'ground' | 'scaffold' | 'rise' | 'lights' | 'sparkle' | 'celebrate';

export interface ConstructionPhaseSpec {
  phase: ConstructionPhase;
  /** 0–1 of the event duration. */
  start: number;
  end: number;
}

export interface ConstructionTiming {
  durationMs: number;
  phases: readonly ConstructionPhaseSpec[];
  sound: readonly { cue: ConstructionSoundCue; at: number }[];
  haptic: readonly { kind: ConstructionHaptic; at: number }[];
}

export interface ConstructionEvent {
  /** `${requestId}:${kind}:${category|arch}` — stable and unique. */
  id: string;
  requestId: string;
  kind: ConstructionKind;
  category: TycoonCategoryCode | null;
  fromLevel: number;
  toLevel: number;
  fromStage: number;
  toStage: number;
  fromArch: number;
  toArch: number;
  /** Master-px rect the animation may touch. Everything else stays still. */
  focus: ScreenRect;
  /** Layer ids revealed by this event in the confirmed scene. */
  revealLayerIds: string[];
  timing: ConstructionTiming;
}

const FULL_TIMING: Record<ConstructionKind, ConstructionTiming> = {
  detail: {
    durationMs: 450,
    phases: [
      { phase: 'dust', start: 0, end: 0.45 },
      { phase: 'rise', start: 0.15, end: 0.8 },
      { phase: 'sparkle', start: 0.65, end: 1 },
    ],
    sound: [{ cue: 'frx_build_tick', at: 0 }],
    haptic: [{ kind: 'light', at: 0.6 }],
  },
  stage: {
    durationMs: 1300,
    phases: [
      { phase: 'dust', start: 0, end: 0.3 },
      { phase: 'ground', start: 0.05, end: 0.3 },
      { phase: 'scaffold', start: 0.15, end: 0.65 },
      { phase: 'rise', start: 0.3, end: 0.85 },
      { phase: 'lights', start: 0.8, end: 0.95 },
      { phase: 'sparkle', start: 0.85, end: 1 },
    ],
    sound: [
      { cue: 'frx_build_construct', at: 0 },
      { cue: 'frx_build_complete', at: 0.85 },
    ],
    haptic: [
      { kind: 'medium', at: 0.3 },
      { kind: 'success', at: 0.85 },
    ],
  },
  evolution: {
    durationMs: 2700,
    phases: [
      { phase: 'dust', start: 0, end: 0.25 },
      { phase: 'scaffold', start: 0.05, end: 0.55 },
      { phase: 'rise', start: 0.2, end: 0.75 },
      { phase: 'lights', start: 0.7, end: 0.85 },
      { phase: 'celebrate', start: 0.75, end: 1 },
      { phase: 'sparkle', start: 0.8, end: 1 },
    ],
    sound: [
      { cue: 'frx_build_construct', at: 0 },
      { cue: 'frx_arena_evolve', at: 0.72 },
    ],
    haptic: [
      { kind: 'medium', at: 0.2 },
      { kind: 'heavy', at: 0.72 },
      { kind: 'success', at: 0.85 },
    ],
  },
};

const REDUCED_TIMING: ConstructionTiming = {
  durationMs: 180,
  phases: [{ phase: 'rise', start: 0, end: 1 }],
  sound: [],
  haptic: [{ kind: 'light', at: 1 }],
};

export interface ConstructionPreferences {
  reducedMotion: boolean;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
}

export function constructionTiming(kind: ConstructionKind, prefs: ConstructionPreferences): ConstructionTiming {
  const base = prefs.reducedMotion ? REDUCED_TIMING : FULL_TIMING[kind];
  return {
    durationMs: base.durationMs,
    phases: base.phases,
    sound: prefs.soundEnabled ? base.sound : [],
    haptic: prefs.hapticsEnabled ? base.haptic : [],
  };
}

export interface ConfirmedDiff {
  events: ConstructionEvent[];
  /** True when any category or the architecture went backwards. No events are emitted. */
  regression: boolean;
}

/** Events for one confirmed purchase. Pure: same inputs, same events. */
export function diffConfirmedScenes(
  prev: PropertyScene,
  next: PropertyScene,
  requestId: string,
  prefs: ConstructionPreferences,
): ConfirmedDiff {
  const events: ConstructionEvent[] = [];
  const fromArch = prev.architecture.arch;
  const toArch = next.architecture.arch;
  if (toArch < fromArch) return { events: [], regression: true };

  for (const after of next.facilities) {
    const before = prev.facilities.find((f) => f.category === after.category)!;
    if (after.level < before.level || after.stage < before.stage) return { events: [], regression: true };
  }

  for (const after of next.facilities) {
    const before = prev.facilities.find((f) => f.category === after.category)!;
    if (after.level === before.level) continue;
    const kind: ConstructionKind = after.stage > before.stage ? 'stage' : 'detail';
    const focus = categoryFocusRect(next, after.category);
    if (!focus) continue;
    const prevIds = new Set(prev.layers.map((l) => l.id));
    events.push({
      id: `${requestId}:${kind}:${after.category}`,
      requestId,
      kind,
      category: after.category,
      fromLevel: before.level,
      toLevel: after.level,
      fromStage: before.stage,
      toStage: after.stage,
      fromArch,
      toArch,
      focus,
      revealLayerIds: next.layers
        .filter((l) => l.category === after.category && !prevIds.has(l.id))
        .map((l) => l.id),
      timing: constructionTiming(kind, prefs),
    });
  }

  if (toArch > fromArch) {
    const prevIds = new Set(prev.layers.map((l) => l.id));
    events.push({
      id: `${requestId}:evolution:a${toArch}`,
      requestId,
      kind: 'evolution',
      category: null,
      fromLevel: prev.upgrades,
      toLevel: next.upgrades,
      fromStage: fromArch,
      toStage: toArch,
      fromArch,
      toArch,
      focus: rectUnion([architectureFocusRect(prev), architectureFocusRect(next)]),
      revealLayerIds: next.layers.filter((l) => !prevIds.has(l.id) && l.kind !== 'prop').map((l) => l.id),
      timing: constructionTiming('evolution', prefs),
    });
  }

  return { events, regression: false };
}

const MAX_REMEMBERED_REQUESTS = 128;
const MAX_QUEUE = 4;

/**
 * Session-scoped queue. Holds no ownership: it only remembers which confirmed
 * purchases already animated so refreshes, resumes and duplicate RPC replies never
 * replay construction.
 */
export class ConstructionDirector {
  private userId: string | null = null;
  private baseline: PropertyScene | null = null;
  private played = new Set<string>();
  private playedOrder: string[] = [];
  private queue: ConstructionEvent[] = [];

  /** Load, refresh, resume, account switch, offline recovery: adopt without animating. */
  setBaseline(scene: PropertyScene, userId: string | null): void {
    if (userId !== this.userId) {
      this.userId = userId;
      this.played.clear();
      this.playedOrder = [];
      this.queue = [];
    }
    this.baseline = scene;
  }

  current(): PropertyScene | null {
    return this.baseline;
  }

  /** Call only with the scene built from the purchase RPC's confirmed snapshot. */
  confirmPurchase(
    requestId: string,
    next: PropertyScene,
    prefs: ConstructionPreferences,
  ): ConstructionEvent[] {
    const prev = this.baseline;
    this.baseline = next;
    if (!prev || !requestId || this.played.has(requestId)) return [];
    this.remember(requestId);
    const { events, regression } = diffConfirmedScenes(prev, next, requestId, prefs);
    if (regression) return [];
    this.queue.push(...events);
    this.compact();
    return events;
  }

  /** Next event to play, or null. */
  take(): ConstructionEvent | null {
    return this.queue.shift() ?? null;
  }

  pending(): readonly ConstructionEvent[] {
    return this.queue;
  }

  /** Unmount / tab switch: drop queued animation. The confirmed scene is unaffected. */
  interrupt(): void {
    this.queue = [];
  }

  private remember(requestId: string): void {
    this.played.add(requestId);
    this.playedOrder.push(requestId);
    while (this.playedOrder.length > MAX_REMEMBERED_REQUESTS) {
      this.played.delete(this.playedOrder.shift()!);
    }
  }

  /** Rapid consecutive purchases: drop older detail pops first, keep builds and evolutions. */
  private compact(): void {
    while (this.queue.length > MAX_QUEUE) {
      const i = this.queue.findIndex((e) => e.kind === 'detail');
      this.queue.splice(i >= 0 ? i : 0, 1);
    }
  }
}
