'use client';

import { useState } from 'react';
import type { RemoveAdsResult } from '@/lib/purchases';
import { NoAdsScreen } from '../noads/NoAdsScreen';

/**
 * Dev-only `?runResultsPreview=noads(&result=unlocked|cancelled|pending|unconfirmed|unavailable|failed)`:
 * the real No Ads screen with a stand-in store. Tapping the price plays that result. Nothing is
 * bought, granted or saved.
 */
export function NoAdsPreview() {
  const [open, setOpen] = useState(true);
  const [result] = useState(
    () => (new URLSearchParams(window.location.search).get('result') ?? 'unlocked') as RemoveAdsResult,
  );
  if (!open) return null;
  return (
    <NoAdsScreen
      accountId={null}
      onNeedAccount={() => setOpen(false)}
      onClose={() => setOpen(false)}
      buy={() => new Promise((done) => window.setTimeout(() => done(result), 900))}
    />
  );
}
