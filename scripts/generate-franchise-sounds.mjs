/**
 * Franchise's own sounds: the draft drum, signing, 82 results, three series wins and the title.
 * Nothing here is shared with another mode.
 *
 * Run: node scripts/generate-franchise-sounds.mjs
 * Output: public/sounds/palette/fran_*.wav
 */
import { air, boom, env, hall, master, rand, reseed, slap, smooth, SR, stereo, TAU, write } from './sound-engine.mjs';
import { SPIN_MS, spinSpeed, spinTicks } from '../lib/tradeup/spinCurve.ts';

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
  write('fran_title', master(hall(b, { seconds: 1.5, wet: 0.24 }), { target: -14.5, fade: 1.1 }));
}

/** A felt mallet on wood: round, short, no electronics in it. */
function mallet(b, { t0, f, a, tau, pan = 0 }) {
  const start = Math.floor(t0 * SR);
  for (const [ratio, amp, k] of [[1, 1, 1], [2, 0.16, 0.5], [3.93, 0.1, 0.22]]) {
    for (let i = 0; i < tau * k * 7 * SR && start + i < b[0].length; i += 1) {
      const v = Math.sin((TAU * f * ratio * i) / SR) * a * amp * env(i / SR, 0.003, tau * k);
      b[0][start + i] += v * Math.sqrt((1 - pan) / 2);
      b[1][start + i] += v * Math.sqrt((1 + pan) / 2);
    }
  }
}

/* A series won. Each round adds weight, height, length and people. */
[
  { name: 'fran_series_1', len: 1.5, call: [440, 587.33], chord: [739.99, 587.33, 440, 293.66], hold: 0.5, people: 0, target: -18.5 },
  { name: 'fran_series_2', len: 2.1, call: [440, 587.33, 739.99], chord: [880, 739.99, 587.33, 440, 293.66], hold: 0.85, people: 0.1, target: -17.5 },
  { name: 'fran_series_3', len: 3, call: [293.66, 440, 587.33, 739.99], chord: [1174.66, 880, 739.99, 587.33, 440, 293.66, 146.83], hold: 1.45, people: 0.17, target: -16.5 },
].forEach(({ name, len, call, chord, hold, people, target }, n) => {
  reseed(0x19d3a7 + n);
  const b = stereo(len);
  boom(b, { t0: 0, from: 170, to: 50, fall: 0.03, tau: 0.16, a: 0.55, drive: 3 });
  slap(b, { t0: 0, a: 1, f: 1500, tau: 0.016 });
  const step = 0.125;
  call.forEach((f, i) => { horn(b, { t0: i * step, f, dur: 0.085, a: 0.19 }); horn(b, { t0: i * step, f: f / 2, dur: 0.085, a: 0.13 }); });
  const hit = call.length * step;
  boom(b, { t0: hit, from: 180, to: 44, fall: 0.035, tau: 0.2 + n * 0.1, a: 0.5 + n * 0.16, drive: 3 });
  if (n) slap(b, { t0: hit, a: 0.9 + n * 0.3, f: 1500, tau: 0.018 });
  chord.forEach((f, i) => horn(b, { t0: hit, f, dur: hold, a: 0.17, pan: (i - (chord.length - 1) / 2) * 0.24, attack: 0.022 }));
  [1479.98, 1760, 2349.32, 2959.96].slice(0, 2 + n).forEach((f, i) => chime(b, { t0: hit + 0.04 + i * 0.075, f, a: 0.07, tau: 0.22 + n * 0.08, pan: -0.35 + i * 0.25 }));
  if (people) crowd(b, { t0: hit - 0.05, dur: len - hit, a: people });
  write(name, master(hall(b, { seconds: 0.8 + n * 0.25, wet: 0.18 + n * 0.02 }), { target, fade: 0.4 + n * 0.2 }));
});

/* The draft drum: moving air that rises and falls with the real drum, and soft wooden ticks.
   Ticks closer than 75 ms would fuse into a buzz, so those are left to the air. */
{
  reseed(0x2b7711);
  const dur = SPIN_MS / 1000;
  const b = stereo(dur);
  const speed = (t) => spinSpeed(t / dur);
  air(b, { t0: 0, dur, f: (t) => 260 + 900 * speed(t), q: 0.75, low: 0.5, level: (t) => 0.3 * speed(t) ** 1.2 * smooth(0, 0.08, t), pan: (t) => 0.35 * Math.sin(TAU * 1.3 * t) });
  let last = -1;
  for (const u of spinTicks()) {
    const t0 = u * dur;
    if (t0 - last < 0.075 || t0 > dur - 0.02) continue;
    last = t0;
    const slow = 1 - spinSpeed(u);
    mallet(b, { t0, f: 392 + 60 * slow, a: 0.1 + 0.2 * slow, tau: 0.016 + 0.012 * slow, pan: last % 0.2 > 0.1 ? 0.12 : -0.12 });
    slap(b, { t0, a: 0.1 + 0.16 * slow, f: 1500, tau: 0.005 });
  }
  write('fran_spin', master(b, { target: -26, fade: 0.03 }));
}

