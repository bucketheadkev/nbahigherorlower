/**
 * The four Home tiles (Daily, Bounty, Pro, No Ads), the Shop's buy tap and Bank money. Every one speaks on the
 * first sample, so the tap feels instant, and keeps its body above 400 Hz, where a phone speaker starts.
 * `len` is the whole file, tail included.
 *
 * Run: node scripts/generate-home-tile-sounds.mjs
 * Output: public/sounds/palette/home_daily.wav, home_bounty.wav, pro_open.wav, home_no_ads.wav, shop_tap.wav,
 * bank_cash.wav, bank_collect.wav
 */
import { air, boom, env, hall, master, rand, reseed, slap, smooth, SR, stereo, TAU, write } from './sound-engine.mjs';

/** Sine partials [ratio, amp, tau]. `bend` starts the pitch off by that fraction and `fall` settles it. */
function ring(b, { t0 = 0, f, a, partials = [[1, 1, 0.05]], attack = 0.001, bend = 0, fall = 0.01, pan = 0, split = 0 }) {
  const start = Math.floor(t0 * SR);
  for (const [ratio, amp, tau] of partials) {
    for (const side of split ? [-1, 1] : [0]) {
      const hz = f * ratio * (1 + side * split);
      const p = Math.max(-1, Math.min(1, pan + side * 0.35));
      const level = (a * amp) / (split ? 2 : 1);
      let phase = 0;
      for (let i = 0; i < tau * 8 * SR && start + i < b[0].length; i += 1) {
        const t = i / SR;
        phase += (TAU * hz * (1 + bend * Math.exp(-t / fall))) / SR;
        const v = Math.sin(phase) * level * env(t, attack, tau);
        b[0][start + i] += v * Math.sqrt((1 - p) / 2);
        b[1][start + i] += v * Math.sqrt((1 + p) / 2);
      }
    }
  }
}

/** Bright air: a stable band-pass that can travel to the top of the range, which `air` cannot. */
function breeze(b, { t0, dur, f, level, pan = () => 0, q = 0.8 }) {
  const start = Math.floor(t0 * SR);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < dur * SR && start + i < b[0].length; i += 1) {
    const t = i / SR;
    const g = Math.tan((Math.PI * Math.min(f(t), SR * 0.44)) / SR);
    const k = 1 / q;
    const v1 = (s1 + g * (rand() * 2 - 1 - s2)) / (1 + g * (g + k));
    const v2 = s2 + g * v1;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    const v = v1 * k * level(t), p = pan(t);
    b[0][start + i] += v * Math.sqrt((1 - p) / 2);
    b[1][start + i] += v * Math.sqrt((1 + p) / 2);
  }
}

/** Machined steel seating against steel. `size` lowers and lengthens it. */
function steel(b, { t0, a, size = 1, pan = 0 }) {
  air(b, { t0, dur: 0.03, f: () => 4300 / size, level: (t) => a * 1.1 * env(t, 0.0003, 0.0022 * size), pan: () => pan, q: 0.8, low: 0.1 });
  ring(b, { t0, a: a * 0.6, f: 1 / size, attack: 0.0004, pan, partials: [[2140, 0.6, 0.008 * size], [3370, 0.5, 0.006 * size], [5230, 0.3, 0.004 * size], [610, 0.8, 0.013 * size]] });
}

/* Daily: two bright notes going up, each bouncing into pitch on a little bubble. */
{
  reseed(0x71c4d2);
  const b = stereo(0.32);
  const note = (t0, f, a, tau, pan) => {
    ring(b, { t0, f, a, pan, attack: 0.002, bend: -0.16, fall: 0.011, split: 0.0012, partials: [[1, 1, tau], [2, 0.3, tau * 0.6], [3, 0.12, tau * 0.35], [4.02, 0.06, tau * 0.22]] });
    ring(b, { t0, f: f * 0.75, a: a * 0.5, pan, attack: 0.0015, bend: -0.42, fall: 0.016, partials: [[1, 1, 0.019]] });
  };
  note(0, 880, 0.5, 0.05, -0.15);
  note(0.098, 1318.51, 0.56, 0.072, 0.15);
  write('home_daily', master(hall(b, { seconds: 0.3, wet: 0.12 }), { target: -18.6, fade: 0.09 }));
}

/* Bounty: a deep punch, then a steel bolt goes home. */
{
  reseed(0x2b0f17);
  const b = stereo(0.34);
  boom(b, { t0: 0, from: 196, to: 50, fall: 0.026, tau: 0.075, a: 0.58, drive: 5, attack: 0.0012 });
  ring(b, { t0: 0, f: 48, a: 0.24, attack: 0.012, partials: [[1, 1, 0.1], [2, 0.5, 0.07]] });
  slap(b, { t0: 0, a: 1.3, f: 1900, tau: 0.013 });
  ring(b, { t0: 0, f: 1, a: 0.66, attack: 0.0005, partials: [[318, 1, 0.028], [497, 0.7, 0.02], [811, 0.4, 0.013]] });
  steel(b, { t0: 0.088, a: 0.75, size: 1.15, pan: -0.25 });
  steel(b, { t0: 0.122, a: 1.45, size: 1.6, pan: 0.15 });
  boom(b, { t0: 0.122, from: 150, to: 62, fall: 0.014, tau: 0.035, a: 0.32, drive: 3 });
  ring(b, { t0: 0.122, f: 1, a: 0.1, attack: 0.0006, split: 0.002, partials: [[1187, 1, 0.045], [1873, 0.7, 0.036], [2911, 0.4, 0.026]] });
  write('home_bounty', master(hall(b, { seconds: 0.4, wet: 0.16 }), { target: -17.8, fade: 0.09 }));
}

