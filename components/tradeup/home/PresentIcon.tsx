export type PresentTier = 'sapphire' | 'epic' | 'legendary';

const PALETTE: Record<
  PresentTier,
  {
    wrapHi: string;
    wrap: string;
    wrapLo: string;
    side: string;
    ribbonHi: string;
    ribbon: string;
    ribbonLo: string;
    glow: string;
  }
> = {
  sapphire: {
    wrapHi: '#7eb6ff',
    wrap: '#1f6fe0',
    wrapLo: '#0b3d9a',
    side: '#0a327e',
    ribbonHi: '#f4f7ff',
    ribbon: '#d5deee',
    ribbonLo: '#8ea0be',
    glow: 'rgba(90, 160, 255, 0.28)',
  },
  epic: {
    wrapHi: '#e0b4ff',
    wrap: '#9b3dff',
    wrapLo: '#5b149c',
    side: '#47107a',
    ribbonHi: '#f6e9ff',
    ribbon: '#d7b4ff',
    ribbonLo: '#9a6ad4',
    glow: 'rgba(176, 92, 255, 0.42)',
  },
  legendary: {
    wrapHi: '#ffe9a3',
    wrap: '#f0b429',
    wrapLo: '#b56a08',
    side: '#8a4e06',
    ribbonHi: '#ffd2a0',
    ribbon: '#ff8a2a',
    ribbonLo: '#c24e08',
    glow: 'rgba(255, 196, 72, 0.5)',
  },
};

/** Shared dimensional present. Tiers change metal, ribbon, and glow only. */
export function PresentIcon({ tier, className }: { tier: PresentTier; className?: string }) {
  const p = PALETTE[tier];
  const id = `gift-${tier}`;
  return (
    <svg className={className} viewBox="0 0 48 48" width="32" height="32" aria-hidden>
      <defs>
        <linearGradient id={`${id}-wrap`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={p.wrapHi} />
          <stop offset="0.42" stopColor={p.wrap} />
          <stop offset="1" stopColor={p.wrapLo} />
        </linearGradient>
        <linearGradient id={`${id}-side`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={p.wrap} />
          <stop offset="1" stopColor={p.side} />
        </linearGradient>
        <linearGradient id={`${id}-lid`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={p.wrapHi} />
          <stop offset="1" stopColor={p.wrap} />
        </linearGradient>
        <linearGradient id={`${id}-ribbon`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={p.ribbonLo} />
          <stop offset="0.45" stopColor={p.ribbonHi} />
          <stop offset="1" stopColor={p.ribbon} />
        </linearGradient>
        <radialGradient id={`${id}-glow`} cx="50%" cy="62%" r="48%">
          <stop offset="0" stopColor={p.glow} />
          <stop offset="1" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      <ellipse cx="24" cy="42.5" rx="13" ry="2.4" fill="rgba(0, 6, 40, 0.38)" />
      <ellipse cx="24" cy="28" rx="18" ry="14" fill={`url(#${id}-glow)`} />
      <path d="M11.2 20.4h25.6v16.2c0 1.3-1 2.3-2.3 2.3H13.5c-1.3 0-2.3-1-2.3-2.3V20.4Z" fill={`url(#${id}-wrap)`} />
      <path d="M33.4 20.4h3.4v16.2c0 1.3-1 2.3-2.3 2.3h-1.1V20.4Z" fill={`url(#${id}-side)`} opacity="0.55" />
      <path d="M9.4 16.2h29.2c.8 0 1.4.6 1.4 1.4v3.4H8v-3.4c0-.8.6-1.4 1.4-1.4Z" fill={`url(#${id}-lid)`} />
      <path d="M12.2 17.1h16.4" stroke="rgba(255,255,255,0.55)" strokeWidth="1.3" strokeLinecap="round" />
      <rect x="21.3" y="16.2" width="5.4" height="22.7" rx="1" fill={`url(#${id}-ribbon)`} />
      <rect x="11.2" y="26.4" width="25.6" height="4.2" fill={`url(#${id}-ribbon)`} />
      <path
        d="M24 16.4c-2.4-4.6-7.4-5.4-8.2-2.8-.7 2.2 2.8 3.6 8.2 2.8Z"
        fill={p.ribbon}
        stroke={p.ribbonLo}
        strokeWidth="0.6"
      />
      <path
        d="M24 16.4c2.4-4.6 7.4-5.4 8.2-2.8.7 2.2-2.8 3.6-8.2 2.8Z"
        fill={p.ribbonHi}
        stroke={p.ribbonLo}
        strokeWidth="0.6"
      />
      <circle cx="24" cy="16.2" r="1.7" fill={p.ribbonHi} />
      <path d="M14.4 22.2h6.2" stroke="rgba(255,255,255,0.28)" strokeWidth="1.1" strokeLinecap="round" />
      {tier === 'legendary' ? (
        <g className="rh9-gift__spark">
          <path d="M38.2 10.2v3.2M36.6 11.8h3.2" stroke="#fff6d2" strokeWidth="1.1" strokeLinecap="round" />
          <path d="M9.4 12.4v2.2M8.3 13.5h2.2" stroke="#ffe7a8" strokeWidth="0.9" strokeLinecap="round" />
        </g>
      ) : null}
    </svg>
  );
}
