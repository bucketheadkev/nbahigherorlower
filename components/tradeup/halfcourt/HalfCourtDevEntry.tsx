'use client';

import { useEffect, useState } from 'react';
import { isHalfCourtPracticeEnabled } from '@/lib/tradeup/halfcourt';
import { HalfCourtDevPlayground } from './HalfCourtDevPlayground';
import { HalfCourtShotScreen } from './HalfCourtShotScreen';

/** Dev route: premium shooter by default; closing it reveals the mechanics playground. */
export function HalfCourtDevEntry() {
  const [open, setOpen] = useState(true);
  const practice = isHalfCourtPracticeEnabled();
  const [bonusPreview, setBonusPreview] = useState(false);
  useEffect(() => {
    // No splash on this route to lift the boot curtain.
    document.documentElement.classList.remove('oneb-booting');
    setBonusPreview(new URLSearchParams(window.location.search).get('bonus') === '1');
  }, []);
  return (
    <>
      {!open ? (
        <div style={{ padding: 16, background: '#0b1220' }}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            style={{ padding: '10px 14px', font: 'inherit', borderRadius: 6, cursor: 'pointer' }}
          >
            Open premium shot screen{practice ? ' (practice)' : ''}
          </button>
        </div>
      ) : null}
      {open ? null : <HalfCourtDevPlayground />}
      <HalfCourtShotScreen
        open={open}
        practice={practice && !bonusPreview}
        bonus={
          bonusPreview
            ? {
                runRef: 'bonus-preview',
                rollover: 32_000_000,
                onDone: () => setOpen(false),
              }
            : null
        }
        onClose={() => setOpen(false)}
      />
    </>
  );
}
