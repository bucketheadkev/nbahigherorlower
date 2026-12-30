'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { drawJersey, JERSEY_ASPECT, jerseyKitReady, loadJerseyKit, type JerseySize } from '@/lib/tradeup/jersey/render';

/** Sewing time allowed per frame. A fast fling finishes its jerseys over the next few frames. */
const BUDGET_MS = 9;
const waiting = new Map<HTMLCanvasElement, () => void>();
let frame = 0;
let until = 0;

function work() {
  frame = 0;
  until = performance.now() + BUDGET_MS;
  for (const [canvas, paint] of waiting) {
    if (performance.now() >= until) break;
    waiting.delete(canvas);
    paint();
  }
  frame = requestAnimationFrame(waiting.size ? work : rest);
}

function rest() {
  frame = 0;
}

function paintSoon(canvas: HTMLCanvasElement, paint: () => void) {
  if (!frame) {
    until = performance.now() + BUDGET_MS;
    frame = requestAnimationFrame(work);
  }
  if (performance.now() < until) {
    waiting.delete(canvas);
    paint();
    return;
  }
  canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  waiting.set(canvas, paint);
}

/** True once the artwork for `size` is in memory. Keeps trying through a dropped connection. */
export function useJerseyKit(size: JerseySize, wanted = true): boolean {
  const [ready, setReady] = useState(() => jerseyKitReady(size));
  useEffect(() => {
    if (ready || !wanted) return;
    let live = true;
    let retry = 0;
    const load = () => {
      loadJerseyKit(size).then(
        () => live && setReady(true),
        () => {
          if (live) retry = window.setTimeout(load, 3000);
        },
      );
    };
    load();
    return () => {
      live = false;
      window.clearTimeout(retry);
    };
  }, [ready, size, wanted]);
  return ready;
}

interface JerseyCanvasProps {
  name: string;
  num: string;
  team: string;
  /** Width in CSS pixels; the height follows the artwork. */
  width: number;
  size: JerseySize;
  className?: string;
}

/** One jersey. Its canvas is kept and repainted when a recycled row is given another member. */
export const JerseyCanvas = memo(function JerseyCanvas({ name, num, team, width, size, className }: JerseyCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const small = useJerseyKit('sm');
  const large = useJerseyKit('lg', size === 'lg');
  const kit = size === 'lg' && large ? 'lg' : small ? 'sm' : null;

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || !kit || width <= 0) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.round(width * dpr);
    const h = Math.round((width / JERSEY_ASPECT) * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const paint = () => drawJersey(canvas, { name, num, team }, kit);
    if (kit === 'lg') paint();
    else paintSoon(canvas, paint);
  }, [kit, name, num, team, width]);

  useEffect(() => {
    const canvas = ref.current;
    return () => {
      if (!canvas) return;
      waiting.delete(canvas);
      // iOS holds on to canvas memory until it is told otherwise.
      canvas.width = 0;
      canvas.height = 0;
    };
  }, []);

  return <canvas ref={ref} className={className} style={{ width, height: width / JERSEY_ASPECT }} aria-hidden />;
});
