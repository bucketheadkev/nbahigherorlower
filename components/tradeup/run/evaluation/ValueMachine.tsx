'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import {
  BRINK_MS,
  countTicks,
  FINAL_COUNT_MS,
  lowWheelTurn,
  millionsLeft,
  ROLLOVER_MS,
  ROLLOVER_STAGGER_MS,
  STEP_COUNT_MS,
} from '@/lib/tradeup/evalCurve';
import { hapticSelection } from '@/lib/tradeup/haptics';

/*
 * The team total as nine real number wheels behind glass. There is no tenth wheel, and no room for one,
 * until the total actually rolls over $999,999,999: then the machine opens and the 1 slams in.
 * Everything in the window is one small canvas; sizes are in the screen's --u units.
 */
const WIN_W = 528;
const WIN_H = 108;
const WHEEL_W = 42;
const FACE_H = 78;
const PLATE_H = 98;
const GAP = 1.8;
const COMMA_W = 13;
const DOLLAR_W = 37;
/** Angle one face covers. Tighter than a true ten-sided wheel, so the curve reads at this size. */
const FACE_ANGLE = (41 * Math.PI) / 180;
const RADIUS = FACE_H / 2 / Math.tan(FACE_ANGLE / 2);
const STRIPS = 9;
const WHEELS = 9;
const LOW = 6;
const FONT = '"1BR Total", Impact, "Avenir Next Condensed", sans-serif';
const BRINK_VALUE = 999_999_999;

export type PlateTone = 'win' | 'short';

export interface ValueMachineHandle {
  /** Add a player: the wheels run from the shown total to `to`. */
  count: (to: number, final: boolean, onDone?: () => void) => void;
  /** Held at $999,999,999. */
  brink: (onDone: () => void) => void;
  /** Every wheel rolls over from the right and the 1 slams in; `onSlam` is the frame it hits. `as` is the 1's color. */
  rollover: (to: number, onSlam: () => void, as?: PlateTone) => void;
  /** The locked wheels come forward as solid plates, left to right. */
  plates: (tone: PlateTone) => void;
  /** Straight to a finished total. */
  snap: (value: number, tone: PlateTone | null) => void;
  stop: () => void;
}

interface Wheel {
  pos: number;
  speed: number;
  /** 0 = wheel, 1 = plate fully forward. */
  plate: number;
}

type Track = (now: number) => boolean;

const mod10 = (n: number) => ((n % 10) + 10) % 10;
const digitAt = (value: number, k: number) => Math.floor(value / 10 ** k) % 10;
const backOut = (t: number, s = 1.9) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2;

