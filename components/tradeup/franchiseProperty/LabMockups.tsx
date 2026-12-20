'use client';

/**
 * Temporary lab-only SVG mockups — NOT final assets, NOT in the production registry.
 * Drawn in master-canvas space with the same orthographic project() as the property.
 */

import { project, type WorldBox, type WorldPoint } from '@/lib/tradeup/franchiseProperty';

function pts(points: WorldPoint[]): string {
  return points.map((p) => {
    const s = project(p);
    return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
  }).join(' ');
}

function groundQuad(b: WorldBox): string {
  return pts([
    { x: b.x0, y: b.y0, z: b.z0 },
    { x: b.x1, y: b.y0, z: b.z0 },
    { x: b.x1, y: b.y1, z: b.z0 },
    { x: b.x0, y: b.y1, z: b.z0 },
  ]);
}

function topQuad(b: WorldBox): string {
  return pts([
    { x: b.x0, y: b.y0, z: b.z1 },
    { x: b.x1, y: b.y0, z: b.z1 },
    { x: b.x1, y: b.y1, z: b.z1 },
    { x: b.x0, y: b.y1, z: b.z1 },
  ]);
}

function frontQuad(b: WorldBox): string {
  return pts([
    { x: b.x0, y: b.y1, z: b.z1 },
    { x: b.x1, y: b.y1, z: b.z1 },
    { x: b.x1, y: b.y1, z: b.z0 },
    { x: b.x0, y: b.y1, z: b.z0 },
  ]);
}

function leftQuad(b: WorldBox): string {
  return pts([
    { x: b.x0, y: b.y0, z: b.z1 },
    { x: b.x0, y: b.y1, z: b.z1 },
    { x: b.x0, y: b.y1, z: b.z0 },
    { x: b.x0, y: b.y0, z: b.z0 },
  ]);
}

function rightQuad(b: WorldBox): string {
  return pts([
    { x: b.x1, y: b.y0, z: b.z1 },
    { x: b.x1, y: b.y1, z: b.z1 },
    { x: b.x1, y: b.y1, z: b.z0 },
    { x: b.x1, y: b.y0, z: b.z0 },
  ]);
}

function backQuad(b: WorldBox): string {
  return pts([
    { x: b.x0, y: b.y0, z: b.z1 },
    { x: b.x1, y: b.y0, z: b.z1 },
    { x: b.x1, y: b.y0, z: b.z0 },
    { x: b.x0, y: b.y0, z: b.z0 },
  ]);
}

/** Car silhouette on the ground plane, oriented along +X (lot width). */
function CarMock({
  cx,
  cy,
  z0,
  color,
  label,
}: {
  cx: number;
  cy: number;
  z0: number;
  color: string;
  label?: string;
}) {
  const w = 4.2;
  const d = 1.85;
  const h = 1.45;
  const body: WorldBox = {
    x0: cx - w / 2,
    x1: cx + w / 2,
    y0: cy - d / 2,
    y1: cy + d / 2,
    z0,
    z1: z0 + h,
  };
  const cabin: WorldBox = {
    x0: cx - w * 0.22,
    x1: cx + w * 0.28,
    y0: cy - d * 0.38,
    y1: cy + d * 0.38,
    z0: z0 + h * 0.45,
    z1: z0 + h * 0.95,
  };
  return (
    <g data-mock="car">
      <polygon points={groundQuad(body)} fill="#111827" opacity={0.25} />
      <polygon points={leftQuad(body)} fill={color} />
      <polygon points={rightQuad(body)} fill={color} opacity={0.85} />
      <polygon points={frontQuad(body)} fill={color} opacity={0.95} />
      <polygon points={topQuad(body)} fill={color} opacity={0.75} />
      <polygon points={leftQuad(cabin)} fill="#93c5fd" opacity={0.7} />
      <polygon points={topQuad(cabin)} fill="#bfdbfe" opacity={0.85} />
      <polygon points={frontQuad(cabin)} fill="#60a5fa" opacity={0.65} />
      {label ? (
        <text
          x={project({ x: cx, y: cy, z: z0 + h }).x}
          y={project({ x: cx, y: cy, z: z0 + h }).y - 8}
          fontSize={14}
          fontWeight={700}
          fill="#0b1f3a"
          textAnchor="middle"
        >
          {label}
        </text>
      ) : null}
    </g>
  );
}

