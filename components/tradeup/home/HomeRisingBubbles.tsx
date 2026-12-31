'use client';

/**
 * Deterministic spread so server and client markup match.
 * Eight is enough to read as a field; twenty-two animated layers dropped phone frames on Home.
 */
const BUBBLES = Array.from({ length: 8 }, (_, i) => {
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
 * Tiny bubbles rising over the arena — Home, Classic draft / evaluation, Franchise.
 * Transform/opacity only; compositor work, no paint thrash.
 */
export function HomeRisingBubbles({
  tone = 'mixed',
  pace = 'fast',
}: {
  tone?: 'mixed' | 'white';
  pace?: 'fast' | 'slow';
}) {
  return (
    <div className={`rh5-bubbles${pace === 'slow' ? ' rh5-bubbles--slow' : ''}`} aria-hidden>
      {BUBBLES.map((b, i) => {
        const white = tone === 'white' || !b.green;
        const dur = pace === 'slow' ? b.dur * 3.4 : b.dur;
        return (
          <span
            key={i}
            className={`rh5-bubble${white ? ' rh5-bubble--white' : ' rh5-bubble--green'}`}
            style={{
              left: `${b.left.toFixed(2)}%`,
              width: b.size,
              height: b.size,
              animationDuration: `${dur.toFixed(2)}s`,
              animationDelay: `${b.delay.toFixed(2)}s`,
              ['--rh5-bubble-drift' as string]: `${b.drift.toFixed(1)}px`,
              ['--rh5-bubble-a' as string]: (pace === 'slow' ? Math.min(0.48, b.alpha * 0.9) : b.alpha).toFixed(2),
            }}
          />
        );
      })}
    </div>
  );
}
