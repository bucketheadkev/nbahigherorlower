'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { INTRO_MARKS, INTRO_THROW, introSpinSpeed, introSpinTurns, introThrowSpin } from '@/lib/tradeup/introClock';
import { createIntroBall, INTRO_BALL_FILL, type IntroBall } from './introBall';

/** What Home shows first. Decoded behind the intro so nothing pops in as the ball lands. */
const HOME_ART = ['/images/home-v10/rh10-court@2x.webp', '/images/home-v11/ball.webp'];

/** Loader clock: when it runs out (and Home is ready) the ball is thrown. */
export const INTRO_TOTAL_MS = INTRO_MARKS.handoff;

/**
 * Longest the ball keeps spinning for a slow load. Only real loading may hold the intro — never a
 * frame-rate reading: a phone in Low Power Mode runs at 30 and would always wait the full time.
 */
export const INTRO_HOLD_MAX_MS = 2500;

/** Longest the first lit frame waits for the ball to be built. */
const BUILD_WAIT_MAX_MS = 400;
/** Everything around the loader clock that failsafes must allow for. */
export const INTRO_MARGIN_MS = BUILD_WAIT_MAX_MS + INTRO_THROW.end + 600;

const REDUCED_TOTAL_MS = 720;

const WORDMARK = ['1', 'B', ' ', 'R', 'U', 'N'];

