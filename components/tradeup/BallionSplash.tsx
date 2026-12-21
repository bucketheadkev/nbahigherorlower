'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP);

/** Decoded during the intro so Home's art is ready when the splash lifts. */
const HOME_ART = ['/images/home-v10/rh10-court@2x.webp', '/images/home-v9/rh9-ball.webp'];
/** Paper-note cash sprites — transparent PNGs, worn game currency. */
const MONEY_ART = [
  '/images/splash/paper-a.png',
  '/images/splash/paper-b.png',
  '/images/splash/paper-c.png',
  '/images/splash/paper-d.png',
  '/images/splash/paper-stack.png',
] as const;
/** Exit transition before handing off to Home. */
const EXIT_MS = 460;
/**
 * One thrown handful — lean count for 60fps on iPhone (transform-only).
 * Spread across columns so they never spawn as one clump.
 */
const MONEY_COUNT = 26;
const MONEY_COLS = 7;
/** Continuous throw duration (top → off bottom). Slight per-bill variance. */
const MONEY_FALL_SEC = 2.35;

type MoneyBill = {
  id: number;
  src: string;
  left: number;
  size: number;
  depth: number;
  spin: number;
  driftA: number;
  driftB: number;
  driftEnd: number;
  /** Stagger when this bill leaves the throw origin. */
  delay: number;
  /** Fall duration — near-shared, slight variance so motion breathes. */
  fallSec: number;
  startYBias: number;
  tilt: number;
};

function buildMoneyBills(): MoneyBill[] {
  /* Deterministic layout so the intro never reshuffles on remount. */
  let seed = 85401629;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x9e3779b9) | 0;
    return ((seed >>> 0) % 10000) / 10000;
  };
  return Array.from({ length: MONEY_COUNT }, (_, id) => {
    const kind = id % 8 === 0 ? 4 : id % 4;
    const col = id % MONEY_COLS;
    const wave = Math.floor(id / MONEY_COLS);
    const depth = 0.42 + rnd() * 0.58;
    const colCenter = ((col + 0.5) / MONEY_COLS) * 100;
    const driftEnd = (rnd() - 0.5) * 110;
    return {
      id,
      src: MONEY_ART[kind],
      left: Math.min(96, Math.max(4, colCenter + (rnd() - 0.5) * 14)),
      size: kind === 4 ? 52 + rnd() * 18 : 58 + rnd() * 28,
      depth,
      spin: (rnd() - 0.5) * 520,
      driftA: driftEnd * (0.25 + rnd() * 0.2) + (rnd() - 0.5) * 18,
      driftB: driftEnd * (0.6 + rnd() * 0.2) + (rnd() - 0.5) * 22,
      driftEnd,
      /* Tight throw burst — reads as one handful, not a staged rain. */
      delay: 0.18 + wave * 0.055 + col * 0.014 + rnd() * 0.04,
      fallSec: MONEY_FALL_SEC * (0.9 + rnd() * 0.2),
      startYBias: rnd() * 36,
      tilt: (rnd() - 0.5) * 28,
    };
  });
}

/**
 * Single coordinated timeline (ms). CSS keyframe % = ms / INTRO_TOTAL_MS.
 * Keep `--oneb-intro-ms` in splash-intro.css in sync.
 */
export const INTRO_TOTAL_MS = 3600;

export const INTRO_MARKS = {
  atmosphereEnd: 100,
  logoRevealStart: 60,
  logoRevealEnd: 720,
  loadBarStart: 900,
  loadBarFull: 2850,
  logoHoldEnd: 3000,
  homeRevealEnd: 3600,
} as const;

/** Longest the intro waits near the end of the bar for the app to be ready. */
export const INTRO_HOLD_MAX_MS = 4000;

const BAR_START = 0.26;
const BAR_FULL = 0.82;
const HOLD_AT = 0.72;

function barProgress(elapsed: number, duration: number): number {
  const p = Math.min(1, Math.max(0, (elapsed / duration - BAR_START) / (BAR_FULL - BAR_START)));
  return 1 - (1 - p) ** 2.4;
}

export const INTRO_EASING = {
  materialize: 'cubic-bezier(0.22, 1, 0.36, 1)',
  settle: 'cubic-bezier(0.16, 1, 0.3, 1)',
  soften: 'cubic-bezier(0.4, 0, 0.2, 1)',
} as const;

interface BallionSplashProps {
  onDone: () => void;
  reduceMotion?: boolean;
  appReady?: boolean;
}

let introFinishedThisLoad = false;

export function hasIntroFinishedThisLoad(): boolean {
  return introFinishedThisLoad;
}

export function resetIntroFinishedThisLoad(): void {
  introFinishedThisLoad = false;
  clearModuleFailsafe();
}

let moduleFailsafeId: number | null = null;
let moduleFailsafeBound: (() => void) | null = null;

