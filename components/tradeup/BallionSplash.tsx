'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';

/** Decoded during the intro so Home and the first hub screens are ready behind the handoff. */
const HOME_ART = [
  '/images/home-v10/rh10-court@2x.webp',
  '/images/home-v9/rh9-ball.webp',
  '/images/home-v2/arena-navy@3x.webp',
  '/images/home-v2/classic.jpg',
  '/images/home-v2/1v1.jpg',
  '/images/home-v2/money.png',
  '/images/trivia/mode-card.jpg',
  '/images/vote/mode.jpg',
];

/**
 * One coordinated timeline (ms), measured from the first lit frame.
 * The splash_signature cue in scripts/generate-sound-palette.mjs is scored to these marks.
 */
export const INTRO_MARKS = {
  bankLeft: 80,
  bankRight: 520,
  blade: 840,
  logoLock: 1220,
  tagline: 1400,
  handoff: 2600,
} as const;

/** Loader clock: when it runs out (and the app is ready) the brand leaves for Home. */
export const INTRO_TOTAL_MS = INTRO_MARKS.handoff;

/** Longest the intro waits after the cinematic for load and a steady 60 FPS. */
export const INTRO_HOLD_MAX_MS = 10000;

/** Frames sampled before the handoff. 60 FPS means about 16.7ms each. */
const FPS_WINDOW = 30;
const FPS_MIN = 58;
const FPS_FRAME_MAX_MS = 22;
const FPS_SLOW_MAX = 2;

/** Longest the first lit frame waits for the ball artwork to decode. */
const ART_WAIT_MAX_MS = 700;
/** Brand flight into Home, and the pull-back that turns the leather into Home's ball. */
export const INTRO_FLIGHT_MS = 860;
/** Everything around the loader clock that failsafes must allow for. */
export const INTRO_MARGIN_MS = ART_WAIT_MAX_MS + INTRO_FLIGHT_MS + 400;

/** Leather is laid out this much larger than the screen (matches `.cs__push` inset). */
const INTRO_OVERSCAN = 1.16;
/** Where the slow camera push comes to rest. */
const PUSH_END = 1.02;
/** Home's ball arrives a little above the floor, then drops onto it. */
export const INTRO_BALL_HOVER = 30;

const REDUCED_TOTAL_MS = 720;

/**
 * Climb with the leather pull-back, short of full until the game is ready.
 * Two hesitations last about a tenth of a second, so the bar never parks on one number.
 */
function pacedLoad(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  const pause = 0.036;
  const marks = [0.33, 0.66];
  let spent = 0;
  let climb = t;
  for (const mark of marks) {
    const start = mark + spent;
    if (t <= start) break;
    if (t < start + pause) {
      climb = start - spent;
      break;
    }
    spent += pause;
    climb = t - spent;
  }
  const span = 1 - pause * marks.length;
  const u = Math.min(1, Math.max(0, climb / span));
  const eased = 1 - (1 - u) ** 1.15;
  return Math.min(0.93, eased * 0.93);
}

export const INTRO_EASING = {
  materialize: 'cubic-bezier(0.22, 1, 0.36, 1)',
  settle: 'cubic-bezier(0.16, 1, 0.3, 1)',
  soften: 'cubic-bezier(0.4, 0, 0.2, 1)',
} as const;

const WORDMARK = ['1', 'B', ' ', 'R', 'U', 'N'];

function homeMounted(): boolean {
  return Boolean(
    document.querySelector('.run-home .rh9-brand') && document.querySelector('.run-home .rh9-vault__orb'),
  );
}

function fpsReady(samples: number[]): boolean {
  if (samples.length < FPS_WINDOW) return false;
  const windowed = samples.slice(-FPS_WINDOW);
  const avg = windowed.reduce((sum, ms) => sum + ms, 0) / windowed.length;
  if (avg <= 0) return false;
  const fps = 1000 / avg;
  const slow = windowed.filter((ms) => ms > FPS_FRAME_MAX_MS).length;
  return fps >= FPS_MIN && slow <= FPS_SLOW_MAX;
}

