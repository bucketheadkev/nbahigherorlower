'use client';

/** Deterministic spread so server and client markup match. */
const BUBBLES = Array.from({ length: 22 }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin((i + 1) * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return {
    left: 2 + r(1) * 96,
    size: 2 + Math.round(r(2) * 3.5),
    dur: 2.1 + r(3) * 1.9,
    delay: -r(4) * 4.2,
    drift: (r(5) - 0.5) * 28,
    alpha: 0.22 + r(6) * 0.38,
    green: r(7) > 0.55,
  };
});

/**
 * Tiny bubbles rising quickly over the arena — Home and Classic evaluation.
 * Transform/opacity only; compositor work, no paint thrash.
 */
export function HomeRisingBubbles() {
  return (
    <div className="rh5-bubbles" aria-hidden>
      {BUBBLES.map((b, i) => (
        <span
          key={i}
          className={`rh5-bubble${b.green ? ' rh5-bubble--green' : ' rh5-bubble--white'}`}
          style={{
            left: `${b.left.toFixed(2)}%`,
            width: b.size,
            height: b.size,
            animationDuration: `${b.dur.toFixed(2)}s`,
            animationDelay: `${b.delay.toFixed(2)}s`,
            ['--rh5-bubble-drift' as string]: `${b.drift.toFixed(1)}px`,
            ['--rh5-bubble-a' as string]: b.alpha.toFixed(2),
          }}
        />
      ))}
    </div>
  );
}
