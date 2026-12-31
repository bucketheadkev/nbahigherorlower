'use client';

import { useEffect, useRef } from 'react';
import { WIN_BEATS_MS } from '@/lib/tradeup/evalCurve';

/*
 * What the building does when the 1 lands. Hot metal off the machine at the slam, camera flashes across
 * the crowd, then foil from the floor on the last hit. One canvas, behind the cards, so nothing ever
 * crosses a name or a value.
 */
const FOIL_AT = WIN_BEATS_MS[3];
const END_MS = 6800;

type Rgb = readonly [number, number, number];
/** Trophy gold, silver and money green: [in shadow, lit]. */
const FOIL: ReadonlyArray<readonly [Rgb, Rgb]> = [
  [[104, 66, 10], [255, 214, 112]],
  [[104, 66, 10], [255, 226, 150]],
  [[70, 80, 104], [246, 250, 255]],
  [[2, 72, 42], [62, 236, 156]],
];

interface Foil {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  /** Turn about its own long axis, and the slower roll of the piece as a whole. */
  a: number;
  va: number;
  b: number;
  vb: number;
  r: number;
  vr: number;
  sway: number;
  at: number;
  tone: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  w: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A soft round glow for the camera flashes. */
function glowSprite(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.12, 'rgba(240,246,255,0.95)');
  r.addColorStop(0.34, 'rgba(170,200,255,0.3)');
  r.addColorStop(1, 'rgba(120,160,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, size, size);
  return c;
}

export function BillionFx({ machine, onDone }: { machine: () => DOMRect | null; onDone: () => void }) {
  const back = useRef<HTMLCanvasElement | null>(null);
  const live = useRef({ machine, onDone });
  live.current = { machine, onDone };

  useEffect(() => {
    const cb = back.current;
    const g = cb?.getContext('2d');
    if (!cb || !g) return undefined;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cb.width = Math.round(W * dpr);
    cb.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const u = Math.min(W / 390, 1.7);
    const box = live.current.machine() ?? new DOMRect(W * 0.03, H * 0.14, W * 0.94, 110);
    const glow = glowSprite(64);

    const sparks: Spark[] = Array.from({ length: 120 }, (_, i) => {
      // Off the rim of the machine, away from its centre.
      const t = (i / 120) * Math.PI * 2 + rand(-0.05, 0.05);
      const x = box.left + box.width * (0.5 + 0.5 * Math.max(-1, Math.min(1, Math.cos(t) * 1.25)));
      const y = box.top + box.height * (0.5 + 0.5 * Math.max(-1, Math.min(1, Math.sin(t) * 1.25)));
      const v = rand(180, 860) * u;
      return { x, y, vx: Math.cos(t) * v * 0.8, vy: Math.sin(t) * v - rand(40, 240) * u, age: 0, life: rand(0.35, 1.05), w: rand(1, 2.3) };
    });

    const foils: Foil[] = [];
    const piece = (x: number, y: number, vx: number, vy: number, at: number): Foil => {
      const s = rand(0.75, 1.35) * u;
      return {
        x, y, vx, vy, at,
        w: 5.2 * s, h: rand(9, 13) * s,
        a: rand(0, 6.3), va: rand(5, 11) * (Math.random() < 0.5 ? -1 : 1),
        b: rand(0, 6.3), vb: rand(1.4, 3.4),
        r: rand(0, 6.3), vr: rand(-2, 2),
        sway: rand(0.5, 1.5), tone: Math.floor(Math.random() * FOIL.length),
      };
    };
    for (let i = 0; i < 150; i += 1) {
      const left = i % 2 === 0;
      const angle = (rand(58, 84) * Math.PI) / 180;
      const v = rand(700, 1520) * Math.min(1.5, H / 800);
      foils.push(piece(left ? -8 : W + 8, H * rand(0.8, 0.98), Math.cos(angle) * v * (left ? 1 : -1), -Math.sin(angle) * v, FOIL_AT + rand(0, 130)));
    }
    for (let i = 0; i < 64; i += 1) foils.push(piece(rand(0, W), -24, rand(-26, 26), rand(20, 90), FOIL_AT + rand(260, 2300)));

    const drawFoil = (c: CanvasRenderingContext2D, p: Foil, fade: number) => {
      const face = Math.cos(p.a);
      const tilt = Math.cos(p.b);
      // Light from the rig above: the piece flares for an instant as it turns through it.
      const lit = Math.abs(face * 0.75 + tilt * 0.35);
      const flare = Math.max(0, lit - 0.86) / 0.24;
      const [dark, bright] = FOIL[p.tone]!;
      const k = 0.18 + 0.82 * Math.min(1, lit);
      const ch = (i: 0 | 1 | 2) => Math.round((dark[i] + (bright[i] - dark[i]) * k) * (1 - flare) + 255 * flare);
      c.save();
      c.globalAlpha = fade;
      c.translate(p.x, p.y);
      c.rotate(p.r);
      c.transform(1, Math.sin(p.b) * 0.3, 0, 1, 0, 0);
      c.scale(Math.max(0.08, Math.abs(face)), 0.55 + 0.45 * Math.abs(tilt));
      c.fillStyle = `rgb(${ch(0)},${ch(1)},${ch(2)})`;
      c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      c.restore();
    };

    let raf = 0;
    let last = performance.now();
    const start = last;
    const flashes: Array<{ x: number; y: number; at: number; s: number }> = [];
    let nextFlash = 40;
    const tick = (now: number) => {
      const dt = Math.min(0.034, Math.max(0.001, (now - last) / 1000));
      last = now;
      const t = now - start;
      g.clearRect(0, 0, W, H);

      // Flashes in the stands, thickest right after the slam and again on the last hit.
      const since = t > FOIL_AT ? t - FOIL_AT : t;
      const every = 16 + since * 0.035;
      while (nextFlash < t && t < 4600) {
        const upper = Math.random() < 0.28;
        flashes.push({ x: rand(0, W), y: H * (upper ? rand(0.6, 0.65) : rand(0.69, 0.84)), at: nextFlash, s: rand(12, 34) * u });
        nextFlash += every * rand(0.4, 1.7);
      }
      g.globalCompositeOperation = 'lighter';
      for (let i = flashes.length - 1; i >= 0; i -= 1) {
        const p = flashes[i]!;
        const k = (t - p.at) / 130;
        if (k >= 1) {
          flashes.splice(i, 1);
          continue;
        }
        g.globalAlpha = k < 0.18 ? 1 : (1 - k) ** 1.6;
        g.drawImage(glow, p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
      }

      g.lineCap = 'round';
      for (const p of sparks) {
        p.age += dt;
        if (p.age >= p.life) continue;
        const damp = Math.exp(-1.9 * dt);
        p.vx *= damp;
        p.vy = p.vy * damp + 900 * u * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const k = p.age / p.life;
        g.globalAlpha = 1 - k * k;
        g.strokeStyle = k < 0.22 ? '#fffdf2' : k < 0.55 ? '#ffd27a' : '#ff8b4a';
        g.lineWidth = p.w * (1 - k * 0.6);
        g.beginPath();
        g.moveTo(p.x, p.y);
        g.lineTo(p.x - p.vx * 0.028, p.y - p.vy * 0.028);
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;

      const fade = t > END_MS - 900 ? Math.max(0, (END_MS - t) / 900) : 1;
      for (const p of foils) {
        if (t < p.at || p.y > H + 60) continue;
        // Thin foil: it leaves fast, stalls, then flutters down at walking pace.
        const drag = Math.exp(-2.1 * dt);
        p.vx = p.vx * drag + Math.sin(p.b * p.sway) * 95 * u * dt;
        p.vy = p.vy * drag + 300 * u * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.a += p.va * dt;
        p.b += p.vb * dt;
        p.r += p.vr * dt;
        drawFoil(g, p, fade);
      }

      if (t < END_MS) raf = requestAnimationFrame(tick);
      else live.current.onDone();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // One celebration per mount.
  }, []);

  return <canvas ref={back} className="ec-fx" aria-hidden />;
}
