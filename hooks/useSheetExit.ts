'use client';

import { useEffect, useState } from 'react';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';

export type SheetPhase = 'closed' | 'open' | 'closing';

/**
 * Keeps a sheet on screen while it animates away. Render nothing on 'closed', and put
 * `data-closing` on the sheet's root during 'closing' so CSS can play the exit.
 */
export function useSheetExit(open: boolean, ms: number): SheetPhase {
  const [phase, setPhase] = useState<SheetPhase>(open ? 'open' : 'closed');
  if (open && phase !== 'open') setPhase('open');
  if (!open && phase === 'open') setPhase('closing');

  useEffect(() => {
    if (phase !== 'closing') return;
    const t = window.setTimeout(() => setPhase('closed'), getPrefersReducedMotion() ? 0 : ms);
    return () => window.clearTimeout(t);
  }, [phase, ms]);

  return phase;
}