/* Pro: a machined latch closes over a deep, smooth pulse, and a low open chord breathes out of it.
 * Nothing pitched sits above 1.4 kHz, so it never turns into a bell. */
{
  reseed(0x4e9a31);
  const b = stereo(0.42);
  const hit = 0.016;
  /* The pulse: a round fall to 55 Hz, with its octaves kept so a phone speaker still carries it. */
  boom(b, { t0: 0, from: 104, to: 55, fall: 0.045, tau: 0.1, a: 0.62, drive: 1.7, attack: 0.007 });
  ring(b, { t0: 0, f: 110, a: 0.4, attack: 0.01, partials: [[1, 1, 0.1], [2, 0.62, 0.085], [3, 0.26, 0.06]] });
  /* The latch: two close steel contacts, dry and over at once. */
  steel(b, { t0: hit, a: 0.62, size: 1.25, pan: -0.12 });
  steel(b, { t0: hit + 0.021, a: 0.95, size: 1.5, pan: 0.1 });
  /* The air: A, E, B and E again, swelling in softly behind the latch and wide at the sides. */
  [[440, 0.22, 0.15], [659.26, 0.18, 0.16], [987.77, 0.11, 0.155], [1318.51, 0.06, 0.14]].forEach(([f, a, tau], i) =>
    ring(b, { t0: 0.045 + i * 0.012, f, a, attack: 0.05, split: 0.0022, pan: -0.3 + i * 0.2, partials: [[1, 1, tau]] }));
  breeze(b, { t0: 0.03, dur: 0.38, f: () => 5200, q: 0.6, level: (t) => 0.045 * env(t, 0.07, 0.12) });
  write('pro_open', master(hall(b, { seconds: 0.45, wet: 0.14 }), { target: -17.8, fade: 0.17 }));
}

/* No Ads: one airy swipe across, and it snaps clean. */
{
  reseed(0x1d6b88);
  const b = stereo(0.22);
  const snap = 0.122;
  breeze(b, {
    t0: 0, dur: snap + 0.012, q: 0.75,
    f: (t) => 1300 * (6800 / 1300) ** (t / snap),
    level: (t) => 0.5 * smooth(-0.03, 0.075, t) * (1 - smooth(snap - 0.02, snap + 0.012, t)),
    pan: (t) => -0.75 + 1.5 * smooth(0, snap, t),
  });
  breeze(b, { t0: snap, dur: 0.02, f: () => 3600, q: 0.7, level: (t) => 0.9 * env(t, 0.0004, 0.0022) });
  ring(b, { t0: snap, f: 1046.5, a: 0.42, attack: 0.0006, bend: 0.9, fall: 0.0045, pan: 0.1, partials: [[1, 1, 0.017], [2, 0.3, 0.011], [3.01, 0.12, 0.007]] });
  ring(b, { t0: snap, f: 392, a: 0.22, attack: 0.0008, partials: [[1, 1, 0.012]] });
  write('home_no_ads', master(hall(b, { seconds: 0.25, wet: 0.08 }), { target: -19, fade: 0.05 }));
}

/* Shop: a soft switch goes down, and a small glass bubble pops off it. Quiet and dry, so it can repeat all day. */
{
  reseed(0x5a0c19);
  const b = stereo(0.13);
  breeze(b, { t0: 0, dur: 0.014, f: () => 2900, q: 0.8, level: (t) => 0.42 * env(t, 0.0004, 0.0016) });
  ring(b, { t0: 0, f: 1, a: 0.4, attack: 0.0006, partials: [[430, 1, 0.009], [1240, 0.5, 0.0045], [2380, 0.25, 0.003]] });
  ring(b, { t0: 0.017, f: 1567.98, a: 0.34, attack: 0.0012, bend: -0.36, fall: 0.006, split: 0.001, partials: [[1, 1, 0.017], [2.01, 0.26, 0.014], [3.4, 0.1, 0.01]] });
  write('shop_tap', master(hall(b, { seconds: 0.2, wet: 0.05 }), { target: -22.6, fade: 0.035 }));
}

/** One banknote flicked past a thumb: a crisp edge, then the sheet's own papery body. */
function note(b, { t0, a, pan = 0, bright = 1 }) {
  const f = (3300 + rand() * 1900) * bright;
  breeze(b, { t0, dur: 0.02, f: (t) => f * (1 - 9 * t), q: 0.9, level: (t) => a * env(t, 0.0004, 0.003 + rand() * 0.0004), pan: () => pan });
  breeze(b, { t0: t0 + 0.001, dur: 0.03, f: () => f * 0.33, q: 1.3, level: (t) => a * 0.55 * env(t, 0.001, 0.005), pan: () => pan });
}

