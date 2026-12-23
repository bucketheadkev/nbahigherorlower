'use client';

import { useId, type ReactNode } from 'react';

export type BadgeTone = 'cobalt' | 'steel' | 'gold';

type Pt = readonly [number, number];

/** Closed polygon with rounded corners. */
function rounded(points: readonly Pt[], r: number): string {
  const n = points.length;
  let d = '';
  for (let i = 0; i < n; i += 1) {
    const p = points[i]!;
    const a = points[(i + n - 1) % n]!;
    const b = points[(i + 1) % n]!;
    const step = (q: Pt): Pt => {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      return [p[0] + ((q[0] - p[0]) / len) * r, p[1] + ((q[1] - p[1]) / len) * r];
    };
    const s = step(a);
    const e = step(b);
    d += `${i === 0 ? 'M' : 'L'}${s[0].toFixed(1)} ${s[1].toFixed(1)}Q${p[0]} ${p[1]} ${e[0].toFixed(1)} ${e[1].toFixed(1)}`;
  }
  return `${d}Z`;
}

/** The badge outline, inset toward its centre. */
function plate(inset: number): string {
  const k = 1 - inset / 112;
  const c: Pt = [150, 130];
  const pts = (
    [
      [150, 10],
      [250, 62],
      [250, 172],
      [150, 250],
      [50, 172],
      [50, 62],
    ] as const
  ).map(([x, y]) => [c[0] + (x - c[0]) * k, c[1] + (y - c[1]) * k] as const);
  return rounded(pts, Math.max(8, 22 - inset * 0.5));
}

const PLATE = { outer: plate(0), lip: plate(9), face: plate(15), key: plate(21) };

const TONES: Record<BadgeTone, { rim: string[]; lip: string[]; face: string[]; side: string; key: string }> = {
  cobalt: {
    rim: ['#ffffff', '#c3d3f5', '#7288bd', '#e6eeff', '#8298cc'],
    lip: ['#33477f', '#0b1a55', '#93a9de'],
    face: ['#4d86ff', '#1a50f2', '#0a2fc4', '#061a80'],
    side: '#0a1650',
    key: 'rgba(190, 212, 255, 0.5)',
  },
  steel: {
    rim: ['#ffffff', '#d5dcec', '#8793ad', '#f2f5fc', '#98a3bb'],
    lip: ['#3a4666', '#111a35', '#a9b4cd'],
    face: ['#47639f', '#20397a', '#122559', '#0a1638'],
    side: '#141c36',
    key: 'rgba(214, 224, 246, 0.5)',
  },
  gold: {
    rim: ['#fff6cf', '#ffd766', '#b87714', '#ffe694', '#c98a1e'],
    lip: ['#6d4206', '#2e1a02', '#f0bb48'],
    face: ['#2450c4', '#10308f', '#081c62', '#040f3c'],
    side: '#5a3503',
    key: 'rgba(255, 220, 130, 0.6)',
  },
};

const STAR = 'M0-9 2.6-3 9.2-2.5 4.2 1.8 5.8 8.2 0 4.8-5.8 8.2-4.2 1.8-9.2-2.5-2.6-3Z';

interface LevelBadgeProps {
  tone: BadgeTone;
  label?: string;
  children: ReactNode;
  /** Milestone wings either side of the plate. */
  wings?: boolean;
  /** Milestone stars along the bottom edge. */
  stars?: number;
  className?: string;
}

/** Struck-metal plate: machined rim, enamel face with ball seams, optional milestone wings. */
export function LevelBadge({ tone, label, children, wings = false, stars = 0, className = '' }: LevelBadgeProps) {
  const id = `lb${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const t = TONES[tone];
  const stops = (colors: string[]) =>
    colors.map((c, i) => <stop key={i} offset={i / (colors.length - 1)} stopColor={c} />);
  const starCount = Math.min(5, Math.max(0, stars));

  return (
    <span className={`lvb is-${tone} ${className}`.trim()}>
      <svg className="lvb__art" viewBox="0 0 300 270" aria-hidden>
        <defs>
          <linearGradient id={`${id}r`} x1="0.1" y1="0" x2="0.9" y2="1">
            {stops(t.rim)}
          </linearGradient>
          <linearGradient id={`${id}l`} x1="0" y1="0" x2="0" y2="1">
            {stops(t.lip)}
          </linearGradient>
          <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
            {stops(t.face)}
          </linearGradient>
          <radialGradient id={`${id}h`} cx="0.5" cy="0.08" r="0.75">
            <stop offset="0" stopColor="#dbe7ff" stopOpacity="0.5" />
            <stop offset="0.55" stopColor="#8fb2ff" stopOpacity="0.1" />
            <stop offset="1" stopColor="#8fb2ff" stopOpacity="0" />
          </radialGradient>
          <clipPath id={`${id}c`}>
            <path d={PLATE.face} />
          </clipPath>
        </defs>

        {wings
          ? [1, -1].map((dir) => (
              <g key={dir} transform={dir === 1 ? undefined : 'translate(300 0) scale(-1 1)'}>
                {[0, 1, 2].map((i) => {
                  const y = 66 + i * 34;
                  const reach = 296 - i * 11;
                  const wing = rounded(
                    [
                      [236, y + 12],
                      [reach, y - 14],
                      [reach - 9, y + 10],
                      [236, y + 36],
                    ],
                    4,
                  );
                  return (
                    <g key={i}>
                      <path d={wing} transform="translate(0 6)" fill={t.side} />
                      <path d={wing} fill={`url(#${id}r)`} />
                    </g>
                  );
                })}
              </g>
            ))
          : null}

        <path d={PLATE.outer} transform="translate(0 11)" fill={t.side} />
        <path d={PLATE.outer} fill={`url(#${id}r)`} />
        <path d={PLATE.lip} fill={`url(#${id}l)`} />
        <path d={PLATE.face} fill={`url(#${id}f)`} />
        <g clipPath={`url(#${id}c)`}>
          <g fill="none" stroke="#c9dbff" strokeOpacity="0.13" strokeWidth="3.5">
            <path d="M150 0V270M30 132H270" />
            <path d="M84 20C128 80 128 184 84 244M216 20C172 80 172 184 216 244" />
          </g>
          <rect x="40" y="0" width="220" height="190" fill={`url(#${id}h)`} />
        </g>
        <path d={PLATE.key} fill="none" stroke={t.key} strokeWidth="1.5" />

        {starCount > 0 ? (
          <g transform={`translate(${150 - (starCount - 1) * 11.5} 212)`}>
            {Array.from({ length: starCount }, (_, i) => (
              <path
                key={i}
                d={STAR}
                transform={`translate(${i * 23} ${-Math.abs(i - (starCount - 1) / 2) * 7})`}
                fill={`url(#${id}r)`}
              />
            ))}
          </g>
        ) : null}
      </svg>
      <span className="lvb__sheen" aria-hidden>
        <i />
      </span>
      <span className="lvb__text">
        {label ? <small>{label}</small> : null}
        <b>{children}</b>
      </span>
    </span>
  );
}
