'use client';

import { useLayoutEffect, useRef } from 'react';

/**
 * Home's two push buttons (app/home-cta.css): a solid cap standing on its own side. TradeUpHome slides
 * `.hcta__cap` down over `.hcta__side`. The accessible name is on the button.
 */

/** How far the cap goes down, as a percentage of its own height. */
export const CAP_TRAVEL = 11.3;

/**
 * One word, as large as `width` and `max` allow (both in --u). The display face is much narrower on an iPhone
 * than its stand-in elsewhere, so a fixed size would leave the button half empty on one of them.
 */
export function Word({ children, width, max }: { children: string; width: number; max: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const perSize = el.offsetWidth / parseFloat(getComputedStyle(el).fontSize);
    if (perSize > 0) el.style.setProperty('--word', String(Math.min(max, width / perSize)));
  }, [children, width, max]);
  return (
    <span ref={ref} className="hcta__word">
      {children}
    </span>
  );
}

export function PlayFace({ label }: { label: string }) {
  return (
    <span className="hcta hcta--play" aria-hidden>
      <span className="hcta__glow" />
      <span className="hcta__side" />
      <span className="hcta__cap">
        <span className="hcta__light" />
        <span className="hcta__hot" />
        <svg className="hcta__tri" viewBox="0 0 26 30">
          <path className="hcta__tri-side" d="M4.500 4.300v21.400L22.300 15z" transform="translate(0 2.3)" />
          <path d="M4.500 4.300v21.400L22.300 15z" />
        </svg>
        <Word width={134} max={52}>
          {label}
        </Word>
      </span>
    </span>
  );
}

export function ModesFace({ label }: { label: string }) {
  return (
    <span className="hcta hcta--modes" aria-hidden>
      <span className="hcta__glow" />
      <span className="hcta__side" />
      <span className="hcta__cap">
        <Word width={84} max={34}>
          {label}
        </Word>
      </span>
    </span>
  );
}