/** Struck gold that leans up into its pitch. */
function gold(b, { t0, f, a, tau, pan = 0, lean = 0.03 }) {
  ring(b, { t0, f, a, pan, attack: 0.002, bend: -lean, fall: 0.09, split: 0.0016, partials: [[1, 1, tau], [2.0, 0.28, tau * 0.6], [2.76, 0.2, tau * 0.45], [5.4, 0.07, tau * 0.2]] });
}

/* Bank money earned: bills riffle in, the stack lands at 0.16 s, bills keep settling as gold rises off it. */
{
  reseed(0x3ca54e);
  const b = stereo(1.15);
  const hit = 0.16;
  for (let t0 = 0, gap = 0.026; t0 < hit - 0.012; t0 += gap, gap *= 0.9) {
    note(b, { t0, a: 1.3 + 0.9 * (t0 / hit), pan: -0.6 + 0.6 * (t0 / hit) + (rand() - 0.5) * 0.2 });
  }
  boom(b, { t0: hit, from: 185, to: 54, fall: 0.024, tau: 0.085, a: 0.62, drive: 4, attack: 0.0015 });
  slap(b, { t0: hit, a: 1.5, f: 1700, tau: 0.016 });
  ring(b, { t0: hit, f: 1, a: 0.34, attack: 0.0008, partials: [[262, 1, 0.034], [415, 0.6, 0.022]] });
  note(b, { t0: hit, a: 1.6 });
  for (let t0 = hit + 0.045, gap = 0.03, a = 1.25; t0 < hit + 0.4; t0 += gap, gap *= 1.09, a *= 0.82) {
    note(b, { t0, a, pan: (rand() - 0.5) * 1.1, bright: 1.05 });
  }
  /* D major, climbing. */
  [[0.012, 1174.66, 0.2], [0.075, 1479.98, 0.19], [0.14, 1760, 0.18], [0.21, 2349.32, 0.15]].forEach(([at, f, a], i) =>
    gold(b, { t0: hit + at, f, a, tau: 0.16 + i * 0.02, pan: -0.35 + i * 0.23 }));
  for (let t0 = 0.03; t0 < 0.5; t0 += 0.012 + rand() * 0.01) {
    const p = t0 / 0.5;
    ring(b, { t0: hit + t0, f: 4300 + p * 3400 + rand() * 1100, a: 0.06 * Math.sin(Math.PI * p ** 0.7), attack: 0.002, bend: -0.03, fall: 0.03, pan: rand() * 1.6 - 0.8, partials: [[1, 1, 0.022 + rand() * 0.02]] });
  }
  write('bank_cash', master(hall(b, { seconds: 0.6, wet: 0.16 }), { target: -17, fade: 0.3 }));
}

/* Home, the "+$" drops into Bank money: a few bills slide, a cushioned landing at 0.14 s, two warm gold notes. */
{
  reseed(0x62d9b1);
  const b = stereo(0.95);
  const hit = 0.14;
  breeze(b, { t0: 0, dur: hit + 0.02, q: 0.8, f: (t) => 1500 + 2300 * (t / hit), level: (t) => 0.2 * smooth(0, hit * 0.9, t) * (1 - smooth(hit - 0.01, hit + 0.02, t)) });
  [0.045, 0.082, 0.112].forEach((t0, i) => note(b, { t0, a: 0.42 + i * 0.12, pan: -0.2 + i * 0.1, bright: 0.85 }));
  boom(b, { t0: hit, from: 150, to: 66, fall: 0.022, tau: 0.06, a: 0.42, drive: 2.4, attack: 0.003 });
  slap(b, { t0: hit, a: 0.7, f: 900, tau: 0.014 });
  ring(b, { t0: hit, f: 587.33, a: 0.26, attack: 0.003, split: 0.001, partials: [[1, 1, 0.13], [2, 0.3, 0.09], [3, 0.08, 0.05]] });
  gold(b, { t0: hit + 0.006, f: 1174.66, a: 0.2, tau: 0.13, pan: -0.15, lean: 0.02 });
  gold(b, { t0: hit + 0.092, f: 1760, a: 0.21, tau: 0.19, pan: 0.15, lean: 0.02 });
  for (let t0 = 0.1; t0 < 0.4; t0 += 0.024 + rand() * 0.014) {
    ring(b, { t0: hit + t0, f: 4000 + (t0 / 0.4) * 2200 + rand() * 700, a: 0.026 * Math.sin((Math.PI * t0) / 0.42), attack: 0.003, pan: rand() * 1.2 - 0.6, partials: [[1, 1, 0.03]] });
  }
  write('bank_collect', master(hall(b, { seconds: 0.5, wet: 0.14 }), { target: -20.5, fade: 0.28 }));
}
