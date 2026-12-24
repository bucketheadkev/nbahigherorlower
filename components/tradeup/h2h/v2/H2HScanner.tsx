'use client';

import { useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';

gsap.registerPlugin(useGSAP);

/** Seconds from "found" until the scanner has its target and starts handing over to the face-off. */
export const LOCK_S = 0.36;

const TILT = 45;
/** One turn of the sweep. The status line's light runs on the same clock. */
const TURN_S = 2.6;
const START_ANGLE = -36;

/** Where rivals can show up: bearing (degrees clockwise from the far side), distance (0–1), height (px). */
const CONTACTS = [
  { a: 24, r: 0.6, h: 34 },
  { a: 71, r: 0.8, h: 26 },
  { a: 109, r: 0.5, h: 42 },
  { a: 148, r: 0.74, h: 30 },
  { a: 201, r: 0.56, h: 38 },
  { a: 239, r: 0.82, h: 25 },
  { a: 288, r: 0.52, h: 40 },
  { a: 332, r: 0.77, h: 29 },
] as const;

const rad = (deg: number) => (deg * Math.PI) / 180;
const at = (deg: number, r: number) => [200 + Math.sin(rad(deg)) * r, 200 - Math.cos(rad(deg)) * r].map((n) => n.toFixed(2)).join(' ');

/** Radial marks as one path, so the whole scale is a single stroke. */
function marks(step: number, from: number, to: number, skip = 0): string {
  let d = '';
  for (let a = 0; a < 360; a += step) if (!skip || a % skip) d += `M${at(a, from)}L${at(a, to)}`;
  return d;
}

const arc = (from: number, to: number, r: number) => `M${at(from, r)}A${r} ${r} 0 0 1 ${at(to, r)}`;

const FINE = marks(2, 186, 190, 10);
const MEDIUM = marks(10, 183, 190, 30);
const MAJOR = marks(30, 179, 190);
const INNER = marks(6, 100, 103);
const BEZEL = [arc(-26, 26, 170), arc(94, 146, 170), arc(214, 266, 170)].join('');
const BEZEL_ENDS = [-26, 26, 94, 146, 214, 266].map((a) => `M${at(a, 166)}L${at(a, 174)}`).join('');

const BRACKETS = 'M3 14V3h11M34 3h11v11M45 34v11H34M14 45H3V34';

/** The sweep's trail, painted once per pixel with a little noise so the fade never bands. */
function paintSweep(canvas: HTMLCanvasElement | null) {
  const g = canvas?.getContext('2d');
  if (!canvas || !g) return;
  const n = canvas.width;
  const half = n / 2;
  const img = g.createImageData(n, n);
  const trail = rad(150);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.hypot(dx, dy);
      if (r > 0.95 || r < 0.08) continue;
      let behind = -Math.atan2(dx, -dy);
      if (behind < 0) behind += Math.PI * 2;
      if (behind > trail) continue;
      const t = 1 - behind / trail;
      const edge = Math.min(1, (0.95 - r) / 0.012, (r - 0.08) / 0.14);
      const alpha = (t ** 1.8 * 0.5 + t ** 16 * 0.2) * edge * (0.62 + 0.38 * r);
      const hot = t ** 12;
      const i = (y * n + x) * 4;
      img.data[i] = 26 + 140 * hot;
      img.data[i + 1] = 112 + 96 * hot;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.max(0, alpha * 255 + (Math.random() - 0.5) * 2.4);
    }
  }
  g.putImageData(img, 0, 0);
}

/**
 * Finding an opponent: an instrument lying on the arena floor. The sweep lights rivals as it
 * crosses them, the brackets look a few over, and `locked` makes them commit to one.
 * Every moving part is its own layer and only ever changes transform or opacity.
 */
