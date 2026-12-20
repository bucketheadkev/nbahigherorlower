/**
 * Generates Franchise property planning docs from the live registry:
 *   docs/franchise-property/FRANCHISE_LEVEL_1_LAYOUT.{svg,png}
 *   docs/franchise-property/FRANCHISE_LEVEL_50_LAYOUT.{svg,png}
 *   docs/franchise-property/asset-registry.json
 *   docs/franchise-property/guides/<asset>.png   (Level 1 prototype registration guides)
 *   generated tables inside docs/franchise-property/FRANCHISE_ART_MANIFEST.md
 *
 * Run: npm run franchise:property-docs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  ARENA_ARCHITECTURES,
  ARENA_PLAZA,
  ARENA_RESERVATION,
  COURT_BOX,
  EXTERIOR_ZONES,
  FACILITIES,
  FRANCHISE_LEVEL_MIN_UPGRADES,
  FRANCHISE_QA_VIEWPORTS,
  INFRASTRUCTURE,
  INTERIOR_CLASSES,
  INTERIOR_CLASS_ORDER,
  LOT,
  PROPERTY_ASSETS,
  groundAnchor,
  PROPERTY_MASTER_HEIGHT,
  PROPERTY_MASTER_WIDTH,
  PROPERTY_RUNTIME_SCALE,
  buildPropertyScene,
  placementBox,
  planFranchiseLayout,
  project,
  projectBox,
  propertyFocusRect,
  registrySignature,
  uniqueAssetFiles,
  type PropertyAsset,
  type WorldBox,
} from '../lib/tradeup/franchiseProperty/index';
import { TYCOON_CATEGORIES } from '../lib/tradeup/tycoon/config';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'docs/franchise-property');
const require = createRequire(import.meta.url);
const sharp = require('sharp') as (input: Buffer) => {
  png: () => { toFile: (p: string) => Promise<unknown> };
  resize: (w: number) => { png: () => { toFile: (p: string) => Promise<unknown> } };
};

const COLORS: Record<string, string> = {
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
  arena: '#0b1f3a',
  road: '#9aa3ad',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const boxText = (b: WorldBox) => `X ${fmt(b.x0)}–${fmt(b.x1)} · Y ${fmt(b.y0)}–${fmt(b.y1)} · Z ≤ ${fmt(b.z1)}`;

// ---------------------------------------------------------------------------
// Diagram primitives
// ---------------------------------------------------------------------------

const PLAN_SCALE = 10; // px per metre in the site plan panel
const PLAN_X = 100;
const PLAN_Y = 190;
const VIEW_SCALE = 0.75; // master px → diagram px in the camera panel
const VIEW_X = 100;
const VIEW_Y = PLAN_Y + LOT.y1 * PLAN_SCALE + 190;
const DIAGRAM_W = PLAN_X * 2 + PROPERTY_MASTER_WIDTH * VIEW_SCALE;
const DIAGRAM_H = VIEW_Y + PROPERTY_MASTER_HEIGHT * VIEW_SCALE + 120;

function planRect(b: WorldBox, fill: string, stroke: string, opts: { dash?: boolean; opacity?: number; label?: string; sub?: string } = {}) {
  const x = PLAN_X + b.x0 * PLAN_SCALE;
  const y = PLAN_Y + b.y0 * PLAN_SCALE;
  const w = (b.x1 - b.x0) * PLAN_SCALE;
  const h = (b.y1 - b.y0) * PLAN_SCALE;
  const dash = opts.dash ? ' stroke-dasharray="14 8"' : '';
  let out = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" fill-opacity="${opts.opacity ?? 0.18}" stroke="${stroke}" stroke-width="3"${dash}/>`;
  if (opts.label) {
    out += `<text x="${x + 8}" y="${y + 26}" class="lbl">${esc(opts.label)}</text>`;
    if (opts.sub) out += `<text x="${x + 8}" y="${y + 48}" class="sub">${esc(opts.sub)}</text>`;
  }
  return out;
}

function viewBox3d(b: WorldBox, color: string, opts: { dash?: boolean; label?: string; fillOpacity?: number } = {}) {
  const p = (x: number, y: number, z: number) => {
    const s = project({ x, y, z });
    return { x: VIEW_X + s.x * VIEW_SCALE, y: VIEW_Y + s.y * VIEW_SCALE };
  };
  const tl = p(b.x0, b.y0, b.z1);
  const tr = p(b.x1, b.y0, b.z1);
  const fl = p(b.x0, b.y1, b.z1);
  const fr = p(b.x1, b.y1, b.z1);
  const gl = p(b.x0, b.y1, b.z0);
  const gr = p(b.x1, b.y1, b.z0);
  const bl = p(b.x0, b.y0, b.z0);
  const dash = opts.dash ? ' stroke-dasharray="10 6"' : '';
  const fo = opts.fillOpacity ?? 0.16;
  let out = '';
  out += `<polygon points="${bl.x},${bl.y} ${p(b.x1, b.y0, b.z0).x},${bl.y} ${gr.x},${gr.y} ${gl.x},${gl.y}" fill="${color}" fill-opacity="${fo * 0.5}" stroke="${color}" stroke-width="1.5" stroke-opacity="0.5"${dash}/>`;
  if (b.z1 - b.z0 > 0.6) {
    out += `<polygon points="${tl.x},${tl.y} ${tr.x},${tr.y} ${fr.x},${fr.y} ${fl.x},${fl.y}" fill="${color}" fill-opacity="${fo}" stroke="${color}" stroke-width="2.5"${dash}/>`;
    out += `<polygon points="${fl.x},${fl.y} ${fr.x},${fr.y} ${gr.x},${gr.y} ${gl.x},${gl.y}" fill="${color}" fill-opacity="${fo * 1.6}" stroke="${color}" stroke-width="2.5"${dash}/>`;
  }
  if (opts.label) out += `<text x="${fl.x + 6}" y="${Math.min(gl.y, fl.y + 22) - 4}" class="vlbl">${esc(opts.label)}</text>`;
  return out;
}

function header(title: string, subtitle: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DIAGRAM_W}" height="${DIAGRAM_H}" viewBox="0 0 ${DIAGRAM_W} ${DIAGRAM_H}" font-family="Avenir Next, Avenir, Helvetica, Arial, sans-serif">
<style>
  .t{font-size:46px;font-weight:800;fill:#0b1f3a}
  .st{font-size:24px;fill:#334155}
  .h{font-size:30px;font-weight:800;fill:#0b1f3a}
  .lbl{font-size:20px;font-weight:800;fill:#0b1f3a}
  .sub{font-size:16px;fill:#334155}
  .vlbl{font-size:15px;font-weight:700;fill:#0b1f3a}
  .grid{stroke:#cbd5e1;stroke-width:1}
  .axis{font-size:14px;fill:#64748b}
</style>
<rect width="100%" height="100%" fill="#f8fafc"/>
<text x="${PLAN_X}" y="70" class="t">${esc(title)}</text>
<text x="${PLAN_X}" y="110" class="st">${esc(subtitle)}</text>
<text x="${PLAN_X}" y="${PLAN_Y - 24}" class="h">A · Site plan (top-down, world metres, 1 grid = 10 m)</text>
<text x="${VIEW_X}" y="${VIEW_Y - 24}" class="h">B · Camera view (master canvas ${PROPERTY_MASTER_WIDTH}×${PROPERTY_MASTER_HEIGHT}, orthographic, pitch 50°, yaw 0°)</text>`;
}

function planGrid() {
  let out = '';
  for (let x = 0; x <= LOT.x1; x += 10) {
    const px = PLAN_X + x * PLAN_SCALE;
    out += `<line x1="${px}" y1="${PLAN_Y}" x2="${px}" y2="${PLAN_Y + LOT.y1 * PLAN_SCALE}" class="grid"/>`;
    if (x % 20 === 0) out += `<text x="${px - 8}" y="${PLAN_Y - 4}" class="axis">${x}</text>`;
  }
  for (let y = 0; y <= LOT.y1; y += 10) {
    const py = PLAN_Y + y * PLAN_SCALE;
    out += `<line x1="${PLAN_X}" y1="${py}" x2="${PLAN_X + LOT.x1 * PLAN_SCALE}" y2="${py}" class="grid"/>`;
    out += `<text x="${PLAN_X - 40}" y="${py + 5}" class="axis">${y}</text>`;
  }
  out += `<rect x="${PLAN_X}" y="${PLAN_Y}" width="${LOT.x1 * PLAN_SCALE}" height="${LOT.y1 * PLAN_SCALE}" fill="none" stroke="#0b1f3a" stroke-width="4"/>`;
  out += `<text x="${PLAN_X + LOT.x1 * PLAN_SCALE - 330}" y="${PLAN_Y + LOT.y1 * PLAN_SCALE + 34}" class="sub">N ↑ back of lot · camera looks north from the boulevard</text>`;
  return out;
}

function planInfrastructure() {
  let out = '';
  const roads: Array<[WorldBox, string]> = [
    [INFRASTRUCTURE.serviceRoad, 'Service road'],
    [INFRASTRUCTURE.westServiceLane, ''],
    [INFRASTRUCTURE.eastServiceLane, ''],
    [INFRASTRUCTURE.boulevard, 'Boulevard (main vehicle access)'],
  ];
  for (const [b, label] of roads) out += planRect(b, COLORS.road, '#64748b', { opacity: 0.45, label });
  out += planRect(INFRASTRUCTURE.frontSidewalk, '#e2e8f0', '#94a3b8', { opacity: 0.9 });
  out += planRect(INFRASTRUCTURE.frontage, '#86efac', '#16a34a', { opacity: 0.3 });
  out += planRect(INFRASTRUCTURE.parkingDriveway, COLORS.road, '#334155', { opacity: 0.6 });
  out += planRect(ARENA_PLAZA, '#fde68a', '#ca8a04', { opacity: 0.35 });
  return out;
}

function arrow(points: Array<[number, number]>, color: string, label: string) {
  const pts = points.map(([x, y]) => `${PLAN_X + x * PLAN_SCALE},${PLAN_Y + y * PLAN_SCALE}`).join(' ');
  const [lx, ly] = points[points.length - 1]!;
  return `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 10" marker-end="url(#arr-${color.slice(1)})"/>
<text x="${PLAN_X + lx * PLAN_SCALE + 10}" y="${PLAN_Y + ly * PLAN_SCALE - 10}" class="sub" font-weight="800" fill="${color}">${esc(label)}</text>`;
}

function markers(colors: string[]) {
  return `<defs>${colors
    .map(
      (c) =>
        `<marker id="arr-${c.slice(1)}" markerWidth="12" markerHeight="12" refX="6" refY="6" orient="auto"><path d="M0,0 L12,6 L0,12 z" fill="${c}"/></marker>`,
    )
    .join('')}</defs>`;
}

function accessRoutes() {
  return (
    arrow([[34, 116], [34, 102], [34, 90]], '#1d4ed8', 'Vehicles → parking') +
    arrow([[67, 112], [67, 60], [67, 10]], '#475569', 'Service') +
    arrow([[173, 112], [173, 60], [173, 10]], '#475569', 'Service') +
    arrow([[50, 106], [100, 106], [120, 98], [120, 86]], '#ea580c', 'Fans → gates → plaza') +
    arrow([[205, 106], [140, 106], [120, 98]], '#ea580c', '')
  );
}

function viewCanvasFrame(levelTitle: string) {
  const w = PROPERTY_MASTER_WIDTH * VIEW_SCALE;
  const h = PROPERTY_MASTER_HEIGHT * VIEW_SCALE;
  const f = propertyFocusRect();
  const lotTL = project({ x: 0, y: 0, z: 0 });
  const lotBR = project({ x: LOT.x1, y: LOT.y1, z: 0 });
  let out = `<rect x="${VIEW_X}" y="${VIEW_Y}" width="${w}" height="${h}" fill="#e0f2fe" stroke="#0b1f3a" stroke-width="3"/>`;
  out += `<rect x="${VIEW_X + lotTL.x * VIEW_SCALE}" y="${VIEW_Y + lotTL.y * VIEW_SCALE}" width="${(lotBR.x - lotTL.x) * VIEW_SCALE}" height="${(lotBR.y - lotTL.y) * VIEW_SCALE}" fill="#dcfce7" stroke="#16a34a" stroke-width="2"/>`;
  for (let x = 0; x <= PROPERTY_MASTER_WIDTH; x += 200) {
    out += `<text x="${VIEW_X + x * VIEW_SCALE - 10}" y="${VIEW_Y - 4}" class="axis">${x}</text>`;
  }
  for (let y = 0; y <= PROPERTY_MASTER_HEIGHT; y += 200) {
    out += `<text x="${VIEW_X - 48}" y="${VIEW_Y + y * VIEW_SCALE + 5}" class="axis">${y}</text>`;
  }
  out += `<rect x="${VIEW_X + f.x * VIEW_SCALE}" y="${VIEW_Y + f.y * VIEW_SCALE}" width="${f.w * VIEW_SCALE}" height="${f.h * VIEW_SCALE}" fill="none" stroke="#dc2626" stroke-width="2.5" stroke-dasharray="16 8"/>`;
  out += `<text x="${VIEW_X + f.x * VIEW_SCALE + 8}" y="${VIEW_Y + (f.y + f.h) * VIEW_SCALE + 26}" class="sub" fill="#dc2626">Focus rect (never cropped on any phone): x ${f.x} y ${f.y} w ${f.w} h ${f.h}</text>`;
  out += `<text x="${VIEW_X + 12}" y="${VIEW_Y + h - 16}" class="sub">${esc(levelTitle)} · sky + skyline bleed above, boulevard + street trees below · key light front-left, shadows fall back/left</text>`;
  return out;
}

function roadsInView() {
  let out = '';
  for (const b of [INFRASTRUCTURE.serviceRoad, INFRASTRUCTURE.westServiceLane, INFRASTRUCTURE.eastServiceLane, INFRASTRUCTURE.boulevard]) {
    out += viewBox3d(b, '#94a3b8', { fillOpacity: 0.7 });
  }
  out += viewBox3d(INFRASTRUCTURE.frontSidewalk, '#cbd5e1', { fillOpacity: 0.9 });
  out += viewBox3d(ARENA_PLAZA, '#ca8a04', { fillOpacity: 0.4 });
  return out;
}

function zoneByCategory(category: string, key: string) {
  const def = FACILITIES.find((f) => f.category === category)!;
  return def.placements.find((p) => p.key === key)!;
}

// ---------------------------------------------------------------------------
// Level 1 diagram
// ---------------------------------------------------------------------------

function level1Svg(): string {
  const a1 = ARENA_ARCHITECTURES[0]!;
  const reserved: Record<string, string> = {
    parking: 'Reserved · lawn + tree rows',
    concessions: 'Reserved · picnic lawn',
    merchandise: 'Reserved · garden + walkway',
    tickets: 'Reserved · plaza lawn edge',
    global: 'Reserved · park + flagpole site',
    global_perimeter: '',
    sponsor_billboard_left: 'Hedge',
    sponsor_billboard_right: 'Hedge',
  };
  let svg = header(
    'FRANCHISE_LEVEL_1_LAYOUT — Neighborhood Gym',
    `Franchise Level 1 · 0 upgrades · same coordinate system as Level 50 · registry ${registrySignature()}`,
  );
  svg += markers(['#1d4ed8', '#475569', '#ea580c']);
  svg += planGrid();
  svg += planInfrastructure();
  svg += planRect(ARENA_RESERVATION, '#86efac', '#0b1f3a', {
    dash: true,
    opacity: 0.25,
    label: 'Arena reservation (max footprint 100 × 70 m)',
    sub: 'Unbuilt: park lawn, outdoor half-court, planting',
  });
  for (const z of EXTERIOR_ZONES) {
    if (!reserved[z.id]) continue;
    svg += planRect(z.box, '#86efac', '#16a34a', { dash: true, opacity: 0.3, label: z.label, sub: reserved[z.id] });
  }
  svg += planRect(a1.footprint, COLORS.arena, COLORS.arena, { opacity: 0.85 });
  svg += `<text x="${PLAN_X + a1.footprint.x0 * PLAN_SCALE + 8}" y="${PLAN_Y + a1.footprint.y1 * PLAN_SCALE + 26}" class="lbl">Neighborhood Gym 40 × 28 m</text>`;
  svg += planRect(COURT_BOX, '#f59e0b', '#b45309', { opacity: 0.9 });
  svg += accessRoutes();

  svg += viewCanvasFrame('Level 1');
  svg += roadsInView();
  svg += viewBox3d({ ...ARENA_RESERVATION, z1: 0.3 }, '#16a34a', { dash: true, fillOpacity: 0.12, label: 'Arena reservation (park)' });
  for (const z of EXTERIOR_ZONES) {
    if (!reserved[z.id]) continue;
    svg += viewBox3d({ ...z.box, z1: 0.3 }, '#16a34a', { dash: true, fillOpacity: 0.15, label: z.label });
  }
  svg += viewBox3d(a1.footprint, COLORS.arena, { fillOpacity: 0.35, label: `Gym shell (roof frame ${a1.roofHeight} m, facade ${a1.frontWallHeight} m)` });
  svg += viewBox3d(COURT_BOX, '#f59e0b', { fillOpacity: 0.6 });
  svg += '</svg>';
  return svg;
}

// ---------------------------------------------------------------------------
// Level 50 diagram
// ---------------------------------------------------------------------------

function level50Svg(): string {
  const a = ARENA_ARCHITECTURES[9]!;
  const maxed = Object.fromEntries(TYCOON_CATEGORIES.map((c) => [c.code, 10]));
  const scene = buildPropertyScene({ owned: true, upgradeLevels: maxed });
  let svg = header(
    "FRANCHISE_LEVEL_50_LAYOUT — Billionaire's Arena",
    `Franchise Level 50 · 100 upgrades · every facility at its final stage · registry ${registrySignature()}`,
  );
  svg += markers(['#1d4ed8', '#475569', '#ea580c']);
  svg += planGrid();
  svg += planInfrastructure();
  svg += planRect(a.footprint, COLORS.arena, COLORS.arena, { opacity: 0.2, label: `${a.name} 100 × 70 m`, sub: `walls ${a.wallHeight} m · roof frame ${a.roofHeight} m · facade ${a.frontWallHeight} m` });
  const cls = INTERIOR_CLASSES.xl;
  svg += planRect(cls.bounds, '#2f6bff', '#2f6bff', { dash: true, opacity: 0.08 });
  svg += planRect(COURT_BOX, '#f59e0b', '#b45309', { opacity: 0.9 });
  svg += `<text x="${PLAN_X + COURT_BOX.x0 * PLAN_SCALE}" y="${PLAN_Y + COURT_BOX.y0 * PLAN_SCALE - 10}" class="sub">Court fixed at (120, 47) for all 10 arenas</text>`;
  for (const def of FACILITIES) {
    for (const p of def.placements) {
      if (p.kind !== 'exterior') continue;
      const z = EXTERIOR_ZONES.find((zz) => zz.id === p.zone)!;
      const stage = def.stages[def.stages.length - 1]!;
      svg += planRect(z.box, COLORS[def.category]!, COLORS[def.category]!, {
        opacity: 0.28,
        label: p.zone === 'global_perimeter' ? '' : def.title,
        sub: p.zone === 'global_perimeter' ? '' : stage.name,
      });
    }
  }
  const garage = { x0: 8, x1: 60, y0: 60, y1: 100, z0: 0, z1: 18 };
  svg += planRect(garage, COLORS.parking!, '#1e293b', { opacity: 0.35, sub: '' });
  svg += `<text x="${PLAN_X + garage.x0 * PLAN_SCALE + 8}" y="${PLAN_Y + garage.y0 * PLAN_SCALE + 24}" class="sub">Garage footprint 52 × 40 m · 18 m</text>`;
  svg += accessRoutes();

  let ly = PLAN_Y + 58 * PLAN_SCALE;
  const lx = PLAN_X + (ARENA_RESERVATION.x0 + 4) * PLAN_SCALE;
  svg += `<text x="${lx}" y="${ly}" class="lbl">Interior (shared XL class, rig plane ${cls.rigHeight} m):</text>`;
  for (const code of ['arena_capacity', 'sponsorships', 'luxury_suites', 'broadcasting', 'entertainment'] as const) {
    ly += 24;
    const def = FACILITIES.find((f) => f.category === code)!;
    svg += `<text x="${lx}" y="${ly}" class="sub" fill="${COLORS[code]}">■ ${esc(def.title)} — ${esc(def.stages[def.stages.length - 1]!.name)}</text>`;
  }

  svg += viewCanvasFrame('Level 50');
  svg += roadsInView();
  for (const def of FACILITIES) {
    for (const p of def.placements) {
      if (p.kind !== 'exterior') continue;
      svg += viewBox3d(placementBox(p, 'xl'), COLORS[def.category]!, { label: p.zone === 'global_perimeter' ? '' : def.title });
    }
  }
  svg += viewBox3d(a.footprint, COLORS.arena, { fillOpacity: 0.12, label: `${a.name} (roof frame ${a.roofHeight} m)` });
  svg += viewBox3d({ ...a.footprint, y0: a.footprint.y1 - 4, z1: a.frontWallHeight }, COLORS.arena, { fillOpacity: 0.3 });
  for (const code of ['arena_capacity', 'luxury_suites', 'broadcasting'] as const) {
    svg += viewBox3d(placementBox(zoneByCategory(code, code === 'arena_capacity' ? 'bowl' : code === 'luxury_suites' ? 'upper' : 'rig'), 'xl'), COLORS[code]!, { dash: true, fillOpacity: 0.05 });
  }
  const jumbo = { x0: 114, x1: 126, y0: 43, y1: 51, z0: cls.rigHeight - 6, z1: cls.rigHeight };
  svg += viewBox3d(jumbo, COLORS.broadcasting!, { fillOpacity: 0.5, label: 'Jumbotron @ rig plane' });
  svg += viewBox3d(COURT_BOX, '#f59e0b', { fillOpacity: 0.6 });
  svg += `<text x="${VIEW_X + 12}" y="${VIEW_Y + 30}" class="sub">${scene.layers.length} layers in the fully developed scene</text>`;
  svg += '</svg>';
  return svg;
}

// ---------------------------------------------------------------------------
// Registration guides for the Level 1 prototype assets
// ---------------------------------------------------------------------------

function guidePoly(
  pts: { x: number; y: number }[],
  stroke: string,
  fill: string,
  strokeWidth = 3,
) {
  return `<polygon points="${pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
}

/** Full-canvas env.base guide: lot ground + infrastructure painted into base (canonical layout). */
function envBaseGuideSvg(a: PropertyAsset): string {
  const r = a.rect;
  const lot: WorldBox = { x0: LOT.x0, x1: LOT.x1, y0: LOT.y0, y1: LOT.y1, z0: 0, z1: 0.1 };
  const p = (x: number, y: number, z: number) => {
    const q = project({ x, y, z });
    return { x: q.x - r.x, y: q.y - r.y };
  };
  const ground = (b: WorldBox) => [p(b.x0, b.y0, b.z0), p(b.x1, b.y0, b.z0), p(b.x1, b.y1, b.z0), p(b.x0, b.y1, b.z0)];
  const lotPts = ground(lot);
  const anchorPt = groundAnchor(lot);
  const anchor = { x: anchorPt.x - r.x, y: anchorPt.y - r.y };
  const focus = propertyFocusRect();
  const infra = Object.entries(INFRASTRUCTURE)
    .map(([key, b]) => {
      const pts = ground(b);
      return `${guidePoly(pts, '#64748b', 'rgba(100,116,139,0.22)', 2)}<text x="${pts[3]!.x + 8}" y="${pts[3]!.y - 8}" font-size="22" fill="#475569">${esc(key)}</text>`;
    })
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r.w}" height="${r.h}" viewBox="0 0 ${r.w} ${r.h}" font-family="Helvetica, Arial, sans-serif">
<rect width="100%" height="100%" fill="#ffffff" stroke="#ff00ff" stroke-width="4"/>
<text x="24" y="48" font-size="36" fill="#64748b">sky / skyline bleed (above lot)</text>
${guidePoly(lotPts, '#16a34a', 'rgba(22,163,74,0.14)', 4)}
${infra}
<rect x="${focus.x}" y="${focus.y}" width="${focus.w}" height="${focus.h}" fill="none" stroke="#db2777" stroke-width="3" stroke-dasharray="18 12"/>
<text x="${focus.x + 12}" y="${focus.y + 36}" font-size="28" fill="#db2777">focus rect (never crop)</text>
<line x1="${anchor.x - 40}" y1="${anchor.y}" x2="${anchor.x + 40}" y2="${anchor.y}" stroke="#dc2626" stroke-width="5"/>
<line x1="${anchor.x}" y1="${anchor.y - 40}" x2="${anchor.x}" y2="${anchor.y + 40}" stroke="#dc2626" stroke-width="5"/>
<text x="24" y="96" font-size="42" font-weight="700" fill="#0b1f3a">${esc(a.id)}</text>
<text x="24" y="140" font-size="28" fill="#334155">${r.w}×${r.h} master px · canvas offset (${r.x}, ${r.y}) · ${esc(boxText(lot))} · roads in base</text>
<text x="24" y="180" font-size="24" fill="#64748b">green = lot ground · grey = infrastructure · magenta dash = focus · red = lot front-centre anchor</text>
</svg>`;
}

function guideSvg(a: PropertyAsset): string | null {
  if (a.group === 'prop') return null;
  if (a.id === 'env.base') return envBaseGuideSvg(a);
  if (!a.worldBox) return null;
  const r = a.rect;
  const s = 1; // full master resolution
  const p = (x: number, y: number, z: number) => {
    const q = project({ x, y, z });
    return { x: (q.x - r.x) * s, y: (q.y - r.y) * s };
  };
  const b = a.worldBox;
  const gl = [p(b.x0, b.y0, b.z0), p(b.x1, b.y0, b.z0), p(b.x1, b.y1, b.z0), p(b.x0, b.y1, b.z0)];
  const tp = [p(b.x0, b.y0, b.z1), p(b.x1, b.y0, b.z1), p(b.x1, b.y1, b.z1), p(b.x0, b.y1, b.z1)];
  const anchor = { x: a.anchor.x - r.x, y: a.anchor.y - r.y };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r.w}" height="${r.h}" viewBox="0 0 ${r.w} ${r.h}" font-family="Helvetica, Arial, sans-serif">
<rect width="100%" height="100%" fill="#ffffff" stroke="#ff00ff" stroke-width="4"/>
${guidePoly(gl, '#16a34a', 'rgba(22,163,74,0.12)')}
${b.z1 - b.z0 > 0.6 ? guidePoly(tp, '#2563eb', 'rgba(37,99,235,0.06)') : ''}
${b.z1 - b.z0 > 0.6 ? guidePoly([tp[3]!, tp[2]!, gl[2]!, gl[3]!], '#2563eb', 'rgba(37,99,235,0.1)') : ''}
<line x1="${anchor.x - 30}" y1="${anchor.y}" x2="${anchor.x + 30}" y2="${anchor.y}" stroke="#dc2626" stroke-width="4"/>
<line x1="${anchor.x}" y1="${anchor.y - 30}" x2="${anchor.x}" y2="${anchor.y + 30}" stroke="#dc2626" stroke-width="4"/>
<text x="16" y="40" font-size="${Math.max(18, Math.min(34, r.w / 22))}" font-weight="700" fill="#0b1f3a">${esc(a.id)}</text>
<text x="16" y="${40 + Math.max(22, Math.min(40, r.w / 18))}" font-size="${Math.max(14, Math.min(26, r.w / 28))}" fill="#334155">${r.w}×${r.h} master px · canvas offset (${r.x}, ${r.y}) · ${esc(boxText(b))}</text>
</svg>`;
}

