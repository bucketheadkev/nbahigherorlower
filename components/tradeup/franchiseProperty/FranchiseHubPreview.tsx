'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import type { BuildPlan } from '@/lib/tradeup/franchiseProperty';
import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';
import {
  HUB_ARENA_ENTRANCE,
  HUB_ARENA_PLATE_RECT,
  HUB_MAP_HEIGHT,
  HUB_MAP_WIDTH,
  clampHubCamera,
  hubArenaArtStageForLevel,
  hubArenaOverview,
  hubArenaStageFile,
  hubArenaVisibleMapRect,
  type HubArenaArtStage,
  type HubTrayCode,
} from '@/lib/tradeup/franchiseProperty/hubPreview';
import { HUB_LAYERS } from '@/lib/tradeup/franchiseProperty/hubLayers';

type LayerRect = readonly [number, number, number, number];

interface LayerMeta {
  id: string;
  file: string;
  mapRect: number[];
}

const BUILDINGS = HUB_LAYERS.buildings as unknown as LayerMeta[];
const SCREENS = HUB_LAYERS.screens as unknown as LayerMeta[];
const MOSAIC = HUB_LAYERS.mosaicLayer as unknown as LayerMeta;
const ENV = HUB_LAYERS.envBase as unknown as { file: string; mapRect: number[] };
const STREET_BG = (HUB_LAYERS as { streetEdgeSample?: readonly number[] }).streetEdgeSample ?? [59, 69, 95];
const byId = (id: string) => BUILDINGS.find((b) => b.id === id)!;
const [PLATE_X, PLATE_Y, PLATE_W, PLATE_H] = HUB_ARENA_PLATE_RECT;

function quietShadow(el: HTMLElement | null, on: boolean) {
  if (!el) return;
  el.style.filter = on ? 'drop-shadow(0 10px 14px rgba(15, 23, 42, 0.28))' : 'drop-shadow(0 6px 10px rgba(15, 23, 42, 0.18))';
}

function preloadStage(stage: HubArenaArtStage) {
  if (typeof window === 'undefined') return;
  const img = new window.Image();
  img.decoding = 'async';
  img.src = hubArenaStageFile(stage);
}

export interface FranchiseHubPreviewProps {
  width: number;
  height: number;
  build: BuildPlan | null;
  incomeLabel: string | null;
  reduced: boolean;
  onBuildDone: (id: string) => void;
  selectedCategory: TycoonCategoryCode | null;
  selectedArena: boolean;
  onSelectCategory: (category: TycoonCategoryCode) => void;
  onSelectArena: () => void;
  levels: Partial<Record<TycoonCategoryCode, number>>;
  arenaLevel: number;
}

