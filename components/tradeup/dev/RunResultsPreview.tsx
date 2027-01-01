'use client';

import { useEffect, useState } from 'react';
import { H2HPreview } from './H2HPreview';
import { NoAdsPreview } from './NoAdsPreview';

type PreviewMode = 'h2h' | 'noads';

/**
 * Dev-only overlays that are not a Classic evaluation.
 * `?runResultsPreview=h2h` and `?runResultsPreview=noads` stay available.
 * Evaluation previews (`1`, `dynasty`, `classic`, `exact`, `fail`, `rewards`)
 * must not open: a reload has to land on Home, and the old $1.006B practice
 * five used the retired evaluation and rollover screen.
 */
export function RunResultsPreview() {
  const [show, setShow] = useState<PreviewMode | null>(null);
  useEffect(() => {
    // Local / staging only — never on Vercel production.
    if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return;
    const mode = new URLSearchParams(window.location.search).get('runResultsPreview');
    setShow(mode === 'h2h' || mode === 'noads' ? mode : null);
  }, []);
  if (!show) return null;

  // `h2h`: every 1v1 screen (see H2HPreview for the `h2h=` options).
  if (show === 'h2h') return <H2HPreview />;
  // `noads`: the No Ads purchase screen (see NoAdsPreview for the `result=` options).
  return <NoAdsPreview />;
}
