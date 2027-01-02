'use client';

import type { MouseEvent as ReactMouseEvent } from 'react';

/** Home's way into Player Hub: vote on values, ask for players, look prices up. */
export function PlayerHubButton({ label, onOpen }: { label: string; onOpen: (e: ReactMouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" className="home-tile home-tile--hub ui-tap" onClick={onOpen} aria-label={`${label}: vote on values and request players`}>
      <span className="home-tile__icon" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="home-tile__art" src="/images/home-v2/player-hub.webp" alt="" height={192} draggable={false} />
      </span>
      <span className="home-tile__label">{label}</span>
    </button>
  );
}
