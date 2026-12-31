/**
 * The one clock of the Classic evaluation. The value machine turns by it, the haptics tick by it, and
 * `scripts/generate-sound-palette.mjs` renders the ec_* cues from it. Change it and re-render those cues.
 *
 * Plain functions and erasable types only: Node imports this file directly.
 */

/** The arena turns over like a reel: court out, bowl in. */
export const ROLL_MS = 900;
/** Share of the roll at which the new face locks; the rest is the rock back into place. */
export const ROLL_LOCK = 0.8;

/** First card, measured from the start of the roll. */
export const FIRST_CARD_MS = 1080;
export const STEP_GAP_MS = 510;
/** A card turns in for this long before it hits its seat and the wheels start. */
export const CARD_SEAT_MS = 130;
export const STEP_COUNT_MS = 350;
export const FINAL_COUNT_MS = 1600;
/** Extra held beat before the fifth card (four-player total of exactly $790M). */
export const SUSPENSE_MS = 640;

/** $1B: held at $999,999,999, then every wheel rolls over, then the 1 slams in. */
export const BRINK_MS = 360;
export const ROLLOVER_MS = 520;
export const ROLLOVER_STAGGER_MS = 34;
/** The four hits of the celebration, from the slam. Lights, plates and foil fire on them. */
export const WIN_BEATS_MS = [0, 480, 720, 960] as const;

/** The millions wheels finish here; the six low wheels lock left to right in what is left. */
const MILLIONS_END = 0.88;
const LOW_WHEELS = 6;
/** The last stretch always plays out over this many millions, so its clicks land where the sound has them. */
const TAIL = 30;
const END_SPEED = 0.07;

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Millions still to come at `u` (0..1) of a count that adds `delta` millions. */
export function millionsLeft(u: number, delta: number, final: boolean): number {
  const l = 1 - clamp(u / MILLIONS_END);
  if (!final) return delta * (END_SPEED * l + (1 - END_SPEED) * l ** 2.6);
  const tail = Math.min(TAIL, delta);
  return tail * (END_SPEED * l + (1 - END_SPEED) * l * l) + (delta - tail) * l ** 9;
}

/** When (0..1) low wheel `i` locks, 0 = hundred thousands. */
export function lowWheelLock(i: number): number {
  return MILLIONS_END + ((1 - MILLIONS_END) * (i + 1)) / LOW_WHEELS;
}

/** How far (0..1) low wheel `i` has turned at `u`. */
export function lowWheelTurn(u: number, i: number): number {
  const l = 1 - clamp(u / lowWheelLock(i));
  return 1 - (0.16 * l + 0.84 * l ** 1.5);
}

/** Every moment (0..1) a millions face crosses the pointer, no closer together than `minGap`. */
export function countTicks(final: boolean, minGap: number, delta = 200): number[] {
  const ticks: number[] = [];
  let last = -1;
  for (let left = delta - 0.5; left > 0; left -= 1) {
    let lo = 0;
    let hi = MILLIONS_END;
    for (let i = 0; i < 26; i += 1) {
      const mid = (lo + hi) / 2;
      if (millionsLeft(mid, delta, final) > left) lo = mid;
      else hi = mid;
    }
    if (hi - last < minGap) continue;
    ticks.push(hi);
    last = hi;
  }
  return ticks;
}

/** Degrees between two faces of the arena. */
export const ROLL_STEP = 62;

/** Angle turned at `u` (0..1): a small pull back, a fast turn, a hard stop and a short rock. */
export function rollAngle(u: number): number {
  const t = clamp(u);
  if (t >= ROLL_LOCK) {
    const s = (t - ROLL_LOCK) / (1 - ROLL_LOCK);
    return ROLL_STEP + 2.1 * Math.sin(Math.PI * Math.min(1, s * 1.2)) * (1 - s);
  }
  const s = t / ROLL_LOCK;
  const pull = s < 0.2 ? 1.6 * Math.sin((Math.PI * s) / 0.2) : 0;
  const e = s < 0.42 ? 0.5 * (s / 0.42) ** 2.6 : 1 - 0.5 * ((1 - s) / 0.58) ** 1.9;
  return ROLL_STEP * e - pull;
}
