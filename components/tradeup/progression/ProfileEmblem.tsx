'use client';

import type { CSSProperties } from 'react';
import { profileIconDef, profileIconSrc, type ProfileIconId } from '@/lib/tradeup/progression/config';

interface ProfileEmblemProps {
  icon: ProfileIconId;
  /** Use the 512px art (reveals, player card). */
  large?: boolean;
  locked?: boolean;
  className?: string;
}

/** Collectible basketball emblem, clipped to a circle with its tier glow. */
export function ProfileEmblem({ icon, large = false, locked = false, className = '' }: ProfileEmblemProps) {
  const def = profileIconDef(icon);
  return (
    <span
      className={`pe pe--${def.id}${locked ? ' is-locked' : ''} ${className}`.trim()}
      style={{ '--pe-accent': def.accent } as CSSProperties}
      aria-hidden
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="pe__img" src={profileIconSrc(def.id, large)} alt="" draggable={false} decoding="async" />
      <span className="pe__gloss" />
    </span>
  );
}
