/**
 * The four Home tiles: Bounty, Daily, Pro, No Ads. Built from objects, weight and a room, with no
 * plucked notes and no rising tune. Every one speaks on the first sample, so the tap feels instant,
 * and carries its body above 400 Hz, where a phone speaker starts.
 *
 * Run: node scripts/generate-home-tile-sounds.mjs
 * Output: public/sounds/palette/home_bounty.wav, home_daily.wav, home_pro.wav, home_no_ads.wav
 */
import { air, bed, boom, env, hall, master, rand, reseed, slap, smooth, SR, stereo, TAU, write } from './sound-engine.mjs';

/** A solid thing being struck: a few unrelated modes, all gone before they can read as a note. */
function strike(b, { t0, a, modes, pan = 0 }) {
  const start = Math.floor(t0 * SR);
  for (const [f, amp, tau] of modes) {
    const phase = rand() * 0.6;
    for (let i = 0; i < tau * 8 * SR && start + i < b[0].length; i += 1) {
      const t = i / SR;
      const v = Math.sin(TAU * f * t + phase) * amp * a * env(t, 0.0004, tau);
      b[0][start + i] += v * (1 - Math.max(0, pan)) * 0.7;
      b[1][start + i] += v * (1 + Math.min(0, pan)) * 0.7;
    }
  }
}

/** Machined steel seating against steel. `size` lowers and lengthens it. */
function steel(b, { t0, a, size = 1, pan = 0 }) {
  air(b, { t0, dur: 0.03, f: () => 4300 / size, level: (t) => a * 1.1 * env(t, 0.0003, 0.0022 * size), pan: () => pan, q: 0.8, low: 0.1 });
  strike(b, { t0, a: a * 0.5, pan, modes: [[2140 / size, 0.6, 0.008 * size], [3370 / size, 0.5, 0.006 * size], [5230 / size, 0.3, 0.004 * size], [610 / size, 0.8, 0.013 * size]] });
}

/* The open fifths Pro and No Ads share. No major third, so it never turns sweet. */
const DEEP = [[55, 0.14], [110, 0.17], [164.81, 0.17], [220, 0.14], [329.63, 0.13], [493.88, 0.085]];

/* Bounty: the crosshair clicks in twice, then locks on with a dark hit. */
{
  reseed(0x2b0f17);
  const b = stereo(1.5);
  const lock = 0.17;
  steel(b, { t0: 0, a: 1.1, size: 1.1, pan: -0.4 });
  steel(b, { t0: 0.082, a: 1.3, size: 1.3, pan: 0.4 });
  air(b, { t0: 0.02, dur: lock - 0.02, f: (t) => 260 + 1500 * (t / 0.15) ** 2, level: (t) => 0.4 * smooth(0, 0.15, t) ** 2, low: 0.3 });
  steel(b, { t0: lock, a: 1.7, size: 1.9 });
  slap(b, { t0: lock, a: 1.2, f: 2000, tau: 0.016 });
  strike(b, { t0: lock, a: 0.55, modes: [[318, 1, 0.034], [497, 0.8, 0.026], [811, 0.5, 0.018]] });
  boom(b, { t0: lock, from: 172, to: 55, fall: 0.03, tau: 0.14, a: 0.5, drive: 4 });
  /* A minor third buried low: someone is being hunted. */
  bed(b, { t0: lock, dur: 1.2, notes: [[55, 0.16], [110, 0.17], [164.81, 0.15], [220, 0.13], [261.63, 0.12]], level: (t) => 1.5 * env(t, 0.012, 0.19), open: (t) => 260 + 2300 * Math.exp(-t / 0.13) });
  write('home_bounty', master(hall(b, { seconds: 1.3, wet: 0.34 }), { target: -18, fade: 0.4 }));
}

