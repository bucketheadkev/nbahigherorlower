'use client';

/* Dev-only: visual QA for Half-Court flight paths (make + miss). */

import { useEffect, useRef, useState } from 'react';
import { notFound } from 'next/navigation';
import {
  ShotFlight,
  buildFlightGeometry,
  computeCourtLayout,
  type ShotPlan,
} from '@/lib/tradeup/halfcourt/shotFlight';

const PLANS: { label: string; plan: ShotPlan }[] = [
  { label: 'swish', plan: { make: true, style: 'swish', side: 1, jitter: 0.35, errorHalfWidths: 0 } },
  { label: 'rattle-in', plan: { make: true, style: 'rattle-in', side: -1, jitter: 0.55, errorHalfWidths: 0.7 } },
  { label: 'front-rim', plan: { make: false, style: 'front-rim', side: 1, jitter: 0.45, errorHalfWidths: -1.1 } },
  { label: 'back-rim', plan: { make: false, style: 'back-rim', side: -1, jitter: 0.4, errorHalfWidths: 1.3 } },
  { label: 'board', plan: { make: false, style: 'board', side: 1, jitter: 0.6, errorHalfWidths: 2.6 } },
  { label: 'airball', plan: { make: false, style: 'airball', side: -1, jitter: 0.25, errorHalfWidths: -3 } },
];

export default function HalfCourtFlightQaPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [idx, setIdx] = useState(0);
  const [key, setKey] = useState(0);

  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 390;
    const h = 720;
    canvas.width = w * 2;
    canvas.height = h * 2;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(2, 0, 0, 2, 0, 0);

    const layout = computeCourtLayout(w, h);
    const geo = buildFlightGeometry(layout, { x: w / 2, y: h * 0.78, d: 110 }, 40);
    const flight = new ShotFlight(geo, { x: w / 2, y: h * 0.78, rot: -12 });
    const plan = PLANS[idx].plan;
    let confirmed = false;
    let raf = 0;
    let start = performance.now();
    const trail: { x: number; y: number }[] = [];

    const draw = (now: number) => {
      const t = now - start;
      if (!confirmed && t > 480) {
        flight.setOutcome(plan);
        confirmed = true;
      }
      const { frame, done } = flight.frame(now);
      trail.push({ x: frame.x, y: frame.y });
      if (trail.length > 180) trail.shift();

      ctx.fillStyle = '#03102c';
      ctx.fillRect(0, 0, w, h);

      // Rim
      ctx.strokeStyle = '#ffa06e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(geo.hoop.x, geo.hoop.rimTopY, geo.hoop.rimHalfW, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(geo.hoop.x - geo.hoop.rimHalfW, geo.hoop.rimTopY);
      ctx.lineTo(geo.hoop.x + geo.hoop.rimHalfW, geo.hoop.rimTopY);
      ctx.strokeStyle = '#fff';
      ctx.stroke();

      // Apex marker
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(geo.apex.x, geo.apex.y, 4, 0, Math.PI * 2);
      ctx.fill();

      // Trail
      if (trail.length > 1) {
        ctx.strokeStyle = 'rgba(56,189,248,0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(trail[0].x, trail[0].y);
        for (let i = 1; i < trail.length; i++) ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }

      // Ball
      ctx.save();
      ctx.translate(frame.x, frame.y);
      ctx.rotate((frame.rot * Math.PI) / 180);
      ctx.scale(frame.sx, frame.sy);
      ctx.globalAlpha = frame.opacity;
      ctx.fillStyle = frame.front ? '#f97316' : '#e2e8f0';
      ctx.beginPath();
      ctx.arc(0, 0, frame.d / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = '#fff';
      ctx.font = '600 14px system-ui';
      ctx.fillText(`${PLANS[idx].label}  t=${(t / 1000).toFixed(2)}s  ${done ? 'done' : confirmed ? 'branch' : 'rise'}`, 12, 24);
      ctx.fillText(`apex above rim: ${geo.apex.y < geo.hoop.rimTopY ? 'yes' : 'NO'}`, 12, 44);

      if (!done) raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [idx, key]);

  if (process.env.NODE_ENV === 'production') {
    notFound();
  }

  return (
    <main style={{ minHeight: '100dvh', background: '#010818', color: '#fff', padding: 16, fontFamily: 'system-ui' }}>
      <h1 style={{ fontSize: 18, margin: '0 0 12px' }}>Half-Court flight QA</h1>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        {PLANS.map((p, i) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setIdx(i);
              setKey((k) => k + 1);
            }}
            style={{
              padding: '8px 12px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.2)',
              background: i === idx ? '#e55622' : 'rgba(255,255,255,0.08)',
              color: '#fff',
            }}
          >
            {p.label}
          </button>
        ))}
        <button type="button" onClick={() => setKey((k) => k + 1)} style={{ padding: '8px 12px', borderRadius: 999 }}>
          Replay
        </button>
      </div>
      <canvas ref={canvasRef} style={{ borderRadius: 16, border: '1px solid rgba(255,255,255,0.12)' }} />
    </main>
  );
}
