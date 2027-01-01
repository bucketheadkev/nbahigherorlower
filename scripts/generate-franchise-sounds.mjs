/**
 * Franchise: the championship, a series won, and money leaving the budget.
 *
 * Run: node scripts/generate-franchise-sounds.mjs
 * Output: public/sounds/palette/fran_title.wav, fran_series.wav, fran_spend.wav
 */
import { air, boom, env, hall, master, rand, reseed, slap, smooth, SR, stereo, TAU, write } from './sound-engine.mjs';

/** A brass-like voice: harmonics open with the breath, two slightly apart for width. */
function horn(b, { t0, f, dur, a, pan = 0, attack = 0.035 }) {
  const start = Math.floor(t0 * SR);
  for (const side of [-1, 1]) {
    const hz = f * (1 + side * 0.0016);
    const p = Math.max(-1, Math.min(1, pan + side * 0.3));
    const phase = new Float64Array(9);
    for (let i = 0; i < (dur + 0.5) * SR && start + i < b[0].length; i += 1) {
      const t = i / SR;
      const level = smooth(0, attack, t) * (1 - smooth(dur - 0.05, dur + 0.4, t));
      const open = 0.35 + 0.65 * smooth(0, attack * 3, t) * (1 - 0.35 * smooth(0.2, Math.max(0.5, dur), t));
      let v = 0;
      for (let h = 1; h <= 8; h += 1) {
        phase[h] += (TAU * hz * h * (1 + 0.0022 * Math.sin(TAU * 5.1 * t) * smooth(0.25, 0.6, t))) / SR;
        v += (Math.sin(phase[h]) / h ** 0.9) * Math.exp(-(h - 1) * (1 - open) * 0.9);
      }
      v *= a * 0.5 * level;
      b[0][start + i] += v * Math.sqrt((1 - p) / 2);
      b[1][start + i] += v * Math.sqrt((1 + p) / 2);
    }
  }
}

function chime(b, { t0, f, a, tau, pan = 0 }) {
  const start = Math.floor(t0 * SR);
  for (const [ratio, amp, k] of [[1, 1, 1], [2, 0.35, 0.6], [2.76, 0.18, 0.4], [5.4, 0.06, 0.2]]) {
    for (let i = 0; i < tau * k * 7 * SR && start + i < b[0].length; i += 1) {
      const v = Math.sin((TAU * f * ratio * i) / SR) * a * amp * env(i / SR, 0.002, tau * k);
      b[0][start + i] += v * Math.sqrt((1 - pan) / 2);
      b[1][start + i] += v * Math.sqrt((1 + pan) / 2);
    }
  }
}

/** A full building on its feet. */
function crowd(b, { t0, dur, a }) {
  for (const [f, pan] of [[700, -0.5], [1150, 0.45], [1900, 0]]) {
    air(b, {
      t0, dur, f: (t) => f * (1 + 0.12 * Math.sin(TAU * (0.5 + f / 4000) * t)), q: 0.8, pan: () => pan, low: 0.2,
      level: (t) => a * smooth(0, 0.7, t) * (1 - smooth(dur * 0.45, dur, t)) * (0.8 + 0.2 * Math.sin(TAU * 3.1 * t + f)),
    });
  }
}