/* Daily: the coach's clipboard hits the bench, the clip snaps, one tick of the marker. */
{
  reseed(0x71c4d2);
  const b = stereo(0.8);
  slap(b, { t0: 0, a: 0.8, f: 2100, tau: 0.009 });
  strike(b, { t0: 0, a: 0.6, modes: [[196, 1, 0.026], [331, 0.7, 0.019], [587, 0.42, 0.012], [1130, 0.2, 0.007]] });
  boom(b, { t0: 0, from: 150, to: 92, fall: 0.016, tau: 0.034, a: 0.4, drive: 1.6 });
  steel(b, { t0: 0.068, a: 0.42, size: 1.1, pan: 0.15 });
  /* Felt tip on paper: short stroke down, long stroke up. */
  const stroke = (t0, dur, from, to, a, pan) => air(b, {
    t0, dur, f: (t) => from + (to - from) * (t / dur),
    level: (t) => a * smooth(0, 0.012, t) * (1 - smooth(dur - 0.03, dur, t)) * (0.8 + 0.2 * Math.sin(TAU * 71 * t)),
    pan: (t) => pan + 0.3 * (t / dur), q: 1.3, low: 0.12,
  });
  stroke(0.165, 0.062, 2700, 1900, 0.34, -0.2);
  stroke(0.236, 0.125, 2000, 3700, 0.46, -0.05);
  write('home_daily', master(hall(b, { seconds: 0.5, wet: 0.2 }), { target: -18.6, fade: 0.2 }));
}

/* Pro: a heavy door on a quiet latch, and the room behind it opens up. */
{
  reseed(0x4e9a31);
  const b = stereo(2.3);
  steel(b, { t0: 0, a: 0.7, size: 1.9 });
  boom(b, { t0: 0, from: 118, to: 55, fall: 0.04, tau: 0.14, a: 0.36, drive: 2.6, attack: 0.003 });
  slap(b, { t0: 0, a: 0.5, f: 1100, tau: 0.018 });
  bed(b, { t0: 0.015, dur: 2.2, notes: DEEP, level: (t) => 1.6 * env(t, 0.1, 0.36), open: (t) => 420 + 2300 * env(t, 0.17, 0.26) });
  /* Silk: air that widens as the room opens. */
  for (const side of [-1, 1]) {
    air(b, { t0: 0.03, dur: 1.3, f: (t) => 1500 + 3400 * smooth(0, 0.4, t), level: (t) => 0.085 * env(t, 0.26, 0.2), pan: (t) => side * (0.15 + 0.8 * smooth(0, 0.4, t)), low: 0.05 });
  }
  write('home_pro', master(hall(b, { seconds: 2.2, wet: 0.46 }), { target: -17.6, fade: 0.7 }));
}

/* No Ads: everything around you is drawn in and shut out. Then the same room, quiet. */
{
  reseed(0x1d6b88);
  const b = stereo(1.6);
  const shut = 0.15;
  steel(b, { t0: 0, a: 0.7, size: 1.3 });
  for (const side of [-1, 1]) {
    air(b, { t0: 0, dur: shut + 0.01, f: (t) => 2600 * (420 / 2600) ** (t / shut), level: (t) => 0.85 * smooth(0, 0.02, t) * (1 - smooth(shut - 0.012, shut + 0.006, t)), pan: (t) => side * (1 - smooth(0, shut, t)), low: 0.3 });
  }
  boom(b, { t0: shut, from: 142, to: 58, fall: 0.026, tau: 0.09, a: 0.4, drive: 3.4 });
  slap(b, { t0: shut, a: 1, f: 1500, tau: 0.014 });
  strike(b, { t0: shut, a: 0.5, modes: [[274, 1, 0.03], [446, 0.8, 0.022], [702, 0.45, 0.014]] });
  steel(b, { t0: shut + 0.012, a: 0.9, size: 1.6 });
  bed(b, { t0: shut, dur: 1.4, notes: DEEP.slice(0, 5), level: (t) => 0.8 * env(t, 0.07, 0.22), open: (t) => 340 + 1500 * env(t, 0.08, 0.2) });
  write('home_no_ads', master(hall(b, { seconds: 1.4, wet: 0.32 }), { target: -18, fade: 0.45 }));
}
