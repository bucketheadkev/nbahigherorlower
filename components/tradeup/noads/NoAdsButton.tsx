'use client';

import { useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import { NoAdsMark } from './NoAdsMark';

/** Home's No Ads emblem, under Pro. Home renders it only for players who still see forced ads. */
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
    <button type="button" className="noads-entry" onClick={onOpen} aria-label="No Ads">
      <span className="noads-entry__float" aria-hidden>
        <NoAdsMark />
        <span className="noads-entry__sheen" />
      </span>
    </button>
  );
}