interface BallionSplashProps {
  onDone: () => void;
  /** Brand is about to fly: Home should reveal underneath and hold its own wordmark. */
  onHandoff?: () => void;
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

function withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([
    promise.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, ms);
    }),
  ]);
}

function decodeUrl(src: string): Promise<void> {
  const img = new window.Image();
  img.src = src;
  return img.decode().catch(() => undefined);
}

/** `?splashFreeze=1` (or a time in ms) parks the intro on one frame for design review. */
function readFreezeMs(): number | null {
  try {
    const raw = new URLSearchParams(window.location.search).get('splashFreeze');
    if (!raw) return null;
    const ms = Number(raw);
    return Number.isFinite(ms) && ms > 1 ? ms : 1650;
  } catch {
    return null;
  }
}

/**
 * Where the leather's seam crossing and ball radius sit on screen (from the art's camera), so
 * Home can line its ball up behind the leather before the pull-back.
 */
export function introBallFrame(): { x: number; y: number; radius: number; tilt: number } {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const art = w >= h ? { w: 1600, h: 1000, R: 1160, x: 0.432, y: 0.228 } : { w: 828, h: 1792, R: 1120, x: 0.3725, y: 0.3235 };
  const cover = Math.max(w / art.w, h / art.h) * INTRO_OVERSCAN * PUSH_END;
  return {
    x: w / 2 + (art.x - 0.5) * art.w * cover,
    y: h / 2 + (art.y - 0.5) * art.h * cover,
    radius: art.R * cover,
    tilt: 17.7,
  };
}

/** Home's real brand block, mounted under the splash. */
function homeBrandRect(): DOMRect | null {
  const el = document.querySelector<HTMLElement>('.run-home .rh9-brand');
  const rect = el?.getBoundingClientRect();
  return rect && rect.width > 40 && rect.height > 20 ? rect : null;
}

function brandDelta(from: DOMRect, to: DOMRect) {
  return {
    x: to.left + to.width / 2 - (from.left + from.width / 2),
    y: to.top + to.height / 2 - (from.top + from.height / 2),
    scale: to.width / from.width,
  };
}

function Leather({ pass, eager = false }: { pass: 'left' | 'right'; eager?: boolean }) {
  return (
    <picture>
      <source media="(min-aspect-ratio: 1/1)" srcSet={`/images/splash/leather-landscape-${pass}.webp`} />
      <img
        src={`/images/splash/leather-portrait-${pass}.webp`}
        alt=""
        draggable={false}
        decoding="async"
        data-splash-art={eager ? 'key' : 'late'}
      />
    </picture>
  );
}