export function H2HScanner({ locked, stalled }: { locked: boolean; stalled: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const trail = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ sweep: gsap.core.Tween; ambient: gsap.core.Animation[] } | null>(null);
  const reduce = getPrefersReducedMotion();

  const { contextSafe } = useGSAP(
    () => {
      paintSweep(trail.current);
      const q = gsap.utils.selector(root);
      const [rig] = q('.vx-scan__rig');
      const [sweep] = q('.vx-scan__sweep');
      const [reticle] = q('.vx-scan__reticle');
      const half = (rig as HTMLElement).offsetWidth / 2;
      gsap.set(rig!, { rotationX: TILT });
      gsap.set(sweep!, { rotation: START_ANGLE, z: 1 });
      gsap.set(q('.vx-scan__base'), { z: -14 });
      gsap.set(q('.vx-scan__pulse'), { z: 2.5 });
      gsap.set(q('.vx-scan__beam'), { rotationX: -90, z: 8 });
      gsap.set(q('.vx-scan__head'), { rotationX: -TILT, z: (i) => CONTACTS[i]!.h });
      gsap.set(q('.vx-scan__stem'), { rotationX: -90 });
      gsap.set(reticle!, { xPercent: -50, yPercent: -50, rotationX: -TILT, z: 30, opacity: 0 });

      if (reduce) {
        gsap.set(sweep!, { rotation: 58 });
        gsap.set(q('.vx-scan__hit:nth-of-type(-n + 3) .vx-scan__head'), { opacity: 0.9 });
        return;
      }

      // The instrument rises off the floor, one level after another.
      gsap.from(root.current, { opacity: 0, duration: 0.45, ease: 'power1.out' });
      gsap.from(rig!, { rotationX: 74, scale: 0.84, duration: 1.1, ease: 'expo.out' });
      gsap.fromTo(q('.vx-scan__bezel'), { z: 0 }, { z: 15, duration: 1.2, ease: 'expo.out' });
      gsap.fromTo(q('.vx-scan__inner'), { z: 0 }, { z: 28, duration: 1.2, delay: 0.08, ease: 'expo.out' });
      gsap.fromTo(q('.vx-scan__core i'), { z: 0 }, { z: (i) => 10 + i * 14, duration: 1.2, delay: 0.14, ease: 'expo.out' });

      const light = (i: number) => {
        const hit = q('.vx-scan__hit')[i]!;
        const part = gsap.utils.selector(hit);
        gsap.fromTo(part('.vx-scan__stem'), { scaleY: 0, opacity: 0.9 }, { scaleY: 1, duration: 0.3, ease: 'power3.out', overwrite: true });
        gsap.fromTo(part('.vx-scan__head'), { opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1, duration: 0.24, delay: 0.08, ease: 'power3.out', overwrite: true });
        gsap.fromTo(part('.vx-scan__ripple'), { scale: 0.15, opacity: 0.85 }, { scale: 1, opacity: 0, duration: 1.1, ease: 'power2.out', overwrite: true });
        gsap.to(part('.vx-scan__stem, .vx-scan__head'), { opacity: 0, duration: 1.1, delay: 0.85, ease: 'power1.inOut' });
      };

      let last = START_ANGLE;
      let looks = 0;
      const pass = () => {
        const now = Number(gsap.getProperty(sweep!, 'rotation'));
        const turn = Math.floor(now / 360);
        CONTACTS.forEach((c, i) => {
          const mark = c.a + 360 * (c.a + 360 * turn > now ? turn - 1 : turn);
          if (mark <= last || mark > now) return;
          // Different rivals each time round.
          if ((i + Math.floor(mark / 360)) % 3 === 2) return;
          light(i);
          looks += 1;
          if (looks % 2 === 0) return;
          gsap.to(reticle!, {
            x: Math.sin(rad(c.a)) * c.r * half,
            y: -Math.cos(rad(c.a)) * c.r * half,
            z: c.h,
            duration: looks === 1 ? 0.01 : 0.5,
            delay: 0.06,
            ease: 'power3.inOut',
          });
          gsap.fromTo(reticle!, { scale: 1.5 }, { scale: 1, opacity: 0.8, duration: 0.5, delay: 0.1, ease: 'power3.out' });
          gsap.to(reticle!, { opacity: 0.22, duration: 0.5, delay: 0.72 });
        });
        last = now;
      };

      live.current = {
        sweep: gsap.to(sweep!, { rotation: '+=360', duration: TURN_S, ease: 'none', repeat: -1, repeatRefresh: true, onUpdate: pass }),
        ambient: [
          gsap.to(q('.vx-scan__bezel'), { rotation: -360, duration: 46, ease: 'none', repeat: -1 }),
          gsap.to(q('.vx-scan__inner'), { rotation: 360, duration: 30, ease: 'none', repeat: -1 }),
          // A slow drift of the camera: the levels slide over each other.
          gsap.fromTo(q('.vx-scan__yaw'), { rotationY: -5, rotationX: 1.5 }, { rotationY: 5, rotationX: -2, duration: 4.4, ease: 'sine.inOut', repeat: -1, yoyo: true }),
          ...q('.vx-scan__pulse').map((el, i) =>
            gsap
              .timeline({ repeat: -1, delay: 0.3 + i * (TURN_S / 2) })
              .fromTo(el, { scale: 0.12, opacity: 0 }, { scale: 0.4, opacity: 0.9, duration: TURN_S * 0.3, ease: 'none' })
              .to(el, { scale: 0.95, opacity: 0, duration: TURN_S * 0.7, ease: 'none' }),
          ),
        ],
      };
    },
    { scope: root },
  );

  useGSAP(
    () => {
      if (!stalled) return;
      if (!live.current) {
        gsap.set(root.current, { opacity: 0.34 });
        return;
      }
      const { sweep, ambient } = live.current;
      gsap.to([sweep, ...ambient], { timeScale: 0, duration: 0.8, ease: 'power2.out' });
      gsap.to(root.current, { opacity: 0.34, duration: 0.6, overwrite: true });
    },
    { scope: root, dependencies: [stalled] },
  );

  useGSAP(
    () => {
      if (!locked) return;
      if (reduce || !live.current) {
        gsap.set(root.current, { autoAlpha: 0 });
        return;
      }
      const q = gsap.utils.selector(root);
      const [rig] = q('.vx-scan__rig');
      const [sweep] = q('.vx-scan__sweep');
      const [reticle] = q('.vx-scan__reticle');
      const half = (rig as HTMLElement).offsetWidth / 2;
      live.current.sweep.kill();

      // The next rival the sweep would have reached is the one.
      const from = Number(gsap.getProperty(sweep!, 'rotation'));
      const ahead = (a: number) => (((a - from) % 360) + 360) % 360;
      const pick = CONTACTS.map((c, i) => ({ c, i, d: ahead(c.a) }))
        .filter((o) => o.d > 14)
        .sort((m, n) => m.d - n.d)[0]!;
      const hits = q('.vx-scan__hit');
      const target = hits[pick.i]!;
      const part = gsap.utils.selector(target);
      const others = hits.filter((el) => el !== target).flatMap((el) => [...el.children]);
      gsap.killTweensOf([reticle!, ...target.children, ...others]);

      gsap
        .timeline()
        .to(sweep!, { rotation: from + pick.d, duration: 0.15, ease: 'power2.out' }, 0)
        .to(others, { opacity: 0, duration: 0.14 }, 0)
        .to(reticle!, { x: Math.sin(rad(pick.c.a)) * pick.c.r * half, y: -Math.cos(rad(pick.c.a)) * pick.c.r * half, z: pick.c.h, duration: 0.16, ease: 'power3.out' }, 0)
        .to(reticle!, { scale: 2.1, opacity: 1, duration: 0.12, ease: 'power2.out' }, 0)
        .fromTo(part('.vx-scan__stem'), { scaleY: 0, opacity: 1 }, { scaleY: 1, duration: 0.12, ease: 'power3.out' }, 0.07)
        .fromTo(part('.vx-scan__head'), { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1.7, duration: 0.12, ease: 'power3.out' }, 0.09)
        // The brackets close, and the marker turns to the action colour.
        .to(reticle!, { scale: 1.12, duration: 0.13, ease: 'back.out(2.4)' }, 0.14)
        .to(q('.vx-scan__set'), { opacity: 1, duration: 0.07 }, 0.16)
        .to(part('.vx-scan__set-dot'), { opacity: 1, duration: 0.07 }, 0.16)
        .set(q('.vx-scan__ring'), { x: Math.sin(rad(pick.c.a)) * pick.c.r * half, y: -Math.cos(rad(pick.c.a)) * pick.c.r * half, z: 3 }, 0)
        .to(q('.vx-scan__bezel, .vx-scan__inner, .vx-scan__core > *'), { opacity: 0.45, duration: 0.16 }, 0.12)
        .fromTo(q('.vx-scan__ring'), { scale: 0.1, opacity: 1 }, { scale: 1, opacity: 0, duration: 0.46, ease: 'power2.out' }, 0.17)
        .to(q('.vx-scan__trail'), { opacity: 0.25, duration: 0.16 }, 0.14)
        // Push in on them. The face-off takes over at the same spot.
        .add(
          contextSafe(() => {
            const host = root.current;
            if (!host) return;
            const h = host.getBoundingClientRect();
            const t = part('.vx-scan__head')[0]!.getBoundingClientRect();
            const k = 1.8;
            gsap.to(host, {
              x: -(t.left + t.width / 2 - h.left - h.width / 2) * k,
              y: -(t.top + t.height / 2 - h.top - h.height / 2) * k,
              scale: k,
              duration: 0.34,
              ease: 'power2.inOut',
            });
            gsap.to(host, { autoAlpha: 0, duration: 0.22, delay: 0.03, ease: 'sine.in', overwrite: false });
          }),
          LOCK_S - 0.04,
        );
    },
    { scope: root, dependencies: [locked] },
  );

  return (
    <div ref={root} className="vx-scan" aria-hidden>
      <span className="vx-scan__light" />
      <div className="vx-scan__yaw">
        <div className="vx-scan__rig">
          <span className="vx-scan__base" />
          <svg className="vx-scan__plate" viewBox="0 0 400 400">
            <defs>
              <radialGradient id="vx-scan-glass" cx="50%" cy="50%" r="50%">
                <stop offset="0" stopColor="#1a5ad0" stopOpacity="0.5" />
                <stop offset="0.45" stopColor="#0c3a9c" stopOpacity="0.26" />
                <stop offset="0.86" stopColor="#061a4a" stopOpacity="0.3" />
                <stop offset="1" stopColor="#0a2a6e" stopOpacity="0.5" />
              </radialGradient>
              {/* The near edge catches the light, the far edge falls away. */}
              <linearGradient id="vx-scan-rim" x1="0" y1="0" x2="0" y2="400" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#8fb4ff" stopOpacity="0.34" />
                <stop offset="0.55" stopColor="#a9c6ff" stopOpacity="0.5" />
                <stop offset="1" stopColor="#eaf2ff" stopOpacity="0.95" />
              </linearGradient>
            </defs>
            <circle cx="200" cy="200" r="191" fill="url(#vx-scan-glass)" />
            <g fill="none" stroke="url(#vx-scan-rim)">
              <circle cx="200" cy="200" r="194" strokeWidth="1.6" />
              <circle cx="200" cy="200" r="150" strokeWidth="0.9" opacity="0.62" />
              <circle cx="200" cy="200" r="104" strokeWidth="0.9" opacity="0.5" />
              <circle cx="200" cy="200" r="58" strokeWidth="0.9" opacity="0.6" />
              <path d={FINE} strokeWidth="0.8" opacity="0.6" />
              <path d={MEDIUM} strokeWidth="1.1" opacity="0.85" />
              <path d={MAJOR} strokeWidth="1.9" />
            </g>
          </svg>
          <div className="vx-scan__sweep">
            <canvas ref={trail} className="vx-scan__trail" width={480} height={480} />
            <span className="vx-scan__edge" />
          </div>
          <span className="vx-scan__pulse" />
          <span className="vx-scan__pulse" />
          <svg className="vx-scan__bezel" viewBox="0 0 400 400" fill="none" stroke="#cfe0ff">
            <circle cx="200" cy="200" r="170" strokeWidth="0.7" opacity="0.26" />
            <path d={BEZEL} strokeWidth="2.6" opacity="0.92" />
            <path d={BEZEL_ENDS} strokeWidth="1.6" opacity="0.92" />
          </svg>
          <svg className="vx-scan__inner" viewBox="0 0 400 400" fill="none" stroke="#9cc0ff">
            <path d={INNER} strokeWidth="1.1" opacity="0.75" />
            <path d={arc(10, 80, 95)} strokeWidth="1.8" opacity="0.8" />
            <path d={arc(190, 260, 95)} strokeWidth="1.8" opacity="0.8" />
          </svg>
          <div className="vx-scan__core">
            <b className="vx-scan__beam" />
            <i />
            <i />
            <i />
          </div>
          {CONTACTS.map((c) => (
            <span
              key={c.a}
              className="vx-scan__hit"
              style={{ left: `${50 + Math.sin(rad(c.a)) * c.r * 50}%`, top: `${50 - Math.cos(rad(c.a)) * c.r * 50}%` }}
            >
              <i className="vx-scan__ripple" />
              <i className="vx-scan__stem" style={{ height: c.h, marginTop: -c.h }} />
              <i className="vx-scan__head">
                <i className="vx-scan__set-dot" />
              </i>
            </span>
          ))}
          <span className="vx-scan__ring" />
          <div className="vx-scan__reticle">
            <svg viewBox="0 0 48 48" fill="none" strokeWidth="2.4" stroke="#e6efff">
              <path d={BRACKETS} />
            </svg>
            <svg className="vx-scan__set" viewBox="0 0 48 48" fill="none" strokeWidth="2.6" stroke="#ff7a36">
              <path d={BRACKETS} />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
