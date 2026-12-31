'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { startCoinDepositSound } from '@/lib/tradeup/gameAudio';
import { nextCoinFlightId, sendCoinFlight } from '@/lib/tradeup/xp/coinFlight';

/**
 * One canvas for every particle on the recap, reward and level-up stages. The loop runs only
 * while something is alive, so an idle stage costs nothing on iPhone.
 */

export type FxSprite = 'spark' | 'flake' | 'cash' | 'coin';
export interface FxPoint {
  x: number;
  y: number;
}
type Range = readonly [number, number];

export interface FxBurst {
  at: FxPoint;
  count: number;
  sprite?: FxSprite;
  colors?: readonly string[];
  /** px per second */
  speed?: Range;
  /** degrees; 0 = right, -90 = up */
  angle?: Range;
  gravity?: number;
  drag?: number;
  size?: Range;
  /** seconds */
  life?: Range;
}

export interface FxStream {
  from: FxPoint;
  to: FxPoint;
  count: number;
  sprite: FxSprite;
  size: number;
  /** seconds for one piece */
  duration: number;
  /** seconds between pieces */
  stagger: number;
  /** sideways bow of the path, px */
  arc?: number;
  /** scatter around the start, px */
  spread?: number;
  colors?: readonly string[];
  /** Coin balance that counts up as each piece lands in it. */
  target?: Element | null;
  /** Hold placed on the target before the reward was credited. */
  holdToken?: number | null;
  /** Called as each piece reaches its destination. */
  onArrive?: (landed: number, total: number) => void;
}

export interface FxHandle {
  /** Centre (or fraction) of an element in canvas space. */
  point: (el: Element | null | undefined, fx?: number, fy?: number) => FxPoint;
  burst: (o: FxBurst) => void;
  /** Light drawn inward: the breath before an impact. */
  gather: (o: { at: FxPoint; radius: number; count: number; duration: number; colors: readonly string[] }) => void;
  stream: (o: FxStream) => void;
  clear: () => void;
}

interface Piece {
  sprite: FxSprite;
  color: string;
  size: number;
  age: number;
  life: number;
  x: number;
  y: number;
  px: number;
  py: number;
  rot: number;
  spin: number;
  flip: number;
  flipV: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  path?: { x0: number; y0: number; cx: number; cy: number; x1: number; y1: number; shrink: number; inward: boolean };
  /** Settles this piece when it lands or is removed early. */
  land?: (cancelled?: boolean) => void;
}

const rand = (r: Range) => r[0] + Math.random() * (r[1] - r[0]);
const MAX_PIECES = 220;

const art: Partial<Record<FxSprite, HTMLImageElement>> = {};
function loadArt() {
  if (typeof Image === 'undefined' || art.cash) return;
  for (const [k, src] of [
    ['cash', '/images/home-v2/money.png'],
    ['coin', '/images/coins/coin-sm.webp'],
  ] as const) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    art[k] = img;
  }
}