/* The team lands: a solid, seated hit with a clean open fifth on top. No empty middle. */
{
  reseed(0x31aa09);
  const b = stereo(0.7);
  boom(b, { t0: 0, from: 165, to: 62, fall: 0.022, tau: 0.1, a: 0.7, drive: 3, attack: 0.0015 });
  slap(b, { t0: 0, a: 1.25, f: 2100, tau: 0.01 });
  mallet(b, { t0: 0.004, f: 293.66, a: 0.24, tau: 0.13 });
  mallet(b, { t0: 0.004, f: 587.33, a: 0.2, tau: 0.12, pan: -0.15 });
  mallet(b, { t0: 0.012, f: 880, a: 0.13, tau: 0.1, pan: 0.15 });
  write('fran_land', master(hall(b, { seconds: 0.4, wet: 0.1 }), { target: -19.5, fade: 0.14 }));
}

/* A player picked up off the list: a firm touch and two quick rising notes. */
{
  reseed(0x3c1f52);
  const b = stereo(0.3);
  boom(b, { t0: 0, from: 210, to: 110, fall: 0.012, tau: 0.03, a: 0.34, drive: 2.4, attack: 0.001 });
  slap(b, { t0: 0, a: 0.8, f: 2600, tau: 0.006 });
  mallet(b, { t0: 0.002, f: 587.33, a: 0.28, tau: 0.045, pan: -0.1 });
  mallet(b, { t0: 0.055, f: 880, a: 0.3, tau: 0.06, pan: 0.1 });
  write('fran_select', master(hall(b, { seconds: 0.25, wet: 0.07 }), { target: -21, fade: 0.06 }));
}

/* Signed: the pen crosses the page, the deal is stamped, and the room answers. */
{
  reseed(0x44ce02);
  const b = stereo(1.45);
  const hit = 0.13;
  air(b, { t0: 0, dur: hit, f: (t) => 1400 + 15000 * t, q: 0.9, low: 0.15, level: (t) => 0.42 * smooth(0, hit, t), pan: (t) => -0.5 + t * 7 });
  boom(b, { t0: hit, from: 190, to: 46, fall: 0.028, tau: 0.19, a: 0.85, drive: 3.2, attack: 0.0015 });
  slap(b, { t0: hit, a: 1.6, f: 1900, tau: 0.016 });
  [587.33, 440, 369.99, 293.66, 146.83].forEach((f, i) => horn(b, { t0: hit + 0.015, f, dur: 0.42, a: 0.15, pan: (i - 2) * 0.24, attack: 0.02 }));
  [1174.66, 1479.98, 1760].forEach((f, i) => chime(b, { t0: hit + 0.09 + i * 0.07, f, a: 0.07, tau: 0.2, pan: -0.3 + i * 0.3 }));
  write('fran_sign', master(hall(b, { seconds: 0.75, wet: 0.17 }), { target: -17.5, fade: 0.4 }));
}

/* One of 82. Won: two warm notes up. Lost: one low note, and gone. Both well under every other sound. */
{
  reseed(0x5501c3);
  const b = stereo(0.36);
  slap(b, { t0: 0, a: 0.22, f: 1400, tau: 0.005 });
  mallet(b, { t0: 0, f: 523.25, a: 0.3, tau: 0.05, pan: -0.12 });
  mallet(b, { t0: 0.07, f: 783.99, a: 0.32, tau: 0.065, pan: 0.12 });
  write('fran_game_win', master(hall(b, { seconds: 0.3, wet: 0.1 }), { target: -25, fade: 0.1 }));
}
{
  reseed(0x5501c4);
  const b = stereo(0.32);
  slap(b, { t0: 0, a: 0.3, f: 500, tau: 0.01 });
  mallet(b, { t0: 0, f: 220, a: 0.42, tau: 0.055 });
  mallet(b, { t0: 0.004, f: 311.13, a: 0.1, tau: 0.035 });
  write('fran_game_loss', master(hall(b, { seconds: 0.25, wet: 0.08 }), { target: -26, fade: 0.1 }));
}
