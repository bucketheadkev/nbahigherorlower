'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import {
  PROPERTY_MASTER_HEIGHT,
  PROPERTY_MASTER_WIDTH,
  applyCompactLayout,
  applyEarnedOverview,
  buildView,
  categoryAt,
  categorySiteRect,
  clampView,
  isWiderOrEqual,
  overviewView,
  revealView,
  type CameraView,
  fitFocus,
  fitScene,
  focusExpanded,
  fullPropertyFocus,
  project,
  startingViewFocus,
  startingViewFocusCompact,
  DUST_SHEET,
  FX_SHEET_FRAMES,
  LIGHT_BLOOM,
  SCAFFOLD_FILES,
  SPARKLE_SHEET,
  phaseWindow,
  type BuildPlan,
  type ConstructionEvent,
  type PropertyLayoutVariant,
  type PropertyScene,
  type SceneFit,
  type SceneLayer,
  type ScreenRect,
  type WorldBox,
} from '@/lib/tradeup/franchiseProperty';
import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import {
  playLevelUpSound,
  playSlotPlaceSound,
  playXpLevelPing,
  playXpSettle,
} from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticMedium, hapticSuccess } from '@/lib/tradeup/haptics';
import {
  LAB_MOCKUP_SUPPRESS_IDS,
  NeighborhoodGymMockup,
  ParkingStageMockup,
} from '@/components/tradeup/franchiseProperty/LabMockups';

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

function SpriteLayer({ layer, role }: { layer: SceneLayer; role?: 'reveal' | 'retire' }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={layer.file}
      alt=""
      draggable={false}
      decoding="async"
      loading={role === 'reveal' ? 'eager' : 'lazy'}
      data-build={role}
      data-layer-id={layer.id}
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

/** full = fixed max lot; starting = auto-framed owned content; progressive = owner camera. */
export type PropertyFocusMode = 'full' | 'starting' | 'progressive';

const CUE_SOUNDS: Record<string, () => void> = {
  frx_build_tick: playXpLevelPing,
  frx_build_construct: playSlotPlaceSound,
  frx_build_complete: playXpSettle,
  frx_arena_evolve: () => playLevelUpSound(true),
};
const CUE_HAPTICS: Record<string, () => void> = {
  light: hapticLight,
  medium: hapticMedium,
  heavy: hapticHeavy,
  success: hapticSuccess,
};

const sameView = (a: CameraView, b: CameraView) =>
  Math.abs(a.cx - b.cx) < 1 && Math.abs(a.cy - b.cy) < 1 && Math.abs(a.scale - b.scale) < 0.0005;

/** Master-px distance (in screen px) beyond which the recenter control appears. */
const RECENTER_PX = 36;
const TAP_SLOP_PX = 8;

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
  /** Lab-only: compact early parking/concessions beside the gym. */
  layoutVariant?: PropertyLayoutVariant;
  /** Lab-only: dashed ghosts (e.g. previous stage footprint during a relocation replay). */
  ghostBoxes?: readonly WorldBox[] | null;
  /** Lab-only: ease camera on any focus move (not only expand) — for relocation replays. */
  easeFocusMove?: boolean;
  /** Lab-only temporary SVG mockups (gym + parking). Not final assets. */
  labMockups?: boolean;
  /** Confirmed-purchase build to play over the (already final) scene. */
  build?: BuildPlan | null;
  /** Screen-space chip shown as the build lands, e.g. "+$1.2K/hr". */
  buildIncomeLabel?: string | null;
  onBuildDone?: (id: string) => void;
  /** Progressive mode: category whose structure is highlighted. */
  selectedCategory?: TycoonCategoryCode | null;
  /** Progressive mode: tap on a built structure. */
  onSelectCategory?: (category: TycoonCategoryCode) => void;
  /** Progressive mode: bump `n` to pan the selected structure on screen. */
  revealRequest?: { category: TycoonCategoryCode; n: number } | null;
}

const FX_Z = 2000;

function dustPuffs(plan: BuildPlan) {
  return plan.sites.flatMap((s, si) => {
    const size = Math.round(Math.min(560, Math.max(150, s.rect.w * 0.42)));
    const count = s.rect.w > 900 ? 5 : s.rect.w > 360 ? 3 : 2;
    const baseY = s.rect.y + s.rect.h;
    return Array.from({ length: count }, (_, i) => {
      const t = i / (count - 1);
      const cx = s.rect.x + s.rect.w * (0.12 + 0.76 * t);
      return { key: `${si}-${i}`, x: Math.round(cx - size / 2), y: Math.round(baseY - size * 0.82), size, order: i };
    });
  });
}