/* The title: lights thump on, a three-step call climbs, and the whole building answers on the last chord. */
{
  reseed(0x7c0b1e);
  const b = stereo(6.4);
  boom(b, { t0: 0, from: 150, to: 38, fall: 0.05, tau: 0.36, a: 0.75, drive: 2.6 });
  slap(b, { t0: 0, a: 1.1, f: 1200, tau: 0.02 });
  const call = (t0, notes, dur, a) => notes.forEach((f, i) => horn(b, { t0, f, dur, a: a * (i ? 0.72 : 1), pan: (i - 1) * 0.35 }));
  call(0.62, [293.66, 220, 146.83], 0.2, 0.2);
  call(0.9, [293.66, 220, 146.83], 0.14, 0.2);
  call(1.12, [369.99, 293.66, 220], 0.42, 0.23);
  call(1.64, [440, 329.63, 220], 0.42, 0.25);
  const hit = 2.18;
  boom(b, { t0: hit, from: 190, to: 42, fall: 0.04, tau: 0.5, a: 0.9, drive: 3 });
  slap(b, { t0: hit, a: 1.7, f: 1600, tau: 0.022 });
  [587.33, 440, 369.99, 293.66, 146.83, 73.42].forEach((f, i) => horn(b, { t0: hit, f, dur: 2.3, a: 0.2 * (i === 0 ? 1.15 : 0.8), pan: (i - 2.5) * 0.2, attack: 0.02 }));
  horn(b, { t0: hit + 0.72, f: 739.99, dur: 1.55, a: 0.15, pan: 0.15 });
  crowd(b, { t0: hit - 0.15, dur: 4.1, a: 0.2 });
  [1174.66, 1479.98, 1760, 2349.32, 2959.96].forEach((f, i) => chime(b, { t0: hit + 0.1 + i * 0.11, f, a: 0.085, tau: 0.5, pan: -0.5 + i * 0.25 }));
  for (let t = 0.5; t < 2.6; t += 0.05 + rand() * 0.07) chime(b, { t0: hit + t, f: 3600 + rand() * 2600, a: 0.014, tau: 0.07, pan: rand() * 1.6 - 0.8 });
  write('fran_title', master(hall(b, { seconds: 1.5, wet: 0.24 }), { target: -15.5, fade: 1.1 }));
}

/* A series won: two quick calls and a chord. */
{
  reseed(0x19d3a7);
  const b = stereo(1.7);
  boom(b, { t0: 0, from: 170, to: 50, fall: 0.03, tau: 0.16, a: 0.6, drive: 3 });
  slap(b, { t0: 0, a: 1.1, f: 1500, tau: 0.016 });
  [[0, 440], [0.13, 587.33]].forEach(([t0, f]) => { horn(b, { t0, f, dur: 0.09, a: 0.2 }); horn(b, { t0, f: f / 2, dur: 0.09, a: 0.14 }); });
  [739.99, 587.33, 440, 293.66].forEach((f, i) => horn(b, { t0: 0.27, f, dur: 0.6, a: 0.17, pan: (i - 1.5) * 0.3 }));
  [1479.98, 1760, 2349.32].forEach((f, i) => chime(b, { t0: 0.3 + i * 0.07, f, a: 0.08, tau: 0.22, pan: -0.3 + i * 0.3 }));
  write('fran_series', master(hall(b, { seconds: 0.8, wet: 0.18 }), { target: -17.5, fade: 0.4 }));
}

/* Money leaves the budget: a counter runs down and a stamp comes down on the deal. */
{
  reseed(0x44ce02);
  const b = stereo(0.62);
  const hit = 0.23;
  for (let t0 = 0, gap = 0.021; t0 < hit - 0.02; t0 += gap, gap *= 1.06) {
    air(b, { t0, dur: 0.014, f: () => 4200 - 5200 * t0, q: 0.9, level: (t) => 0.9 * env(t, 0.0004, 0.0024), pan: () => 0.35 - t0 * 2.4, low: 0.1 });
  }
  boom(b, { t0: hit, from: 170, to: 58, fall: 0.02, tau: 0.07, a: 0.56, drive: 3.4, attack: 0.0015 });
  slap(b, { t0: hit, a: 1.3, f: 1300, tau: 0.014 });
  chime(b, { t0: hit + 0.005, f: 587.33, a: 0.16, tau: 0.07 });
  chime(b, { t0: hit + 0.005, f: 880, a: 0.1, tau: 0.06 });
  write('fran_spend', master(hall(b, { seconds: 0.35, wet: 0.1 }), { target: -18.5, fade: 0.12 }));
}