export function NeighborhoodGymMockup({
  footprint,
  frontWallHeight,
  roofHeight,
}: {
  footprint: WorldBox;
  frontWallHeight: number;
  roofHeight: number;
}) {
  const f = footprint;
  const wall = Math.min(frontWallHeight, 7);
  const back: WorldBox = { ...f, y1: f.y0 + (f.y1 - f.y0) * 0.22, z0: 0, z1: roofHeight * 0.85 };
  const left: WorldBox = {
    x0: f.x0,
    x1: f.x0 + (f.x1 - f.x0) * 0.08,
    y0: f.y0,
    y1: f.y1,
    z0: 0,
    z1: wall + 1.5,
  };
  const right: WorldBox = {
    x0: f.x1 - (f.x1 - f.x0) * 0.08,
    x1: f.x1,
    y0: f.y0,
    y1: f.y1,
    z0: 0,
    z1: wall + 1.5,
  };
  // Front facade capped; center band left open so the court stays visible (cutaway).
  const openingX0 = f.x0 + (f.x1 - f.x0) * 0.18;
  const openingX1 = f.x1 - (f.x1 - f.x0) * 0.18;
  const frontLeft: WorldBox = {
    x0: f.x0,
    x1: openingX0,
    y0: f.y1 - 3.2,
    y1: f.y1,
    z0: 0,
    z1: wall,
  };
  const frontRight: WorldBox = {
    x0: openingX1,
    x1: f.x1,
    y0: f.y1 - 3.2,
    y1: f.y1,
    z0: 0,
    z1: wall,
  };
  const lintel: WorldBox = {
    x0: openingX0,
    x1: openingX1,
    y0: f.y1 - 2.4,
    y1: f.y1,
    z0: wall * 0.72,
    z1: wall,
  };
  const floorPad: WorldBox = { ...f, z0: 0, z1: 0.25 };
  const roofLeft: WorldBox = {
    x0: f.x0,
    x1: f.x0 + 2,
    y0: f.y0,
    y1: f.y1,
    z0: roofHeight * 0.7,
    z1: roofHeight,
  };
  const roofRight: WorldBox = {
    x0: f.x1 - 2,
    x1: f.x1,
    y0: f.y0,
    y1: f.y1,
    z0: roofHeight * 0.7,
    z1: roofHeight,
  };

  return (
    <g data-mock="gym-a01" data-final-asset="false">
      <polygon points={groundQuad(floorPad)} fill="#c4a574" opacity={0.55} />
      <polygon points={backQuad(back)} fill="#1e3a5f" />
      <polygon points={topQuad(back)} fill="#0f2744" opacity={0.9} />
      <polygon points={leftQuad(left)} fill="#24486f" />
      <polygon points={topQuad(left)} fill="#1a3555" />
      <polygon points={rightQuad(right)} fill="#2a5078" />
      <polygon points={topQuad(right)} fill="#1a3555" />
      {/* Open front — side piers + lintel only; court shows through the gap. */}
      <polygon points={frontQuad(frontLeft)} fill="#ff8500" opacity={0.92} />
      <polygon points={topQuad(frontLeft)} fill="#e67700" />
      <polygon points={frontQuad(frontRight)} fill="#ff8500" opacity={0.92} />
      <polygon points={topQuad(frontRight)} fill="#e67700" />
      <polygon points={frontQuad(lintel)} fill="#0b1f3a" opacity={0.9} />
      <polygon points={topQuad(lintel)} fill="#152a45" />
      <polygon points={topQuad(roofLeft)} fill="#334155" opacity={0.55} />
      <polygon points={topQuad(roofRight)} fill="#334155" opacity={0.55} />
      <text
        x={project({ x: (f.x0 + f.x1) / 2, y: f.y1 + 1, z: wall }).x}
        y={project({ x: (f.x0 + f.x1) / 2, y: f.y1 + 1, z: wall }).y + 18}
        fontSize={16}
        fontWeight={700}
        fill="#64748b"
        textAnchor="middle"
      >
        mock · not final
      </text>
    </g>
  );
}