// ---------------------------------------------------------------------------
// Manifest tables
// ---------------------------------------------------------------------------

const decodedMB = (w: number, h: number) => ((w * PROPERTY_RUNTIME_SCALE) * (h * PROPERTY_RUNTIME_SCALE) * 4) / (1024 * 1024);
const estKB = (a: PropertyAsset) =>
  Math.round(((a.rect.w * (a.group === 'prop' || a.group === 'fx' || a.group === 'icon' ? 1 : PROPERTY_RUNTIME_SCALE)) *
    (a.rect.h * (a.group === 'prop' || a.group === 'fx' || a.group === 'icon' ? 1 : PROPERTY_RUNTIME_SCALE)) *
    (a.transparent ? 0.45 : 0.35)) /
    1024);

function priority(a: PropertyAsset): 'P0' | 'P1' | 'P2' {
  if (!a.prototype) return 'P2';
  if (a.group === 'env' || a.group === 'court' || a.group === 'arch') return 'P0';
  if ((a.group === 'exterior' || a.group === 'interior') && (a.stage ?? 0) <= 1) return 'P0';
  if (a.id === 'fx.dust-sheet' || a.id === 'fx.sparkle-sheet') return 'P0';
  return 'P1';
}

function tables(): Record<string, string> {
  const files = uniqueAssetFiles();
  const proto = PROPERTY_ASSETS.filter((a) => a.prototype);
  const protoFiles = [...new Set(proto.map((a) => a.file))];
  const byGroup = (g: string) => new Set(PROPERTY_ASSETS.filter((a) => a.group === g).map((a) => a.file)).size;

  const maxScene = buildPropertyScene({ owned: true, upgradeLevels: Object.fromEntries(TYCOON_CATEGORIES.map((c) => [c.code, 10])) });
  const l1Scene = buildPropertyScene({ owned: true, upgradeLevels: { arena_capacity: 2, concessions: 1, ticket_sales: 1 } });
  const sceneMB = (s: typeof maxScene) =>
    s.layers.reduce((sum, l) => sum + (l.kind === 'prop' ? (l.rect.w * l.rect.h * 4) / (1024 * 1024) : decodedMB(l.rect.w, l.rect.h)), 0);
  const totalKB = files.reduce((sum, f) => sum + estKB(PROPERTY_ASSETS.find((a) => a.file === f)!), 0);
  const protoKB = protoFiles.reduce((sum, f) => sum + estKB(PROPERTY_ASSETS.find((a) => a.file === f)!), 0);

  const stamp = `registry-signature: ${registrySignature()}\n\nGenerated by \`npm run franchise:property-docs\` from \`lib/tradeup/franchiseProperty\`. Do not hand-edit generated blocks.`;

  const zones = [
    '| Zone | World box (m) | Draw z | Master rect x,y,w,h | Notes |',
    '|---|---|---|---|---|',
    ...EXTERIOR_ZONES.map((z) => {
      const a = PROPERTY_ASSETS.find((x) => x.worldBox === z.box)!;
      return `| \`${z.id}\` ${esc(z.label)} | ${boxText(z.box)} | ${z.z} | ${a.rect.x}, ${a.rect.y}, ${a.rect.w}, ${a.rect.h} | ${esc(z.note)} |`;
    }),
    `| Arena reservation | ${boxText(ARENA_RESERVATION)} | 400–505 | see architectures | Billionaire's Arena footprint, reserved from Level 1 |`,
    `| Arena plaza | ${boxText(ARENA_PLAZA)} | 400 (apron) | — | Walkway from gates to facade; part of each arch apron |`,
    ...Object.entries(INFRASTRUCTURE).map(([k, b]) => `| infra \`${k}\` | ${boxText(b)} | 0 (base) | — | Painted into \`env/base\` |`),
  ].join('\n');

  const arches = [
    '| # | Architecture | Franchise Lv | Upgrades | Interior class | Footprint (m) | Walls / roof frame / facade (m) | `shell_back` rect | `shell_front` rect |',
    '|---|---|---|---|---|---|---|---|---|',
    ...ARENA_ARCHITECTURES.map((a) => {
      const back = PROPERTY_ASSETS.find((x) => x.id === `arch.a${String(a.arch).padStart(2, '0')}.shell_back`)!.rect;
      const front = PROPERTY_ASSETS.find((x) => x.id === `arch.a${String(a.arch).padStart(2, '0')}.shell_front`)!.rect;
      const f = a.footprint;
      return `| ${a.arch} | ${esc(a.name)} | ${a.franchiseLevel} | ${a.upgradesRequired} | ${a.interiorClass.toUpperCase()} | ${f.x1 - f.x0} × ${f.y1 - f.y0} (X ${f.x0}–${f.x1}, Y ${f.y0}–${f.y1}) | ${a.wallHeight} / ${a.roofHeight} / ${a.frontWallHeight} | ${back.x}, ${back.y}, ${back.w}, ${back.h} | ${front.x}, ${front.y}, ${front.w}, ${front.h} |`;
    }),
  ].join('\n');

  const classes = [
    '| Class | Architectures | Interior bounds (m) | Rig plane (m) |',
    '|---|---|---|---|',
    ...INTERIOR_CLASS_ORDER.map((c) => {
      const s = INTERIOR_CLASSES[c];
      return `| ${c.toUpperCase()} | ${s.arches.map((n) => ARENA_ARCHITECTURES[n - 1]!.name).join(', ')} | ${boxText(s.bounds)} | ${s.rigHeight} |`;
    }),
  ].join('\n');

  const milestones = [
    '| Category | Placement(s) | Visual stages (category level → stage) | In-between levels add |',
    '|---|---|---|---|',
    ...FACILITIES.map((d) => {
      const placements = d.placements
        .map((p) => (p.kind === 'exterior' ? `ext \`${p.zone}\`${p.fromStage > 1 ? ` (stage ${p.fromStage}+)` : ''}` : `interior \`${p.key}\``))
        .join(', ');
      const st = d.stages.map((s) => `L${s.atLevel} → S${s.stage} ${esc(s.name)}`).join('<br>');
      return `| **${esc(d.title)}** \`${d.category}\` | ${placements} | ${st} | ${esc(d.detailProp.label)} (\`prop.${d.detailProp.prop}\`) |`;
    }),
  ].join('\n');

  const levelTable = [
    '| Franchise Lv | Min upgrades | Architecture |',
    '|---|---|---|',
    ...FRANCHISE_LEVEL_MIN_UPGRADES.map((u, i) => {
      const a = ARENA_ARCHITECTURES.find((x) => x.franchiseLevel === i + 1);
      return `| ${i + 1} | ${u} | ${a ? `**${esc(a.name)}**` : ''} |`;
    }),
  ].join('\n');

  const inventory = [
    '| Group | Unique files | What |',
    '|---|---|---|',
    `| env | ${byGroup('env')} | Opaque base (sky, skyline, lot ground, roads) + transparent foreground strip |`,
    `| court | ${byGroup('court')} | One hardwood court shared by all arenas |`,
    `| arch | ${byGroup('arch')} | 10 architectures × 6 layers (apron, shell_back, floor, roof_frame, shell_front, apron_front) |`,
    `| interior | ${byGroup('interior')} | 5 interior categories × reachable stages × 4 interior classes |`,
    `| exterior | ${byGroup('exterior')} | Zone tiles incl. stage-0 undeveloped dressing (billboard art shared by both slots) |`,
    `| prop | ${byGroup('prop')} | One detail prop per category |`,
    `| fx | ${byGroup('fx')} | Dust, sparkle, bloom sheets + 3 scaffold sizes |`,
    `| icon | ${byGroup('icon')} | 10 upgrade button icons (512×512) |`,
    `| **Total** | **${files.length}** | ${PROPERTY_ASSETS.length} registry entries |`,
    '',
    `Estimated shipped WebP size (runtime ${PROPERTY_RUNTIME_SCALE}×): **~${(totalKB / 1024).toFixed(1)} MB** for all ${files.length} files; Level 1 prototype ~${(protoKB / 1024).toFixed(1)} MB.`,
    `Decoded bitmap memory: fully developed scene (${maxScene.layers.length} layers) **~${sceneMB(maxScene).toFixed(1)} MB**; production-like Level 4 scene (${l1Scene.layers.length} layers) ~${sceneMB(l1Scene).toFixed(1)} MB.`,
  ].join('\n');

  const prototypeRows = proto
    .slice()
    .sort((a, b) => priority(a).localeCompare(priority(b)) || a.z - b.z || a.id.localeCompare(b.id));
  const protoTable = [
    `**${protoFiles.length} files** (${prototypeRows.length} registry entries). P0 = minimum to judge the Level 1 look; P1 = complete Levels 1–4 feedback.`,
    '',
    '| Pri | Asset id | File (runtime) | Master px w×h | Canvas offset | z | Guide | Brief |',
    '|---|---|---|---|---|---|---|---|',
    ...prototypeRows.map((a) => {
      const guide =
        a.group === 'prop' || a.group === 'fx' || a.group === 'icon'
          ? '—'
          : a.worldBox || a.id === 'env.base'
            ? `\`guides/${a.id}.png\``
            : '—';
      const off = a.group === 'prop' || a.group === 'fx' || a.group === 'icon' ? 'local' : `${a.rect.x}, ${a.rect.y}`;
      return `| ${priority(a)} | \`${a.id}\` | \`${a.file.replace('/images/franchise-property/', '')}\` | ${a.rect.w}×${a.rect.h} | ${off} | ${a.z} | ${guide} | ${esc(a.note)} |`;
    }),
  ].join('\n');

  const full = [
    '| Asset id | File | Rect x,y,w,h (master) | Anchor | z | Proto |',
    '|---|---|---|---|---|---|',
    ...PROPERTY_ASSETS.map(
      (a) =>
        `| \`${a.id}\` | \`${a.file.replace('/images/franchise-property/', '')}\` | ${a.rect.x}, ${a.rect.y}, ${a.rect.w}, ${a.rect.h} | ${a.anchor.x}, ${a.anchor.y} | ${a.z} | ${a.prototype ? '✓' : ''} |`,
    ),
  ].join('\n');

  const layout = [
    '| Viewport | Property frame | Aspect | Upgrade row | Scene scale | Arena width | Gym width | Fits |',
    '|---|---|---|---|---|---|---|---|',
    ...FRANCHISE_QA_VIEWPORTS.map((v) => {
      const p = planFranchiseLayout(v);
      return `| ${esc(v.name)} | ${p.property.w}×${p.property.h} | ${p.propertyAspect.toFixed(2)}:1 | ${p.gridRowHeight} px | ${p.fit.scale.toFixed(3)} | ${Math.round(100 * 12 * p.fit.scale)} px | ${Math.round(40 * 12 * p.fit.scale)} px | ${p.fits ? 'yes' : 'NO'} |`;
    }),
  ].join('\n');

  const focus = propertyFocusRect();
  const coords = [
    `- Master canvas **${PROPERTY_MASTER_WIDTH} × ${PROPERTY_MASTER_HEIGHT} px** (16:10). Runtime ships at **${PROPERTY_RUNTIME_SCALE}×** (${PROPERTY_MASTER_WIDTH * PROPERTY_RUNTIME_SCALE} × ${PROPERTY_MASTER_HEIGHT * PROPERTY_RUNTIME_SCALE}).`,
    `- World origin (0,0,0) = lot north-west corner = master px (${project({ x: 0, y: 0, z: 0 }).x}, ${project({ x: 0, y: 0, z: 0 }).y}).`,
    `- 1 m east = **12.000 px**; 1 m toward camera = **${(project({ x: 0, y: 1, z: 0 }).y - project({ x: 0, y: 0, z: 0 }).y).toFixed(3)} px** down; 1 m up = **${(project({ x: 0, y: 0, z: 0 }).y - project({ x: 0, y: 0, z: 1 }).y).toFixed(3)} px** up.`,
    `- \`screen.x = 160 + 12·X\`, \`screen.y = 560 + 9.1925·Y − 7.7135·Z\` (master px).`,
    `- Lot: X 0–${LOT.x1} m, Y 0–${LOT.y1} m → master px x 160–${project({ x: LOT.x1, y: 0, z: 0 }).x}, y 560–${Math.round(project({ x: 0, y: LOT.y1, z: 0 }).y)}.`,
    `- Court centre (120, 47) → master px (${project({ x: 120, y: 47, z: 0 }).x}, ${Math.round(project({ x: 120, y: 47, z: 0 }).y)}). Fixed for every architecture.`,
    `- Focus rect (all max facilities; never cropped): x ${focus.x}, y ${focus.y}, w ${focus.w}, h ${focus.h}.`,
  ].join('\n');

  return { stamp, coords, zones, arches, classes, milestones, levels: levelTable, inventory, prototype: protoTable, layout, full };
}