export function FranchiseHubPreview({
  width,
  height,
  build,
  incomeLabel,
  reduced,
  onBuildDone,
  selectedCategory,
  selectedArena,
  onSelectCategory,
  onSelectArena,
  levels,
  arenaLevel,
}: FranchiseHubPreviewProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const cam = useRef({ cx: HUB_MAP_WIDTH / 2, cy: HUB_MAP_HEIGHT / 2, scale: 1 });
  const userMoved = useRef(false);
  /** Automatic framing may only zoom out (smaller scale). */
  const autoScaleCeiling = useRef(Number.POSITIVE_INFINITY);
  const [offCenter, setOffCenter] = useState(false);
  const [pageHidden, setPageHidden] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number } | null>(null);
  const pan = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);

  const forceMaxVisual =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return new URLSearchParams(window.location.search).get('hubMax') === '1';
      } catch (_err) {
        return false;
      }
    })();

  const artStage = useMemo((): HubArenaArtStage => {
    if (forceMaxVisual) return 5;
    if (typeof window !== 'undefined') {
      try {
        const raw = new URLSearchParams(window.location.search).get('hubArenaStage');
        const n = Number(raw);
        if (n >= 1 && n <= 5) return n as HubArenaArtStage;
      } catch (_err) {
        /* ignore */
      }
    }
    return hubArenaArtStageForLevel(arenaLevel);
  }, [arenaLevel, forceMaxVisual]);

  const [displayedStage, setDisplayedStage] = useState<HubArenaArtStage>(artStage);
  const [revealBurst, setRevealBurst] = useState(false);
  const [stadiumLit, setStadiumLit] = useState(false);
  const prevArt = useRef<HubArenaArtStage | null>(null);

  const ambientOn = !reduced && !pageHidden;

  useEffect(() => {
    const onVis = () => setPageHidden(document.hidden);
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const overview = useMemo(() => {
    const base = hubArenaOverview(artStage, width, height);
    const scale = Math.min(base.scale, autoScaleCeiling.current);
    const clamped = clampHubCamera(base.cx, base.cy, scale, width, height);
    return { cx: clamped.cx, cy: clamped.cy, scale };
  }, [artStage, width, height]);

  const applyCam = useCallback(() => {
    const el = canvas.current;
    if (!el) return;
    const clamped = clampHubCamera(cam.current.cx, cam.current.cy, cam.current.scale, width, height);
    cam.current.cx = clamped.cx;
    cam.current.cy = clamped.cy;
    gsap.set(el, {
      x: width / 2 - cam.current.cx * cam.current.scale,
      y: height / 2 - cam.current.cy * cam.current.scale,
      scale: cam.current.scale,
      transformOrigin: '0 0',
    });
  }, [width, height]);

  useLayoutEffect(() => {
    autoScaleCeiling.current = Math.min(autoScaleCeiling.current, overview.scale);
    if (!userMoved.current) {
      // Progressive zoom-out only — adopt overview; never auto zoom back in.
      cam.current = { ...overview, scale: Math.min(overview.scale, autoScaleCeiling.current) };
    } else {
      cam.current.scale = Math.min(
        cam.current.scale,
        Math.min(overview.scale * 1.55, autoScaleCeiling.current * 1.55),
      );
    }
    applyCam();
  }, [overview, applyCam]);

  const syncOff = useCallback(() => {
    const v = cam.current;
    const px = Math.hypot(v.cx - overview.cx, v.cy - overview.cy) * v.scale;
    const off = px > 28 || Math.abs(v.scale / overview.scale - 1) > 0.05;
    userMoved.current = off;
    setOffCenter(off);
  }, [overview]);

  const recenter = useCallback(() => {
    userMoved.current = false;
    setOffCenter(false);
    gsap.to(cam.current, {
      cx: overview.cx,
      cy: overview.cy,
      scale: overview.scale,
      duration: reduced ? 0 : 0.45,
      ease: 'power2.out',
      onUpdate: applyCam,
    });
  }, [overview, applyCam, reduced]);

  // Arena stage construction: keep previous visible → cloud conceals → reveal new (no flash).
  useEffect(() => {
    if (prevArt.current == null) {
      let bootFrom: HubArenaArtStage | null = null;
      try {
        const raw = Number(new URLSearchParams(window.location.search).get('hubRevealFrom'));
        if (raw >= 1 && raw <= 5 && raw !== artStage) bootFrom = raw as HubArenaArtStage;
      } catch (_err) {
        /* ignore */
      }
      if (bootFrom != null) {
        prevArt.current = bootFrom;
        setDisplayedStage(bootFrom);
      } else {
        prevArt.current = artStage;
        return;
      }
    }
    if (artStage === prevArt.current) return;
    prevArt.current = artStage;
    setRevealBurst(true);
    setStadiumLit(true);

    let swapped = false;
    const timers: number[] = [];
    const swap = () => {
      if (swapped) return;
      swapped = true;
      setDisplayedStage(artStage);
    };

    const img = new window.Image();
    img.decoding = 'async';
    const afterDecode = () => {
      // Keep previous building visible until the cloud peaks, then swap underneath.
      timers.push(
        window.setTimeout(swap, reduced ? 20 : 200),
        window.setTimeout(() => {
          swap();
          setRevealBurst(false);
          timers.push(window.setTimeout(() => setStadiumLit(false), reduced ? 60 : 800));
        }, reduced ? 140 : 520),
      );
    };
    img.onload = () => {
      if (typeof img.decode === 'function') void img.decode().then(afterDecode).catch(afterDecode);
      else afterDecode();
    };
    img.onerror = afterDecode;
    img.src = hubArenaStageFile(artStage);

    if (artStage < 5) preloadStage((artStage + 1) as HubArenaArtStage);
    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [artStage, reduced]);

  useEffect(() => {
    preloadStage(artStage);
    if (artStage < 5) preloadStage((artStage + 1) as HubArenaArtStage);
  }, [artStage]);

  // Facility construction callback — does not move the camera.
  useEffect(() => {
    if (!build) return;
    const id = build.id;
    const t = window.setTimeout(() => onBuildDone(id), reduced ? 200 : build.kind === 'detail' ? 450 : 900);
    return () => window.clearTimeout(t);
  }, [build, onBuildDone, reduced]);

  const showTraining = forceMaxVisual || (levels.arena_capacity ?? 0) > 0;
  const showStore = forceMaxVisual || (levels.merchandise ?? 0) > 0;
  const showFood = forceMaxVisual || (levels.concessions ?? 0) > 0;

  const visibleHit = hubArenaVisibleMapRect(displayedStage);
  const entranceHit: LayerRect = useMemo(
    () => [HUB_ARENA_ENTRANCE[0] - 144, HUB_ARENA_ENTRANCE[1] - 50, 288, 110],
    [],
  );

  const hitTest = useCallback(
    (clientX: number, clientY: number) => {
      const host = root.current;
      if (!host) return;
      const br = host.getBoundingClientRect();
      const lx = clientX - br.left;
      const ly = clientY - br.top;
      const v = cam.current;
      const mx = (lx - (width / 2 - v.cx * v.scale)) / v.scale;
      const my = (ly - (height / 2 - v.cy * v.scale)) / v.scale;

      const hits: { id: HubTrayCode; category: TycoonCategoryCode | 'arena'; rect: LayerRect }[] = [];
      if (showTraining) {
        hits.push({
          id: 'arena_capacity',
          category: 'arena_capacity',
          rect: byId('training').mapRect as unknown as LayerRect,
        });
      }
      if (showStore) {
        hits.push({
          id: 'merchandise',
          category: 'merchandise',
          rect: byId('team_store').mapRect as unknown as LayerRect,
        });
      }
      if (showFood) {
        hits.push({
          id: 'concessions',
          category: 'concessions',
          rect: byId('food_court').mapRect as unknown as LayerRect,
        });
      }
      hits.push({ id: 'ticket_sales', category: 'ticket_sales', rect: entranceHit });
      hits.push({ id: 'arena', category: 'arena', rect: visibleHit });

      for (const h of hits) {
        const [x, y, w, hgt] = h.rect;
        if (mx >= x && mx <= x + w && my >= y && my <= y + hgt) {
          if (h.category === 'arena') onSelectArena();
          else onSelectCategory(h.category);
          return;
        }
      }
    },
    [width, height, onSelectArena, onSelectCategory, showTraining, showStore, showFood, entranceHit, visibleHit],
  );

  useEffect(() => {
    const el = root.current;
    if (!el) return;

    const onDown = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 1) {
        pan.current = { x: e.clientX, y: e.clientY, cx: cam.current.cx, cy: cam.current.cy };
        pinch.current = null;
      } else if (pointers.current.size === 2) {
        const pts = [...pointers.current.values()];
        const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        pinch.current = { dist, scale: cam.current.scale };
        pan.current = null;
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2 && pinch.current) {
        const pts = [...pointers.current.values()];
        const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        const next = pinch.current.scale * (dist / Math.max(1, pinch.current.dist));
        const minS = overview.scale * 0.92;
        const maxS = overview.scale * 1.55;
        cam.current.scale = Math.min(maxS, Math.max(minS, next));
        applyCam();
        syncOff();
        return;
      }
      if (pan.current && pointers.current.size === 1) {
        const dx = e.clientX - pan.current.x;
        const dy = e.clientY - pan.current.y;
        if (Math.hypot(dx, dy) < 3) return;
        cam.current.cx = pan.current.cx - dx / cam.current.scale;
        cam.current.cy = pan.current.cy - dy / cam.current.scale;
        applyCam();
        syncOff();
      }
    };
    const onUp = (e: PointerEvent) => {
      const start = pointers.current.get(e.pointerId);
      pointers.current.delete(e.pointerId);
      if (pointers.current.size === 0) {
        const moved =
          start && pan.current ? Math.hypot(e.clientX - pan.current.x, e.clientY - pan.current.y) > 8 : false;
        pan.current = null;
        pinch.current = null;
        if (!moved && start) hitTest(e.clientX, e.clientY);
      }
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [applyCam, hitTest, overview.scale, syncOff]);

  const selectedGlow = (code: HubTrayCode) => {
    if (code === 'arena') return selectedArena;
    return selectedCategory === code;
  };

  const revealRect = hubArenaVisibleMapRect(
    revealBurst && artStage !== displayedStage ? artStage : displayedStage,
  );

  return (
    <div
      ref={root}
      className={`frx-hub${ambientOn ? ' frx-hub--live' : ''}${stadiumLit ? ' frx-hub--lit' : ''}`}
      role="img"
      aria-label="Franchise district"
      data-hub-arena-stage={displayedStage}
      style={{
        width,
        height,
        touchAction: 'none',
        overflow: 'hidden',
        position: 'relative',
        background: `rgb(${STREET_BG.join(',')})`,
      }}
    >
      <div
        ref={canvas}
        className="frx-hub__canvas"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: HUB_MAP_WIDTH,
          height: HUB_MAP_HEIGHT,
          willChange: 'transform',
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={ENV.file}
          alt=""
          draggable={false}
          style={{ position: 'absolute', left: 0, top: 0, width: HUB_MAP_WIDTH, height: HUB_MAP_HEIGHT, pointerEvents: 'none' }}
        />

        {showTraining ? (
          <Building meta={byId('training')} glow={selectedGlow('arena_capacity')} building />
        ) : null}

        <ArenaPlate
          stage={displayedStage}
          glow={selectedGlow('arena') || selectedGlow('ticket_sales')}
          lit={stadiumLit}
        />

        {/* Mosaic must use mapRect — never stretch to canvas 100% (covers arenas). */}
        {MOSAIC ? <Building meta={MOSAIC} glow={false} building /> : null}

        {SCREENS.map((s) => (
          <span key={s.id} className="frx-hub__screen-wrap" style={{ position: 'absolute', left: s.mapRect[0], top: s.mapRect[1], width: s.mapRect[2], height: s.mapRect[3] }}>
            <Building meta={s} glow={false} building={false} />
            <i className="frx-hub__screen-glow" aria-hidden />
          </span>
        ))}

        {showStore ? <Building meta={byId('team_store')} glow={selectedGlow('merchandise')} building /> : null}
        {showFood ? <Building meta={byId('food_court')} glow={selectedGlow('concessions')} building /> : null}

        {/* Soft drifting cloud shadows — CSS only, paused when not live */}
        <div className="frx-hub__clouds" aria-hidden>
          <i className="frx-hub__cloud frx-hub__cloud--a" />
          <i className="frx-hub__cloud frx-hub__cloud--b" />
          <i className="frx-hub__cloud frx-hub__cloud--c" />
        </div>

        {/* Window sheen over arena plate */}
        <div
          className="frx-hub__sheen"
          aria-hidden
          style={{ left: PLATE_X, top: PLATE_Y, width: PLATE_W, height: PLATE_H }}
        />

        {revealBurst ? (
          <div
            className={`frx-hub__reveal${reduced ? ' is-instant' : ''}`}
            data-hub-reveal="1"
            style={{
              position: 'absolute',
              left: revealRect[0],
              top: revealRect[1],
              width: revealRect[2],
              height: revealRect[3],
              pointerEvents: 'none',
            }}
          />
        ) : null}
      </div>

      {offCenter ? (
        <button type="button" className="frx-prop__recenter" aria-label="Recenter" onClick={recenter}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      ) : null}

      {build && incomeLabel ? (
        <div className="frx-prop__income" aria-live="polite">
          {incomeLabel}
        </div>
      ) : null}

      <span className="sr-only">
        Arena art stage {displayedStage} of 5; plate {PLATE_W}×{PLATE_H} at {PLATE_X},{PLATE_Y}
      </span>
    </div>
  );
}

function ArenaPlate({
  stage,
  glow,
  lit,
}: {
  stage: HubArenaArtStage;
  glow: boolean;
  lit: boolean;
}) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    quietShadow(ref.current, glow);
  }, [glow]);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={hubArenaStageFile(stage)}
      alt=""
      data-hub-building="arena"
      data-hub-arena-plate={stage}
      draggable={false}
      className={lit ? 'frx-hub__arena is-lit' : 'frx-hub__arena'}
      style={{
        position: 'absolute',
        left: PLATE_X,
        top: PLATE_Y,
        width: PLATE_W,
        height: PLATE_H,
        pointerEvents: 'none',
        filter: 'drop-shadow(0 6px 10px rgba(15, 23, 42, 0.18))',
      }}
    />
  );
}

