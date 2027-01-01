'use client';

import type { CSSProperties } from 'react';
import { exclusiveAvatar, type ProfileIconId } from '@/lib/tradeup/progression/config';

interface ProfileEmblemProps {
  icon?: ProfileIconId | null;
  /** Use the 512px art (reveals, player card). */
  large?: boolean;
  locked?: boolean;
  className?: string;
}

/**
 * Player mark. Classic is the original silhouette. Exclusive avatars are the supplied circular art.
 */
export function ProfileEmblem({ icon, large = false, locked = false, className = '' }: ProfileEmblemProps) {
  const art = exclusiveAvatar(icon);
  if (art) {
    return (
      <span
        className={`pe pe--art${art.id === 'red-diamond' ? ' is-diamond' : ''}${locked ? ' is-locked' : ''} ${className}`.trim()}
        aria-hidden
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="pe__img pe__img--art" src={large ? art.large : art.src} alt="" draggable={false} />
      </span>
    );
  }

  // Stable ids: useId() diverged between the server HTML and the client tree on Home.
  const ringId = 'pe-ring';
  const faceId = 'pe-face';
  return (
    <span
      className={`pe pe--silhouette${locked ? ' is-locked' : ''} ${className}`.trim()}
      style={{ '--pe-accent': '#9fb8e0' } as CSSProperties}
      aria-hidden
    >
      <svg className="pe__svg" viewBox="0 0 48 48" width="48" height="48" aria-hidden>
        <defs>
          <linearGradient id={ringId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffd27a" />
            <stop offset="0.5" stopColor="#f0a020" />
            <stop offset="1" stopColor="#c87810" />
          </linearGradient>
          <linearGradient id={faceId} x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0" stopColor="#9ec5ff" />
            <stop offset="1" stopColor="#5a8fd4" />
          </linearGradient>
        </defs>
        <circle cx="24" cy="24" r="24" fill={`url(#${faceId})`} />
        <circle cx="24" cy="24" r="22.7" fill="none" stroke={`url(#${ringId})`} strokeWidth="2.6" />
        <circle cx="24" cy="19" r="7.2" fill="#f4f8ff" />
        <path d="M8.2 40.2c2.4-8.4 8.6-12 15.8-12s13.4 3.6 15.8 12" fill="#f4f8ff" />
      </svg>
    </span>
  );
}
