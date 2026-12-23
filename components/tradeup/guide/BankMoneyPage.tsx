'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import type { GuideCopy } from '@/lib/i18n/guides';
import { formatCash } from '@/lib/tradeup/bank';
import { WALL_OF_FAME_GOAL, wallBankProgress } from '@/lib/tradeup/wallOfFame';
import { WallOfFameGlyph } from '../WallOfFameGlyph';
import { guideReducedMotion } from './reducedMotion';

const EXAMPLE_TEAM = 1_075_000_000;
const COUNT_MS = 1100;

/* The centre circle painted in noads/arena.webp, seen from the stands. Its near edge is the track. */
const RING = { cx: 170, cy: 30, rx: 160, ry: 25.7 };
const NEAR_EDGE = `M${RING.cx - RING.rx} ${RING.cy}A${RING.rx} ${RING.ry} 0 0 0 ${RING.cx + RING.rx} ${RING.cy}`;

/** Points a given fraction of the way along the near edge, by length. */
const MARKS = (() => {
  const N = 400;
  const at = (i: number) => {
    const a = Math.PI - (Math.PI * i) / N;
    return { x: RING.cx + RING.rx * Math.cos(a), y: RING.cy + RING.ry * Math.sin(a) };
  };
  const run = [0];
  for (let i = 1; i <= N; i += 1) {
    const p = at(i - 1);
    const q = at(i);
    run.push(run[i - 1]! + Math.hypot(q.x - p.x, q.y - p.y));
  }
  return [0.25, 0.5, 0.75].map((f) => {
    const p = at(run.findIndex((len) => len >= run[N]! * f));
    return { f, x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) };
  });
})();

/** Counts up once, the first time the page is on screen with a known balance; later changes just show. */
function useCountUp(target: number | null, active: boolean): { value: number | null; started: boolean } {
  const [value, setValue] = useState<number | null>(null);
  const played = useRef(false);
  useEffect(() => {
    if (target == null || (!active && !played.current)) return;
    if (played.current || guideReducedMotion() || target === 0) {
      played.current = true;
      setValue(target);
      return;
    }
    let frame = 0;
    const from = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - from) / COUNT_MS));
      setValue(Math.round(target * (1 - (1 - p) ** 4)));
      if (p < 1) frame = requestAnimationFrame(tick);
      else played.current = true;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, active]);
  return { value, started: value != null };
}

export function BankMoneyPage({ copy, active }: { copy: GuideCopy['bank']; active: boolean }) {
  const { state } = useAccountAuth();
  const balance = useBankBalance(state.status);
  const { value, started } = useCountUp(balance, active);

  const { fill, pct } = wallBankProgress(balance ?? 0, false);
  const reached = fill >= 1;
  const label = balance == null ? '' : formatCash(balance);
  const pctLabel = `${pct > 0 && pct < 10 ? pct.toFixed(1) : Math.floor(pct)}%`;

  return (
    <>
      <section className="gg-bank" aria-label={`${copy.yours}: ${label || '—'}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="gg-bank__arena" src="/images/noads/arena.webp" alt="" draggable={false} />
        <h2 className="gg-bank__label">{copy.yours}</h2>
        <p className="gg-bank__value gg-money" style={{ '--n': Math.max(9, label.length) } as CSSProperties} aria-hidden>
          {value == null ? '—' : formatCash(value)}
        </p>
        <svg className="gg-ring" viewBox="0 0 340 64" aria-hidden>
          <path className="gg-ring__track" d={NEAR_EDGE} />
          <path
            className="gg-ring__fill"
            d={NEAR_EDGE}
            pathLength={1}
            style={{ strokeDashoffset: started ? 1 - fill : 1, opacity: fill > 0 ? 1 : 0 }}
          />
          {MARKS.map((m) => (
            <circle key={m.f} className={fill >= m.f ? 'is-passed' : undefined} cx={m.x} cy={m.y} r="2.6" />
          ))}
        </svg>
        <WallOfFameGlyph className="gg-bank__wall" />
        <p className="gg-bank__ends">
          <span>{balance == null ? '' : reached ? copy.reached : copy.progress(pctLabel)}</span>
          <span>{copy.goal}</span>
        </p>
      </section>

      <p className="gg-lead gg-bank__lead">{copy.lead}</p>

      <dl className="gg-terms">
        {copy.terms.map((term) => (
          <div key={term.name}>
            <dt>{term.name}</dt>
            <dd>{term.line}</dd>
          </div>
        ))}
      </dl>

      <section className="gg-sec">
        <header className="gg-sec__head">
          <h3>{copy.rolloverTitle}</h3>
          <span>{copy.example}</span>
        </header>
        <dl className="gg-ledger">
          <div>
            <dt>{copy.ledger[0]}</dt>
            <dd>{formatCash(EXAMPLE_TEAM)}</dd>
          </div>
          <div>
            <dt>{copy.ledger[1]}</dt>
            <dd>{formatCash(WALL_OF_FAME_GOAL)}</dd>
          </div>
          <div className="is-total">
            <dt>{copy.ledger[2]}</dt>
            <dd className="gg-money">+{formatCash(EXAMPLE_TEAM - WALL_OF_FAME_GOAL)}</dd>
          </div>
        </dl>
      </section>

      <section className="gg-sec">
        <header className="gg-sec__head">
          <h3>{copy.earnTitle}</h3>
        </header>
        <dl className="gg-ways">
          {copy.ways.map((way) => (
            <div key={way.name}>
              <dt>{way.name}</dt>
              <dd>{way.line}</dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="gg-text gg-bank__best">{copy.best}</p>
    </>
  );
}