function replaceBlocks(text: string, blocks: Record<string, string>): string {
  let out = text;
  for (const [name, body] of Object.entries(blocks)) {
    const re = new RegExp(`(<!-- GENERATED:${name}:BEGIN -->)[\\s\\S]*?(<!-- GENERATED:${name}:END -->)`);
    if (!re.test(out)) throw new Error(`Manifest is missing GENERATED:${name} markers`);
    out = out.replace(re, `$1\n${body}\n$2`);
  }
  return out;
}

async function writePng(svg: string, file: string, width?: number) {
  const img = sharp(Buffer.from(svg));
  await (width ? img.resize(width).png() : img.png()).toFile(file);
}

async function main() {
  fs.mkdirSync(path.join(OUT, 'guides'), { recursive: true });

  const l1 = level1Svg();
  const l50 = level50Svg();
  fs.writeFileSync(path.join(OUT, 'FRANCHISE_LEVEL_1_LAYOUT.svg'), l1);
  fs.writeFileSync(path.join(OUT, 'FRANCHISE_LEVEL_50_LAYOUT.svg'), l50);
  await writePng(l1, path.join(OUT, 'FRANCHISE_LEVEL_1_LAYOUT.png'), 1800);
  await writePng(l50, path.join(OUT, 'FRANCHISE_LEVEL_50_LAYOUT.png'), 1800);

  for (const f of fs.readdirSync(path.join(OUT, 'guides'))) fs.rmSync(path.join(OUT, 'guides', f));
  let guides = 0;
  for (const a of PROPERTY_ASSETS.filter((x) => x.prototype)) {
    const svg = guideSvg(a);
    if (!svg) continue;
    await writePng(svg, path.join(OUT, 'guides', `${a.id}.png`), Math.min(1200, a.rect.w));
    guides += 1;
  }

  fs.writeFileSync(
    path.join(OUT, 'asset-registry.json'),
    `${JSON.stringify(
      {
        signature: registrySignature(),
        canvas: { width: PROPERTY_MASTER_WIDTH, height: PROPERTY_MASTER_HEIGHT, runtimeScale: PROPERTY_RUNTIME_SCALE },
        projection: { pitchDeg: 50, yawDeg: 0, pxPerMetre: 12, origin: project({ x: 0, y: 0, z: 0 }) },
        focusRect: propertyFocusRect(),
        assets: PROPERTY_ASSETS.map((a) => ({ ...a, priority: priority(a) })),
        groundRects: Object.fromEntries(EXTERIOR_ZONES.map((z) => [z.id, projectBox({ ...z.box, z1: 0 })])),
      },
      null,
      2,
    )}\n`,
  );

  const manifestPath = path.join(OUT, 'FRANCHISE_ART_MANIFEST.md');
  if (fs.existsSync(manifestPath)) {
    fs.writeFileSync(manifestPath, replaceBlocks(fs.readFileSync(manifestPath, 'utf8'), tables()));
  } else {
    console.warn('Manifest not found; skipped table generation.');
  }
  console.log(`Diagrams written · ${guides} registration guides · registry ${registrySignature()} · ${uniqueAssetFiles().length} files`);
}

await main();