export const FxCanvas = forwardRef<FxHandle, { className?: string; onReady?: () => void }>(function FxCanvas({ className = '', onReady }, ref) {
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const canvas = useRef<HTMLCanvasElement>(null);
  const pieces = useRef<Piece[]>([]);
  const raf = useRef(0);
  const last = useRef(0);
  const dpr = useRef(1);

  useEffect(() => {
    loadArt();
    const el = canvas.current;
    if (!el) return;
    const fit = () => {
      dpr.current = Math.min(2, window.devicePixelRatio || 1);
      el.width = Math.round(el.clientWidth * dpr.current);
      el.height = Math.round(el.clientHeight * dpr.current);
    };
    fit();
    readyRef.current?.();
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      const remaining = pieces.current;
      pieces.current = [];
      remaining.forEach((p) => p.land?.(true));
    };
  }, []);

  useImperativeHandle(ref, () => {
    const frame = (now: number) => {
      const el = canvas.current;
      const g = el?.getContext('2d');
      if (!el || !g) {
        raf.current = 0;
        const remaining = pieces.current;
        pieces.current = [];
        remaining.forEach((p) => p.land?.(true));
        return;
      }
      const dt = Math.min(0.034, Math.max(0.001, (now - last.current) / 1000));
      last.current = now;
      const k = dpr.current;
      g.setTransform(k, 0, 0, k, 0, 0);
      g.clearRect(0, 0, el.width / k, el.height / k);

      const alive: Piece[] = [];
      for (const p of pieces.current) {
        p.age += dt;
        if (p.age >= p.life) {
          p.land?.();
          continue;
        }
        alive.push(p);
        if (p.age < 0) continue;
        const t = p.age / p.life;
        p.px = p.x;
        p.py = p.y;
        let scale = 1;
        let alpha = 1;
        if (p.path) {
          const { x0, y0, cx, cy, x1, y1, shrink, inward } = p.path;
          const e = inward ? t * t : t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
          const u = 1 - e;
          p.x = u * u * x0 + 2 * u * e * cx + e * e * x1;
          p.y = u * u * y0 + 2 * u * e * cy + e * e * y1;
          scale = 1 - (1 - shrink) * e;
          alpha = inward ? Math.min(1, t * 2.4) : Math.min(1, t * 8, (1 - t) * 9);
        } else {
          const damp = Math.exp(-p.drag * dt);
          p.vx *= damp;
          p.vy = p.vy * damp + p.gravity * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          alpha = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
        }
        p.rot += p.spin * dt;
        p.flip += p.flipV * dt;
        g.globalAlpha = Math.max(0, alpha);

        if (p.sprite === 'spark') {
          const dx = p.x - p.px;
          const dy = p.y - p.py;
          const len = Math.hypot(dx, dy) || 1;
          const tail = Math.min(26, len * 2.6);
          g.strokeStyle = p.color;
          g.lineWidth = p.size * (1 - t * 0.6);
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(p.x, p.y);
          g.lineTo(p.x - (dx / len) * tail, p.y - (dy / len) * tail);
          g.stroke();
          continue;
        }

        const s = p.size * scale;
        const wide = Math.max(0.14, Math.abs(Math.cos(p.flip)));
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.rot);
        const img = art[p.sprite];
        if (img?.complete && img.naturalWidth > 0) {
          if (p.sprite === 'coin') g.scale(wide, 1);
          g.drawImage(img, -s / 2, -s / 2, s, s);
        } else {
          g.scale(1, wide);
          g.fillStyle = p.color;
          g.fillRect(-s / 2, -s / 5, s, s / 2.5);
        }
        g.restore();
      }
      g.globalAlpha = 1;
      pieces.current = alive;
      raf.current = alive.length > 0 ? requestAnimationFrame(frame) : 0;
    };

    const add = (list: Piece[]) => {
      const all = pieces.current.concat(list);
      pieces.current = all.slice(-MAX_PIECES);
      if (all.length > MAX_PIECES) all.slice(0, all.length - MAX_PIECES).forEach((p) => p.land?.(true));
      if (!raf.current) {
        last.current = performance.now();
        raf.current = requestAnimationFrame(frame);
      }
    };

    const piece = (sprite: FxSprite, color: string, size: number, life: number, x: number, y: number): Piece => ({
      sprite,
      color,
      size,
      life,
      age: 0,
      x,
      y,
      px: x,
      py: y,
      rot: 0,
      spin: 0,
      flip: Math.random() * 6,
      flipV: 0,
      vx: 0,
      vy: 0,
      gravity: 0,
      drag: 0,
    });

    return {
      point: (el, fx = 0.5, fy = 0.5) => {
        const host = canvas.current?.getBoundingClientRect();
        const r = el?.getBoundingClientRect();
        if (!host || !r) return { x: (host?.width ?? 0) / 2, y: (host?.height ?? 0) / 2 };
        return { x: r.left - host.left + r.width * fx, y: r.top - host.top + r.height * fy };
      },
      burst: ({
        at,
        count,
        sprite = 'spark',
        colors = ['#ffffff'],
        speed = [240, 620],
        angle = [0, 360],
        gravity = 420,
        drag = 2.6,
        size = [2, 3.4],
        life = [0.5, 0.95],
      }) => {
        add(
          Array.from({ length: count }, (_, i) => {
            const a = ((angle[0] + ((i + Math.random()) / count) * (angle[1] - angle[0])) * Math.PI) / 180;
            const v = rand(speed);
            const p = piece(sprite, colors[i % colors.length]!, rand(size), rand(life), at.x, at.y);
            p.vx = Math.cos(a) * v;
            p.vy = Math.sin(a) * v;
            p.gravity = gravity;
            p.drag = drag;
            p.rot = sprite === 'spark' ? 0 : (Math.random() - 0.5) * 1.2;
            p.spin = (Math.random() - 0.5) * 7;
            p.flipV = 5 + Math.random() * 7;
            return p;
          }),
        );
      },
      gather: ({ at, radius, count, duration, colors }) => {
        add(
          Array.from({ length: count }, (_, i) => {
            const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
            const r = radius * (0.75 + Math.random() * 0.5);
            const x = at.x + Math.cos(a) * r;
            const y = at.y + Math.sin(a) * r;
            const life = duration * (0.55 + Math.random() * 0.45);
            const p = piece('spark', colors[i % colors.length]!, 1.6 + Math.random() * 1.2, life, x, y);
            p.age = -(duration - life);
            p.path = {
              x0: x,
              y0: y,
              cx: at.x + Math.cos(a + 0.5) * r * 0.55,
              cy: at.y + Math.sin(a + 0.5) * r * 0.55,
              x1: at.x,
              y1: at.y,
              shrink: 0.4,
              inward: true,
            };
            return p;
          }),
        );
      },
      stream: ({ from, to, count, sprite, size, duration, stagger, arc = 60, spread = 30, colors = ['#ffffff'], target, holdToken, onArrive }) => {
        // Every coin stream ends in a coin balance, so the deposit sound rides on the landings.
        const coins = sprite === 'coin';
        let deposit: ReturnType<typeof startCoinDepositSound> | null = null;
        const tracked = count > 0 && (target != null || onArrive != null || coins);
        const id = tracked ? nextCoinFlightId() : 0;
        let landed = 0;
        if (tracked && target) sendCoinFlight(target, { type: 'start', id, total: count, token: holdToken });
        else if (target) sendCoinFlight(target, { type: 'release', token: holdToken ?? -1 });
        const land = tracked
          ? (cancelled?: boolean) => {
              landed += 1;
              if (cancelled) {
                deposit?.cancel();
                deposit = null;
              } else if (coins) {
                if (landed === 1) deposit = startCoinDepositSound();
                if (landed >= count) deposit?.land();
              }
              if (landed >= count) {
                if (target) sendCoinFlight(target, { type: 'end', id });
                onArrive?.(count, count);
              } else {
                if (target) sendCoinFlight(target, { type: 'progress', id, landed });
                onArrive?.(landed, count);
              }
            }
          : undefined;
        add(
          Array.from({ length: count }, (_, i) => {
            const x = from.x + (Math.random() - 0.5) * spread * 2;
            const y = from.y + (Math.random() - 0.5) * spread;
            const side = i % 2 === 0 ? 1 : -1;
            const p = piece(sprite, colors[i % colors.length]!, size * (0.88 + Math.random() * 0.24), duration, x, y);
            p.age = -i * stagger;
            p.rot = (Math.random() - 0.5) * 0.7;
            p.spin = (Math.random() - 0.5) * 2.4;
            p.flipV = 7 + Math.random() * 4;
            p.path = {
              x0: x,
              y0: y,
              cx: (x + to.x) / 2 + side * arc * (0.5 + Math.random() * 0.6),
              cy: (y + to.y) / 2,
              x1: to.x,
              y1: to.y,
              shrink: 0.5,
              inward: false,
            };
            if (land) p.land = land;
            return p;
          }),
        );
      },
      clear: () => {
        const remaining = pieces.current;
        pieces.current = [];
        remaining.forEach((p) => p.land?.(true));
      },
    };
  }, []);

  return <canvas ref={canvas} className={`stg-fx ${className}`.trim()} aria-hidden />;
});