function homeMounted(): boolean {
  return Boolean(
    document.querySelector('.run-home .rh9-brand') && document.querySelector('.run-home .rh9-vault__orb'),
  );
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

/** The intro score. Everything is transform / opacity on a handful of layers. */
function buildIntro(root: HTMLElement): gsap.core.Timeline {
  const q = gsap.utils.selector(root);
  const w = window.innerWidth;
  const h = window.innerHeight;
  const at = (ms: number) => ms / 1000;
  const M = INTRO_MARKS;
  const ball = q('.cs__ball');
  const size = (ball[0] as HTMLElement).offsetWidth;
  const travel = at(M.arrive - M.enter);

  const tl = gsap.timeline();

  /* Navy, then the arena finds the ball. */
  tl.to(q('.cs__sky'), { opacity: 1, duration: 1.3, ease: 'sine.inOut' }, at(M.enter));

  /* In from the top left, close to the camera, falling back to the middle of the frame. */
  tl.fromTo(ball, { x: -(w / 2 + size * 0.95) }, { x: 0, duration: travel, ease: 'power2.out' }, at(M.enter))
    .fromTo(ball, { y: -(h * 0.4 + size * 0.7) }, { y: 0, duration: travel, ease: 'sine.out' }, at(M.enter))
    .fromTo(ball, { scale: 1.7 }, { scale: 1, duration: travel, ease: 'power2.out' }, at(M.enter))
    /* It leans at the camera as the speed builds. */
    .to(ball, { scale: 1.09, duration: at(M.handoff - M.arrive), ease: 'power1.in' }, at(M.arrive))
    .to(q('.cs__glow'), { opacity: 1, scale: 1, duration: at(M.windTo - M.windFrom), ease: 'power1.in' }, at(M.windFrom));

  /* A blade of light cuts the wordmark in; it lands with weight. */
  const blade = { duration: at(M.logoLock - M.blade), ease: 'power2.inOut' };
  tl.fromTo(q('.cs__win--logo'), { xPercent: -104, skewX: -14 }, { xPercent: 0, ...blade }, at(M.blade))
    .fromTo(q('.cs__win--logo .cs__win-in'), { xPercent: 104, skewX: 14 }, { xPercent: 0, ...blade }, at(M.blade))
    .fromTo(q('.cs__blade--logo'), { x: 0, skewX: -14 }, { x: () => q('.cs__line--logo')[0]?.offsetWidth ?? w * 0.6, ...blade }, at(M.blade))
    .to(q('.cs__blade--logo'), { opacity: 1, duration: 0.08, ease: 'none' }, at(M.blade))
    .to(q('.cs__blade--logo'), { opacity: 0, duration: 0.2, ease: 'power1.in' }, at(M.logoLock - 60))
    .fromTo(q('.cs__line--logo'), { scale: 1.16 }, { scale: 1, duration: blade.duration, ease: 'power3.in' }, at(M.blade))
    .fromTo(q('.cs__surge'), { opacity: 0, scale: 0.7 }, { opacity: 0.8, scale: 1, duration: 0.09, ease: 'power2.out' }, at(M.logoLock))
    .to(q('.cs__surge'), { opacity: 0.12, scale: 1.22, duration: 0.9, ease: 'power2.out' }, at(M.logoLock + 90))
    .set(q('.cs__win--logo, .cs__win--logo .cs__win-in'), { overflow: 'visible', skewX: 0 }, at(M.logoLock + 60))
    .fromTo(q('.cs__win--tag'), { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.42, ease: 'power2.out' }, at(M.tagline));

  return tl;
}

/**
 * Launch intro: a game ball comes in over the top-left corner, winds up until its seams blur, then
 * throws itself at the camera and down onto Home's floor. The wordmark flies to its Home position.
 */
export function BallionSplash({ onDone, onHandoff, reduceMotion = false, appReady = true }: BallionSplashProps) {
  const [done, setDone] = useState(introFinishedThisLoad);
  const onDoneRef = useRef(onDone);
  const onHandoffRef = useRef(onHandoff);
  const appReadyRef = useRef(appReady);
  const finishedRef = useRef(introFinishedThisLoad);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const brandRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const flatRef = useRef<HTMLImageElement | null>(null);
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
    let ball: IntroBall | null = null;

    let handedOff = false;
    const handOff = () => {
      if (handedOff) return;
      handedOff = true;
      cancelAnimationFrame(raf);
      finishedRef.current = true;
      introFinishedThisLoad = true;
      clearModuleFailsafe();
      clearBootVeil();
      setDone(true);
      onDoneRef.current();
      ball?.dispose();
      ball = null;
    };

    if (finishedRef.current || introFinishedThisLoad || !root) {
      handOff();
      return;
    }

    const freezeMs = readFreezeMs();
    const duration = reduceMotion ? REDUCED_TOTAL_MS : INTRO_TOTAL_MS;
    if (freezeMs == null) armModuleFailsafe(handOff, duration + INTRO_HOLD_MAX_MS + INTRO_MARGIN_MS);

    const q = gsap.utils.selector(root);
    let audio: typeof import('@/lib/tradeup/gameAudio') | null = null;
    let litAt = 0;
    const playSignature = () => {
      if (!audio || !litAt || cancelled || reduceMotion || finishedRef.current) return;
      audio.playSplashSignatureSound((performance.now() - litAt) / 1000);
    };
    if (!reduceMotion) {
      void import('@/lib/tradeup/gameAudio').then((mod) => {
        if (cancelled) return;
        audio = mod;
        mod.warmSplashSounds();
        playSignature();
      });
    }

    /* The spin has its own clock: real seconds since the first lit frame, then since the throw. */
    let thrown: { at: number; turns: number; speed: number } | null = null;
    let last = performance.now();
    const paintBall = (now: number, dt: number) => {
      if (!litAt) return;
      const sec = freezeMs != null ? Math.min(freezeMs, now - litAt) / 1000 : (now - litAt) / 1000;
      const since = thrown ? (now - thrown.at) / 1000 : 0;
      const spin = thrown
        ? introThrowSpin(thrown.turns, thrown.speed, since)
        : { turns: introSpinTurns(sec), speed: introSpinSpeed(sec) };
      /* Shutter open for a little over half of each frame. */
      const blur = spin.speed * Math.min(Math.max(dt, 8), 34) * 0.00058;
      const mood = thrown ? 1 - Math.min(1, since / (INTRO_THROW.contact / 1000)) : 1;
      if (ball) ball.draw(spin.turns, blur, mood);
      else if (flatRef.current) flatRef.current.style.transform = `rotate(${(spin.turns * 360) % 360}deg)`;
    };

    /** The throw: at the camera, then down onto Home's floor. */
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
      onHandoffRef.current?.();
      root.style.pointerEvents = 'none';
      const launch = (now: number) => {
        const target = homeBrandRect();
        const orb = document.querySelector<HTMLElement>('.run-home .rh9-vault__orb')?.getBoundingClientRect();
        if (!target) {
          handOff();
          return;
        }
        if (reduceMotion) {
          tweens.push(gsap.to(q('.cs__scene, .cs__load'), { opacity: 0, duration: 0.18, ease: 'none', onComplete: handOff }));
          later(handOff, 500);
          return;
        }
        const box = q('.cs__ball')[0] as HTMLElement;
        const T = INTRO_THROW;
        const at = (ms: number) => ms / 1000;
        const sec = (now - litAt) / 1000;
        thrown = { at: now, turns: introSpinTurns(sec), speed: introSpinSpeed(sec) };
        const seat = orb?.width
          ? {
              x: orb.left + orb.width / 2 - (box.offsetLeft + box.offsetWidth / 2),
              y: orb.top + orb.height / 2 - (box.offsetTop + box.offsetHeight / 2),
              scale: orb.width / (box.offsetWidth * INTRO_BALL_FILL),
            }
          : { x: 0, y: 0, scale: 0.6 };
        const fall = at(T.contact - T.surge);
        const hop = (from: number, to: number, height: number) =>
          gsap
            .timeline()
            .to(box, { y: seat.y - height, duration: at(to - from) / 2, ease: 'power2.out' })
            .to(box, { y: seat.y, duration: at(to - from) / 2, ease: 'power2.in' });
        const d = brandDelta(brand.getBoundingClientRect(), target);
        audio?.playSplashHandoffSound();
        tweens.push(
          gsap
            .timeline({ onComplete: handOff })
            .to(q('.cs__load'), { opacity: 0, y: 6, duration: 0.16, ease: 'power1.in' }, 0)
            .to(q('.cs__surge, .cs__glow'), { opacity: 0, duration: 0.24, ease: 'none' }, 0)
            .to(box, { scale: 1.95, y: -window.innerHeight * 0.03, duration: at(T.surge), ease: 'power2.out', overwrite: true }, 0)
            .to(q('.cs__scene'), { opacity: 0, duration: 0.3, ease: 'sine.inOut' }, at(T.surge) - 0.08)
            .to(brand, { x: d.x, y: d.y, scale: d.scale, duration: at(T.contact), ease: 'power3.inOut', force3D: true }, 0.04)
            /* Depth goes first, then gravity: it shrinks away and drops. */
            .to(box, { x: seat.x, scale: seat.scale, duration: fall, ease: 'power2.inOut' }, at(T.surge))
            .to(box, { y: seat.y, duration: fall, ease: 'power2.in' }, at(T.surge))
            .to(q('.cs__ball-in'), { keyframes: [{ scaleX: 1.05, scaleY: 0.91, duration: 0.05 }, { scaleX: 1, scaleY: 1, duration: 0.14 }], ease: 'sine.out' }, at(T.contact) - 0.01)
            .add(hop(T.contact, T.bounce2, seat.scale * box.offsetWidth * 0.2), at(T.contact))
            .add(hop(T.bounce2, T.bounce3, seat.scale * box.offsetWidth * 0.05), at(T.bounce2))
            /* Home's ball is showing underneath by now. */
            .to(box, { opacity: 0, duration: at(T.end - T.swap) - 0.04, ease: 'sine.inOut' }, at(T.swap) + 0.04),
        );
        later(handOff, T.end + 500);
        const spin = (t: number) => {
          if (cancelled || handedOff) return;
          paintBall(t, t - last);
          last = t;
          raf = requestAnimationFrame(spin);
        };
        spin(now);
      };
      /* Home, chrome and dock commit first; the throw starts on a clean frame after them. */
      let settle = 3;
      const wait = (now: number) => {
        if (cancelled) return;
        paintBall(now, now - last);
        last = now;
        settle -= 1;
        if (settle > 0) raf = requestAnimationFrame(wait);
        else launch(now);
      };
      raf = requestAnimationFrame(wait);
    };

    let artReady = false;
    void Promise.all(HOME_ART.map(decodeUrl)).then(() => {
      artReady = true;
    });

    let intro: gsap.core.Timeline | null = null;
    let elapsed = 0;
    let held = 0;
    let shown = -1;
    let painted = 0;
    const tick = (now: number) => {
      if (cancelled) return;
      const dt = Math.min(Math.max(0, now - last), 100);
      last = now;
      const ready = artReady && appReadyRef.current && homeMounted();
      if (litAt) {
        if (elapsed < duration) elapsed += dt;
        else held += dt;
      }
      paintBall(now, dt);

      const leave = litAt > 0 && elapsed >= duration && (ready || held >= INTRO_HOLD_MAX_MS);
      /* Runs with the clock. A slow load uses up the last tenth, so the number keeps moving. */
      const u = Math.min(1, elapsed / duration);
      const climb = 1 - (1 - u) ** 1.25;
      const target = ready ? climb : Math.min(climb, 0.9 + 0.09 * Math.min(1, held / INTRO_HOLD_MAX_MS));
      painted = leave ? 1 : painted + (target - painted) * Math.min(1, dt / 70);
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${painted.toFixed(4)})`;
      if (emberRef.current) {
        const rail = railRef.current?.clientWidth ?? 0;
        emberRef.current.style.transform = `translate3d(${(rail * painted).toFixed(1)}px, 0, 0)`;
        emberRef.current.style.opacity = painted > 0.01 && painted < 1 ? '1' : '0';
      }
      const pct = Math.round(painted * 100);
      if (countRef.current && pct !== shown) {
        shown = pct;
        countRef.current.textContent = pct >= 100 ? 'READY' : `LOADING ${pct}%`;
      }
      if (freezeMs != null && litAt && elapsed >= freezeMs) {
        intro?.pause(freezeMs / 1000);
        return;
      }
      if (leave) {
        fly();
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    const begin = () => {
      if (cancelled || litAt) return;
      if (!reduceMotion) {
        intro = buildIntro(root);
        tweens.push(intro);
      }
      root.classList.add('is-lit');
      litAt = performance.now();
      last = litAt;
      if (freezeMs == null) playSignature();
    };

    /* Build the ball on the plain navy opening, where a slow frame cannot be seen. */
    raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        const canvas = canvasRef.current;
        if (canvas && !reduceMotion) {
          ball = createIntroBall(canvas, canvas.offsetWidth);
          if (ball) ball.draw(0, 0, 1);
          else root.classList.add('is-flat');
        }
        raf = requestAnimationFrame((now) => {
          begin();
          tick(now);
        });
      });
    });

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
        <div className="cs__sky" />
      </div>

      {!reduceMotion ? (
        <div className="cs__ball">
          <span className="cs__glow" />
          <span className="cs__ball-in">
            <canvas ref={canvasRef} className="cs__canvas" />
            {/* Only shown when the device has no WebGL. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={flatRef} className="cs__flat" src="/images/home-v11/ball.webp" alt="" draggable={false} />
          </span>
        </div>
      ) : null}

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
          <span className="cs__rail-clip">
            <span ref={fillRef} className="cs__fill" />
          </span>
          <span ref={emberRef} className="cs__ember" />
        </span>
        <span ref={countRef} className="cs__count">
          LOADING 0%
        </span>
      </div>
    </div>
  );
}
