'use client';

import type { MouseEvent as ReactMouseEvent } from 'react';

/** Home's way into Bounty: a price in the crosshairs. */
export function BountyButton({ label, onOpen }: { label: string; onOpen: (e: ReactMouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" className="home-tile home-tile--bounty ui-tap" onClick={onOpen} aria-label={`${label}: today’s lineup to beat`}>
      <span className="home-tile__icon" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="home-tile__art" src="/images/home-v2/bounty.webp" alt="" width={193} height={192} draggable={false} />
      </span>
      <span className="home-tile__label">{label}</span>
    </button>
  );
}