/** Left edge of the dollar sign, each wheel (hundred millions first) and the 1, for nine or ten digits. */
function layout(open: number) {
  const nine = DOLLAR_W + 9 * WHEEL_W + 8 * GAP + 2 * COMMA_W;
  const extra = WHEEL_W + GAP + COMMA_W;
  const left9 = (WIN_W - nine) / 2;
  const left = left9 - (extra / 2) * open;
  const one = left + DOLLAR_W;
  let x = left9 + DOLLAR_W + (extra / 2) * open;
  const wheels: number[] = [];
  const commas: number[] = [];
  for (let i = 0; i < WHEELS; i += 1) {
    if (i === 3 || i === 6) {
      commas.push(x - GAP);
      x += COMMA_W;
    }
    wheels.push(x);
    x += WHEEL_W + GAP;
  }
  return { dollar: left, one, oneComma: one + WHEEL_W, wheels, commas };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const TONES = {
  wheel: { stops: ['#2e58e6', '#1737b4', '#0c2079'], edge: 'rgba(255,255,255,0.5)', drop: 'rgba(0,6,40,0.6)', size: 66 },
  win: { stops: ['#25d487', '#0a9a5b', '#03522f'], edge: 'rgba(236,255,245,0.95)', drop: 'rgba(0,40,22,0.8)', size: 79 },
  short: { stops: ['#d8332f', '#9c0f1a', '#55040c'], edge: 'rgba(255,214,208,0.8)', drop: 'rgba(40,0,4,0.75)', size: 79 },
} as const;

/** One enamel block with its number, drawn once per size. */
function makeTile(tone: keyof typeof TONES, digit: number | null, scale: number): HTMLCanvasElement {
  const t = TONES[tone];
  const h = tone === 'wheel' ? FACE_H : PLATE_H;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(WHEEL_W * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const g = c.getContext('2d')!;
  g.scale(c.width / WHEEL_W, c.height / h);
  const r = tone === 'wheel' ? 3 : 6;
  roundRect(g, 0, 0, WHEEL_W, h, r);
  g.clip();
  const body = g.createLinearGradient(0, 0, 0, h);
  body.addColorStop(0, t.stops[0]);
  body.addColorStop(0.48, t.stops[1]);
  body.addColorStop(1, t.stops[2]);
  g.fillStyle = body;
  g.fillRect(0, 0, WHEEL_W, h);
  if (digit != null) {
    g.save();
    g.translate(WHEEL_W / 2, h / 2);
    g.transform(1, 0, -0.07, 1, 0, 0);
    g.font = `400 ${t.size}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const m = g.measureText('0');
    const wide = Math.max(m.width, 1);
    g.scale(Math.min(1.08, (WHEEL_W - 9) / wide), 1);
    const base = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    g.fillStyle = t.drop;
    g.fillText(String(digit), 0, base + 2.6);
    g.fillStyle = '#ffffff';
    g.fillText(String(digit), 0, base);
    g.restore();
  }
  // Glass on the enamel: a lit upper half with a hard edge, a bright lip, a dark foot.
  const gloss = g.createLinearGradient(0, 0, 0, h);
  gloss.addColorStop(0, 'rgba(255,255,255,0.3)');
  gloss.addColorStop(0.44, 'rgba(255,255,255,0.05)');
  gloss.addColorStop(0.45, 'rgba(0,0,20,0)');
  gloss.addColorStop(1, 'rgba(0,0,20,0.3)');
  g.fillStyle = gloss;
  g.fillRect(0, 0, WHEEL_W, h);
  g.fillStyle = t.edge;
  g.fillRect(0, 0, WHEEL_W, 1.7);
  g.fillStyle = 'rgba(255,255,255,0.18)';
  g.fillRect(0, 0, 1.1, h);
  g.fillStyle = 'rgba(0,0,18,0.42)';
  g.fillRect(0, h - 3, WHEEL_W, 3);
  g.fillRect(WHEEL_W - 1.1, 0, 1.1, h);
  return c;
}

export const ValueMachine = forwardRef<ValueMachineHandle, { onProgress?: (value: number) => void }>(function ValueMachine(
  { onProgress },
  ref,
) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const one = useRef<HTMLCanvasElement | null>(null);
  const progress = useRef(onProgress);
  progress.current = onProgress;
  const api = useRef<ValueMachineHandle | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      count: (...a) => api.current?.count(...a),
      brink: (...a) => api.current?.brink(...a),
      rollover: (...a) => api.current?.rollover(...a),
      plates: (...a) => api.current?.plates(...a),
      snap: (...a) => api.current?.snap(...a),
      stop: () => api.current?.stop(),
    }),
    [],
  );

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext('2d');
    if (!el || !g) return undefined;

    let scale = 1;
    let tiles = new Map<string, HTMLCanvasElement>();
    let shade: HTMLCanvasElement | null = null;
    const wheels: Wheel[] = Array.from({ length: WHEELS }, () => ({ pos: 0, speed: 0, plate: 0 }));
    let oneOn = false;
    let onePlate = 0;
    let open = 0;
    let tone: PlateTone = 'win';
    /** 0 while counting: the blue wheels sit on the dark window. 1 once the total is final: the whole window is the tone. */
    let flood = 0;
    let value = 0;
    const tracks = new Set<Track>();
    const timers = new Set<number>();
    let raf = 0;

    const tile = (t: keyof typeof TONES, digit: number | null) => {
      const key = `${t}${digit ?? '_'}`;
      let c = tiles.get(key);
      if (!c) {
        c = makeTile(t, digit, scale);
        tiles.set(key, c);
      }
      return c;
    };

    /** Light on the cylinders: one soft band across the front, night above and below. */
    const buildShade = () => {
      const c = document.createElement('canvas');
      c.width = 4;
      c.height = Math.max(1, Math.round(WIN_H * scale));
      const s = c.getContext('2d')!;
      const l = s.createLinearGradient(0, 0, 0, c.height);
      l.addColorStop(0, 'rgba(1,3,18,0.97)');
      l.addColorStop(0.15, 'rgba(1,3,18,0.6)');
      l.addColorStop(0.32, 'rgba(1,3,18,0.04)');
      l.addColorStop(0.4, 'rgba(255,255,255,0.13)');
      l.addColorStop(0.52, 'rgba(255,255,255,0)');
      l.addColorStop(0.68, 'rgba(1,3,18,0.06)');
      l.addColorStop(0.85, 'rgba(1,3,18,0.64)');
      l.addColorStop(1, 'rgba(1,3,18,0.98)');
      s.fillStyle = l;
      s.fillRect(0, 0, 4, c.height);
      return c;
    };

    /** One pass of a wheel: each visible face wrapped onto the cylinder in thin strips. */
    const drawWheel = (x: number, pos: number, alpha: number) => {
      const near = Math.round(pos);
      g.globalAlpha = alpha;
      for (let j = near - 1; j <= near + 1; j += 1) {
        const mid = (pos - j) * FACE_ANGLE;
        // A wheel that has not been reached shows no number at all, not even the 1 waiting above it.
        const img = tile('wheel', j <= 0 || pos === 0 ? null : mod10(j));
        const sh = img.height / STRIPS;
        for (let s = 0; s < STRIPS; s += 1) {
          const a0 = mid + (s / STRIPS - 0.5) * FACE_ANGLE;
          const a1 = a0 + FACE_ANGLE / STRIPS;
          if (a1 < -1.45 || a0 > 1.45) continue;
          const y0 = WIN_H / 2 + RADIUS * Math.sin(Math.max(-1.5, a0));
          const y1 = WIN_H / 2 + RADIUS * Math.sin(Math.min(1.5, a1));
          if (y1 < 0 || y0 > WIN_H) continue;
          g.drawImage(img, 0, s * sh, img.width, sh, x, y0, WHEEL_W, y1 - y0 + 0.45);
        }
      }
      g.globalAlpha = 1;
    };

    const drawPlate = (x: number, digit: number, t: number) => {
      const k = Math.max(0, backOut(Math.min(1, t)));
      const w = WHEEL_W * (0.92 + 0.08 * k);
      const h = PLATE_H * (0.42 + 0.58 * k);
      g.globalAlpha = Math.min(1, t * 5);
      g.drawImage(tile(tone, digit), x + (WHEEL_W - w) / 2, (WIN_H - h) / 2, w, h);
      // The light it catches coming forward.
      if (t < 1) {
        g.globalAlpha = 0.75 * (1 - t);
        g.fillStyle = '#ffffff';
        roundRect(g, x + (WHEEL_W - w) / 2, (WIN_H - h) / 2, w, h, 6);
        g.fill();
      }
      g.globalAlpha = 1;
    };

    const glyph = (text: string, x: number, size: number, base: number, lit: number) => {
      g.save();
      g.translate(x, base);
      g.transform(1, 0, -0.07, 1, 0, 0);
      g.font = `400 ${size}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.fillStyle = 'rgba(0,4,30,0.8)';
      g.fillText(text, 0, 2.4);
      g.fillStyle = '#ffffff';
      g.fillText(text, 0, 0);
      g.restore();
    };

    const draw = () => {
      const px = el.width / WIN_W;
      g.setTransform(px, 0, 0, px, 0, 0);
      g.clearRect(0, 0, WIN_W, WIN_H);
      if (flood > 0) {
        const t = TONES[tone];
        const body = g.createLinearGradient(0, 0, 0, WIN_H);
        body.addColorStop(0, t.stops[0]);
        body.addColorStop(0.48, t.stops[1]);
        body.addColorStop(1, t.stops[2]);
        g.globalAlpha = flood;
        g.fillStyle = body;
        g.fillRect(0, 0, WIN_W, WIN_H);
        g.globalAlpha = 1;
      }
      const at = layout(open);
      wheels.forEach((w, i) => {
        const x = at.wheels[i]!;
        if (w.plate < 1) {
          const v = Math.min(1.1, w.speed);
          if (v > 0.12) {
            drawWheel(x, w.pos - v * 0.36, 1);
            drawWheel(x, w.pos, 0.5);
            drawWheel(x, w.pos + v * 0.36, 0.34);
            g.globalAlpha = Math.min(0.2, v * 0.2);
            g.fillStyle = '#b9ccff';
            g.fillRect(x + WHEEL_W * 0.28, 0, WHEEL_W * 0.2, WIN_H);
            g.globalAlpha = 1;
          } else drawWheel(x, w.pos, 1);
          if (shade) g.drawImage(shade, x - 0.5, 0, WHEEL_W + 1, WIN_H);
        }
        if (w.plate > 0) drawPlate(x, mod10(Math.round(w.pos)), w.plate);
      });
      const lit = wheels[8]!.plate;
      const foot = WIN_H / 2 + 31;
      at.commas.forEach((x) => glyph(',', x + COMMA_W / 2 + 0.5, 62, foot, lit));
      if (oneOn) {
        drawPlate(at.one, 1, onePlate);
        glyph(',', at.oneComma + COMMA_W / 2 + 0.5, 62, foot, 1);
      }
      glyph('$', at.dollar + DOLLAR_W / 2 - 1, 72, foot, lit);
    };

    let last = 0;
    const frame = (now: number) => {
      const before = wheels.map((w) => w.pos);
      for (const t of [...tracks]) if (!t(now)) tracks.delete(t);
      const dt = Math.max(1, now - last) / 16.67;
      last = now;
      wheels.forEach((w, i) => {
        w.speed = Math.abs(w.pos - before[i]!) / Math.min(3, dt);
      });
      draw();
      raf = tracks.size > 0 || wheels.some((w) => w.speed > 0) ? requestAnimationFrame(frame) : 0;
    };
    const run = (t: Track) => {
      tracks.add(t);
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    const timed = (ms: number, step: (u: number) => void, done?: () => void): Track => {
      const start = performance.now();
      return (now) => {
        const u = Math.min(1, Math.max(0, (now - start) / ms));
        step(u);
        if (u < 1) return true;
        done?.();
        return false;
      };
    };
    const after = (ms: number, fn: () => void) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    };
    const halt = () => {
      tracks.clear();
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
    /** Rocks a stopped wheel past its notch and back. */
    const settle = (i: number, amount = 0.09) => {
      const home = wheels[i]!.pos;
      run(
        timed(150, (u) => {
          wheels[i]!.pos = home + amount * Math.sin(Math.PI * Math.min(1, u * 1.15)) * (1 - u);
        }, () => {
          wheels[i]!.pos = home;
        }),
      );
    };

    const place = (v: number) => {
      if (v <= 0) {
        wheels.forEach((w) => {
          w.pos = 0;
        });
        return;
      }
      const m = Math.floor(v / 1_000_000);
      wheels[0]!.pos = Math.floor(m / 100);
      wheels[1]!.pos = Math.floor(m / 10);
      wheels[2]!.pos = m;
      for (let i = 3; i < WHEELS; i += 1) wheels[i]!.pos = 10 + digitAt(v, 8 - i);
    };

    api.current = {
      count: (to, final, onDone) => {
        const from = value;
        value = to;
        const target = Math.min(to, BRINK_VALUE);
        const ms = final ? FINAL_COUNT_MS : STEP_COUNT_MS;
        const endM = Math.floor(target / 1_000_000);
        const delta = endM - Math.floor(from / 1_000_000);
        const low = wheels.slice(3).map((w, i) => {
          const start = Math.round(w.pos);
          const need = mod10(digitAt(target, LOW - 1 - i) - start);
          return { start, dist: need + 10 * (final ? 8 : 2) };
        });
        const locked = new Set<number>();
        if (final) {
          // The last clicks, where they can be told apart, are felt too.
          countTicks(true, 0.045, Math.max(1, delta)).forEach((at) => {
            if (at > 0.3) after(at * ms, () => void hapticSelection());
          });
        }
        run(
          timed(
            ms,
            (u) => {
              const m = endM - millionsLeft(u, delta, final);
              // Each wheel is carried by the last tenth of the one to its right, as on a real counter.
              const tens = Math.floor(m / 10) + Math.max(0, (m % 10) - 9);
              const tensCarry = Math.max(0, tens % 10 - 9);
              wheels[2]!.pos = m;
              wheels[1]!.pos = tens;
              wheels[0]!.pos = Math.floor(tens / 10) + tensCarry;
              low.forEach((w, i) => {
                if (locked.has(i)) return;
                const k = lowWheelTurn(u, i);
                wheels[3 + i]!.pos = w.start + w.dist * k;
                if (k >= 1) {
                  locked.add(i);
                  settle(3 + i, 0.07);
                }
              });
              progress.current?.(Math.min(target, m * 1_000_000));
            },
            () => {
              wheels[0]!.pos = Math.floor(endM / 100);
              wheels[1]!.pos = Math.floor(endM / 10);
              wheels[2]!.pos = endM;
              progress.current?.(target);
              onDone?.();
            },
          ),
        );
      },

      brink: (onDone) => after(BRINK_MS, onDone),

      rollover: (to, onSlam, as = 'win') => {
        halt();
        value = to;
        place(BRINK_VALUE);
        const roll = ROLLOVER_MS - (WHEELS - 1) * ROLLOVER_STAGGER_MS;
        for (let i = WHEELS - 1; i >= 0; i -= 1) {
          const from = wheels[i]!.pos;
          const dist = 1 + digitAt(to, 8 - i);
          const wait = (WHEELS - 1 - i) * ROLLOVER_STAGGER_MS;
          after(wait, () => {
            void hapticSelection();
            run(
              timed(roll, (u) => {
                wheels[i]!.pos = from + dist * (1 - (1 - u) ** 2.2);
              }, () => settle(i, 0.12)),
            );
          });
        }
        // The machine cracks open for the tenth digit only now.
        after(ROLLOVER_MS - 230, () => {
          run(timed(190, (u) => {
            open = backOut(u, 1.4);
          }, () => {
            open = 1;
          }));
        });
        const slab = one.current;
        let flight: Animation | undefined;
        let landed = false;
        const land = () => {
          if (landed) return;
          landed = true;
          open = 1;
          oneOn = true;
          onePlate = 1;
          draw();
          // The slab stays until the window has painted the same tile under it.
          after(80, () => flight?.cancel());
          progress.current?.(to);
          onSlam();
        };
        if (slab) {
          tone = as;
          const big = makeTile(as, 1, scale * 3);
          slab.width = big.width;
          slab.height = big.height;
          slab.getContext('2d')?.drawImage(big, 0, 0);
          slab.style.left = `${(layout(1).one / WIN_W) * 100}%`;
          flight = slab.animate(
            [
              { opacity: 0, transform: 'translate3d(60%, 90%, 0) rotate(-9deg) scale(13)' },
              { opacity: 0.85, offset: 0.4 },
              { opacity: 1, transform: 'translate3d(0, 0, 0) rotate(0deg) scale(1)' },
            ],
            { duration: 250, delay: ROLLOVER_MS - 250, easing: 'cubic-bezier(0.55, 0, 0.95, 0.5)', fill: 'both' },
          );
          flight.onfinish = land;
        }
        after(ROLLOVER_MS + (slab ? 60 : 0), land);
      },

      plates: (next) => {
        tone = next;
        run(timed(240, (u) => {
          flood = u;
        }, () => {
          flood = 1;
        }));
        wheels.forEach((w, i) => {
          after((i + (next === 'win' ? 1 : 0)) * 26, () => {
            run(timed(230, (u) => {
              w.plate = u;
            }));
          });
        });
      },

      snap: (v, next) => {
        halt();
        value = v;
        place(v);
        if (v > BRINK_VALUE) {
          open = 1;
          oneOn = true;
          onePlate = 1;
          wheels.forEach((w, i) => {
            w.pos = 10 + digitAt(v, 8 - i);
          });
        }
        flood = next ? 1 : 0;
        if (next) {
          tone = next;
          wheels.forEach((w) => {
            w.plate = 1;
          });
        }
        progress.current?.(v);
        wheels.forEach((w) => {
          w.speed = 0;
        });
        draw();
      },

      stop: halt,
    };

    const fit = () => {
      const w = el.clientWidth;
      if (!w) return;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      el.width = Math.round(w * dpr);
      el.height = Math.round(((w * WIN_H) / WIN_W) * dpr);
      scale = el.width / WIN_W;
      tiles = new Map();
      shade = buildShade();
      draw();
    };
    fit();
    let alive = true;
    void document.fonts?.load(`400 80px "1BR Total"`, '$0123456789,').then(() => {
      if (alive) fit();
    });
    window.addEventListener('resize', fit);
    return () => {
      alive = false;
      window.removeEventListener('resize', fit);
      halt();
      cancelAnimationFrame(raf);
      raf = 0;
      api.current = null;
    };
  }, []);

  return (
    <>
      <span className="ec-machine__window" aria-hidden>
        <canvas ref={canvas} />
      </span>
      <span className="ec-machine__glass" aria-hidden />
      <span className="ec-machine__slab" aria-hidden>
        <canvas ref={one} />
      </span>
    </>
  );
});
