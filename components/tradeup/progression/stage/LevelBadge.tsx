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

/** A true hexagon, point up. `k` scales it toward its centre. */
const CX = 150;
const CY = 130;
const RADIUS = 121;
function hex(k: number): Pt[] {
  return Array.from({ length: 6 }, (_, i) => {
    const a = ((i * 60 - 90) * Math.PI) / 180;
    return [CX + Math.cos(a) * RADIUS * k, CY + Math.sin(a) * RADIUS * k] as const;
  });
}

const CREST = 0.905;
const LIP = 0.885;
const FACE = 0.835;
const PLATE = {
  outer: rounded(hex(1), 17),
  crest: rounded(hex(CREST), 14),
  lip: rounded(hex(LIP), 13),
  face: rounded(hex(FACE), 11),
};

/** The six flats of one bevel, clockwise from the upper right. Mitred at the corners like cut metal. */
function flats(from: number, to: number): string[] {
  const o = hex(from);
  const n = hex(to);
  return o.map((p, i) => {
    const j = (i + 1) % 6;
    return `M${[p, o[j]!, n[j]!, n[i]!].map((q) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')}Z`;
  });
}
const RIM = flats(1.04, CREST - 0.02);
const WELL = flats(LIP + 0.02, FACE - 0.03);

/** `rim` / `well`: one shade per flat, lit from above left. */
const TONES: Record<BadgeTone, { rim: string[]; well: string[]; crest: string[]; face: string[]; side: string[]; star: string[] }> = {
  cobalt: {
    rim: ['#dfe8fb', '#8fa3cf', '#5a6d9f', '#7488b9', '#b4c4e8', '#ffffff'],
    well: ['#0c1f63', '#16308a', '#3f66d8', '#335ac9', '#10267a', '#091a55'],
    crest: ['#ffffff', '#f1f5ff', '#b9c8ec'],
    face: ['#3f7bff', '#1c52f0', '#0c33c8', '#071f8e'],
    side: ['#3a4a7c', '#0b1440'],
    star: ['#ffffff', '#b9c8ec'],
  },
  steel: {
    rim: ['#d5dcea', '#8b96ae', '#59637c', '#717c95', '#aeb8cd', '#f7f9fd'],
    well: ['#0c1738', '#152350', '#3a5190', '#304683', '#101c44', '#091230'],
    crest: ['#ffffff', '#e9eef8', '#aab5cb'],
    face: ['#3f5c9c', '#25407f', '#15295e', '#0b183d'],
    side: ['#3b445c', '#0d1428'],
    star: ['#ffffff', '#b4bfd4'],
  },
  gold: {
    rim: ['#ffe08a', '#d1932a', '#8a5510', '#a96c17', '#e9b54a', '#fff4c8'],
    well: ['#3d2503', '#5e3a08', '#c88a26', '#b0761c', '#4a2d05', '#2e1b02'],
    crest: ['#fffbe6', '#ffe9a6', '#e0a83c'],
    face: ['#2a5bdc', '#1440b4', '#0a2680', '#05154f'],
    side: ['#7a4b0c', '#2c1902'],
    star: ['#fff3c0', '#f0b440'],
  },
};

const STAR = 'M0-9 2.6-3 9.2-2.5 4.2 1.8 5.8 8.2 0 4.8-5.8 8.2-4.2 1.8-9.2-2.5-2.6-3Z';

interface LevelBadgeProps {
  tone: BadgeTone;
  label?: string;
  children: ReactNode;
  /** Milestone stars along the bottom edge. */
  stars?: number;
  className?: string;
}

/** Struck-metal plate: a bevelled rim, a step down, and one piece of polished enamel. */
export function LevelBadge({ tone, label, children, stars = 0, className = '' }: LevelBadgeProps) {
  const id = `lb${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const t = TONES[tone];
  const stops = (colors: string[]) =>
    colors.map((c, i) => <stop key={i} offset={i / (colors.length - 1)} stopColor={c} />);
  const starCount = Math.min(5, Math.max(0, stars));

  return (
    <span className={`lvb is-${tone} ${className}`.trim()}>
      <svg className="lvb__art" viewBox="0 0 300 270" aria-hidden>
        <defs>
          <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
            {stops(t.side)}
          </linearGradient>
          <linearGradient id={`${id}k`} x1="0" y1="0" x2="0" y2="1">
            {stops(t.crest)}
          </linearGradient>
          <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
            {stops(t.face)}
          </linearGradient>
          <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1">
            {stops(t.star)}
          </linearGradient>
          <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#a9c6ff" stopOpacity="0.5" />
            <stop offset="1" stopColor="#a9c6ff" stopOpacity="0.1" />
          </linearGradient>
          <linearGradient id={`${id}d`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#00051f" stopOpacity="0.5" />
            <stop offset="0.09" stopColor="#00051f" stopOpacity="0" />
          </linearGradient>
          <clipPath id={`${id}o`}>
            <path d={PLATE.outer} />
          </clipPath>
          <clipPath id={`${id}w`}>
            <path d={PLATE.lip} />
          </clipPath>
          <clipPath id={`${id}c`}>
            <path d={PLATE.face} />
          </clipPath>
        </defs>

        <path d={PLATE.outer} transform="translate(0 10)" fill={`url(#${id}s)`} />
        <g clipPath={`url(#${id}o)`}>
          {RIM.map((d, i) => (
            <path key={i} d={d} fill={t.rim[i]} stroke={t.rim[i]} strokeWidth="0.6" />
          ))}
        </g>
        <path d={PLATE.crest} fill={`url(#${id}k)`} />
        <g clipPath={`url(#${id}w)`}>
          {WELL.map((d, i) => (
            <path key={i} d={d} fill={t.well[i]} stroke={t.well[i]} strokeWidth="0.6" />
          ))}
        </g>
        <path d={PLATE.face} fill={`url(#${id}f)`} />
        <g clipPath={`url(#${id}c)`}>
          {/* The rig reflected in the enamel: a lit upper half with one clean edge. */}
          <path d="M30 0H270V104Q150 128 30 104Z" fill={`url(#${id}g)`} />
          <path d={PLATE.face} fill={`url(#${id}d)`} />
        </g>

        {starCount > 0 ? (
          <g transform={`translate(${CX - (starCount - 1) * 8.5} 209)`}>
            {Array.from({ length: starCount }, (_, i) => (
              <path
                key={i}
                d={STAR}
                transform={`translate(${i * 17} ${-Math.abs(i - (starCount - 1) / 2) * 3}) scale(0.84)`}
                fill={`url(#${id}t)`}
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
