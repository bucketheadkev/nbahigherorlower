'use client';

import { useMemo, useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import {
  PROPERTY_MASTER_HEIGHT,
  PROPERTY_MASTER_WIDTH,
  applyCompactLayout,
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
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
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
  if (mode === 'full') return fullPropertyFocus();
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
}: PropertySceneViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<ScreenRect | null>(null);
  const preferReduced = reducedMotion ?? (typeof window !== 'undefined' ? getPrefersReducedMotion() : false);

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
      const done = () => onBuildDoneRef.current?.(build.id);
      const tl = gsap.timeline({ onComplete: done });
      const at = (p: number) => p * total;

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

      tl.fromTo(glow, { opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1, duration: at(0.25), ease: 'power2.out' }, 0);
      tl.to(glow, { opacity: 0, duration: at(0.3), ease: 'power1.in' }, at(0.7));

      if (build.kind === 'detail') {
        tl.fromTo(
          reveal,
          { opacity: 0, scale: 0.6, transformOrigin: '50% 90%' },
          { opacity: 1, scale: 1, duration: at(rise.end - rise.start), ease: 'back.out(2.2)', stagger: 0.04 },
          at(rise.start),
        );
      } else {
        tl.set(reveal, { opacity: 0, clipPath: 'inset(100% 0% 0% 0%)' }, 0);
        tl.to(
          reveal,
          { opacity: 1, clipPath: 'inset(0% 0% 0% 0%)', duration: at(rise.end - rise.start), ease: 'power2.inOut' },
          at(rise.start),
        );
        tl.to(retire, { opacity: 0, duration: at(rise.end - rise.start), ease: 'power1.inOut' }, at(rise.start));
      }

      if (scaf && scaffold.length) {
        const up = at(Math.min(0.18, scaf.end - scaf.start));
        tl.fromTo(scaffold, { opacity: 0, yPercent: 6 }, { opacity: 1, yPercent: 0, duration: up, ease: 'power2.out' }, at(scaf.start));
        tl.to(scaffold, { opacity: 0, yPercent: 4, duration: at(0.14), ease: 'power1.in' }, at(Math.min(rise.end, scaf.end + 0.12)));
      }

      if (dustW && dust.length) {
        const frameSize = (el: HTMLElement) => el.offsetWidth;
        dust.forEach((el) => {
          const order = Number(el.dataset.order ?? 0);
          const start = at(dustW.start) + order * 0.07;
          const life = Math.max(0.55, at(dustW.end - dustW.start) * 1.6);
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
        tl.fromTo(bloom, { opacity: 0, scale: 0.7 }, { opacity: 0.9, scale: 1, duration: at(lights.end - lights.start), ease: 'power2.out' }, at(lights.start));
        tl.to(bloom, { opacity: 0, duration: 0.45, ease: 'power1.in' }, at(lights.end));
      }

      if (sparkle.length) {
        const s = sparkle[0]!;
        const life = Math.max(0.5, at(sparkW.end - sparkW.start) + 0.25);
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
        tl.to(banner, { opacity: 0, y: -6, duration: 0.3, ease: 'power1.in' }, land + 1.6);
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

  const revealIds = useMemo(() => new Set(build?.revealLayerIds ?? []), [build]);
  const chipAt = build
    ? {
        x: targetFit.offsetX + (build.focus.x + build.focus.w / 2) * targetFit.scale,
        y: targetFit.offsetY + build.focus.y * targetFit.scale,
      }
    : null;

  return (
    <div
      ref={root}
      data-focus-mode={focusMode}
      data-layout={layoutVariant}
      data-focus-scale={targetFit.scale.toFixed(4)}
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        background: 'linear-gradient(#bfe3ff, #e0f2fe 40%, #dcfce7 60%)',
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
    </div>
  );
}
