/**
 * Launch intro clock. The picture (BallionSplash, TradeUpHome) and the sound
 * (scripts/generate-intro-sound.mjs) both read it, so a hit is always heard on the frame it lands.
 * After changing a number here, run: node scripts/generate-intro-sound.mjs
 */

/** ms from the first lit frame. */
export const INTRO_MARKS = {
  /** Ball clears the top-left corner. */
  enter: 120,
  /** Ball is centred. */
  arrive: 1120,
  /** The slow roll starts winding up. */
  windFrom: 700,
  /** Full speed. */
  windTo: 2250,
  blade: 1120,
  logoLock: 1500,
  tagline: 1640,
  handoff: 2700,
} as const;

/** ms from the throw. */
export const INTRO_THROW = {
  /** Ball has surged at the camera; from here it is hurled at Home. */
  surge: 270,
  /** Ball hits Home's floor. */
  contact: 740,
  /** Second and third floor contacts. */
  bounce2: 1030,
  bounce3: 1190,
  /** Home's own ball takes over, then the splash copy fades off it. */
  swap: 1230,
  end: 1400,
} as const;

/** Revolutions per second: rolling in, and wound up. */
const ROLL = 0.9;
const FULL = 6.5;

/** Speed of the ball `sec` after the first lit frame. */
export function introSpinSpeed(sec: number): number {
  const u = Math.min(1, Math.max(0, (sec * 1000 - INTRO_MARKS.windFrom) / (INTRO_MARKS.windTo - INTRO_MARKS.windFrom)));
  return ROLL + (FULL - ROLL) * u * u * (3 - 2 * u);
}

/** Revolutions turned by then (the integral of introSpinSpeed). Keeps running while Home loads. */
export function introSpinTurns(sec: number): number {
  const from = INTRO_MARKS.windFrom / 1000;
  const span = (INTRO_MARKS.windTo - INTRO_MARKS.windFrom) / 1000;
  const u = Math.min(1, Math.max(0, (sec - from) / span));
  const past = Math.max(0, sec - from - span);
  return ROLL * sec + (FULL - ROLL) * (span * (u ** 3 - u ** 4 / 2) + past);
}

/**
 * The throw: starts at exactly the speed the ball already has and runs out on a whole turn, so its
 * seams stop where Home's ball has them. Returns turns and speed `sec` after the throw.
 */
export function introThrowSpin(startTurns: number, startSpeed: number, sec: number): { turns: number; speed: number } {
  const T = INTRO_THROW.bounce3 / 1000;
  const end = Math.max(Math.ceil(startTurns + 0.5), Math.round(startTurns + (startSpeed * T) / 2.2));
  const D = end - startTurns;
  const p = Math.max(1.2, (startSpeed * T) / D);
  const left = 1 - Math.min(1, Math.max(0, sec / T));
  return { turns: startTurns + D * (1 - left ** p), speed: left > 0 ? ((D * p) / T) * left ** (p - 1) : 0 };
}