function clearModuleFailsafe() {
  if (moduleFailsafeId != null) {
    window.clearTimeout(moduleFailsafeId);
    moduleFailsafeId = null;
  }
  moduleFailsafeBound = null;
}

function armModuleFailsafe(finish: () => void, ms: number) {
  moduleFailsafeBound = finish;
  if (moduleFailsafeId != null) return;
  moduleFailsafeId = window.setTimeout(() => {
    moduleFailsafeId = null;
    moduleFailsafeBound?.();
  }, ms);
}

export function clearBootVeil(): void {
  try {
    document.documentElement.classList.remove('oneb-booting');
  } catch (_err) {
    /* ignore */
  }
}

async function preloadIntroAssets(): Promise<void> {
  const withTimeout = <T,>(promise: Promise<T>, ms: number) =>
    Promise.race([
      promise,
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      }),
    ]);

  const loadImage = (src: string) =>
    new Promise<void>((resolve) => {
      const img = new window.Image();
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      img.onload = done;
      img.onerror = done;
      img.src = src;
      if (img.complete) done();
    });
  const imageTask = Promise.all([...HOME_ART, ...MONEY_ART].map(loadImage)).then(() => undefined);

  const fontTask =
    typeof document !== 'undefined' && document.fonts?.ready
      ? document.fonts.ready.then(() => undefined).catch(() => undefined)
      : Promise.resolve();

  await withTimeout(Promise.all([withTimeout(imageTask, 800), withTimeout(fontTask, 800)]), 1000);
}

/**
 * Launch intro — light-streak ignition opens the cobalt field, logo reveal, machined load rail → home.
 */
