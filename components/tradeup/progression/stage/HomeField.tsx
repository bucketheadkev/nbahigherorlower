'use client';

import { useEffect, useRef, type RefObject } from 'react';

/** Home's plate geometry (TradeUpHome): the centre circle's place on the 9:16 court plate. */
const PLATE_SPOT = { x: 0.503, y: 0.482 };
const PLATE_RATIO = 9 / 16;

/**
 * Home's own background (`.rh9-bg` and its layers), reused as is. The court's centre circle is
 * locked under `anchor`, the way Home locks it under the ball.
 */
export function HomeField({ anchor }: { anchor?: RefObject<HTMLElement | null> }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = root.current;
    const plate = host?.querySelector<HTMLElement>('.rh9-plate');
    const target = anchor?.current;
    if (!host || !plate || !target) return;
    const place = () => {
      const s = host.getBoundingClientRect();
      const d = target.getBoundingClientRect();
      if (!s.width || !s.height) return;
      const h = Math.max(s.height * 1.12, (s.width * 1.06) / PLATE_RATIO);
      const w = h * PLATE_RATIO;
      const cx = d.left - s.left + d.width / 2;
      const cy = d.bottom - s.top - Math.min(64, d.height * 0.26);
      plate.style.width = `${w.toFixed(1)}px`;
      plate.style.height = `${h.toFixed(1)}px`;
      plate.style.left = `${Math.min(0, Math.max(s.width - w, cx - w * PLATE_SPOT.x)).toFixed(1)}px`;
      plate.style.top = `${Math.min(0, Math.max(s.height - h, cy - h * PLATE_SPOT.y)).toFixed(1)}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(host);
    observer.observe(target);
    return () => observer.disconnect();
  }, [anchor]);

  return (
    <div ref={root} className="rh9-bg" aria-hidden>
      <div className="rh9-plate">
        <div className="rh9-plate__floor" />
        <div className="rh9-plate__spot" />
      </div>
      <div className="rh9-cone" />
      <div className="rh9-bg__shade" />
    </div>
  );
}
