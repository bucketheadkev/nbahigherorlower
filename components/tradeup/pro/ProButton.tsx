'use client';

import { useEffect } from 'react';
import { usePro } from '@/lib/pro/store';
import { requestOpenPro } from '@/lib/pro/open';
import { playMenuOpenSound } from '@/lib/tradeup/gameAudio';
import { hapticTap } from '@/lib/tradeup/haptics';
import { preloadProArt, PRO_ART } from './art';

/** Home's Pro tile. The dot means member coins are waiting. */
export function ProButton({ accountId }: { accountId: string | null }) {
  const { state } = usePro(accountId);
  const waiting = Boolean(state?.active && !state.daily.claimed);

  useEffect(() => {
    const id = window.setTimeout(preloadProArt, 2500);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <button
      type="button"
      className="home-tile home-tile--pro ui-tap"
      onClick={() => {
        hapticTap();
        playMenuOpenSound();
        requestOpenPro();
      }}
      aria-label={state?.active ? 'Your 1B Run Pro membership' : '1B Run Pro membership'}
    >
      <span className="home-tile__emblem" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={PRO_ART.emblemSmall} alt="" width={200} height={156} draggable={false} />
        <i />
      </span>
      {waiting ? <span className="home-tile__dot" aria-hidden /> : null}
    </button>
  );
}
