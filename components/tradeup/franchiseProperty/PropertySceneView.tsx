'use client';

import { useMemo, useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import {
  PROPERTY_MASTER_HEIGHT,
  PROPERTY_MASTER_WIDTH,
  fitFocus,
  fitScene,
  focusExpanded,
  fullPropertyFocus,
  project,
  startingViewFocus,
  type ConstructionEvent,
  type PropertyScene,
  type SceneFit,
  type SceneLayer,
  type ScreenRect,
  type WorldBox,
} from '@/lib/tradeup/franchiseProperty';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';

gsap.registerPlugin(useGSAP);

const CATEGORY_COLORS: Record<string, string> = {
  arena_capacity: '#2f6bff',
  ticket_sales: '#ff8500',
  concessions: '#e5484d',
  merchandise: '#a855f7',
  broadcasting: '#0ea5e9',
  sponsorships: '#eab308',
  luxury_suites: '#14b8a6',
  parking: '#64748b',
  entertainment: '#ec4899',
  global_expansion: '#22c55e',
};

function layerColor(l: SceneLayer): string {
  if (l.category) return CATEGORY_COLORS[l.category] ?? '#0b1f3a';
  if (l.kind === 'arch') return '#0b1f3a';
  if (l.kind === 'court') return '#f59e0b';
  return '#16a34a';
}

function boxPolygons(b: WorldBox) {
  const p = (x: number, y: number, z: number) => project({ x, y, z });
  const pts = (arr: { x: number; y: number }[]) => arr.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
  const ground = [p(b.x0, b.y0, b.z0), p(b.x1, b.y0, b.z0), p(b.x1, b.y1, b.z0), p(b.x0, b.y1, b.z0)];
  const top = [p(b.x0, b.y0, b.z1), p(b.x1, b.y0, b.z1), p(b.x1, b.y1, b.z1), p(b.x0, b.y1, b.z1)];
  const front = [top[3]!, top[2]!, ground[2]!, ground[3]!];
  return { ground: pts(ground), top: pts(top), front: pts(front), tall: b.z1 - b.z0 > 0.6, label: top[3]! };
}

function WireLayer({ layer, labels }: { layer: SceneLayer; labels: boolean }) {
  if (!layer.worldBox || layer.kind === 'env') return null;
  const c = layerColor(layer);
  const poly = boxPolygons(layer.worldBox);
  const undeveloped = layer.stage === 0;
  const dash = undeveloped ? '14 8' : undefined;
  return (
    <g data-layer={layer.id}>
      <polygon points={poly.ground} fill={c} fillOpacity={undeveloped ? 0.1 : 0.14} stroke={c} strokeWidth={3} strokeDasharray={dash} />
      {poly.tall ? (
        <>
          <polygon points={poly.top} fill={c} fillOpacity={0.12} stroke={c} strokeWidth={3} strokeDasharray={dash} />
          <polygon points={poly.front} fill={c} fillOpacity={0.22} stroke={c} strokeWidth={3} strokeDasharray={dash} />
        </>
      ) : null}
      {labels && layer.kind !== 'prop' ? (
        <text x={poly.label.x + 8} y={poly.label.y + 26} fontSize={22} fontWeight={700} fill="#0b1f3a">
          {layer.assetId}
        </text>
      ) : null}
    </g>
  );
}

function SpriteLayer({ layer }: { layer: SceneLayer }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={layer.file}
      alt=""
      draggable={false}
      style={{
        position: 'absolute',
        left: layer.rect.x,
        top: layer.rect.y,
        width: layer.rect.w,
        height: layer.rect.h,
        zIndex: layer.z,
        pointerEvents: 'none',
        imageRendering: 'auto',
      }}
    />
  );
}

export type PropertyFocusMode = 'full' | 'starting';

export interface PropertySceneViewProps {
  scene: PropertyScene;
  width: number;
  height: number;
  /** Draw pending artwork as projected wireframes (dev only). */
  debug?: boolean;
  labels?: boolean;
  /** full = fixed max lot; starting = auto-framed owned content. */
  focusMode?: PropertyFocusMode;
  activeEvent?: ConstructionEvent | null;
  onEventDone?: (id: string) => void;
  /** Optional override (master px). */
  focusOverride?: ScreenRect | null;
  reducedMotion?: boolean;
}

function resolveFocus(
  mode: PropertyFocusMode,
  scene: PropertyScene,
  activeEvent: ConstructionEvent | null,
  override: ScreenRect | null | undefined,
): ScreenRect {
  if (override) return override;
  return mode === 'starting' ? startingViewFocus(scene, activeEvent) : fullPropertyFocus();
}

/**
 * Layered property renderer. One scaled master canvas; each layer is an absolutely
 * positioned sprite at its registered rect. Missing assets stay as diagnostic overlays.
 * Camera eases only when the focus bounds expand; construction never replays here.
 */
