'use client';

import { useEffect, useState } from 'react';
import { serverNow } from '@/lib/pro/store';

const pad = (n: number) => String(n).padStart(2, '0');

export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** Milliseconds until a server time, ticking each second. `onDone` runs once when it arrives. */
export function useCountdown(until: string | null | undefined, onDone?: () => void): number {
  const target = until ? Date.parse(until) : NaN;
  const [left, setLeft] = useState(() => (Number.isFinite(target) ? Math.max(0, target - serverNow()) : 0));

  useEffect(() => {
    if (!Number.isFinite(target)) return;
    let done = target - serverNow() <= 0;
    const tick = () => {
      const ms = Math.max(0, target - serverNow());
      setLeft(ms);
      if (ms > 0 || done) return;
      done = true;
      onDone?.();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
    // A new callback must not restart the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  return left;
}