export function ParkingStageMockup({
  box,
  stage,
  /** Cars that belong on the plate (absorbed into stage-2 art). */
  absorbedCars = 0,
  /** Extra detail cars (stage-1 only, before absorb). */
  detailCars = 0,
}: {
  box: WorldBox;
  stage: number;
  absorbedCars?: number;
  detailCars?: number;
}) {
  const stalls = stage >= 2 ? 8 : 4;
  const carCount = Math.max(absorbedCars, detailCars);
  const colors = ['#ef4444', '#3b82f6', '#22c55e', '#eab308', '#a855f7', '#14b8a6'];

  const lines: string[] = [];
  for (let i = 1; i < stalls; i += 1) {
    const t = i / stalls;
    const x = box.x0 + (box.x1 - box.x0) * t;
    lines.push(
      pts([
        { x, y: box.y0 + 1.2, z: box.z0 + 0.05 },
        { x, y: box.y1 - 1.2, z: box.z0 + 0.05 },
      ]),
    );
  }

  const cars: { cx: number; cy: number; color: string; label?: string }[] = [];
  for (let i = 0; i < carCount; i += 1) {
    const col = (i + 0.5) / Math.max(carCount, stalls);
    const cx = box.x0 + (box.x1 - box.x0) * Math.min(0.88, Math.max(0.12, col));
    const cy = box.y0 + (box.y1 - box.y0) * (0.35 + (i % 2) * 0.28);
    cars.push({
      cx,
      cy,
      color: colors[i % colors.length]!,
      label: absorbedCars > 0 && i < absorbedCars ? 'kept' : undefined,
    });
  }

  return (
    <g data-mock={`parking-s${stage}`} data-final-asset="false">
      <polygon points={groundQuad(box)} fill="#374151" />
      <polygon points={groundQuad({ ...box, z0: box.z0, z1: box.z0 })} fill="#4b5563" opacity={0.35} />
      {/* Curb */}
      <polygon
        points={pts([
          { x: box.x0, y: box.y1, z: box.z0 },
          { x: box.x1, y: box.y1, z: box.z0 },
          { x: box.x1, y: box.y1, z: box.z0 + 0.35 },
          { x: box.x0, y: box.y1, z: box.z0 + 0.35 },
        ])}
        fill="#9ca3af"
      />
      {lines.map((line, i) => (
        <polyline key={i} points={line} stroke="#f8fafc" strokeWidth={3} opacity={0.85} fill="none" />
      ))}
      {/* Perimeter stripe */}
      <polygon
        points={groundQuad({
          x0: box.x0 + 0.4,
          x1: box.x1 - 0.4,
          y0: box.y0 + 0.4,
          y1: box.y1 - 0.4,
          z0: box.z0 + 0.02,
          z1: box.z0 + 0.02,
        })}
        fill="none"
        stroke="#fbbf24"
        strokeWidth={2.5}
        opacity={0.7}
      />
      {cars.map((c, i) => (
        <CarMock key={i} cx={c.cx} cy={c.cy} z0={box.z0} color={c.color} label={c.label} />
      ))}
      {stage >= 2 ? (
        <text
          x={project({ x: (box.x0 + box.x1) / 2, y: box.y0 + 2, z: box.z0 + 0.5 }).x}
          y={project({ x: (box.x0 + box.x1) / 2, y: box.y0 + 2, z: box.z0 + 0.5 }).y}
          fontSize={15}
          fontWeight={800}
          fill="#fef3c7"
          textAnchor="middle"
        >
          stage 2 · {absorbedCars} cars kept
        </text>
      ) : (
        <text
          x={project({ x: (box.x0 + box.x1) / 2, y: box.y0 + 2, z: box.z0 + 0.5 }).x}
          y={project({ x: (box.x0 + box.x1) / 2, y: box.y0 + 2, z: box.z0 + 0.5 }).y}
          fontSize={14}
          fontWeight={700}
          fill="#e5e7eb"
          textAnchor="middle"
        >
          stage 1 · small lot
        </text>
      )}
    </g>
  );
}

/** Asset ids whose pending wireframes are replaced by lab mockups. */
export const LAB_MOCKUP_SUPPRESS_IDS = new Set([
  'arch.a01.shell_back',
  'arch.a01.shell_front',
  'arch.a01.roof_frame',
  'arch.a01.apron',
  'arch.a01.apron_front',
  // floor stays as ready sprite under the open gym
]);