function Building({
  meta,
  glow,
  building,
}: {
  meta: LayerMeta;
  glow: boolean;
  building: boolean;
}) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    quietShadow(ref.current, glow);
  }, [glow]);
  const [x, y, w, h] = meta.mapRect;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={meta.file}
      alt=""
      data-hub-building={building ? meta.id : undefined}
      draggable={false}
      style={{
        position: 'absolute',
        left: building ? x : 0,
        top: building ? y : 0,
        width: building ? w : '100%',
        height: building ? h : '100%',
        pointerEvents: 'none',
        filter: 'drop-shadow(0 6px 10px rgba(15, 23, 42, 0.18))',
      }}
    />
  );
}

/** Host that sizes to the property panel. */
export function FranchiseHubPreviewPanel(
  props: Omit<FranchiseHubPreviewProps, 'width' | 'height'> & { buildKind?: string },
) {
  const host = useRef<HTMLElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      setSize((prev) => (prev && prev.w === w && prev.h === h ? prev : w > 0 && h > 0 ? { w, h } : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <section
      ref={host}
      className={`frx-prop frx-prop--hub${props.build ? ` is-building is-${props.build.kind}` : ''}`}
      aria-label="Franchise property"
      data-franchise-property
      data-hub-preview="1"
      data-build={props.build?.kind ?? ''}
    >
      {size ? <FranchiseHubPreview {...props} width={size.w} height={size.h} /> : null}
    </section>
  );
}
