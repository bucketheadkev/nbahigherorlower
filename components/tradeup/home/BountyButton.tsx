'use client';

import type { MouseEvent as ReactMouseEvent } from 'react';

/** Home's way into Bounty: a price in the crosshairs. */
export function BountyButton({ label, onOpen }: { label: string; onOpen: (e: ReactMouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" className="home-tile home-tile--bounty ui-tap" onClick={onOpen} aria-label={`${label}: today’s lineup to beat`}>
      <span className="home-tile__icon" aria-hidden>
        <svg viewBox="0 0 32 32">
          <defs>
            <linearGradient id="bounty-ring" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffb27a" />
              <stop offset="0.5" stopColor="#f0682c" />
              <stop offset="1" stopColor="#b93a0c" />
            </linearGradient>
            <linearGradient id="bounty-coin" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff0b8" />
              <stop offset="0.45" stopColor="#ffc845" />
              <stop offset="1" stopColor="#d98410" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="10.8" fill="none" stroke="url(#bounty-ring)" strokeWidth="3.2" />
          <path d="M16 1.600v6.200M16 24.200v6.200M1.600 16h6.200M24.200 16h6.200" stroke="#f4f6fc" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="16" cy="16" r="7" fill="url(#bounty-coin)" />
          <circle cx="16" cy="16" r="5.700" fill="none" stroke="#a65c05" strokeOpacity="0.45" strokeWidth="0.7" />
          <path
            d="M18.500 13.700c-.4-.9-1.300-1.400-2.500-1.400-1.500 0-2.500.7-2.500 1.800 0 2.600 5.100 1.200 5.100 3.900 0 1.100-1.100 1.800-2.600 1.800-1.300 0-2.300-.5-2.700-1.500M16 11v10"
            fill="none"
            stroke="#6b3400"
            strokeWidth="1.500"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="home-tile__label">{label}</span>
    </button>
  );
}
