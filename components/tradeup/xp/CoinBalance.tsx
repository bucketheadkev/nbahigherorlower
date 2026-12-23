'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { getXpCoins, XP_CHANGED_EVENT } from '@/lib/tradeup/xp';
import { RunCoinIcon } from './RunCoinIcon';

const COUNT_MS = 520;

function subscribe(onChange: () => void): () => void {
  window.addEventListener(XP_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(XP_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/**
 * The player's coin balance during a run or match. Display only: opening Shop would leave the game.
 * Counts to the new balance when coins are spent or earned. `hold` keeps an older balance up until a
 * payout has landed on screen, so an early settlement can't give the result away.
 */
export function CoinBalance({ className = '', hold = null }: { className?: string; hold?: number | null }) {
  const live = useSyncExternalStore(subscribe, getXpCoins, () => 0);
  const coins = hold ?? live;
  const [shown, setShown] = useState(coins);
  const shownRef = useRef(coins);
  const mounted = useRef(false);

  useEffect(() => {
    const from = shownRef.current;
    const show = (v: number) => {
      shownRef.current = v;
      setShown(v);
    };
    if (!mounted.current || from === coins || getPrefersReducedMotion()) {
      mounted.current = true;
      show(coins);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / COUNT_MS));
      show(Math.round(from + (coins - from) * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [coins]);

  return (
    <div className={`coin-bal${className ? ` ${className}` : ''}`} role="img" aria-label={`Your coins: ${coins.toLocaleString('en-US')}`}>
      <RunCoinIcon size={18} glint={false} />
      <span className="coin-bal__n">{shown.toLocaleString('en-US')}</span>
    </div>
  );
}
