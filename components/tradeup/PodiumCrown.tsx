'use client';

import { useId } from 'react';

/** First place's crown on the Rivals and Leaderboard podiums. */
export function PodiumCrown() {
  // Both podiums can be mounted at once, so each crown needs its own gradient.
  const id = `podium-crown-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg viewBox="0 0 48 32" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff2b8" />
          <stop offset="0.45" stopColor="#ffcf5a" />
          <stop offset="1" stopColor="#d88a12" />
        </linearGradient>
      </defs>
      <path d="M6 27 2.6 9.2l11 7.2L24 3l10.4 13.4 11-7.2L42 27Z" fill={`url(#${id})`} stroke="#8a5200" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M7 29.4h34" stroke="#ffcf5a" strokeWidth="3.2" strokeLinecap="round" />
    </svg>
  );
}