/** The intro score. Everything is transform / opacity on a handful of layers. */
function buildIntro(root: HTMLElement): gsap.core.Timeline {
  const q = gsap.utils.selector(root);
  const w = window.innerWidth;
  const h = window.innerHeight;
  const at = (ms: number) => ms / 1000;
  const M = INTRO_MARKS;

  gsap.set(q('.cs__dark'), { scale: 3, x: -w * 0.42, y: -h * 0.42 });
  gsap.set(q('.cs__push'), { scale: 1.12 });

  const tl = gsap.timeline();

  /* Camera drifts in over the leather for the whole intro. */
  tl.to(q('.cs__push'), { scale: PUSH_END, duration: at(M.handoff), ease: 'power2.out' }, 0);

  /* Left bank strikes: breaker flicker, then its pool of light rakes across the seams. */
  tl.to(q('.cs__art--left'), { keyframes: { opacity: [0, 0.62, 0.22, 1] }, duration: 0.3, ease: 'none' }, at(M.bankLeft))
    .to(q('.cs__glare--left'), { keyframes: { opacity: [0, 0.9, 0.3, 1] }, duration: 0.3, ease: 'none' }, at(M.bankLeft))
    .to(q('.cs__dark'), { x: w * 0.3, y: -h * 0.2, duration: 0.86, ease: 'sine.inOut' }, at(M.bankLeft + 60))
    .to(q('.cs__glare--left'), { opacity: 0.4, rotation: 7, duration: 1.1, ease: 'sine.inOut' }, at(M.bankLeft + 320));

  /* Right bank answers in basketball orange — the same seams relight from the other side. */
  tl.to(q('.cs__art--right'), { keyframes: { opacity: [0, 0.7, 0.3, 0.92] }, duration: 0.32, ease: 'none' }, at(M.bankRight))
    .to(q('.cs__glare--right'), { keyframes: { opacity: [0, 0.9, 0.35, 1] }, duration: 0.32, ease: 'none' }, at(M.bankRight))
    .to(q('.cs__dark'), { x: 0, y: 0, scale: 3.7, duration: 0.95, ease: 'sine.inOut' }, at(M.bankRight + 420))
    .to(q('.cs__glare--right'), { opacity: 0.5, rotation: -6, duration: 1.2, ease: 'sine.inOut' }, at(M.bankRight + 340));

  /* A blade of light cuts the wordmark in; it lands with weight. */
  const blade = { duration: 0.42, ease: 'power2.inOut' };
  tl.fromTo(q('.cs__win--logo'), { xPercent: -104, skewX: -14 }, { xPercent: 0, ...blade }, at(M.blade))
    .fromTo(q('.cs__win--logo .cs__win-in'), { xPercent: 104, skewX: 14 }, { xPercent: 0, ...blade }, at(M.blade))
    .fromTo(q('.cs__blade--logo'), { x: 0, skewX: -14 }, { x: () => q('.cs__line--logo')[0]?.offsetWidth ?? w * 0.6, ...blade }, at(M.blade))
    .to(q('.cs__blade--logo'), { opacity: 1, duration: 0.08, ease: 'none' }, at(M.blade))
    .to(q('.cs__blade--logo'), { opacity: 0, duration: 0.2, ease: 'power1.in' }, at(M.logoLock - 60))
    .fromTo(q('.cs__line--logo'), { scale: 1.16 }, { scale: 1, duration: 0.42, ease: 'power3.in' }, at(M.logoLock - 420))
    .fromTo(q('.cs__surge'), { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.09, ease: 'power2.out' }, at(M.logoLock))
    .to(q('.cs__surge'), { opacity: 0.22, scale: 1.22, duration: 0.9, ease: 'power2.out' }, at(M.logoLock + 90))
    .set(q('.cs__win--logo, .cs__win--logo .cs__win-in'), { overflow: 'visible', skewX: 0 }, at(M.logoLock + 60));

  /* Tagline settles in place. No left-to-right green wipe. */
  tl.to(q('.cs__art--right'), { opacity: 0.5, duration: 0.6, ease: 'sine.inOut' }, at(M.tagline - 160))
    .fromTo(q('.cs__win--tag'), { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.42, ease: 'power2.out' }, at(M.tagline));

  /* Slow networks: the light keeps breathing so the hold never looks stuck. */
  tl.to(q('.cs__dark'), { x: w * 0.12, y: -h * 0.07, duration: 2.6, ease: 'sine.inOut', yoyo: true, repeat: -1 }, 2.3);

  return tl;
}

/**
 * Launch intro: stadium light finds a navy game ball, the Home wordmark is cut in, and the brand
 * flies to its real Home position as the arena comes up underneath.
 */