export function BallionSplash({
  onDone,
  reduceMotion = false,
  appReady = true,
}: BallionSplashProps) {
  const [run, setRun] = useState(true);
  const [done, setDone] = useState(introFinishedThisLoad);
  const [exiting, setExiting] = useState(false);
  const onDoneRef = useRef(onDone);
  const finishedRef = useRef(introFinishedThisLoad);
  const appReadyRef = useRef(appReady);
  const timersRef = useRef<number[]>([]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const moneyRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const pctRef = useRef<HTMLSpanElement | null>(null);
  const sparkRef = useRef<HTMLSpanElement | null>(null);
  const railRef = useRef<HTMLSpanElement | null>(null);
  const reduceRef = useRef(reduceMotion);
  const bills = useMemo(() => buildMoneyBills(), []);
  reduceRef.current = reduceMotion;

  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    appReadyRef.current = appReady;
  }, [appReady]);

  useLayoutEffect(() => {
    if (introFinishedThisLoad || finishedRef.current) {
      finishedRef.current = true;
      introFinishedThisLoad = true;
      clearBootVeil();
      setExiting(true);
      setDone(true);
      onDoneRef.current();
      return;
    }
    clearBootVeil();
    setRun(true);
  }, []);

  useEffect(() => {
    const clearTimers = () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };

    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      timersRef.current.push(id);
    };

    const handOff = () => {
      setExiting(true);
      setDone(true);
      onDoneRef.current();
    };

    const finish = () => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      introFinishedThisLoad = true;
      clearTimers();
      clearModuleFailsafe();
      clearBootVeil();
      const root = rootRef.current;
      if (reduceRef.current || !root) {
        handOff();
        return;
      }
      /* Cinematic exit, then hand off. Timer guarantees hand-off even if the tween is killed. */
      const q = gsap.utils.selector(root);
      gsap
        .timeline({ defaults: { ease: 'power2.in' } })
        .to(q('.cs__center'), { scale: 1.08, autoAlpha: 0, duration: EXIT_MS / 1000 }, 0)
        .to(q('.cs__money'), { autoAlpha: 0, duration: EXIT_MS / 1000, ease: 'power1.in' }, 0)
        .to(q('.cs__flash'), { autoAlpha: 1, duration: 0.18, ease: 'power1.out' }, 0.12)
        .to(q('.cs__flash'), { autoAlpha: 0, duration: 0.2, ease: 'power1.in' }, 0.3)
        .to(root, { autoAlpha: 0, duration: 0.22, ease: 'power1.in' }, EXIT_MS / 1000 - 0.2);
      window.setTimeout(handOff, EXIT_MS);
    };

    if (finishedRef.current || introFinishedThisLoad) {
      finishedRef.current = true;
      introFinishedThisLoad = true;
      clearModuleFailsafe();
      clearBootVeil();
      setExiting(true);
      setDone(true);
      onDoneRef.current();
      return clearTimers;
    }

    let freezeSplash = false;
    try {
      freezeSplash = new URLSearchParams(window.location.search).get('splashFreeze') === '1';
    } catch {
      freezeSplash = false;
    }
    const duration = reduceMotion ? 720 : INTRO_TOTAL_MS;
    if (!freezeSplash) {
      armModuleFailsafe(finish, duration + INTRO_HOLD_MAX_MS + 1000);
    }

    setRun(true);
    let assetsReady = false;
    void preloadIntroAssets().then(() => {
      assetsReady = true;
    });

    /* Signature sting — warm first, then play once the buffer/context can catch the open. */
    let audioAlive = true;
    if (!reduceRef.current) {
      void import('@/lib/tradeup/gameAudio').then((mod) => {
        if (!audioAlive) return;
        mod.warmSplashSignatureSound();
        schedule(() => {
          if (audioAlive) mod.playSplashSignatureSound();
        }, 100);
      });
    }

    let elapsed = 0;
    let held = 0;
    let flared = false;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      const ready = appReadyRef.current && assetsReady;
      const holding = !ready && elapsed >= duration * HOLD_AT && held < INTRO_HOLD_MAX_MS;
      rootRef.current?.classList.toggle('is-holding', holding);
      if (holding) held += dt;
      else elapsed += dt;
      const progress = barProgress(elapsed, duration);
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${progress})`;
      if (sparkRef.current && railRef.current) {
        sparkRef.current.style.transform = `translate3d(${(railRef.current.clientWidth * progress).toFixed(1)}px, 0, 0)`;
        sparkRef.current.style.opacity = progress > 0.002 && progress < 0.999 ? '1' : '0';
      }
      if (pctRef.current) pctRef.current.textContent = `${Math.round(progress * 100)}`;
      if (!flared && progress >= 1 && !reduceRef.current && railRef.current) {
        flared = true;
        gsap
          .timeline()
          .fromTo(
            railRef.current.querySelector('.cs__flare'),
            { autoAlpha: 0, scaleX: 0.4 },
            { autoAlpha: 1, scaleX: 1, duration: 0.22, ease: 'power2.out' },
          )
          .to(railRef.current.querySelector('.cs__flare'), { autoAlpha: 0, duration: 0.5, ease: 'power1.in' });
      }
      if (!freezeSplash && elapsed >= duration) {
        finish();
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);

    if (!freezeSplash) {
      schedule(finish, duration + INTRO_HOLD_MAX_MS + 800);
    }

    return () => {
      audioAlive = false;
      window.cancelAnimationFrame(raf);
      clearTimers();
    };
  }, [reduceMotion]);

  useGSAP(
    () => {
      if (done || reduceMotion) return;
      const q = gsap.utils.selector(rootRef);
      const billEls = gsap.utils.toArray<HTMLElement>(q('.cs__bill'));
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

      gsap.set(q('.cs__field'), { scaleY: 0.004, autoAlpha: 0 });
      gsap.set(q('.cs__streak'), { scaleX: 0, autoAlpha: 1 });
      gsap.set(q('.cs__beam'), { autoAlpha: 0 });
      gsap.set(q('.cs__char'), { yPercent: 150 });
      gsap.set(q('.cs__tag'), { autoAlpha: 0, y: 8 });
      gsap.set(q('.cs__load'), { autoAlpha: 0, y: 10 });
      gsap.set(q('.cs__word'), { autoAlpha: 0, scale: 0.92 });
      /* Prefer a steady 60fps ticker while the intro is on screen. */
      gsap.ticker.fps(60);
      gsap.set(q('.cs__money'), { autoAlpha: 1, force3D: true });
      billEls.forEach((el, i) => {
        const bill = bills[i];
        if (!bill) return;
        /* Start just above the fold so the throw is on-screen quickly. */
        const startY = -(bill.size + 12 + bill.startYBias);
        gsap.set(el, {
          x: bill.driftA * 0.04,
          y: startY,
          rotation: bill.tilt,
          scale: 0.88 + bill.depth * 0.16,
          autoAlpha: 1,
          force3D: true,
        });
      });

      const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
      tl.to(q('.cs__streak'), { scaleX: 1, duration: 0.5 }, 0.08)
        .to(q('.cs__field'), { autoAlpha: 1, duration: 0.12, ease: 'none' }, 0.36)
        .to(q('.cs__field'), { scaleY: 1, duration: 0.75, ease: 'expo.inOut' }, 0.36)
        .to(q('.cs__streak'), { autoAlpha: 0, scaleY: 6, duration: 0.5, ease: 'power2.out' }, 0.62)
        .to(q('.cs__beam'), { autoAlpha: 1, duration: 1.2, ease: 'power1.inOut', stagger: 0.15 }, 0.7)
        .to(q('.cs__word'), { autoAlpha: 1, scale: 1, duration: 0.7, ease: 'power3.out' }, 0.78)
        .to(q('.cs__char'), { yPercent: 0, duration: 0.75, stagger: 0.045, ease: 'power3.out' }, 0.82)
        .to(q('.cs__tag'), { autoAlpha: 1, y: 0, duration: 0.65 }, 1.18)
        .to(q('.cs__load'), { autoAlpha: 1, y: 0, duration: 0.55 }, 0.92);

      /*
       * Money on its own timeline so brand tweens can't stall it.
       * Single continuous Y tween (no mid-screen chain — that caused the hitch).
       * Flutter/spin ride alongside on x/rotation only.
       */
      const moneyTl = gsap.timeline();
      let freezeArmed = false;
      try {
        freezeArmed = new URLSearchParams(window.location.search).get('splashFreeze') === '1';
      } catch {
        freezeArmed = false;
      }
      billEls.forEach((el, i) => {
        const bill = bills[i];
        if (!bill) return;
        const start = bill.delay;
        const startY = -(bill.size + 12 + bill.startYBias);
        const endY = vh + bill.size + 48;
        gsap.set(el, {
          y: startY,
          x: bill.driftA * 0.04,
          rotation: bill.tilt,
          autoAlpha: 1,
          force3D: true,
        });
        moneyTl.fromTo(
          el,
          { y: startY },
          {
            y: endY,
            duration: bill.fallSec,
            ease: 'power1.in',
            force3D: true,
            overwrite: 'auto',
          },
          start,
        );
        moneyTl.to(
          el,
          {
            keyframes: [
              {
                x: bill.driftA,
                rotation: bill.tilt + bill.spin * 0.35,
                duration: bill.fallSec * 0.38,
                ease: 'sine.out',
              },
              {
                x: bill.driftB,
                rotation: bill.tilt + bill.spin * 0.72,
                duration: bill.fallSec * 0.32,
                ease: 'sine.inOut',
              },
              {
                x: bill.driftEnd,
                rotation: bill.tilt + bill.spin,
                duration: bill.fallSec * 0.3,
                ease: 'sine.in',
              },
            ],
            force3D: true,
          },
          start,
        );
      });
      if (freezeArmed) {
        window.setTimeout(() => {
          moneyTl.pause();
          tl.pause();
        }, 1650);
      }

      gsap.to(q('.cs__beam--a'), { rotation: 9, duration: 5, ease: 'sine.inOut', yoyo: true, repeat: -1 });
      gsap.to(q('.cs__beam--b'), { rotation: -8, duration: 6, ease: 'sine.inOut', yoyo: true, repeat: -1 });
    },
    { scope: rootRef, dependencies: [done, reduceMotion, bills] },
  );

  if (done) return null;

  return (
    <div
      ref={rootRef}
      className={[
        'oneb-intro',
        'cs',
        run ? 'oneb-intro--run' : '',
        reduceMotion ? 'oneb-intro--reduced cs--reduced' : '',
        exiting ? 'is-exiting' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="presentation"
      aria-hidden="true"
    >
      <div className="cs__field">
        <div className="cs__beam cs__beam--a" />
        <div className="cs__beam cs__beam--b" />
        <div className="cs__floor" />
      </div>
      <div className="cs__streak" />

      {!reduceMotion ? (
        <div ref={moneyRef} className="cs__money" aria-hidden="true">
          {bills.map((bill) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={bill.id}
              className="cs__bill"
              src={bill.src}
              alt=""
              width={Math.round(bill.size)}
              height={Math.round(bill.size * 0.56)}
              decoding="async"
              draggable={false}
              style={{
                left: `${bill.left}%`,
                width: `${bill.size}px`,
                zIndex: Math.round(10 + bill.depth * 20),
              }}
            />
          ))}
        </div>
      ) : null}

      <div className="cs__center">
        <p className="cs__word" aria-label="1B RUN">
          {['1', 'B', ' ', 'R', 'U', 'N'].map((ch, i) =>
            ch === ' ' ? (
              <span key={i} className="cs__gap" />
            ) : (
              <span key={i} className="cs__char-mask">
                <span className="cs__char">{ch}</span>
              </span>
            ),
          )}
        </p>
        <p className="cs__tag">
          CHASE <span className="cs__tag-amt">$1 BILLION</span>
        </p>

        <div className="cs__load" role="status" aria-label="Loading">
          <span ref={railRef} className="cs__rail">
            <span className="cs__ticks" aria-hidden />
            <span ref={fillRef} className="cs__fill">
              <span className="cs__fill-sheen" aria-hidden />
            </span>
            <span ref={sparkRef} className="cs__spark" aria-hidden />
            <span className="cs__flare" aria-hidden />
          </span>
          <span className="cs__meta">
            <span className="cs__meta-label">Loading</span>
            <span className="cs__meta-pct">
              <span ref={pctRef}>0</span>%
            </span>
          </span>
        </div>
      </div>

      <div className="cs__flash" />
    </div>
  );
}
