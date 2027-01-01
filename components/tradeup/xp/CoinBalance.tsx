'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { getXpCoins, XP_CHANGED_EVENT } from '@/lib/tradeup/xp';
import { COIN_FLIGHT_EVENT, COINS_SPENT_EVENT, nextCoinFlightId, type CoinFlightDetail } from '@/lib/tradeup/xp/coinFlight';
import { RunCoinIcon } from './RunCoinIcon';

const COUNT_MS = 520;
/** Spending drains slower than earning, so the player sees the coins go. */
const SPEND_MS = 1000;
/** Coins that tip out of the pill on a spend: sideways drift, fall, spin and delay. */
const SPILL = [
  { x: -24, y: 38, r: -200, d: 0 },
  { x: -6, y: 50, r: 160, d: 110 },
  { x: -16, y: 54, r: -120, d: 230 },
  { x: 2, y: 44, r: 220, d: 340 },
  { x: -20, y: 46, r: -180, d: 460 },
];

function subscribe(onChange: () => void): () => void {
  window.addEventListener(XP_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(XP_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

interface Visual {
  base: number;
  live: number;
  pending: number[];
  flights: { id: number; landed: number; total: number; ended: boolean }[];
  max: number;
  /** Finished while the parent still holds its old balance: show the live balance until it lets go. */
  done: boolean;
}

/** Spent coins come off the displayed balance immediately, even while other coins are flying in. */
function reconcile(v: Visual, live: number): Visual {
  if (v.live === live) return v;
  if (live < v.live) {
    const drop = v.live - live;
    return { ...v, live, base: Math.max(0, v.base - drop), max: Math.max(0, v.max - drop) };
  }
  return { ...v, live };
}

function visualValue(v: Visual): number {
  if (v.done) return v.live;
  const parts = v.pending.length + v.flights.length;
  if (parts === 0 || v.live <= v.base) return v.live;
  const progress = v.flights.reduce((sum, f) => sum + (f.total > 0 ? f.landed / f.total : 1), 0) / parts;
  const value = v.base + Math.round((v.live - v.base) * progress);
  return Math.min(v.live, Math.max(v.max, value));
}

/**
 * The player's coin balance during a run or match. Display only: opening Shop would leave the game.
 * Spent coins drain out of the pill; earned coins count up. `hold` keeps an older balance up until a
 * payout has landed on screen, so an early settlement can't give the result away.
 */
export function CoinBalance({ className = '', hold = null }: { className?: string; hold?: number | null }) {
  const live = useSyncExternalStore(subscribe, getXpCoins, () => 0);
  const root = useRef<HTMLDivElement>(null);
  const [visual, setVisual] = useState<Visual | null>(null);
  const visualRef = useRef<Visual | null>(null);
  const holdRef = useRef(hold);
  const [seenHold, setSeenHold] = useState(hold);

  let current = visual;
  if (current && current.live !== live) current = reconcile(current, live);
  if (hold !== seenHold) {
    setSeenHold(hold);
    if (current?.done) current = null;
  }
  if (current !== visual) setVisual(current);

  const coins = current ? visualValue(current) : (hold ?? live);
  const [shown, setShown] = useState(coins);
  const [previous, setPrevious] = useState(coins);
  const shownRef = useRef(coins);
  const displayedRef = useRef(coins);
  const mounted = useRef(false);
  const [spends, setSpends] = useState<{ id: number; amount: number }[]>([]);
  const controlled = current != null;

  if (coins !== previous) {
    setPrevious(coins);
    if (controlled) setShown(coins);
  }

  const displayed = controlled ? coins : shown;

  useLayoutEffect(() => {
    visualRef.current = current;
    holdRef.current = hold;
    displayedRef.current = displayed;
  });

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onFlight = (event: Event) => {
      const d = (event as CustomEvent<CoinFlightDetail>).detail;
      if (!d) return;
      const now = getXpCoins();
      let v = visualRef.current ? reconcile(visualRef.current, now) : null;

      const begin = (): Visual => {
        if (v && !v.done) return v;
        const base = holdRef.current ?? displayedRef.current;
        return { base, live: now, pending: [], flights: [], max: base, done: false };
      };

      if (d.type === 'hold') {
        v = begin();
        v = { ...v, pending: [...v.pending, d.token] };
      } else if (d.type === 'release') {
        if (!v || !v.pending.includes(d.token)) return;
        v = { ...v, pending: v.pending.filter((t) => t !== d.token) };
      } else if (d.type === 'start') {
        v = begin();
        v = {
          ...v,
          pending: d.token != null ? v.pending.filter((t) => t !== d.token) : v.pending,
          flights: [...v.flights, { id: d.id, landed: 0, total: d.total, ended: false }],
        };
      } else if (d.type === 'progress' || d.type === 'end') {
        if (!v || v.done || !v.flights.some((f) => f.id === d.id)) return;
        v = {
          ...v,
          flights: v.flights.map((f) =>
            f.id !== d.id
              ? f
              : d.type === 'end'
                ? { ...f, landed: f.total, ended: true }
                : { ...f, landed: d.landed },
          ),
        };
      }
      if (!v) return;

      const finished = v.pending.length === 0 && v.flights.every((f) => f.ended);
      let next: Visual | null = v;
      if (finished) {
        next = holdRef.current != null ? { ...v, done: true } : null;
      } else {
        next = { ...v, max: visualValue(v) };
      }
      const value = next ? visualValue(next) : now;
      visualRef.current = next;
      displayedRef.current = value;
      setVisual(next);

      if (finished) {
        shownRef.current = value;
        setShown(value);
      }
    };
    el.addEventListener(COIN_FLIGHT_EVENT, onFlight);
    return () => el.removeEventListener(COIN_FLIGHT_EVENT, onFlight);
  }, []);

  useEffect(() => {
    const onSpent = (event: Event) => {
      const amount = (event as CustomEvent<number>).detail;
      if (!(amount > 0) || getPrefersReducedMotion()) return;
      setSpends((list) => [...list.slice(-2), { id: nextCoinFlightId(), amount }]);
    };
    window.addEventListener(COINS_SPENT_EVENT, onSpent);
    return () => window.removeEventListener(COINS_SPENT_EVENT, onSpent);
  }, []);

  useEffect(() => {
    const from = shownRef.current;
    const show = (v: number) => {
      shownRef.current = v;
      setShown(v);
    };
    if (!mounted.current || from === coins || controlled || getPrefersReducedMotion()) {
      mounted.current = true;
      show(coins);
      return;
    }
    const spending = coins < from;
    const ms = spending ? SPEND_MS : COUNT_MS;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / ms));
      const eased = spending ? t * t * (3 - 2 * t) : 1 - (1 - t) ** 3;
      show(Math.round(from + (coins - from) * eased));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [coins, controlled]);

  return (
    <div ref={root} className={`coin-bal${className ? ` ${className}` : ''}`} role="img" aria-label={`Your coins: ${coins.toLocaleString('en-US')}`}>
      {className.includes('coin-bal--jumbotron') ? <RunCoinIcon size={24} tone="gold" /> : <RunCoinIcon size={18} glint={false} />}
      <span className="coin-bal__n">{displayed.toLocaleString('en-US')}</span>
      {spends.map((s) => (
        <span
          key={s.id}
          className="coin-spend"
          aria-hidden
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) setSpends((list) => list.filter((x) => x.id !== s.id));
          }}
        >
          {SPILL.map((c, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={i}
              src="/images/coins/coin@2x.webp"
              alt=""
              draggable={false}
              style={{ '--x': `${c.x}px`, '--y': `${c.y}px`, '--r': `${c.r}deg`, '--d': `${c.d}ms` } as CSSProperties}
            />
          ))}
          <b>−{s.amount.toLocaleString('en-US')}</b>
        </span>
      ))}
    </div>
  );
}