export function BallionSplash({ onDone, onHandoff, reduceMotion = false, appReady = true }: BallionSplashProps) {
  const [done, setDone] = useState(introFinishedThisLoad);
  const onDoneRef = useRef(onDone);
  const onHandoffRef = useRef(onHandoff);
  const appReadyRef = useRef(appReady);
  const finishedRef = useRef(introFinishedThisLoad);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const brandRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const railRef = useRef<HTMLSpanElement | null>(null);
  const emberRef = useRef<HTMLSpanElement | null>(null);
  const countRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    onDoneRef.current = onDone;
    onHandoffRef.current = onHandoff;
  }, [onDone, onHandoff]);

  useEffect(() => {
    appReadyRef.current = appReady;
  }, [appReady]);

  /* Size the brand from Home's real one, before paint. */
  useLayoutEffect(() => {
    clearBootVeil();
    const root = rootRef.current;
    const brand = brandRef.current;
    if (!root || !brand) return;
    const home = homeBrandRect();
    const room = Math.min(window.innerWidth * 0.86, 460);
    const zoom = reduceMotion || !home ? 1 : Math.min(1.6, Math.max(1, room / home.width));
    for (const part of ['.rh9-logo', '.rh9-tagline', '.rh9-tagline__chase', '.rh9-tagline__amt']) {
      const source = document.querySelector<HTMLElement>(`.run-home ${part}`);
      const copy = brand.querySelector<HTMLElement>(part);
      if (!source || !copy) continue;
      const style = getComputedStyle(source);
      copy.style.fontSize = `${parseFloat(style.fontSize) * zoom}px`;
      if (part === '.rh9-tagline') copy.style.marginTop = `${parseFloat(style.marginTop) * zoom}px`;
    }
    brand.style.transform = '';
    if (reduceMotion && home) {
      const d = brandDelta(brand.getBoundingClientRect(), home);
      brand.style.transform = `translate(${d.x}px, ${d.y}px)`;
    }
  }, [reduceMotion]);

  useEffect(() => {
    const root = rootRef.current;
    let cancelled = false;
    let raf = 0;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };
    const tweens: gsap.core.Animation[] = [];

    let handedOff = false;
    const handOff = () => {
      if (handedOff) return;
      handedOff = true;
      finishedRef.current = true;
      introFinishedThisLoad = true;
      clearModuleFailsafe();
      clearBootVeil();
      setDone(true);
      onDoneRef.current();
    };

    if (finishedRef.current || introFinishedThisLoad || !root) {
      handOff();
      return;
    }

    const freezeMs = readFreezeMs();
    const duration = reduceMotion ? REDUCED_TOTAL_MS : INTRO_TOTAL_MS;
    const longest = duration + INTRO_HOLD_MAX_MS + INTRO_MARGIN_MS;
    if (freezeMs == null) armModuleFailsafe(handOff, longest);

    const q = gsap.utils.selector(root);
    let audio: typeof import('@/lib/tradeup/gameAudio') | null = null;
    let startedAt = 0;
    const playSignature = () => {
      if (!audio || !startedAt || cancelled || reduceMotion) return;
      audio.playSplashSignatureSound((performance.now() - startedAt) / 1000);
    };
    if (!reduceMotion) {
      void import('@/lib/tradeup/gameAudio').then((mod) => {
        if (cancelled) return;
        audio = mod;
        mod.warmSplashSounds();
        playSignature();
      });
    }

    /** Brand leaves for Home; the arena comes up under it. */
    const fly = () => {
      if (cancelled || finishedRef.current) return;
      finishedRef.current = true;
      introFinishedThisLoad = true;
      const brand = brandRef.current;
      if (!brand || !homeBrandRect()) {
        tweens.push(gsap.to(root, { opacity: 0, duration: 0.3, ease: 'power1.inOut', onComplete: handOff }));
        later(handOff, 600);
        return;
      }
      const orb = document.querySelector<HTMLElement>('.run-home .rh9-vault__orb')?.getBoundingClientRect();
      onHandoffRef.current?.();
      /* Home, chrome and dock commit first; the flight starts on a clean frame after them. */
      const launch = () => {
        const target = homeBrandRect();
        if (!target) {
          handOff();
          return;
        }
        if (reduceMotion) {
          tweens.push(gsap.to(q('.cs__scene, .cs__load'), { opacity: 0, duration: 0.18, ease: 'none', onComplete: handOff }));
          later(handOff, 500);
          return;
        }
        const d = brandDelta(brand.getBoundingClientRect(), target);
        const sec = INTRO_FLIGHT_MS / 1000;
        /* Leather rides the exact move Home's ball makes, so the seams stay locked through the fade. */
        const macro = introBallFrame();
        const shrink = orb?.width ? orb.width / (macro.radius * 2) : 1;
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        const pull = orb?.width
          ? {
              x: orb.left + orb.width / 2 - cx - (macro.x - cx) * shrink,
              y: orb.top + orb.height / 2 - INTRO_BALL_HOVER - cy - (macro.y - cy) * shrink,
              scale: PUSH_END * shrink,
            }
          : { scale: PUSH_END };
        audio?.playSplashHandoffSound();
        tweens.push(
          gsap
            .timeline({ onComplete: handOff })
            .to(q('.cs__load'), { opacity: 0, y: 6, duration: 0.2, ease: 'power1.in' }, 0)
            .to(q('.cs__surge'), { opacity: 0, duration: 0.3, ease: 'none' }, 0)
            .to(brand, { x: d.x, y: d.y, scale: d.scale, duration: sec, ease: 'power3.inOut', force3D: true }, 0)
            /* Match cut: Home's own ball sits oversized behind this leather and shrinks into place. */
            .to(q('.cs__push'), { ...pull, duration: sec, ease: 'power3.inOut', overwrite: true }, 0)
            .to(q('.cs__scene'), { opacity: 0, duration: sec * 0.34, ease: 'sine.inOut' }, sec * 0.05),
        );
        later(handOff, INTRO_FLIGHT_MS + 500);
      };
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          raf = requestAnimationFrame(launch);
        });
      });
    };

    let homeArtReady = false;
    let fontsReady = false;
    let engineReady = false;
    void Promise.all(HOME_ART.map(decodeUrl)).then(() => {
      homeArtReady = true;
    });
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      fontsReady = true;
    });
    void import('./BillionTradeEngine').then(
      () => {
        engineReady = true;
      },
      () => {
        engineReady = true;
      },
    );

    let intro: gsap.core.Timeline | null = null;
    let litAt = 0;
    let elapsed = 0;
    let held = 0;
    let shown = -1;
    let painted = 0;
    let finishFrom = 0;
    let finishAt = 0;
    let last = performance.now();
    const frames: number[] = [];
    const loadShare = (smooth: boolean) => {
      const checks = [
        true,
        homeArtReady,
        fontsReady,
        engineReady,
        appReadyRef.current,
        homeMounted(),
        smooth,
      ];
      return checks.filter(Boolean).length / checks.length;
    };
    const tick = (now: number) => {
      if (cancelled) return;
      const dt = Math.min(Math.max(0, now - last), 100);
      last = now;
      if (dt > 0) frames.push(dt);
      const smooth = fpsReady(frames);
      const share = loadShare(smooth);
      const ready = share >= 1;
      if (litAt) {
        if (elapsed < duration) elapsed += dt;
        else if (!ready && held < INTRO_HOLD_MAX_MS) held += dt;
        else elapsed = duration;
      }

      /* Climb with the pull-back. Real checks only hold the last stretch, so one unfinished check cannot freeze the bar. */
      let target = 0;
      if (litAt) {
        target = pacedLoad(elapsed / duration);
        if (!ready && elapsed >= duration) {
          target = Math.min(0.97, 0.93 + (held / 2800) * 0.04);
        }
        if (ready && elapsed >= duration) {
          if (!finishAt) {
            finishAt = now;
            finishFrom = painted;
          }
          const u = Math.min(1, (now - finishAt) / (reduceMotion ? 180 : 320));
          target = finishFrom + (1 - finishFrom) * (1 - (1 - u) ** 2);
        } else if (!ready) {
          target = Math.min(target, 0.97);
        }
      }
      const follow = Math.min(1, dt / (reduceMotion ? 60 : 80));
      painted += (target - painted) * follow;
      if (target >= 1 && target - painted < 0.004) painted = 1;
      if (painted < 0.002) painted = 0;
      const progress = Math.max(0, Math.min(1, painted));
      const railWidth = railRef.current?.clientWidth ?? 0;
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${progress.toFixed(4)})`;
      if (emberRef.current) {
        emberRef.current.style.transform = `translate3d(${(railWidth * progress).toFixed(1)}px, 0, 0)`;
        emberRef.current.style.opacity = progress > 0.01 && progress < 1 ? '1' : '0';
      }
      const pct = Math.round(progress * 100);
      if (countRef.current && pct !== shown) {
        shown = pct;
        countRef.current.textContent = pct >= 100 ? 'READY' : `LOADING ${pct}%`;
      }
      if (freezeMs != null && litAt && elapsed >= freezeMs) {
        intro?.pause(freezeMs / 1000);
        return;
      }
      if (litAt && elapsed >= duration && ((ready && painted >= 1) || held >= INTRO_HOLD_MAX_MS)) {
        fly();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    root.classList.add('is-loading');
    raf = requestAnimationFrame(tick);

    const begin = () => {
      if (cancelled) return;
      if (!reduceMotion) {
        intro = buildIntro(root);
        tweens.push(intro);
      }
      root.classList.add('is-lit');
      startedAt = performance.now();
      litAt = startedAt;
      if (freezeMs == null) playSignature();
    };

    /* Nothing is lit until the first pass is decoded, so the leather never pops in. */
    const art = [...root.querySelectorAll<HTMLImageElement>('img[data-splash-art]')];
    void withTimeout(Promise.all(art.map((img) => img.decode())), ART_WAIT_MAX_MS).then(begin);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      timers.forEach((id) => window.clearTimeout(id));
      tweens.forEach((t) => t.kill());
    };
  }, [reduceMotion]);

  if (done) return null;

  return (
    <div
      ref={rootRef}
      className={`oneb-intro oneb-intro--run cs${reduceMotion ? ' cs--reduced' : ''}`}
      role="presentation"
      aria-hidden="true"
    >
      <div className="cs__scene">
        <div className="cs__push">
          <div className="cs__art cs__art--left">
            <Leather pass="left" eager />
          </div>
          {!reduceMotion ? (
            <>
              <div className="cs__art cs__art--right">
                <Leather pass="right" />
              </div>
            </>
          ) : null}
        </div>
        <div className="cs__dark" />
        <div className="cs__glare cs__glare--left" />
        <div className="cs__glare cs__glare--right" />
        <div className="cs__vignette" />
      </div>

      <div className="cs__stage">
        <div className="cs__surge" />
        <div ref={brandRef} className="cs__brand">
          <div className="cs__brand-in">
            <div className="cs__line cs__line--logo">
              <p className="rh9-logo cs__win cs__win--logo">
                <span className="cs__win-in">
                  <span className="rh9-logo__word">
                    {WORDMARK.map((ch, i) =>
                      ch === ' ' ? (
                        <span key={i} className="rh9-logo__gap" />
                      ) : (
                        <span key={i} className="rh9-logo__mask">
                          <span className="rh9-logo__char">{ch}</span>
                        </span>
                      ),
                    )}
                  </span>
                </span>
              </p>
              <span className="cs__blade cs__blade--logo" />
            </div>
            <div className="cs__line cs__line--tag">
              <p className="rh9-tagline cs__win cs__win--tag">
                <span className="cs__win-in">
                  <span className="rh9-tagline__word rh9-tagline__chase">CHASE</span>
                  <span className="rh9-tagline__word rh9-tagline__amt">$1 BILLION</span>
                </span>
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="cs__load">
        <span ref={railRef} className="cs__rail">
          <span ref={fillRef} className="cs__fill" />
          <span ref={emberRef} className="cs__ember" />
        </span>
        <span ref={countRef} className="cs__count">
          LOADING 0%
        </span>
      </div>
    </div>
  );
}
