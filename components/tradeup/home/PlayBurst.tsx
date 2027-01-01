'use client';

import gsap from 'gsap';
import { CAP_TRAVEL } from './HomeCtaFace';

/** Degrees, clockwise from the right. Mostly up and out: the button sits near the bottom of the screen. */
const SPARKS = [-172, -156, -139, -121, -104, -88, -72, -55, -38, -22, -7, 14, 166];

/** What leaves the PLAY button when it fires. Styles in app/home-cta.css. Portaled to body by TradeUpHome. */
export function PlayBurst() {
  return (
    <div className="pburst" aria-hidden>
      <span className="pburst__flood" />
      <span className="pburst__wave" />
      <span className="pburst__wave" />
      {SPARKS.map((deg) => (
        <span key={deg} className="pburst__spark" />
      ))}
    </div>
  );
}

/**
 * 0 ms    the cap hits bottom
 * 50 ms   it springs up white-hot, the triangle kicks forward, a ring and sparks leave the edge
 * 120 ms  light floods out of the button and fills the screen
 * 310 ms  navy closes over it, solid by 450 ms, when Classic opens
 * Call inside contextSafe. False when the pieces are missing, so the caller can fall back.
 */
export function playBurst(root: HTMLElement): boolean {
  const btn = root.querySelector<HTMLElement>('.rh9-actions .rh9-cta--play');
  const cap = btn?.querySelector<HTMLElement>('.hcta__cap');
  const burst = document.querySelector<HTMLElement>('.pburst');
  const veil = document.querySelector<HTMLElement>('.rh9-play-veil');
  if (!btn || !cap || !burst || !veil) return false;

  const q = gsap.utils.selector(burst);
  const { left, top, width, height } = btn.getBoundingClientRect();
  gsap.set(burst, { left, top, width, height, autoAlpha: 1 });
  gsap.killTweensOf([btn, cap]);

  const hit = 0.05;
  const tl = gsap.timeline();
  tl.to(cap, { yPercent: CAP_TRAVEL, duration: hit, ease: 'power2.in' }, 0)
    .to(cap, { yPercent: -3, duration: 0.26, ease: 'back.out(3)' }, hit)
    .to(btn, { scale: 1.07, y: -3, duration: 0.22, ease: 'back.out(2.6)' }, hit)
    .fromTo(btn.querySelector('.hcta__hot'), { opacity: 0.95 }, { opacity: 0, duration: 0.3, ease: 'power2.out', immediateRender: false }, hit)
    .to(btn.querySelector('.hcta__tri'), { keyframes: { x: [0, width * 0.05, 0], scale: [1, 1.32, 1.1] }, transformOrigin: '50% 50%', duration: 0.3, ease: 'power2.out' }, hit);

  q('.pburst__wave').forEach((ring, i) => {
    const grow = i ? 150 : 74;
    tl.fromTo(
      ring,
      { scaleX: 1, scaleY: 1, opacity: i ? 0.5 : 1 },
      { scaleX: (width + grow) / width, scaleY: (height + grow) / height, opacity: 0, duration: i ? 0.38 : 0.3, ease: 'power2.out', immediateRender: false },
      hit + i * 0.05,
    );
  });

  q('.pburst__spark').forEach((spark, i) => {
    const rad = (SPARKS[i]! * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    /* Start on the button's edge, not its middle. */
    const edge = Math.min(width / 2 / Math.max(0.01, Math.abs(cos)), height / 2 / Math.max(0.01, Math.abs(sin)));
    const reach = edge + (i % 3 === 0 ? 150 : i % 3 === 1 ? 105 : 78);
    tl.fromTo(
      spark,
      { x: cos * edge, y: sin * edge, rotation: SPARKS[i], scaleX: 1.3, opacity: 1 },
      { x: cos * reach, y: sin * reach, scaleX: 0.25, duration: 0.34, ease: 'power3.out', immediateRender: false },
      hit,
    ).to(spark, { opacity: 0, duration: 0.14, ease: 'none' }, hit + 0.2);
  });

  tl.fromTo(q('.pburst__flood'), { scale: 0.3, opacity: 0 }, { scale: 5.4, duration: 0.28, ease: 'power1.in', immediateRender: false }, 0.12)
    .to(q('.pburst__flood'), { opacity: 1, duration: 0.12, ease: 'none' }, 0.12)
    .fromTo(veil, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.14, ease: 'power1.inOut' }, 0.31);
  return true;
}
