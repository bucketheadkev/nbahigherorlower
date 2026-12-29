'use client';

import { useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import { NoAdsMark } from './NoAdsMark';

/** Home's No Ads tile, under Pro. Home renders it only for players who still see forced ads. */
export function NoAdsButton({
  onOpen,
  onReady,
}: {
  onOpen: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  /** Called once Home has settled: time to fetch the full-size artwork. */
  onReady?: () => void;
}) {
  useEffect(() => {
    const id = window.setTimeout(() => onReady?.(), 2500);
    return () => window.clearTimeout(id);
  }, [onReady]);

  return (
    <button type="button" className="home-tile ui-tap" onClick={onOpen} aria-label="No Ads">
      <span className="home-tile__icon home-tile__icon--noads" aria-hidden>
        <NoAdsMark />
      </span>
      <span className="home-tile__label">No Ads</span>
    </button>
  );
}