export function PropertySceneView({
  scene,
  width,
  height,
  debug = false,
  labels = true,
  focusMode = 'full',
  activeEvent = null,
  onEventDone,
  focusOverride = null,
  reducedMotion,
}: PropertySceneViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<ScreenRect | null>(null);
  const preferReduced = reducedMotion ?? (typeof window !== 'undefined' ? getPrefersReducedMotion() : false);

  const focus = useMemo(
    () => resolveFocus(focusMode, scene, activeEvent, focusOverride),
    [focusMode, scene, activeEvent, focusOverride],
  );
  const targetFit = useMemo(
    () => (focusMode === 'starting' ? fitFocus(width, height, focus) : fitScene(width, height, focus)),
    [focusMode, width, height, focus],
  );
  const ready = scene.layers.filter((l) => l.status === 'ready');
  const pending = scene.layers.filter((l) => l.status !== 'ready');

  useGSAP(
    () => {
      const el = canvas.current;
      if (!el) return;
      const apply = (f: SceneFit) => {
        gsap.set(el, {
          x: f.offsetX,
          y: f.offsetY,
          scale: f.scale,
          transformOrigin: '0 0',
        });
      };
      const prev = prevFocus.current;
      const expanded = prev ? focusExpanded(prev, focus) : false;
      prevFocus.current = focus;
      if (!prev || preferReduced || !expanded) {
        apply(targetFit);
        return;
      }
      gsap.to(el, {
        x: targetFit.offsetX,
        y: targetFit.offsetY,
        scale: targetFit.scale,
        duration: 0.55,
        ease: 'power2.out',
        overwrite: true,
      });
    },
    { scope: root, dependencies: [focus.x, focus.y, focus.w, focus.h, targetFit.scale, targetFit.offsetX, targetFit.offsetY, preferReduced], revertOnUpdate: false },
  );

  useGSAP(
    () => {
      if (!activeEvent) return;
      const el = root.current?.querySelector<HTMLElement>('[data-fx="focus"]');
      if (!el) return;
      const t = activeEvent.timing;
      const total = t.durationMs / 1000;
      const tl = gsap.timeline({ onComplete: () => onEventDone?.(activeEvent.id) });
      tl.fromTo(el, { opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1, duration: total * 0.2, ease: 'power2.out' });
      for (const phase of t.phases) {
        tl.call(
          () => {
            el.dataset.phase = phase.phase;
          },
          undefined,
          phase.start * total,
        );
      }
      tl.to(el, { opacity: 0, duration: total * 0.15, ease: 'power1.in' }, total * 0.85);
      return () => {
        tl.kill();
      };
    },
    { scope: root, dependencies: [activeEvent?.id], revertOnUpdate: true },
  );

  return (
    <div
      ref={root}
      data-focus-mode={focusMode}
      data-focus-scale={targetFit.scale.toFixed(4)}
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        background: 'linear-gradient(#bfe3ff, #e0f2fe 40%, #dcfce7 60%)',
      }}
      aria-label={`Franchise property, ${scene.architecture.name}, Franchise Level ${scene.franchise.level}`}
      role="img"
    >
      <div
        ref={canvas}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: PROPERTY_MASTER_WIDTH,
          height: PROPERTY_MASTER_HEIGHT,
          willChange: 'transform',
        }}
      >
        {ready.map((l) => (
          <SpriteLayer key={l.id} layer={l} />
        ))}
        {debug && pending.length ? (
          <svg
            width={PROPERTY_MASTER_WIDTH}
            height={PROPERTY_MASTER_HEIGHT}
            viewBox={`0 0 ${PROPERTY_MASTER_WIDTH} ${PROPERTY_MASTER_HEIGHT}`}
            style={{ position: 'absolute', inset: 0, zIndex: 900, pointerEvents: 'none' }}
          >
            {pending.map((l) => (
              <WireLayer key={l.id} layer={l} labels={labels} />
            ))}
          </svg>
        ) : null}
        {activeEvent ? (
          <div
            key={activeEvent.id}
            data-fx="focus"
            data-kind={activeEvent.kind}
            style={{
              position: 'absolute',
              left: activeEvent.focus.x,
              top: activeEvent.focus.y,
              width: activeEvent.focus.w,
              height: activeEvent.focus.h,
              zIndex: 950,
              pointerEvents: 'none',
              opacity: 0,
              border: `8px solid ${activeEvent.kind === 'evolution' ? '#ff8500' : '#22c55e'}`,
              borderRadius: 24,
              background:
                activeEvent.kind === 'evolution' ? 'rgba(255,133,0,0.16)' : 'rgba(34,197,94,0.16)',
              boxShadow: '0 0 60px rgba(255,255,255,0.8) inset',
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
