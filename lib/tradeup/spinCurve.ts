/**
 * The one motion curve of the Team / Era spin. The drums turn by it, the haptics tick by it, and
 * `scripts/generate-sound-palette.mjs` renders the ratchet clicks from it, so what you see, hear
 * and feel is the same wheel. Change it and re-render: `node scripts/generate-sound-palette.mjs --wheel`.
 *
 * Plain functions and erasable types only: Node imports this file directly.
 */

/** A full spin, from the tap to the last reel locking. */
export const SPIN_MS = 1650;
/** With both reels running, Team locks this early and Era lands on the full spin. */
export const FIRST_REEL_MS = 1290;
/** The drum rocks past its stop and drops back into it, after the lock. */
export const SPIN_SETTLE_MS = 150;

/** Labels around one drum, and how many of them pass the window in a spin. */
export const DRUM_FACES = 12;
export const DRUM_TRAVEL = 28;

const RAMP = 0.08;
const CRUISE_END = 0.36;
const DECEL = 1.3;
/** Share of full speed left at the lock, so the reel clicks home instead of dying. */
const END_SPEED = 0.05;
const WINDUP = 0.07;
const WINDUP_FACES = 0.16;
const SETTLE_FACES = 0.1;

const SLOW = 1 - CRUISE_END;
const AREA = RAMP / 2 + (CRUISE_END - RAMP) + SLOW * (END_SPEED + (1 - END_SPEED) / (DECEL + 1));

/** Faces passed at `u` (0 = tap, 1 = lock). Starts with a tiny pull back, like a cocked spring. */
export function spinPosition(u: number): number {
  const t = Math.min(1, Math.max(0, u));
  let area: number;
  if (t < RAMP) area = (t * t) / (2 * RAMP);
  else if (t < CRUISE_END) area = RAMP / 2 + (t - RAMP);
  else {
    const left = (1 - t) / SLOW;
    area = AREA - SLOW * (END_SPEED * left + ((1 - END_SPEED) * left ** (DECEL + 1)) / (DECEL + 1));
  }
  const pull = t < WINDUP ? WINDUP_FACES * Math.sin((Math.PI * t) / WINDUP) : 0;
  return (DRUM_TRAVEL * area) / AREA - pull;
}

/** Speed at `u`, where 1 is full speed. */
export function spinSpeed(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < RAMP) return u / RAMP;
  if (u < CRUISE_END) return 1;
  return END_SPEED + (1 - END_SPEED) * ((1 - u) / SLOW) ** DECEL;
}

/** Faces past the stop, `s` = 0..1 through the settle. */
export function settlePosition(s: number): number {
  return SETTLE_FACES * Math.sin(Math.PI * Math.min(1, s * 1.15)) * (1 - s);
}

/** Every moment (0..1) an edge between two labels crosses the pointer. */
export function spinTicks(): number[] {
  const ticks: number[] = [];
  for (let face = 0; face < DRUM_TRAVEL; face += 1) {
    let lo = WINDUP;
    let hi = 1;
    if (spinPosition(lo) > face + 0.5) lo = 0;
    for (let i = 0; i < 30; i += 1) {
      const mid = (lo + hi) / 2;
      if (spinPosition(mid) < face + 0.5) lo = mid;
      else hi = mid;
    }
    ticks.push(hi);
  }
  return ticks;
}