function BuildFx({ plan }: { plan: BuildPlan }) {
  if (plan.reduced) return null;
  const puffs = plan.kind === 'detail' ? [] : dustPuffs(plan);
  const glow = plan.focus;
  const sparkle = Math.round(Math.min(640, Math.max(220, glow.w * 0.55)));
  return (
    <>
      <div
        data-fx="glow"
        style={{
          position: 'absolute',
          left: glow.x - 40,
          top: glow.y - 40,
          width: glow.w + 80,
          height: glow.h + 80,
          zIndex: FX_Z,
          pointerEvents: 'none',
          opacity: 0,
          borderRadius: '50%',
          background:
            plan.kind === 'evolution'
              ? 'radial-gradient(closest-side, rgba(255,186,92,0.55), rgba(255,133,0,0.18) 60%, rgba(255,133,0,0))'
              : 'radial-gradient(closest-side, rgba(255,247,214,0.7), rgba(255,214,120,0.22) 60%, rgba(255,214,120,0))',
        }}
      />
      {plan.sites.map((s, i) =>
        s.scaffold && s.scaffoldRect ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`scaffold-${i}`}
            data-fx="scaffold"
            src={SCAFFOLD_FILES[s.scaffold]}
            alt=""
            draggable={false}
            style={{
              position: 'absolute',
              left: s.scaffoldRect.x,
              top: s.scaffoldRect.y,
              width: s.scaffoldRect.w,
              height: s.scaffoldRect.h,
              zIndex: FX_Z + 1,
              pointerEvents: 'none',
              opacity: 0,
            }}
          />
        ) : null,
      )}
      {puffs.map((p) => (
        <div
          key={p.key}
          data-fx="dust"
          data-order={p.order}
          style={{
            position: 'absolute',
            left: p.x,
            top: p.y,
            width: p.size,
            height: p.size,
            zIndex: FX_Z + 2,
            pointerEvents: 'none',
            opacity: 0,
            backgroundImage: `url(${DUST_SHEET})`,
            backgroundSize: `${p.size * FX_SHEET_FRAMES}px ${p.size}px`,
            backgroundRepeat: 'no-repeat',
          }}
        />
      ))}
      <div
        data-fx="bloom"
        style={{
          position: 'absolute',
          left: Math.round(glow.x + glow.w / 2 - glow.w * 0.45),
          top: Math.round(glow.y - glow.w * 0.2),
          width: Math.round(glow.w * 0.9),
          height: Math.round(glow.w * 0.9),
          zIndex: FX_Z + 3,
          pointerEvents: 'none',
          opacity: 0,
          backgroundImage: `url(${LIGHT_BLOOM})`,
          backgroundSize: '100% 100%',
          mixBlendMode: 'screen',
        }}
      />
      <div
        data-fx="sparkle"
        style={{
          position: 'absolute',
          left: Math.round(glow.x + glow.w / 2 - sparkle / 2),
          top: Math.round(glow.y + glow.h * 0.35 - sparkle / 2),
          width: sparkle,
          height: sparkle,
          zIndex: FX_Z + 4,
          pointerEvents: 'none',
          opacity: 0,
          backgroundImage: `url(${SPARKLE_SHEET})`,
          backgroundSize: `${sparkle * FX_SHEET_FRAMES}px ${sparkle}px`,
          backgroundRepeat: 'no-repeat',
        }}
      />
    </>
  );
}

function resolveFocus(
  mode: PropertyFocusMode,
  scene: PropertyScene,
  activeEvent: ConstructionEvent | null,
  override: ScreenRect | null | undefined,
  layout: PropertyLayoutVariant,
): ScreenRect {
  if (override) return override;
  if (mode === 'full' || mode === 'progressive') return fullPropertyFocus();
  return layout === 'compact' ? startingViewFocusCompact(scene, activeEvent) : startingViewFocus(scene, activeEvent);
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
  layoutVariant = 'production',
  ghostBoxes = null,
  easeFocusMove = false,
  labMockups = false,
  build = null,
  buildIncomeLabel = null,
  onBuildDone,
  selectedCategory = null,
  onSelectCategory,
  revealRequest = null,
}: PropertySceneViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<ScreenRect | null>(null);
  const preferReduced = reducedMotion ?? (typeof window !== 'undefined' ? getPrefersReducedMotion() : false);
  const progressive = focusMode === 'progressive';

  /* ── progressive camera ── */
  const cam = useRef<CameraView | null>(null);
  const camTween = useRef<gsap.core.Animation | null>(null);
  const userMoved = useRef(false);
  const [offCenter, setOffCenter] = useState(false);
  const overview = useMemo(
    () => (progressive ? overviewView(scene, width, height) : null),
    [progressive, scene, width, height],
  );
  const overviewRef = useRef(overview);
  overviewRef.current = overview;
  const sizeRef = useRef({ width, height });
  sizeRef.current = { width, height };

  const applyCam = useCallback(() => {
    const el = canvas.current;
    const v = cam.current;
    if (!el || !v) return;
    const { width: w, height: h } = sizeRef.current;
    gsap.set(el, { x: w / 2 - v.cx * v.scale, y: h / 2 - v.cy * v.scale, scale: v.scale, transformOrigin: '0 0' });
  }, []);

  const moveCam = useCallback(
    (to: CameraView, duration: number, ease = 'power2.inOut') => {
      camTween.current?.kill();
      if (!cam.current || duration <= 0.01) {
        cam.current = { ...to };
        applyCam();
        return null;
      }
      const tw = gsap.to(cam.current, { ...to, duration, ease, onUpdate: applyCam, overwrite: true });
      camTween.current = tw;
      return tw;
    },
    [applyCam],
  );

  const syncOffCenter = useCallback(() => {
    const v = cam.current;
    const o = overviewRef.current;
    if (!v || !o) return;
    const px = Math.hypot(v.cx - o.cx, v.cy - o.cy) * v.scale;
    const off = px > RECENTER_PX || Math.abs(v.scale / o.scale - 1) > 0.04;
    userMoved.current = off;
    setOffCenter(off);
  }, []);

  const recenter = useCallback(() => {
    const o = overviewRef.current;
    if (!o) return;
    userMoved.current = false;
    setOffCenter(false);
    moveCam(o, preferReduced ? 0 : 0.55);
  }, [moveCam, preferReduced]);

  const buildActive = useRef(false);
  buildActive.current = Boolean(build);

  // Earned overview widens with stage; never zoom back in. Manual framing is preserved.
  useEffect(() => {
    if (!progressive || !overview) return;
    const { width: w, height: h } = sizeRef.current;
    if (!cam.current) {
      cam.current = { ...overview };
      applyCam();
      return;
    }
    if (buildActive.current) return;
    if (userMoved.current) {
      moveCam(clampView(cam.current, w, h, overview), 0);
      syncOffCenter();
      return;
    }
    if (sameView(cam.current, overview)) return;
    // Only ease when the earned view is wider (or equal) — never reverse zoom-out.
    if (!isWiderOrEqual(overview, cam.current)) {
      moveCam(applyEarnedOverview(cam.current, overview, w, h), preferReduced ? 0 : 0.55);
      return;
    }
    moveCam(overview, preferReduced ? 0 : 0.7);
  }, [applyCam, moveCam, overview, preferReduced, progressive, syncOffCenter]);

  useEffect(
    () => () => {
      camTween.current?.kill();
    },
    [],
  );

  // Bring a selected structure on screen — pan at current scale; zoom out only if needed.
  useEffect(() => {
    if (!progressive || !revealRequest || !cam.current || buildActive.current) return;
    const rect = categorySiteRect(scene, revealRequest.category);
    if (!rect) return;
    const { width: w, height: h } = sizeRef.current;
    const earned = overviewRef.current;
    const to = revealView(rect, cam.current, w, h, earned);
    if (sameView(to, cam.current)) return;
    moveCam(to, preferReduced ? 0 : 0.45);
    userMoved.current = true;
    window.setTimeout(syncOffCenter, preferReduced ? 0 : 480);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealRequest?.n]);

  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    start: CameraView;
    moved: boolean;
    samples: { t: number; x: number; y: number }[];
  } | null>(null);
  const pinch = useRef<{
    a: number;
    b: number;
    startDist: number;
    startScale: number;
    midX: number;
    midY: number;
    start: CameraView;
  } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!progressive || !cam.current) return;
      if ((e.target as HTMLElement).closest('button')) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2 && cam.current) {
        const pts = [...pointers.current.values()];
        const a = pts[0]!;
        const b = pts[1]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        drag.current = null;
        camTween.current?.kill();
        pinch.current = {
          a: e.pointerId,
          b: [...pointers.current.keys()].find((id) => id !== e.pointerId) ?? e.pointerId,
          startDist: dist,
          startScale: cam.current.scale,
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          start: { ...cam.current },
        };
        root.current?.setPointerCapture(e.pointerId);
        return;
      }
      if (drag.current || pinch.current) return;
      drag.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        start: { ...cam.current },
        moved: false,
        samples: [{ t: performance.now(), x: e.clientX, y: e.clientY }],
      };
    },
    [progressive],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const { width: w, height: h } = sizeRef.current;
      const earned = overviewRef.current;

      if (pinch.current && pointers.current.size >= 2 && cam.current) {
        const pts = [...pointers.current.values()];
        const a = pts[0]!;
        const b = pts[1]!;
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const p = pinch.current;
        const nextScale = p.startScale * (dist / p.startDist);
        // Zoom about the pinch midpoint in view space.
        const r = root.current?.getBoundingClientRect();
        if (r) {
          const mx = p.start.cx + (p.midX - r.left - w / 2) / p.start.scale;
          const my = p.start.cy + (p.midY - r.top - h / 2) / p.start.scale;
          const cx = mx - (midX - r.left - w / 2) / nextScale;
          const cy = my - (midY - r.top - h / 2) / nextScale;
          cam.current = clampView({ cx, cy, scale: nextScale }, w, h, earned);
          applyCam();
          userMoved.current = true;
        }
        return;
      }

      const d = drag.current;
      if (!d || d.id !== e.pointerId || !cam.current) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved) {
        if (Math.hypot(dx, dy) < TAP_SLOP_PX) return;
        d.moved = true;
        camTween.current?.kill();
        root.current?.setPointerCapture(e.pointerId);
      }
      cam.current = clampView(
        { cx: d.start.cx - dx / d.start.scale, cy: d.start.cy - dy / d.start.scale, scale: d.start.scale },
        w,
        h,
        earned,
      );
      applyCam();
      d.samples.push({ t: performance.now(), x: e.clientX, y: e.clientY });
      if (d.samples.length > 6) d.samples.shift();
    },
    [applyCam],
  );

  const onPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      pointers.current.delete(e.pointerId);
      if (pinch.current) {
        if (pointers.current.size < 2) {
          pinch.current = null;
          if (root.current?.hasPointerCapture(e.pointerId)) root.current.releasePointerCapture(e.pointerId);
          syncOffCenter();
        }
        drag.current = null;
        return;
      }
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      drag.current = null;
      if (root.current?.hasPointerCapture(e.pointerId)) root.current.releasePointerCapture(e.pointerId);
      const v = cam.current;
      if (!v) return;
      if (!d.moved) {
        if (e.type !== 'pointerup' || !onSelectCategory) return;
        const r = root.current!.getBoundingClientRect();
        const { width: w, height: h } = sizeRef.current;
        const mx = v.cx + (e.clientX - r.left - w / 2) / v.scale;
        const my = v.cy + (e.clientY - r.top - h / 2) / v.scale;
        const hit = categoryAt(scene, mx, my);
        if (hit) onSelectCategory(hit);
        return;
      }
      const first = d.samples[0]!;
      const last = d.samples[d.samples.length - 1]!;
      const dt = Math.max(16, last.t - first.t);
      const vx = (last.x - first.x) / dt;
      const vy = (last.y - first.y) / dt;
      const { width: w, height: h } = sizeRef.current;
      const earned = overviewRef.current;
      if (!preferReduced && Math.hypot(vx, vy) > 0.25) {
        const glide = 220;
        moveCam(
          clampView(
            { cx: v.cx - (vx * glide) / v.scale, cy: v.cy - (vy * glide) / v.scale, scale: v.scale },
            w,
            h,
            earned,
          ),
          0.55,
          'power3.out',
        )?.eventCallback('onComplete', syncOffCenter);
      }
      syncOffCenter();
    },
    [moveCam, onSelectCategory, preferReduced, scene, syncOffCenter],
  );

  const displayScene = useMemo(
    () => (layoutVariant === 'compact' ? applyCompactLayout(scene) : scene),
    [layoutVariant, scene],
  );

  const focus = useMemo(
    () => resolveFocus(focusMode, scene, activeEvent, focusOverride, layoutVariant),
    [focusMode, scene, activeEvent, focusOverride, layoutVariant],
  );
  const targetFit = useMemo(
    () => (focusMode === 'starting' ? fitFocus(width, height, focus) : fitScene(width, height, focus)),
    [focusMode, width, height, focus],
  );
  const ready = displayScene.layers.filter((l) => l.status === 'ready');
  const pending = displayScene.layers.filter((l) => {
    if (l.status === 'ready') return false;
    if (!labMockups) return true;
    if (LAB_MOCKUP_SUPPRESS_IDS.has(l.assetId)) return false;
    if (l.category === 'parking' && l.kind === 'exterior' && (l.stage ?? 0) > 0) return false;
    if (l.category === 'parking' && l.kind === 'prop') return false;
    return true;
  });

  const parkingFacility = displayScene.facilities.find((f) => f.category === 'parking');
  const parkingLayer = displayScene.layers.find(
    (l) => l.category === 'parking' && l.kind === 'exterior' && (l.stage ?? 0) > 0 && l.worldBox,
  );
  const showGymMock =
    labMockups && displayScene.architecture.arch === 1 && displayScene.architecture.footprint;

  useGSAP(
    () => {
      const el = canvas.current;
      if (!el || progressive) return;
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
      const moved =
        !!prev &&
        (Math.abs(prev.x - focus.x) > 1 ||
          Math.abs(prev.y - focus.y) > 1 ||
          Math.abs(prev.w - focus.w) > 1 ||
          Math.abs(prev.h - focus.h) > 1);
      prevFocus.current = focus;
      if (!prev || preferReduced || (!expanded && !(easeFocusMove && moved))) {
        apply(targetFit);
        return;
      }
      gsap.to(el, {
        x: targetFit.offsetX,
        y: targetFit.offsetY,
        scale: targetFit.scale,
        duration: preferReduced ? 0.01 : 0.7,
        ease: 'power2.out',
        overwrite: true,
      });
    },
    {
      scope: root,
      dependencies: [
        focus.x,
        focus.y,
        focus.w,
        focus.h,
        targetFit.scale,
        targetFit.offsetX,
        targetFit.offsetY,
        preferReduced,
        easeFocusMove,
        progressive,
      ],
      revertOnUpdate: false,
    },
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

  const buildTarget = useMemo(() => {
    if (!progressive || !build || build.reduced || !overview) return null;
    const from = cam.current ?? overview;
    return buildView(build.focus, from, width, height, build.kind, overview);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [build?.id, progressive, width, height]);

  const onBuildDoneRef = useRef(onBuildDone);
  onBuildDoneRef.current = onBuildDone;

  useGSAP(
    () => {
      const host = root.current;
      if (!build || !host) return;
      const q = (sel: string) => Array.from(host.querySelectorAll<HTMLElement>(sel));
      const reveal = q('[data-build="reveal"]');
      const retire = q('[data-build="retire"]');
      const chip = host.querySelector<HTMLElement>('[data-fx="income"]');
      const banner = host.querySelector<HTMLElement>('[data-fx="arena"]');
      const total = build.durationMs / 1000;

      // Progressive camera: pan (and zoom out only if needed). Never dive in; never zoom back in after.
      let lead = 0;
      let settle = 0;
      if (progressive && cam.current && overviewRef.current && !build.reduced) {
        const { width: w, height: h } = sizeRef.current;
        const earned = overviewRef.current;
        const target = buildTarget ?? buildView(build.focus, cam.current, w, h, build.kind, earned);
        const travel = Math.hypot(target.cx - cam.current.cx, target.cy - cam.current.cy) * target.scale;
        const zoomOut = cam.current.scale - target.scale;
        if (travel > 8 || zoomOut > 0.01) lead = build.kind === 'evolution' ? 0.4 : 0.32;
        const camTl = gsap.timeline();
        if (lead) camTl.to(cam.current, { ...target, duration: lead, ease: 'power2.inOut', onUpdate: applyCam });
        // After the build, ease to the earned overview only when it is wider and the player
        // has not taken manual control. Never reverse an earned zoom-out.
        const back = earned;
        if (!userMoved.current && isWiderOrEqual(back, target) && !sameView(back, target)) {
          settle = build.kind === 'evolution' ? 0.55 : 0.4;
          camTl.to(
            cam.current,
            { ...back, duration: settle, ease: 'power2.inOut', onUpdate: applyCam },
            lead + total * (build.kind === 'detail' ? 0.92 : 0.97),
          );
        } else if (!userMoved.current && !isWiderOrEqual(back, target)) {
          // Earned view somehow tighter — keep the wider framing.
          camTl.call(() => {
            if (!cam.current) return;
            cam.current = applyEarnedOverview(cam.current, back, w, h);
            applyCam();
          });
        }
        camTl.eventCallback('onComplete', () => {
          syncOffCenter();
        });
        camTween.current?.kill();
        camTween.current = camTl;
      }

      const done = () => onBuildDoneRef.current?.(build.id);
      const tl = gsap.timeline({ onComplete: done });
      const at = (p: number) => lead + p * total;
      const dur = (p: number) => p * total;
      if (settle) tl.set({}, {}, lead + total + settle * 0.55);
      for (const s of build.sound) {
        const play = CUE_SOUNDS[s.cue];
        if (play) tl.call(play, undefined, at(s.at));
      }
      for (const hpt of build.haptic) {
        const fire = CUE_HAPTICS[hpt.kind];
        if (fire) tl.call(fire, undefined, at(hpt.at));
      }

      if (build.reduced) {
        tl.fromTo(reveal, { opacity: 0 }, { opacity: 1, duration: total, ease: 'none' }, 0);
        tl.to(retire, { opacity: 0, duration: total, ease: 'none' }, 0);
        if (chip) tl.fromTo(chip, { opacity: 0 }, { opacity: 1, duration: 0.15 }, 0).to(chip, { opacity: 0, duration: 0.2 }, '+=1');
        if (banner) tl.fromTo(banner, { opacity: 0 }, { opacity: 1, duration: 0.15 }, 0).to(banner, { opacity: 0, duration: 0.2 }, '+=1.2');
        return () => {
          tl.kill();
        };
      }

      const glow = q('[data-fx="glow"]');
      const scaffold = q('[data-fx="scaffold"]');
      const dust = q('[data-fx="dust"]');
      const bloom = q('[data-fx="bloom"]');
      const sparkle = q('[data-fx="sparkle"]');
      const rise = phaseWindow(build, 'rise') ?? { start: 0.2, end: 0.8 };
      const scaf = phaseWindow(build, 'scaffold');
      const dustW = phaseWindow(build, 'dust');
      const sparkW = phaseWindow(build, 'sparkle') ?? { start: 0.7, end: 1 };
      const lights = phaseWindow(build, 'lights');

      tl.fromTo(glow, { opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1, duration: dur(0.25), ease: 'power2.out' }, lead);
      tl.to(glow, { opacity: 0, duration: dur(0.3), ease: 'power1.in' }, at(0.7));

      if (build.kind === 'detail') {
        tl.fromTo(
          reveal,
          { opacity: 0, scale: 0.6, transformOrigin: '50% 90%' },
          { opacity: 1, scale: 1, duration: dur(rise.end - rise.start), ease: 'back.out(2.2)', stagger: 0.04 },
          at(rise.start),
        );
      } else {
        tl.set(reveal, { opacity: 0, clipPath: 'inset(100% 0% 0% 0%)' }, 0);
        tl.to(
          reveal,
          { opacity: 1, clipPath: 'inset(0% 0% 0% 0%)', duration: dur(rise.end - rise.start), ease: 'power2.inOut' },
          at(rise.start),
        );
        tl.to(retire, { opacity: 0, duration: dur(rise.end - rise.start), ease: 'power1.inOut' }, at(rise.start));
      }

      if (scaf && scaffold.length) {
        const up = dur(Math.min(0.18, scaf.end - scaf.start));
        tl.fromTo(scaffold, { opacity: 0, yPercent: 6 }, { opacity: 1, yPercent: 0, duration: up, ease: 'power2.out' }, at(scaf.start));
        tl.to(scaffold, { opacity: 0, yPercent: 4, duration: dur(0.14), ease: 'power1.in' }, at(Math.min(rise.end, scaf.end + 0.12)));
      }

      if (dustW && dust.length) {
        const frameSize = (el: HTMLElement) => el.offsetWidth;
        dust.forEach((el) => {
          const order = Number(el.dataset.order ?? 0);
          const start = at(dustW.start) + order * 0.07;
          const life = Math.max(0.5, dur(dustW.end - dustW.start) * 1.6);
          tl.set(el, { opacity: 1, backgroundPosition: '0px 0px' }, start);
          tl.to(
            el,
            { backgroundPosition: `${-frameSize(el) * (FX_SHEET_FRAMES - 1)}px 0px`, duration: life, ease: `steps(${FX_SHEET_FRAMES - 1})` },
            start,
          );
          tl.set(el, { opacity: 0 }, start + life);
          const second = at(rise.end) - 0.1 + order * 0.06;
          tl.set(el, { opacity: 0.85, backgroundPosition: '0px 0px' }, second);
          tl.to(
            el,
            { backgroundPosition: `${-frameSize(el) * (FX_SHEET_FRAMES - 1)}px 0px`, duration: life * 0.9, ease: `steps(${FX_SHEET_FRAMES - 1})` },
            second,
          );
          tl.set(el, { opacity: 0 }, second + life * 0.9);
        });
      }

      if (lights && bloom.length) {
        tl.fromTo(bloom, { opacity: 0, scale: 0.7 }, { opacity: 0.9, scale: 1, duration: dur(lights.end - lights.start), ease: 'power2.out' }, at(lights.start));
        tl.to(bloom, { opacity: 0, duration: 0.45, ease: 'power1.in' }, at(lights.end));
      }

      if (sparkle.length) {
        const s = sparkle[0]!;
        const life = Math.max(0.5, dur(sparkW.end - sparkW.start) + 0.25);
        tl.set(s, { opacity: 1, backgroundPosition: '0px 0px' }, at(sparkW.start));
        tl.to(
          s,
          { backgroundPosition: `${-s.offsetWidth * (FX_SHEET_FRAMES - 1)}px 0px`, duration: life, ease: `steps(${FX_SHEET_FRAMES - 1})` },
          at(sparkW.start),
        );
        tl.set(s, { opacity: 0 }, at(sparkW.start) + life);
      }

      const land = at(build.kind === 'detail' ? 0.45 : rise.end);
      if (banner) {
        tl.fromTo(banner, { opacity: 0, y: 10, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 0.35, ease: 'back.out(1.8)' }, land - 0.1);
        tl.to(banner, { opacity: 0, y: -6, duration: 0.3, ease: 'power1.in' }, land + 1.25);
      }
      if (chip) {
        tl.fromTo(chip, { opacity: 0, y: 12, scale: 0.9 }, { opacity: 1, y: 0, scale: 1, duration: 0.3, ease: 'back.out(2)' }, land);
        tl.to(chip, { opacity: 0, y: -14, duration: 0.35, ease: 'power1.in' }, land + 1.15);
      }
      return () => {
        tl.kill();
      };
    },
    { scope: root, dependencies: [build?.id], revertOnUpdate: true },
  );

  const selection = useMemo(() => {
    if (!progressive || !selectedCategory) return null;
    const rect = categorySiteRect(displayScene, selectedCategory);
    if (!rect) return null;
    const own = displayScene.layers.filter((l) => l.category === selectedCategory && l.kind === 'exterior');
    const z = own.length ? Math.min(...own.map((l) => l.z)) - 1 : 401;
    return { rect, z };
  }, [displayScene, progressive, selectedCategory]);

  const revealIds = useMemo(() => new Set(build?.revealLayerIds ?? []), [build]);
  const chipAt = build
    ? buildTarget
      ? {
          x: width / 2 + (build.focus.x + build.focus.w / 2 - buildTarget.cx) * buildTarget.scale,
          y: height / 2 + (build.focus.y - buildTarget.cy) * buildTarget.scale,
        }
      : {
          x: targetFit.offsetX + (build.focus.x + build.focus.w / 2) * targetFit.scale,
          y: targetFit.offsetY + build.focus.y * targetFit.scale,
        }
    : null;

  return (
    <div
      ref={root}
      data-focus-mode={focusMode}
      data-layout={layoutVariant}
      data-focus-scale={(progressive ? (overview?.scale ?? 0) : targetFit.scale).toFixed(4)}
      onPointerDown={progressive ? onPointerDown : undefined}
      onPointerMove={progressive ? onPointerMove : undefined}
      onPointerUp={progressive ? onPointerUp : undefined}
      onPointerCancel={progressive ? onPointerUp : undefined}
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        background: progressive ? '#9aa3ab' : 'linear-gradient(#bfe3ff, #e0f2fe 40%, #dcfce7 60%)',
        touchAction: progressive ? 'none' : undefined,
        cursor: progressive ? 'grab' : undefined,
      }}
      aria-label={`Franchise property, ${displayScene.architecture.name}, Franchise Level ${displayScene.franchise.level}`}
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
        {build?.retireLayers.map((l) => (
          <SpriteLayer key={`retire:${build.id}:${l.id}`} layer={l} role="retire" />
        ))}
        {ready.map((l) => (
          <SpriteLayer key={l.id} layer={l} role={revealIds.has(l.id) ? 'reveal' : undefined} />
        ))}
        {build ? <BuildFx key={build.id} plan={build} /> : null}
        {progressive && selection ? (
          <div
            data-fx="selected"
            className="frx-prop__sel"
            style={{
              left: Math.round(selection.rect.x - selection.rect.w * 0.12),
              top: Math.round(selection.rect.y + selection.rect.h * 0.45),
              width: Math.round(selection.rect.w * 1.24),
              height: Math.round(selection.rect.h * 0.7),
              zIndex: selection.z,
            }}
          />
        ) : null}
        {/* Gym mock under the hardwood sprite (z 430) so the open front keeps the court visible. */}
        {showGymMock ? (
          <svg
            width={PROPERTY_MASTER_WIDTH}
            height={PROPERTY_MASTER_HEIGHT}
            viewBox={`0 0 ${PROPERTY_MASTER_WIDTH} ${PROPERTY_MASTER_HEIGHT}`}
            style={{ position: 'absolute', inset: 0, zIndex: 425, pointerEvents: 'none' }}
            data-lab-mockups="gym"
          >
            <NeighborhoodGymMockup
              footprint={displayScene.architecture.footprint}
              frontWallHeight={displayScene.architecture.frontWallHeight}
              roofHeight={displayScene.architecture.roofHeight}
            />
          </svg>
        ) : null}
        {labMockups && parkingLayer?.worldBox && parkingFacility ? (
          <svg
            width={PROPERTY_MASTER_WIDTH}
            height={PROPERTY_MASTER_HEIGHT}
            viewBox={`0 0 ${PROPERTY_MASTER_WIDTH} ${PROPERTY_MASTER_HEIGHT}`}
            style={{ position: 'absolute', inset: 0, zIndex: 605, pointerEvents: 'none' }}
            data-lab-mockups="parking"
          >
            <ParkingStageMockup
              box={parkingLayer.worldBox}
              stage={parkingFacility.stage}
              absorbedCars={parkingFacility.stage >= 2 ? 2 : 0}
              detailCars={parkingFacility.stage === 1 ? parkingFacility.detail : 0}
            />
          </svg>
        ) : null}
        {debug || (ghostBoxes && ghostBoxes.length) ? (
          <svg
            width={PROPERTY_MASTER_WIDTH}
            height={PROPERTY_MASTER_HEIGHT}
            viewBox={`0 0 ${PROPERTY_MASTER_WIDTH} ${PROPERTY_MASTER_HEIGHT}`}
            style={{ position: 'absolute', inset: 0, zIndex: 900, pointerEvents: 'none' }}
          >
            {debug
              ? pending.map((l) => <WireLayer key={l.id} layer={l} labels={labels} />)
              : null}
            {ghostBoxes?.map((box, i) => {
              const poly = boxPolygons(box);
              return (
                <g key={`ghost-${i}`} data-ghost={i}>
                  <polygon
                    points={poly.ground}
                    fill="none"
                    stroke="#ef4444"
                    strokeWidth={6}
                    strokeDasharray="22 14"
                    opacity={0.95}
                  />
                  {labels || debug ? (
                    <text x={poly.label.x + 8} y={poly.label.y + 26} fontSize={24} fontWeight={800} fill="#b91c1c">
                      prior stage (ghost)
                    </text>
                  ) : null}
                </g>
              );
            })}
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
      {build && chipAt && buildIncomeLabel ? (
        <div
          key={`income:${build.id}`}
          data-fx="income"
          className="frx-prop__income"
          style={{ left: Math.round(Math.min(width - 56, Math.max(56, chipAt.x))), top: Math.round(Math.max(26, chipAt.y)) }}
        >
          {buildIncomeLabel}
        </div>
      ) : null}
      {build?.arenaName ? (
        <div key={`arena:${build.id}`} data-fx="arena" className="frx-prop__arena">
          <span className="frx-prop__arena-k">Arena upgraded</span>
          <span className="frx-prop__arena-n">{build.arenaName}</span>
        </div>
      ) : null}
      {progressive && offCenter && !build ? (
        <button type="button" className="frx-prop__recenter" aria-label="Recenter property" onClick={recenter}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="3.2" fill="currentColor" />
            <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
