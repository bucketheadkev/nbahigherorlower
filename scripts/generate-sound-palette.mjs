/**
 * 1B Run sound palette — renders every UI / game effect (except the preserved wheel-spin loop
 * and the 1v1 emoji reaction clips) from original DSP, so all assets are ours to use.
 *
 * One family: a warm felt-mallet voice, soft filtered air and a hardwood knock, in D major,
 * through one small shared room. Each cue is loudness-normalized to a per-class target
 * (K-weighted, max 100 ms momentary window) with a -3 dBFS oversampled peak ceiling.
 *
 * Run: npm run generate:sound-palette
 * Output: public/sounds/palette/*.wav + docs/sound-palette/palette-report.{json,md}
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SR = 24000;
const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'sounds', 'palette');
const REPORT_DIR = path.join(ROOT, 'docs', 'sound-palette');
const PEAK_CEILING_DB = -3;

/* ---------- deterministic noise ---------- */

let seed = 0x1b2a3c4d;
function rand() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/* ---------- notes (D major family) ---------- */

const N = {
  D2: 73.42, D3: 146.83, F3: 174.61, A3: 220, Cs4: 277.18, D4: 293.66, E4: 329.63, F4: 349.23,
  Fs4: 369.99, G4: 392, A4: 440, B4: 493.88, Cs5: 554.37, D5: 587.33, E5: 659.25, Fs5: 739.99,
  A5: 880, B5: 987.77, Cs6: 1108.73, D6: 1174.66, E6: 1318.51,
};

/* ---------- envelopes + primitives ---------- */

/** Raised-cosine attack (click-free), then exponential decay. */
function env(t, attack, tau) {
  if (t < 0) return 0;
  if (t < attack) return 0.5 - 0.5 * Math.cos((Math.PI * t) / attack);
  return Math.exp(-(t - attack) / tau);
}

function alloc(sec) {
  return new Float32Array(Math.ceil(sec * SR));
}

/** Sine voice with optional exponential pitch sweep and extra partials. */
function tone(b, o) {
  const {
    t0 = 0, f, to = f, sweep = 0.0001, a = 0.5, attack = 0.002, tau = 0.1,
    partials = [[1, 1, 1]], vibrato = 0,
  } = o;
  const start = Math.floor(t0 * SR);
  const len = Math.min(b.length - start, Math.ceil((attack + tau * 7) * SR));
  const phases = partials.map(() => rand() * 0.2);
  for (let i = 0; i < len; i += 1) {
    const t = i / SR;
    const k = Math.min(1, t / sweep);
    let hz = f * Math.pow(to / f, k);
    if (vibrato) hz *= 1 + vibrato * Math.sin(2 * Math.PI * 4.6 * t);
    let s = 0;
    partials.forEach(([ratio, amp, tauMul], p) => {
      phases[p] += (2 * Math.PI * hz * ratio) / SR;
      s += Math.sin(phases[p]) * amp * env(t, attack, tau * tauMul);
    });
    b[start + i] += s * a;
  }
}

/** Felt mallet: rounded fundamental, soft octave, a touch of inharmonic wood. */
function mallet(b, o) {
  const { bright = 0.6 } = o;
  tone(b, {
    attack: 0.003,
    ...o,
    partials: [
      [1, 1, 1],
      [2.0, 0.2 * bright, 0.55],
      [3.98, 0.07 * bright, 0.3],
      [0.5, 0.06, 0.8],
    ],
  });
  noise(b, { t0: o.t0 ?? 0, dur: 0.02, a: (o.a ?? 0.5) * 0.1 * bright, attack: 0.0008, tau: 0.003, type: 'lp', f: 2400 });
}

/** Small bar-bell (coin grains, shine) — partials kept under the master low-pass. */
function bell(b, o) {
  tone(b, { attack: 0.002, ...o, partials: [[1, 1, 1], [2.76, 0.32, 0.5], [5.4, 0.1, 0.28]] });
}

/** Hardwood knock: a short dropping body with a soft wood click. */
function knock(b, o) {
  const { t0 = 0, f = 180, a = 0.5, tau = 0.03, click = 0.35, clickF = 1300 } = o;
  tone(b, { t0, f: f * 1.35, to: f, sweep: 0.014, a, attack: 0.0012, tau });
  noise(b, { t0, dur: 0.03, a: a * click, attack: 0.0008, tau: 0.005, type: 'bp', f: clickF, q: 1.3 });
}

/** Warm pad note: sine + soft 2nd harmonic, slow attack, gentle vibrato. */
function pad(b, o) {
  const { cents = 4 } = o;
  [-cents, cents].forEach((c) =>
    tone(b, {
      attack: 0.08,
      ...o,
      f: o.f * Math.pow(2, c / 1200),
      a: (o.a ?? 0.1) * 0.5,
      vibrato: 0.0012,
      partials: [[1, 1, 1], [2, 0.22, 0.7]],
    }),
  );
}

/**
 * Velvet tine: a felt hammer on a warm electric-piano bar. Two strings a few cents apart so the note
 * breathes, a rounded attack with no click, and upper partials that melt away first.
 */
function tine(b, o) {
  const { shine = 0.5, a = 0.3 } = o;
  [-2.6, 2.6].forEach((c) =>
    tone(b, {
      attack: 0.006,
      ...o,
      f: o.f * Math.pow(2, c / 1200),
      a: a * 0.5,
      partials: [[1, 1, 1], [2, 0.26 * shine, 0.6], [3, 0.1 * shine, 0.4], [4, 0.05 * shine, 0.26]],
    }),
  );
}

/** A basketball on hardwood in an empty building: leather slap, air-body ring, floor. */
function dribble(b, o) {
  const { t0 = 0, a = 0.5, f = 118, ring = 1 } = o;
  noise(b, { t0, dur: 0.03, a: a * 0.75, attack: 0.0005, tau: 0.0045, type: 'lp', f: 2100 });
  tone(b, { t0, f: f * 1.5, to: f, sweep: 0.022, a, attack: 0.001, tau: 0.055 });
  tone(b, { t0, f: f * 0.56, to: f * 0.44, sweep: 0.05, a: a * 0.55, attack: 0.002, tau: 0.075 });
  tone(b, { t0, f: 412, a: a * 0.13 * ring, attack: 0.001, tau: 0.075 });
  tone(b, { t0, f: 431, a: a * 0.1 * ring, attack: 0.001, tau: 0.07 });
  tone(b, { t0, f: 968, a: a * 0.045 * ring, attack: 0.001, tau: 0.035 });
}

/** Hands meeting: one tight group of claps, each its own size and a few milliseconds apart. */
function claps(b, o) {
  const { t0 = 0, a = 0.5, hands = [[0, 1250, 1], [0.004, 1720, 0.7], [0.0095, 980, 0.62], [0.016, 2150, 0.46], [0.024, 1400, 0.36]] } = o;
  for (const [at, f, level] of hands) {
    noise(b, { t0: t0 + at, dur: 0.07, a: a * level, attack: 0.0004, tau: 0.011, type: 'bp', f, q: 1.1 });
    noise(b, { t0: t0 + at, dur: 0.012, a: a * level * 0.4, attack: 0.0003, tau: 0.002, type: 'hp', f: 2800 });
  }
  // The building answers.
  noise(b, { t0: t0 + 0.02, dur: 0.24, a: a * 0.2, attack: 0.004, tau: 0.055, type: 'bp', f: 1500, to: 1050, q: 0.8 });
}

/** Felted low piano string: the suspense motif. */
function string(b, o) {
  tone(b, { attack: 0.004, ...o, partials: [[1, 1, 1], [2.003, 0.42, 0.62], [3.01, 0.2, 0.42], [4.03, 0.09, 0.3], [5.06, 0.05, 0.2]] });
}

/** Warm low brass: stacked harmonics that open slightly after the attack. */
function horn(b, o) {
  [-5, 5].forEach((c) => tone(b, {
    attack: 0.035, ...o, f: o.f * Math.pow(2, c / 1200), a: (o.a ?? 0.1) * 0.5, vibrato: 0.0016,
    partials: [[1, 1, 1], [2, 0.62, 0.86], [3, 0.4, 0.7], [4, 0.22, 0.56], [5, 0.12, 0.44], [6, 0.06, 0.36]],
  }));
}

/** Rig breaker: contactor snap over a deep housing. */
function breaker(b, o) {
  const { t0 = 0, a = 0.5, f = 66 } = o;
  knock(b, { t0, f, a, tau: 0.12, click: 0.42, clickF: 1350 });
  noise(b, { t0: t0 + 0.012, dur: 0.02, a: a * 0.3, attack: 0.0004, tau: 0.003, type: 'bp', f: 2600, q: 1.6 });
}

/** RBJ biquad coefficients. */
function biquad(type, f, q, gainDb = 0) {
  const w0 = (2 * Math.PI * Math.min(f, SR * 0.45)) / SR;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === 'hp') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === 'bp') {
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    const A = Math.pow(10, gainDb / 40);
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cos + sq);
    b1 = -2 * A * (A - 1 + (A + 1) * cos);
    b2 = A * (A + 1 + (A - 1) * cos - sq);
    a0 = A + 1 - (A - 1) * cos + sq;
    a1 = 2 * (A - 1 - (A + 1) * cos);
    a2 = A + 1 - (A - 1) * cos - sq;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function runBiquad(x, c, sr = SR) {
  void sr;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i += 1) {
    const v = c[0] * x[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** Filtered noise with a (possibly sweeping) biquad; `attack` near `dur` makes a swell. */
function noise(b, o) {
  const { t0 = 0, dur = 0.1, a = 0.3, attack = 0.002, tau = 0.05, type = 'bp', f = 1200, to = f, q = 0.8 } = o;
  const start = Math.floor(t0 * SR);
  const len = Math.min(b.length - start, Math.ceil(dur * SR));
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let c = biquad(type, f, q);
  for (let i = 0; i < len; i += 1) {
    if (i % 16 === 0) {
      const k = i / Math.max(1, len - 1);
      c = biquad(type, f * Math.pow(to / f, k), q);
    }
    const x = rand() * 2 - 1;
    const v = c[0] * x + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = v;
    const t = i / SR;
    const tail = Math.min(1, (len - i) / (0.004 * SR));
    b[start + i] += v * a * env(t, attack, tau) * tail;
  }
}

/** Small mono room (Freeverb-style combs + allpasses) shared by every cue. */
function room(x, wet, size = 0.72) {
  if (wet <= 0) return x;
  const scale = SR / 44100;
  const pre = Math.floor(0.009 * SR);
  const combs = [1116, 1188, 1277, 1356, 1422].map((d) => ({
    buf: new Float32Array(Math.floor(d * scale)), i: 0, store: 0,
  }));
  const aps = [556, 441, 341].map((d) => ({ buf: new Float32Array(Math.floor(d * scale)), i: 0 }));
  const damp = 0.42;
  const fb = 0.6 + size * 0.28;
  const out = new Float32Array(x.length);
  for (let n = 0; n < x.length; n += 1) {
    const input = (n >= pre ? x[n - pre] : 0) * 0.12;
    let s = 0;
    for (const c of combs) {
      const y = c.buf[c.i];
      c.store = y * (1 - damp) + c.store * damp;
      c.buf[c.i] = input + c.store * fb;
      c.i = (c.i + 1) % c.buf.length;
      s += y;
    }
    for (const ap of aps) {
      const y = ap.buf[ap.i];
      ap.buf[ap.i] = s + y * 0.5;
      ap.i = (ap.i + 1) % ap.buf.length;
      s = y - s;
    }
    out[n] = x[n] + s * wet;
  }
  return out;
}

/** Shared finishing chain: DC/rumble high-pass, gentle top low-pass, room. */
function finish(x, { lp = 6000, hp = 45, wet = 0.08 } = {}) {
  let y = runBiquad(x, biquad('hp', hp, 0.707));
  y = runBiquad(y, biquad('lp', lp, 0.6));
  return room(y, wet);
}

/** Trim the tail once it stays 60 dB under the cue's own peak, then fade the last 12 ms. */
function trimTail(x) {
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const floor = peak * Math.pow(10, -60 / 20);
  let end = x.length;
  while (end > SR * 0.03 && Math.abs(x[end - 1]) < floor) end -= 1;
  const y = x.slice(0, Math.min(x.length, end + Math.floor(0.01 * SR)));
  const fade = Math.min(y.length, Math.floor(0.012 * SR));
  for (let i = 0; i < fade; i += 1) y[y.length - 1 - i] *= i / fade;
  return y;
}

/* ---------- measurement ---------- */

/** ITU-R BS.1770 K-weighting at SR, then max momentary loudness over 100 ms windows. */
function maxMomentaryLkfs(x) {
  const shelf = biquad('shelf', 1681.974450955533, 0.7071752369554193, 3.99984385397);
  const hp = biquad('hp', 38.13547087613982, 0.5003270373253953);
  const k = runBiquad(runBiquad(x, shelf), hp);
  const win = Math.floor(0.1 * SR);
  const hop = Math.floor(0.01 * SR);
  let best = 1e-12;
  for (let s = 0; s < Math.max(1, k.length - win + 1); s += hop) {
    let sum = 0;
    const end = Math.min(k.length, s + win);
    for (let i = s; i < end; i += 1) sum += k[i] * k[i];
    best = Math.max(best, sum / win);
  }
  return -0.691 + 10 * Math.log10(best);
}

/** 4x oversampled (cubic) peak — an approximation of true peak. */
function overPeak(x) {
  let p = 0;
  for (let i = 1; i < x.length - 2; i += 1) {
    const y0 = x[i - 1], y1 = x[i], y2 = x[i + 1], y3 = x[i + 2];
    for (let s = 0; s < 4; s += 1) {
      const t = s / 4;
      const a0 = y3 - y2 - y0 + y1, a1 = y0 - y1 - a0, a2 = y2 - y0;
      const v = a0 * t * t * t + a1 * t * t + a2 * t + y1;
      p = Math.max(p, Math.abs(v));
    }
  }
  return p;
}

const db = (v) => 20 * Math.log10(Math.max(1e-9, v));

/* ---------- WAV ---------- */

function writeWav(file, x) {
  const n = x.length;
  const out = Buffer.alloc(44 + n * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVE', 8);
  out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(SR, 24); out.writeUInt32LE(SR * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    const dither = (rand() - rand()) / 32768;
    const v = Math.max(-1, Math.min(1, x[i] + dither));
    out.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  writeFileSync(file, out);
}

/* ---------- the palette ---------- */

/** id → { len (s), target (LKFS, max momentary 100 ms), fx (lp/wet), build }. */
const CUES = {
  // Routine navigation + menus
  nav_tick: { len: 0.09, target: -41, fx: { lp: 10500, hp: 120, wet: 0.025 }, build: (b) => {
    noise(b, { dur: 0.004, a: 0.25, attack: 0.0002, tau: 0.0008, type: 'hp', f: 3500 });
    tone(b, { f: 2400, to: 2200, sweep: 0.004, a: 0.32, attack: 0.0004, tau: 0.006, partials: [[1, 1, 1], [1.51, 0.35, 0.6]] });
    tone(b, { f: 1180, to: 1080, sweep: 0.008, a: 0.5, attack: 0.0006, tau: 0.011 });
    tone(b, { f: 360, a: 0.18, attack: 0.0008, tau: 0.012 });
  } },
  ui_tap: { len: 0.12, target: -39.2, fx: { lp: 4500, wet: 0.05 }, build: (b) => {
    tone(b, { f: 360, to: 310, sweep: 0.02, a: 0.5, attack: 0.0015, tau: 0.022 });
    noise(b, { dur: 0.03, a: 0.4, attack: 0.0008, tau: 0.005, type: 'bp', f: 1500, q: 1 });
  } },
  menu_open: { len: 0.42, target: -38.8, fx: { lp: 6000, wet: 0.1 }, build: (b) => {
    noise(b, { dur: 0.26, a: 0.5, attack: 0.11, tau: 0.06, type: 'bp', f: 500, to: 2600, q: 0.8 });
    mallet(b, { t0: 0.06, f: N.A4, a: 0.22, tau: 0.12, bright: 0.5 });
    mallet(b, { t0: 0.1, f: N.D5, a: 0.16, tau: 0.16, bright: 0.5 });
  } },
  // Short, dry back tick — no whoosh/air (was reading cloudy/foggy).
  menu_close: { len: 0.09, target: -39.6, fx: { lp: 9800, hp: 140, wet: 0.02 }, build: (b) => {
    noise(b, { dur: 0.003, a: 0.18, attack: 0.00015, tau: 0.0006, type: 'hp', f: 3200 });
    tone(b, { f: 1680, to: 1180, sweep: 0.012, a: 0.42, attack: 0.00035, tau: 0.008, partials: [[1, 1, 1], [1.48, 0.22, 0.5]] });
    tone(b, { f: 420, to: 340, sweep: 0.014, a: 0.28, attack: 0.0005, tau: 0.012 });
  } },
  confirm: { len: 0.55, target: -35.7, fx: { lp: 5000, wet: 0.1 }, build: (b) => {
    tone(b, { f: 160, to: 92, sweep: 0.06, a: 0.7, attack: 0.002, tau: 0.05 });
    mallet(b, { t0: 0.003, f: N.D4, a: 0.45, tau: 0.2 });
    mallet(b, { t0: 0.003, f: N.A4, a: 0.32, tau: 0.2 });
    mallet(b, { t0: 0.045, f: N.D5, a: 0.22, tau: 0.22, bright: 0.7 });
  } },
  success: { len: 0.8, target: -35.3, fx: { lp: 6500, wet: 0.16 }, build: (b) => {
    [N.D5, N.Fs5, N.A5].forEach((f, i) => mallet(b, { t0: i * 0.05, f, a: 0.3, tau: 0.22, bright: 0.6 }));
  } },
  error: { len: 0.4, target: -39.4, fx: { lp: 1800, wet: 0.06 }, build: (b) => {
    mallet(b, { t0: 0, f: N.E4, a: 0.45, tau: 0.06, bright: 0.3 });
    tone(b, { t0: 0, f: 140, a: 0.2, tau: 0.03 });
    mallet(b, { t0: 0.1, f: N.Cs4, a: 0.42, tau: 0.08, bright: 0.3 });
    tone(b, { t0: 0.1, f: 120, a: 0.2, tau: 0.03 });
  } },

  // Classic draft
  spin_press: { len: 0.22, target: -35.3, fx: { lp: 10000, hp: 50, wet: 0.04 }, build: (b) => {
    noise(b, { dur: 0.005, a: 0.5, attack: 0.0002, tau: 0.001, type: 'hp', f: 2800 });
    tone(b, { f: 1650, to: 1450, sweep: 0.005, a: 0.3, attack: 0.0003, tau: 0.007, partials: [[1, 1, 1], [2.3, 0.3, 0.5]] });
    tone(b, { f: 230, to: 160, sweep: 0.025, a: 0.6, attack: 0.0008, tau: 0.028 });
    tone(b, { f: 90, a: 0.2, attack: 0.001, tau: 0.03 });
    noise(b, { t0: 0.018, dur: 0.004, a: 0.22, attack: 0.0002, tau: 0.0008, type: 'hp', f: 3200 });
    tone(b, { t0: 0.018, f: 2100, a: 0.12, attack: 0.0003, tau: 0.005 });
  } },
  reroll: { len: 0.44, target: -40.5, fx: { lp: 4500, wet: 0.07 }, build: (b) => {
    [0, 0.024, 0.05, 0.081, 0.118, 0.162].forEach((t0, i) =>
      noise(b, { t0, dur: 0.03, a: [0.55, 0.5, 0.44, 0.38, 0.3, 0.22][i], attack: 0.0008, tau: 0.006, type: 'bp', f: 1700 + rand() * 600, q: 1.4 }),
    );
    mallet(b, { t0: 0.17, f: N.A4, a: 0.14, tau: 0.1, bright: 0.3 });
    mallet(b, { t0: 0.21, f: N.D5, a: 0.12, tau: 0.14, bright: 0.3 });
  } },
  // Every jersey tap: a snap button closing. A tiny press, then a dense, bright seat 14 ms later.
  // Nothing rings on and nothing sits under 250 Hz, so it reads as a click and never as a drum.
  jersey_tap: { len: 0.13, target: -40, fx: { lp: 10500, hp: 220, wet: 0.02 }, build: (b) => {
    noise(b, { dur: 0.003, a: 0.12, attack: 0.0002, tau: 0.0006, type: 'hp', f: 3600 });
    tone(b, { f: 2750, to: 2600, sweep: 0.003, a: 0.1, attack: 0.0003, tau: 0.0028 });
    const at = 0.014;
    noise(b, { t0: at, dur: 0.008, a: 0.62, attack: 0.0002, tau: 0.0016, type: 'bp', f: 3900, q: 0.8 });
    tone(b, { t0: at, f: 1245, to: N.D6, sweep: 0.004, a: 0.34, attack: 0.0004, tau: 0.009, partials: [[1, 1, 1], [1.53, 0.62, 0.7], [2.37, 0.44, 0.5]] });
    tone(b, { t0: at, f: 625, to: N.D5, sweep: 0.006, a: 0.32, attack: 0.0007, tau: 0.0125 });
    tone(b, { t0: at + 0.001, f: N.A5, a: 0.06, attack: 0.003, tau: 0.022 });
  } },
  // Heard on every row tap, so it is short, round and low: a note that leans up into place, no click on the front.
  player_select: { len: 0.42, target: -40.6, fx: { lp: 4600, hp: 90, wet: 0.07 }, build: (b) => {
    tone(b, { f: N.D4 * 0.84, to: N.D4, sweep: 0.034, a: 0.22, attack: 0.007, tau: 0.075, partials: [[1, 1, 1], [2, 0.16, 0.6]] });
    tine(b, { t0: 0.012, f: N.A4, a: 0.3, attack: 0.009, tau: 0.095, shine: 0.6 });
    tine(b, { t0: 0.04, f: N.D5, a: 0.15, attack: 0.01, tau: 0.12, shine: 0.45 });
    tine(b, { t0: 0.046, f: N.A5, a: 0.045, attack: 0.012, tau: 0.13, shine: 0.2 });
    noise(b, { dur: 0.07, a: 0.1, attack: 0.022, tau: 0.018, type: 'bp', f: 1500, to: 2600, q: 0.7 });
  } },
  reel_land: { len: 0.38, target: -35, fx: { lp: 4500, wet: 0.08 }, build: (b) => {
    knock(b, { f: 170, a: 0.5, tau: 0.03, click: 0.25, clickF: 1100 });
    mallet(b, { f: N.D4, a: 0.3, tau: 0.15 });
    mallet(b, { f: N.A4, a: 0.2, tau: 0.15 });
  } },

  // Perks
  perk_tray_open: { len: 0.32, target: -38.2, fx: { lp: 5000, wet: 0.08 }, build: (b) => {
    tone(b, { f: N.G4, to: N.D5, sweep: 0.12, a: 0.25, attack: 0.01, tau: 0.08 });
    noise(b, { dur: 0.18, a: 0.25, attack: 0.08, tau: 0.05, type: 'bp', f: 800, to: 2400 });
  } },
  perk_tray_close: { len: 0.3, target: -39.5, fx: { lp: 4500, wet: 0.08 }, build: (b) => {
    tone(b, { f: N.D5, to: N.G4, sweep: 0.12, a: 0.22, attack: 0.008, tau: 0.08 });
    noise(b, { dur: 0.16, a: 0.22, attack: 0.02, tau: 0.05, type: 'bp', f: 2400, to: 800 });
  } },
  perk_activate: { len: 1.05, target: -32, fx: { lp: 7500, wet: 0.18 }, build: (b) => {
    noise(b, { dur: 0.26, a: 0.35, attack: 0.2, tau: 0.05, type: 'bp', f: 400, to: 3000, q: 0.9 });
    tone(b, { t0: 0.2, f: 130, to: 60, sweep: 0.1, a: 0.55, tau: 0.07 });
    [N.D5, N.Fs5, N.A5, N.D6].forEach((f, i) =>
      mallet(b, { t0: 0.2 + i * 0.035, f, a: [0.3, 0.26, 0.22, 0.16][i], tau: 0.35, bright: 0.6 }),
    );
    noise(b, { t0: 0.2, dur: 0.5, a: 0.04, attack: 0.02, tau: 0.2, type: 'hp', f: 5000 });
  } },

  // Evaluation + results
  eval_suspense: { len: 2.8, target: -33.8, fx: { lp: 5600, wet: 0.1 }, build: (b) => {
    const dur = 2.6;
    const ph = [0, 0, 0, 0, 0];
    let lfoPh = 0;
    for (let i = 0; i < Math.floor(dur * SR); i += 1) {
      const t = i / SR;
      const k = t / dur;
      lfoPh += (2 * Math.PI * (5.2 * Math.pow(5.1, k))) / SR;
      const trem = 0.38 + 0.62 * Math.sin(lfoPh);
      const swell = Math.pow(k, 1.15);
      const tail = Math.min(1, (dur - t) / 0.02);
      let s = 0;
      [[N.D2, 0.78], [110, 0.5], [N.D3, 0.32 + 0.28 * k], [N.A3, 0.12 + 0.34 * k], [N.D4, 0.04 + 0.22 * k]].forEach(([hz, amp], p) => {
        ph[p] += (2 * Math.PI * hz * (1 + 0.012 * k)) / SR;
        s += Math.sin(ph[p]) * amp;
      });
      b[i] += s * trem * swell * tail * 0.38;
    }
    noise(b, { dur, a: 0.34, attack: dur - 0.03, tau: 0.03, type: 'bp', f: 380, to: 3600, q: 1.8 });
    tone(b, { t0: dur - 0.07, f: 64, to: 30, sweep: 0.05, a: 0.42, tau: 0.045 });
  } },
  result_win: { len: 3.1, target: -30, fx: { lp: 7000, wet: 0.24 }, build: (b) => {
    tone(b, { f: 110, to: 40, sweep: 0.25, a: 0.6, tau: 0.18 });
    noise(b, { dur: 0.2, a: 0.18, attack: 0.002, tau: 0.05, type: 'lp', f: 900 });
    [N.D3, N.A3, N.D4, N.Fs4, N.A4].forEach((f, i) =>
      pad(b, { t0: 0.02, f, a: [0.12, 0.1, 0.09, 0.08, 0.07][i], attack: 0.09, tau: 1.0 }),
    );
    [N.D5, N.Fs5, N.A5, N.D6].forEach((f, i) =>
      mallet(b, { t0: 0.1 + i * 0.07, f, a: [0.26, 0.24, 0.22, 0.18][i], tau: 0.55, bright: 0.55 }),
    );
    mallet(b, { t0: 0.62, f: N.A5, a: 0.12, tau: 0.8, bright: 0.4 });
    mallet(b, { t0: 0.62, f: N.D5, a: 0.12, tau: 0.8, bright: 0.4 });
    noise(b, { t0: 0.05, dur: 1.6, a: 0.035, attack: 0.3, tau: 0.7, type: 'hp', f: 4500 });
  } },
  result_loss: { len: 2.1, target: -33, fx: { lp: 2200, wet: 0.18 }, build: (b) => {
    tone(b, { f: 100, to: 45, sweep: 0.2, a: 0.45, tau: 0.1 });
    mallet(b, { t0: 0.02, f: N.A4, a: 0.32, tau: 0.35, bright: 0.4 });
    mallet(b, { t0: 0.26, f: N.F4, a: 0.34, tau: 0.6, bright: 0.35 });
    [N.D3, N.F3, N.A3].forEach((f) => pad(b, { t0: 0.22, f, a: 0.07, attack: 0.15, tau: 0.7 }));
  } },
  total_settle: { len: 1.25, target: -32, fx: { lp: 6000, wet: 0.16 }, build: (b) => {
    knock(b, { f: 160, a: 0.4, tau: 0.03, click: 0.2, clickF: 1200 });
    mallet(b, { f: N.D4, a: 0.3, tau: 0.3 });
    mallet(b, { f: N.A4, a: 0.22, tau: 0.3 });
    [N.A5, N.Cs6, N.B5, N.D6, N.A5].forEach((f, i) =>
      bell(b, { t0: [0.04, 0.09, 0.15, 0.22, 0.3][i], f, a: 0.14 - i * 0.018, tau: 0.18 }),
    );
  } },

  // Rewards, XP, levels
  reward_appear: { len: 0.95, target: -33, fx: { lp: 6000, wet: 0.16 }, build: (b) => {
    noise(b, { dur: 0.4, a: 0.3, attack: 0.32, tau: 0.06, type: 'bp', f: 500, to: 2200, q: 1 });
    tone(b, { t0: 0.33, f: 120, to: 70, sweep: 0.05, a: 0.3, tau: 0.06 });
    mallet(b, { t0: 0.34, f: N.D5, a: 0.28, tau: 0.3 });
    mallet(b, { t0: 0.36, f: N.A5, a: 0.16, tau: 0.28, bright: 0.5 });
  } },
  reward_claim: { len: 1.15, target: -32, fx: { lp: 6500, wet: 0.18 }, build: (b) => {
    [N.A4, N.D5, N.Fs5, N.A5].forEach((f, i) => mallet(b, { t0: i * 0.05, f, a: 0.28, tau: 0.3, bright: 0.6 }));
    bell(b, { t0: 0.2, f: N.D6, a: 0.08, tau: 0.25 });
    bell(b, { t0: 0.26, f: N.A5, a: 0.06, tau: 0.25 });
  } },
  reward_claim_icon: { len: 1.6, target: -32, fx: { lp: 7000, wet: 0.22 }, build: (b) => {
    [N.A4, N.D5, N.Fs5, N.A5].forEach((f, i) => mallet(b, { t0: i * 0.05, f, a: 0.26, tau: 0.32, bright: 0.6 }));
    mallet(b, { t0: 0.3, f: N.D6, a: 0.12, tau: 0.6, bright: 0.4 });
    noise(b, { t0: 0.12, dur: 0.9, a: 0.03, attack: 0.2, tau: 0.35, type: 'hp', f: 4000 });
  } },
  meter_tick: { len: 0.06, target: -42, fx: { lp: 5000, wet: 0 }, build: (b) => {
    mallet(b, { f: N.A5, a: 0.4, tau: 0.014, attack: 0.001, bright: 0.3 });
    noise(b, { dur: 0.01, a: 0.08, attack: 0.0005, tau: 0.002, type: 'bp', f: 2500 });
  } },
  xp_level: { len: 0.75, target: -34, fx: { lp: 6500, wet: 0.14 }, build: (b) => {
    mallet(b, { f: N.D5, a: 0.3, tau: 0.28, bright: 0.7 });
    mallet(b, { t0: 0.06, f: N.A5, a: 0.3, tau: 0.28, bright: 0.7 });
    bell(b, { t0: 0.06, f: N.D6, a: 0.07, tau: 0.3 });
  } },
  xp_settle: { len: 0.42, target: -37, fx: { lp: 5500, wet: 0.1 }, build: (b) => {
    mallet(b, { f: N.A4, a: 0.25, tau: 0.14 });
    mallet(b, { t0: 0.04, f: N.D5, a: 0.2, tau: 0.16 });
  } },
  level_charge: { len: 1.3, target: -33, fx: { lp: 5000, wet: 0.12 }, build: (b) => {
    noise(b, { dur: 1.15, a: 0.35, attack: 1.05, tau: 0.06, type: 'bp', f: 300, to: 2600, q: 1.1 });
    tone(b, { f: N.D3, to: N.D4, sweep: 1.1, a: 0.14, attack: 1.0, tau: 0.05 });
    tone(b, { f: N.A3 / 1, to: N.A4, sweep: 1.1, a: 0.07, attack: 1.0, tau: 0.05 });
  } },
  level_up: { len: 1.7, target: -31, fx: { lp: 7000, wet: 0.22 }, build: (b) => {
    tone(b, { f: 120, to: 45, sweep: 0.15, a: 0.55, tau: 0.12 });
    noise(b, { dur: 0.15, a: 0.15, tau: 0.04, type: 'lp', f: 1200 });
    [N.D4, N.Fs4, N.A4, N.D5].forEach((f, i) => mallet(b, { t0: i * 0.03, f, a: i ? 0.26 : 0.3, tau: 0.5, bright: 0.6 }));
    mallet(b, { t0: 0.2, f: N.A5, a: 0.14, tau: 0.5, bright: 0.5 });
    noise(b, { t0: 0.02, dur: 0.8, a: 0.03, attack: 0.1, tau: 0.3, type: 'hp', f: 4500 });
  } },
  level_up_major: { len: 2.7, target: -30, fx: { lp: 7000, wet: 0.26 }, build: (b) => {
    tone(b, { f: 120, to: 42, sweep: 0.2, a: 0.6, tau: 0.16 });
    noise(b, { dur: 0.18, a: 0.16, tau: 0.05, type: 'lp', f: 1200 });
    [N.D3, N.A3, N.D4, N.Fs4].forEach((f) => pad(b, { t0: 0.02, f, a: 0.08, attack: 0.08, tau: 0.9 }));
    [N.D4, N.Fs4, N.A4, N.D5].forEach((f, i) => mallet(b, { t0: i * 0.03, f, a: 0.26, tau: 0.5, bright: 0.6 }));
    [N.D5, N.Fs5, N.A5, N.D6].forEach((f, i) => mallet(b, { t0: 0.3 + i * 0.07, f, a: 0.2, tau: 0.5, bright: 0.55 }));
    noise(b, { t0: 0.05, dur: 1.4, a: 0.035, attack: 0.25, tau: 0.6, type: 'hp', f: 4500 });
  } },
  whoosh: { len: 0.58, target: -35, fx: { lp: 6000, wet: 0.08 }, build: (b) => {
    noise(b, { dur: 0.3, a: 0.4, attack: 0.18, tau: 0.08, type: 'bp', f: 500, to: 2600, q: 0.9 });
  } },

  // Half-Court make: crisp nylon net swish (through the rim).
  net_swish: { len: 0.55, target: -32.5, fx: { lp: 12000, hp: 180, wet: 0.05 }, build: (b) => {
    // Soft ball kiss into the cords
    noise(b, { dur: 0.018, a: 0.28, attack: 0.0004, tau: 0.004, type: 'lp', f: 1400 });
    tone(b, { f: 210, to: 140, sweep: 0.03, a: 0.22, attack: 0.001, tau: 0.04 });
    // Nylon rustle / cord whip — band of bright air that blooms then settles
    noise(b, { t0: 0.008, dur: 0.22, a: 0.55, attack: 0.006, tau: 0.07, type: 'bp', f: 2800, to: 5200, q: 0.85 });
    noise(b, { t0: 0.012, dur: 0.28, a: 0.32, attack: 0.01, tau: 0.09, type: 'bp', f: 4200, to: 2400, q: 1.1 });
    noise(b, { t0: 0.02, dur: 0.18, a: 0.18, attack: 0.008, tau: 0.06, type: 'hp', f: 6500 });
    // Soft hanging net after-ring
    tone(b, { t0: 0.04, f: 880, to: 620, sweep: 0.12, a: 0.08, attack: 0.01, tau: 0.14, partials: [[1, 1, 1], [2.1, 0.2, 0.4]] });
    tone(b, { t0: 0.06, f: 1320, to: 900, sweep: 0.1, a: 0.05, attack: 0.012, tau: 0.12 });
  } },

  // Half-Court make: premium reward sting (plays ~600ms after swish with the reveal).
  shot_achieve: { len: 1.15, target: -30.5, fx: { lp: 7800, hp: 55, wet: 0.16 }, build: (b) => {
    // Low body hit — weight, not a toy blip
    tone(b, { f: 78, to: 48, sweep: 0.08, a: 0.55, attack: 0.004, tau: 0.14 });
    knock(b, { t0: 0.01, f: 110, a: 0.35, tau: 0.04, click: 0.18, clickF: 900 });
    // Confident major climb (D → A → D), short and adult
    mallet(b, { t0: 0.04, f: N.D5, a: 0.28, tau: 0.28, bright: 0.55 });
    mallet(b, { t0: 0.11, f: N.A5, a: 0.26, tau: 0.32, bright: 0.55 });
    mallet(b, { t0: 0.2, f: N.D6, a: 0.22, tau: 0.45, bright: 0.5 });
    // Soft coin shimmer under the chord — rewarding, not arcade
    bell(b, { t0: 0.16, f: N.Fs5, a: 0.07, tau: 0.55 });
    pad(b, { t0: 0.08, f: N.D4, a: 0.1, attack: 0.06, tau: 0.7 });
    pad(b, { t0: 0.14, f: N.A4, a: 0.08, attack: 0.08, tau: 0.65 });
    noise(b, { t0: 0.05, dur: 0.35, a: 0.06, attack: 0.08, tau: 0.12, type: 'bp', f: 1200, to: 2800, q: 0.7 });
  } },

  // Trivia + voting + Wall of Fame
  trivia_select: { len: 0.2, target: -38.3, fx: { lp: 5000, wet: 0.06 }, build: (b) => {
    mallet(b, { f: N.B4, a: 0.4, tau: 0.07, bright: 0.6 });
    tone(b, { f: 250, a: 0.15, tau: 0.03 });
  } },
  trivia_correct: { len: 0.72, target: -33, fx: { lp: 6500, wet: 0.14 }, build: (b) => {
    mallet(b, { f: N.D5, a: 0.3, tau: 0.2, bright: 0.7 });
    mallet(b, { t0: 0.045, f: N.Fs5, a: 0.28, tau: 0.22, bright: 0.7 });
    mallet(b, { t0: 0.09, f: N.A5, a: 0.3, tau: 0.35, bright: 0.7 });
  } },
  trivia_incorrect: { len: 0.62, target: -35, fx: { lp: 1800, wet: 0.1 }, build: (b) => {
    mallet(b, { f: N.A4, a: 0.3, tau: 0.18, bright: 0.3 });
    mallet(b, { t0: 0.12, f: N.F4, a: 0.3, tau: 0.3, bright: 0.25 });
    tone(b, { f: 130, a: 0.18, tau: 0.05 });
  } },
  countdown_tick: { len: 0.08, target: -39, fx: { lp: 4500, wet: 0 }, build: (b) => {
    tone(b, { f: 620, to: 560, sweep: 0.01, a: 0.4, attack: 0.001, tau: 0.014 });
    noise(b, { dur: 0.02, a: 0.2, attack: 0.0006, tau: 0.003, type: 'bp', f: 1800 });
  } },
  // Soft ladder settle after trivia_correct — no bright second pitch / no climb.
  trivia_milestone: { len: 0.22, target: -40.5, fx: { lp: 3200, hp: 80, wet: 0.04 }, build: (b) => {
    tone(b, { f: 210, to: 170, sweep: 0.04, a: 0.34, attack: 0.004, tau: 0.055 });
    noise(b, { dur: 0.04, a: 0.12, attack: 0.002, tau: 0.012, type: 'lp', f: 900 });
    tone(b, { t0: 0.02, f: N.D4, a: 0.1, attack: 0.01, tau: 0.09, partials: [[1, 1, 1]] });
  } },
  vote_raise: { len: 0.48, target: -35, fx: { lp: 6000, wet: 0.1 }, build: (b) => {
    mallet(b, { f: N.A4, a: 0.3, tau: 0.12 });
    mallet(b, { t0: 0.07, f: N.D5, a: 0.3, tau: 0.2 });
    noise(b, { dur: 0.2, a: 0.14, attack: 0.12, tau: 0.04, type: 'bp', f: 600, to: 2000 });
  } },
  vote_lower: { len: 0.48, target: -36, fx: { lp: 4500, wet: 0.1 }, build: (b) => {
    mallet(b, { f: N.D5, a: 0.26, tau: 0.12, bright: 0.4 });
    mallet(b, { t0: 0.07, f: N.A4, a: 0.28, tau: 0.2, bright: 0.4 });
    noise(b, { dur: 0.2, a: 0.12, attack: 0.04, tau: 0.05, type: 'bp', f: 2000, to: 600 });
  } },
  wall_enter: { len: 0.95, target: -38, fx: { lp: 6000, wet: 0.2 }, build: (b) => {
    pad(b, { f: N.A4, a: 0.08, attack: 0.18, tau: 0.35 });
    pad(b, { f: N.E5, a: 0.07, attack: 0.18, tau: 0.35 });
    noise(b, { dur: 0.35, a: 0.1, attack: 0.2, tau: 0.08, type: 'bp', f: 900, to: 2400 });
  } },

  // 1v1
  h2h_turn_mine: { len: 0.62, target: -33, fx: { lp: 6000, wet: 0.12 }, build: (b) => {
    knock(b, { f: 180, a: 0.35, tau: 0.025, click: 0.25 });
    mallet(b, { f: N.D5, a: 0.32, tau: 0.2, bright: 0.7 });
    mallet(b, { t0: 0.1, f: N.A5, a: 0.3, tau: 0.28, bright: 0.7 });
  } },
  h2h_turn_opp: { len: 0.52, target: -36, fx: { lp: 2500, wet: 0.1 }, build: (b) => {
    mallet(b, { f: N.A4, a: 0.25, tau: 0.15, bright: 0.3 });
    mallet(b, { t0: 0.09, f: N.Fs4, a: 0.24, tau: 0.22, bright: 0.3 });
  } },
  h2h_match_found: { len: 0.95, target: -32, fx: { lp: 6500, wet: 0.18 }, build: (b) => {
    tone(b, { f: 120, to: 70, sweep: 0.05, a: 0.3, tau: 0.06 });
    [N.D5, N.Fs5, N.A5, N.D6].forEach((f, i) =>
      mallet(b, { t0: i * 0.06, f, a: [0.28, 0.26, 0.24, 0.18][i], tau: 0.35, bright: 0.6 }),
    );
  } },
  h2h_versus: { len: 1.45, target: -31, fx: { lp: 5000, wet: 0.22 }, build: (b) => {
    tone(b, { f: 100, to: 42, sweep: 0.2, a: 0.7, tau: 0.18 });
    noise(b, { dur: 0.3, a: 0.3, attack: 0.002, tau: 0.08, type: 'lp', f: 2500, to: 400 });
    mallet(b, { f: N.D3, a: 0.3, tau: 0.5, bright: 1 });
    mallet(b, { f: N.A3, a: 0.18, tau: 0.45, bright: 0.8 });
    bell(b, { t0: 0.02, f: N.D5, a: 0.06, tau: 0.5 });
  } },
  h2h_join: { len: 0.58, target: -35, fx: { lp: 6000, wet: 0.12 }, build: (b) => {
    mallet(b, { f: N.A4, a: 0.28, tau: 0.2 });
    mallet(b, { t0: 0.08, f: N.E5, a: 0.26, tau: 0.26 });
  } },
  h2h_ready: { len: 0.42, target: -36, fx: { lp: 6000, wet: 0.1 }, build: (b) => {
    mallet(b, { f: N.Fs5, a: 0.26, tau: 0.14, bright: 0.6 });
    mallet(b, { t0: 0.05, f: N.A5, a: 0.18, tau: 0.18, bright: 0.6 });
    tone(b, { f: 300, a: 0.1, tau: 0.03 });
  } },
  player_reveal: { len: 1.05, target: -32, fx: { lp: 6000, wet: 0.16 }, build: (b) => {
    noise(b, { dur: 0.34, a: 0.35, attack: 0.26, tau: 0.05, type: 'bp', f: 500, to: 3000, q: 1.4 });
    tone(b, { t0: 0.3, f: 140, to: 55, sweep: 0.06, a: 0.45, tau: 0.07 });
    mallet(b, { t0: 0.3, f: N.D5, a: 0.26, tau: 0.3, bright: 0.6 });
    mallet(b, { t0: 0.33, f: N.Fs5, a: 0.2, tau: 0.3, bright: 0.6 });
    mallet(b, { t0: 0.36, f: N.A5, a: 0.2, tau: 0.35, bright: 0.6 });
  } },
  h2h_opp_reel: { len: 1.15, target: -38, fx: { lp: 3500, wet: 0.06 }, build: (b) => {
    let t = 0;
    let gap = 0.045;
    while (t < 1.1) {
      knock(b, { t0: t, f: 900, a: 0.22, tau: 0.008, click: 0.4, clickF: 2000 });
      t += gap;
      gap *= 1.11;
    }
  } },
  h2h_clash: { len: 0.58, target: -33, fx: { lp: 5500, wet: 0.1 }, build: (b) => {
    noise(b, { dur: 0.2, a: 0.3, attack: 0.15, tau: 0.03, type: 'bp', f: 900, to: 3500, q: 1.2 });
    tone(b, { t0: 0.17, f: 150, to: 58, sweep: 0.05, a: 0.55, tau: 0.06 });
    noise(b, { t0: 0.17, dur: 0.02, a: 0.2, attack: 0.0006, tau: 0.004, type: 'bp', f: 1600 });
  } },
  h2h_row_win: { len: 0.48, target: -35, fx: { lp: 6000, wet: 0.1 }, build: (b) => {
    mallet(b, { f: N.B4, a: 0.28, tau: 0.12, bright: 0.6 });
    mallet(b, { t0: 0.07, f: N.E5, a: 0.28, tau: 0.2, bright: 0.6 });
  } },
  h2h_row_loss: { len: 0.42, target: -37, fx: { lp: 2000, wet: 0.08 }, build: (b) => {
    mallet(b, { f: N.E4, to: N.D4, sweep: 0.2, a: 0.24, tau: 0.2, bright: 0.3 });
  } },
  h2h_total_win: { len: 1.25, target: -32, fx: { lp: 6000, wet: 0.18 }, build: (b) => {
    tone(b, { f: 100, to: 45, sweep: 0.15, a: 0.5, tau: 0.12 });
    [N.D4, N.A4, N.D5, N.Fs5].forEach((f, i) => mallet(b, { t0: 0.02 + i * 0.025, f, a: 0.22, tau: 0.45 }));
  } },
  h2h_total_loss: { len: 1.05, target: -34, fx: { lp: 2500, wet: 0.15 }, build: (b) => {
    tone(b, { f: 85, to: 42, sweep: 0.15, a: 0.45, tau: 0.1 });
    [N.D4, N.F4, N.A4].forEach((f, i) => mallet(b, { t0: 0.02 + i * 0.025, f, a: 0.18, tau: 0.4, bright: 0.3 }));
  } },

  // Home
  ball_bounce: { len: 0.4, target: -35.4, fx: { lp: 4000, wet: 0.06 }, build: (b) => {
    noise(b, { dur: 0.02, a: 0.5, attack: 0.0006, tau: 0.004, type: 'lp', f: 1600 });
    tone(b, { f: 165, to: 110, sweep: 0.02, a: 0.7, attack: 0.001, tau: 0.05 });
    tone(b, { f: 420, a: 0.12, attack: 0.001, tau: 0.07 });
    tone(b, { f: 436, a: 0.1, attack: 0.001, tau: 0.07 });
    tone(b, { f: 980, a: 0.05, attack: 0.001, tau: 0.04 });
    tone(b, { f: 70, a: 0.25, attack: 0.001, tau: 0.03 });
  } },

  // Settings (gear / menu sheet only)
  settings_open: { len: 0.16, target: -38.8, fx: { lp: 10500, hp: 120, wet: 0.05 }, build: (b) => {
    tone(b, { f: N.D6, a: 0.38, attack: 0.0005, tau: 0.009 });
    tone(b, { f: N.A4, a: 0.18, attack: 0.0008, tau: 0.012 });
    tone(b, { t0: 0.045, f: N.A5 * 2, a: 0.3, attack: 0.0005, tau: 0.012 });
    tone(b, { t0: 0.045, f: N.A5, a: 0.1, attack: 0.0008, tau: 0.02 });
  } },
  settings_tap: { len: 0.08, target: -39.2, fx: { lp: 10500, hp: 120, wet: 0.025 }, build: (b) => {
    noise(b, { dur: 0.003, a: 0.14, attack: 0.0002, tau: 0.0007, type: 'hp', f: 3000 });
    tone(b, { f: 1480, to: 1400, sweep: 0.005, a: 0.42, attack: 0.0005, tau: 0.008, partials: [[1, 1, 1], [2.02, 0.18, 0.5]] });
    tone(b, { f: 520, a: 0.22, attack: 0.0008, tau: 0.012 });
  } },
  // Same short back family as menu_close (Settings dismiss / cancel).
  settings_close: { len: 0.09, target: -39.6, fx: { lp: 9800, hp: 140, wet: 0.02 }, build: (b) => {
    noise(b, { dur: 0.003, a: 0.18, attack: 0.00015, tau: 0.0006, type: 'hp', f: 3200 });
    tone(b, { f: 1680, to: 1180, sweep: 0.012, a: 0.42, attack: 0.00035, tau: 0.008, partials: [[1, 1, 1], [1.48, 0.22, 0.5]] });
    tone(b, { f: 420, to: 340, sweep: 0.014, a: 0.28, attack: 0.0005, tau: 0.012 });
  } },
  settings_confirm: { len: 0.3, target: -35.7, fx: { lp: 10000, hp: 80, wet: 0.06 }, build: (b) => {
    tone(b, { f: N.D6, a: 0.35, attack: 0.0005, tau: 0.01 });
    tone(b, { f: N.D5, a: 0.3, attack: 0.002, tau: 0.06, partials: [[1, 1, 1], [2, 0.12, 0.5]] });
    tone(b, { t0: 0.035, f: N.A5, a: 0.22, attack: 0.002, tau: 0.08, partials: [[1, 1, 1], [2, 0.1, 0.5]] });
  } },

  // Launch score, cut to INTRO_MARKS in components/tradeup/BallionSplash.tsx.
  splash_signature: { len: 3.4, target: -31.8, fx: { lp: 9500, hp: 32, wet: 0.2 }, build: (b) => {
    // Dark arena: air and a low room tone under everything
    noise(b, { dur: 2.6, a: 0.05, attack: 0.5, tau: 1.1, type: 'lp', f: 420, q: 0.6 });
    tone(b, { f: 36.7, a: 0.2, attack: 0.3, tau: 1.2 });
    // 0.08 left bank: breaker throw, then the ballast hum catches
    knock(b, { t0: 0.08, f: 74, a: 0.5, tau: 0.1, click: 0.5, clickF: 1500 });
    knock(b, { t0: 0.2, f: 150, a: 0.12, tau: 0.03, click: 0.7, clickF: 2300 });
    tone(b, { t0: 0.24, f: 146.83, a: 0.045, attack: 0.05, tau: 0.5, partials: [[1, 1, 1], [2, 0.5, 0.8], [3, 0.22, 0.6]] });
    // 0.52 right bank: bigger throw, warmer hum a fifth up
    knock(b, { t0: 0.52, f: 62, a: 0.62, tau: 0.14, click: 0.5, clickF: 1250 });
    knock(b, { t0: 0.65, f: 140, a: 0.13, tau: 0.03, click: 0.7, clickF: 2100 });
    tone(b, { t0: 0.68, f: 220, a: 0.04, attack: 0.05, tau: 0.5, partials: [[1, 1, 1], [2, 0.4, 0.8], [3, 0.16, 0.6]] });
    // 0.84 blade: rising air drawn tight into the lock
    noise(b, { t0: 0.7, dur: 0.54, a: 0.3, attack: 0.48, tau: 0.03, type: 'bp', f: 700, to: 5200, q: 0.9 });
    tone(b, { t0: 0.84, f: N.A3, to: N.D4, sweep: 0.36, a: 0.07, attack: 0.3, tau: 0.05 });
    // 1.22 wordmark locks: sub drop, hardwood body, open D chord
    tone(b, { t0: 1.22, f: 98, to: 36.7, sweep: 0.13, a: 0.95, attack: 0.002, tau: 0.34 });
    knock(b, { t0: 1.22, f: 104, a: 0.55, tau: 0.09, click: 0.34, clickF: 900 });
    noise(b, { t0: 1.22, dur: 0.5, a: 0.12, attack: 0.002, tau: 0.13, type: 'lp', f: 2600, to: 500 });
    pad(b, { t0: 1.22, f: N.D3, a: 0.24, attack: 0.02, tau: 0.95 });
    pad(b, { t0: 1.22, f: N.A3, a: 0.2, attack: 0.03, tau: 0.95 });
    pad(b, { t0: 1.24, f: N.D4, a: 0.16, attack: 0.04, tau: 0.95 });
    mallet(b, { t0: 1.22, f: N.D4, a: 0.2, tau: 0.5, bright: 0.4 });
    // 1.40 money sweep: a run of small bright bells riding a silk of air, major third arrives here
    noise(b, { t0: 1.32, dur: 0.85, a: 0.09, attack: 0.4, tau: 0.16, type: 'bp', f: 3000, to: 6800, q: 0.8 });
    [N.Fs5, N.A5, N.D6, N.E6].forEach((f, i) => bell(b, { t0: 1.42 + i * 0.105, f, a: 0.085 - i * 0.008, tau: 0.42 }));
    pad(b, { t0: 1.5, f: N.Fs4, a: 0.13, attack: 0.2, tau: 0.9 });
    pad(b, { t0: 1.6, f: N.A4, a: 0.08, attack: 0.25, tau: 0.85 });
    // 2.45 the count reaches $1B
    mallet(b, { t0: 2.45, f: N.A5, a: 0.11, tau: 0.2, bright: 0.5 });
    mallet(b, { t0: 2.52, f: N.D6, a: 0.1, tau: 0.3, bright: 0.5 });
  } },
  // Brand flight: air swells with the move, then a soft D resolve as it seats (0.80 s).
  splash_handoff: { len: 2.1, target: -35, fx: { lp: 8000, hp: 36, wet: 0.2 }, build: (b) => {
    noise(b, { dur: 0.82, a: 0.34, attack: 0.4, tau: 0.14, type: 'bp', f: 380, to: 2400, q: 0.7 });
    tone(b, { f: 55, to: 73.42, sweep: 0.7, a: 0.2, attack: 0.36, tau: 0.16 });
    tone(b, { t0: 0.78, f: 92, to: 55, sweep: 0.08, a: 0.34, attack: 0.003, tau: 0.13 });
    mallet(b, { t0: 0.79, f: N.D4, a: 0.24, tau: 0.4, bright: 0.4 });
    mallet(b, { t0: 0.8, f: N.A4, a: 0.19, tau: 0.42, bright: 0.4 });
    mallet(b, { t0: 0.86, f: N.D5, a: 0.15, tau: 0.5, bright: 0.5 });
    pad(b, { t0: 0.76, f: N.Fs4, a: 0.09, attack: 0.08, tau: 0.42 });
  } },
  // Classic evaluation, cut to EV_MARKS in components/tradeup/run/ClassicRunResults.tsx.
  // One idea: a ball in a dark arena. Five bounces climb an unresolved line (D E F A B-flat);
  // $1B resolves it in D major, falling short lets the ball bounce away to nothing.
  ev_lights: { len: 1.9, target: -33.4, fx: { lp: 6500, hp: 34, wet: 0.24 }, build: (b) => {
    breaker(b, { t0: 0.03, a: 0.5, f: 78 });
    breaker(b, { t0: 0.23, a: 0.56, f: 68 });
    breaker(b, { t0: 0.43, a: 0.66, f: 56 });
    // The hum dies with the last bank, then one lamp strikes.
    tone(b, { t0: 0.02, f: 116.5, to: 58, sweep: 0.55, a: 0.12, attack: 0.03, tau: 0.22, partials: [[1, 1, 1], [2, 0.5, 0.8], [3, 0.2, 0.6]] });
    noise(b, { t0: 0.74, dur: 0.02, a: 0.34, attack: 0.0004, tau: 0.003, type: 'bp', f: 3100, q: 1.8 });
    noise(b, { t0: 0.81, dur: 0.02, a: 0.2, attack: 0.0004, tau: 0.003, type: 'bp', f: 2700, q: 1.8 });
    tone(b, { t0: 0.8, f: N.D3, a: 0.07, attack: 0.12, tau: 0.36, partials: [[1, 1, 1], [2, 0.45, 0.8], [3, 0.2, 0.6]] });
    tone(b, { t0: 0.8, f: 36.7, a: 0.3, attack: 0.16, tau: 0.4 });
  } },
  ...Object.fromEntries(
    [146.83, 164.81, 174.61, 220, 233.08].map((f, i) => [
      `ev_pick_${i}`,
      { len: i === 4 ? 1.3 : 0.95, target: -34.2 + i * 0.25, fx: { lp: 6200, hp: 40, wet: 0.13 + i * 0.012 }, build: (b) => {
        dribble(b, { a: 0.62 + i * 0.03, f: 122 - i * 3 });
        string(b, { t0: 0.012, f, a: 0.24, tau: i === 4 ? 0.62 : 0.34 });
        string(b, { t0: 0.012, f: f / 2, a: 0.17, tau: 0.3 });
        if (i >= 3) string(b, { t0: 0.02, f: f * 1.5, a: 0.06, tau: 0.3 });
      } },
    ]),
  ),
  // One place left: a heartbeat in the dark.
  ev_hold: { len: 1.3, target: -35, fx: { lp: 4200, hp: 32, wet: 0.16 }, build: (b) => {
    [0, 0.48].forEach((t0, i) => {
      tone(b, { t0, f: 74, to: 48, sweep: 0.05, a: 0.62 + i * 0.1, attack: 0.004, tau: 0.075, partials: [[1, 1, 1], [2, 0.35, 0.6], [3, 0.14, 0.4]] });
      tone(b, { t0: t0 + 0.15, f: 66, to: 44, sweep: 0.05, a: 0.42 + i * 0.1, attack: 0.004, tau: 0.07, partials: [[1, 1, 1], [2, 0.35, 0.6], [3, 0.14, 0.4]] });
    });
    // A half-step held against itself.
    pad(b, { f: N.A4, a: 0.05, attack: 0.7, tau: 0.16 });
    pad(b, { f: 466.16, a: 0.045, attack: 0.8, tau: 0.16 });
  } },
  ev_climb: { len: 1.05, target: -34.6, fx: { lp: 6800, hp: 60, wet: 0.08 }, build: (b) => {
    let t = 0;
    while (t < 0.86) {
      const k = t / 0.86;
      knock(b, { t0: t, f: 540 + 460 * k, a: 0.12 + 0.12 * k, tau: 0.007, click: 0.6, clickF: 2200 + 900 * k });
      t += 0.062 - 0.036 * k;
    }
    tone(b, { f: N.D4, to: N.Cs5, sweep: 0.86, a: 0.15, attack: 0.82, tau: 0.05, partials: [[1, 1, 1], [2, 0.4, 1], [3, 0.16, 1]] });
    tone(b, { f: N.D3, to: N.Cs4, sweep: 0.86, a: 0.16, attack: 0.82, tau: 0.05, partials: [[1, 1, 1], [2, 0.3, 1]] });
    noise(b, { dur: 0.9, a: 0.22, attack: 0.86, tau: 0.03, type: 'bp', f: 420, to: 3400, q: 1.2 });
  } },
  // 999,999,999: everything stops but a held glass tone.
  ev_brink: { len: 0.42, target: -42, fx: { lp: 7000, hp: 200, wet: 0.2 }, build: (b) => {
    tone(b, { f: N.Cs6, a: 0.12, attack: 0.02, tau: 0.2 });
    noise(b, { t0: 0.06, dur: 0.24, a: 0.2, attack: 0.23, tau: 0.01, type: 'bp', f: 900, to: 4800, q: 1 });
  } },
  ev_billion: { len: 3.9, target: -30, fx: { lp: 8800, hp: 32, wet: 0.24 }, build: (b) => {
    // 0.00 the tenth digit lands
    tone(b, { f: 112, to: 36.7, sweep: 0.16, a: 0.95, attack: 0.002, tau: 0.32 });
    breaker(b, { a: 0.5, f: 88 });
    noise(b, { dur: 0.5, a: 0.16, attack: 0.002, tau: 0.12, type: 'lp', f: 3600, to: 600 });
    [N.D3, N.A3, N.D4, N.Fs4].forEach((f, i) => horn(b, { t0: 0.01, f, a: [0.2, 0.17, 0.15, 0.13][i], tau: 0.62 }));
    // Vault notes riffling past
    let t = 0.1;
    while (t < 1.5) {
      const k = (t - 0.1) / 1.4;
      noise(b, { t0: t, dur: 0.03, a: 0.12 * (1 - k) + 0.015, attack: 0.002, tau: 0.007, type: 'bp', f: 2600 + rand() * 2200, q: 0.9 });
      t += 0.021 + 0.03 * k + rand() * 0.008;
    }
    // The building stands up
    noise(b, { t0: 0.12, dur: 3.0, a: 0.2, attack: 0.55, tau: 0.8, type: 'bp', f: 620, to: 980, q: 0.7 });
    noise(b, { t0: 0.2, dur: 2.6, a: 0.09, attack: 0.5, tau: 0.7, type: 'bp', f: 1700, to: 2100, q: 0.9 });
    // 0.46 the headline: the full chord, top note resolved
    tone(b, { t0: 0.46, f: 92, to: 36.7, sweep: 0.12, a: 0.6, attack: 0.002, tau: 0.3 });
    [N.D3, N.A3, N.D4, N.Fs4, N.A4, N.D5].forEach((f, i) => horn(b, { t0: 0.46, f, a: [0.2, 0.18, 0.16, 0.15, 0.12, 0.1][i], tau: 1.0 }));
    [N.D5, N.Fs5, N.A5, N.D6, N.Fs5 * 2].forEach((f, i) => bell(b, { t0: 0.5 + i * 0.075, f, a: 0.1 - i * 0.01, tau: 0.6 }));
  } },
  ev_short: { len: 3.1, target: -33, fx: { lp: 3600, hp: 34, wet: 0.27 }, build: (b) => {
    // The count dies and the rig goes with it
    breaker(b, { a: 0.62, f: 58 });
    tone(b, { t0: 0.01, f: N.A3, to: 51.9, sweep: 0.6, a: 0.2, attack: 0.004, tau: 0.24, partials: [[1, 1, 1], [2, 0.5, 0.8], [3, 0.26, 0.6]] });
    noise(b, { dur: 0.5, a: 0.12, attack: 0.004, tau: 0.14, type: 'lp', f: 1800, to: 220 });
    // 0.34 the gap lands: B-flat under D, no way home
    tone(b, { t0: 0.34, f: 78, to: 40, sweep: 0.09, a: 0.5, attack: 0.002, tau: 0.16 });
    [116.54, N.D3, N.F3].forEach((f, i) => string(b, { t0: 0.34, f, a: [0.24, 0.17, 0.14][i], tau: 0.7 }));
    // The ball gets away
    [0.86, 1.24, 1.53, 1.75, 1.91, 2.03, 2.12, 2.19].forEach((t0, i) =>
      dribble(b, { t0, a: 0.4 * Math.pow(0.76, i), f: 112 + i * 2, ring: 1.3 }));
  } },
  ev_xp_tick: { len: 0.07, target: -42, fx: { lp: 6500, hp: 200, wet: 0.02 }, build: (b) => {
    knock(b, { f: 620, a: 0.4, tau: 0.009, click: 0.5, clickF: 2400 });
    tone(b, { f: N.D6, a: 0.12, attack: 0.001, tau: 0.01 });
  } },
  ev_xp_level: { len: 0.9, target: -34, fx: { lp: 8000, hp: 60, wet: 0.16 }, build: (b) => {
    dribble(b, { a: 0.34, f: 128 });
    noise(b, { t0: 0.01, dur: 0.2, a: 0.16, attack: 0.012, tau: 0.06, type: 'bp', f: 2800, to: 5200, q: 0.9 });
    horn(b, { t0: 0.01, f: N.D4, a: 0.13, tau: 0.2 });
    horn(b, { t0: 0.07, f: N.A4, a: 0.12, tau: 0.26 });
    bell(b, { t0: 0.07, f: N.D6, a: 0.05, tau: 0.3 });
  } },
  ev_xp_land: { len: 0.5, target: -37, fx: { lp: 5200, hp: 50, wet: 0.12 }, build: (b) => {
    dribble(b, { a: 0.3, f: 124, ring: 0.6 });
    string(b, { t0: 0.008, f: N.D4, a: 0.16, tau: 0.17 });
    string(b, { t0: 0.02, f: N.A4, a: 0.1, tau: 0.17 });
  } },

  // Rivals opens: the ball slams and the crowd claps on the same instant as the burst, so the hit is
  // the first sample. One rebound follows.
  rivals_open: { len: 0.8, target: -32.4, fx: { lp: 9000, hp: 45, wet: 0.16 }, build: (b) => {
    dribble(b, { a: 0.72, f: 112, ring: 1.4 });
    claps(b, { a: 0.95 });
    dribble(b, { t0: 0.27, a: 0.2, f: 124, ring: 1.3 });
    claps(b, { t0: 0.27, a: 0.13 });
  } },
};
/* ---------- render ---------- */

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(REPORT_DIR, { recursive: true });

// Pass 1: build each cue and bring it to its relative loudness target.
const rendered = {};
for (const [id, def] of Object.entries(CUES)) {
  const b = alloc(def.len);
  def.build(b);
  const x = finish(b, def.fx);
  const gain = Math.pow(10, (def.target - maxMomentaryLkfs(x)) / 20);
  rendered[id] = trimTail(x.map((v) => v * gain));
}

// Pass 2: one shared offset so the hottest cue peaks at the ceiling — balance is unchanged and
// the files use the full 16-bit range. The runtime applies PALETTE_FILE_OFFSET_DB back.
const hottest = Math.max(...Object.values(rendered).map((x) => db(overPeak(x))));
const offsetDb = Number((PEAK_CEILING_DB - hottest).toFixed(2));
const offset = Math.pow(10, offsetDb / 20);

// `--only=a,b --offset=16.36` rewrites just those cues at the shipped offset; every other file is untouched.
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
if (onlyArg) {
  const offsetArg = process.argv.find((a) => a.startsWith('--offset='));
  if (!offsetArg) throw new Error('--only requires --offset=<PALETTE_FILE_OFFSET_DB>');
  const fixedDb = Number(offsetArg.slice('--offset='.length));
  const ids = onlyArg.slice('--only='.length).split(',').filter(Boolean);
  for (const id of ids) {
    if (!rendered[id]) throw new Error(`unknown cue ${id}`);
    const x = rendered[id].map((v) => v * Math.pow(10, fixedDb / 20));
    const peak = db(overPeak(x));
    if (peak > PEAK_CEILING_DB + 0.05) throw new Error(`${id} peaks at ${peak.toFixed(1)} dBFS at the fixed offset`);
    writeWav(path.join(OUT_DIR, `${id}.wav`), x);
    console.log(`${id}: ${Math.round((x.length / SR) * 1000)} ms, ${(maxMomentaryLkfs(x) - fixedDb).toFixed(1)} LKFS (target ${CUES[id].target}), ~true peak ${peak.toFixed(1)} dBFS`);
  }
  process.exit(0);
}

const report = [];
for (const [id, def] of Object.entries(CUES)) {
  const x = rendered[id].map((v) => v * offset);
  rendered[id] = x;
  writeWav(path.join(OUT_DIR, `${id}.wav`), x);
  report.push({
    id,
    durationMs: Math.round((x.length / SR) * 1000),
    bytes: 44 + x.length * 2,
    targetLkfs: def.target,
    lkfs: Number((maxMomentaryLkfs(x) - offsetDb).toFixed(1)),
    samplePeakDb: Number(db(x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toFixed(1)),
    overPeakDb: Number(db(overPeak(x)).toFixed(1)),
  });
}

/** Overlaps that happen in play, summed at unity file gain (runtime adds the master + limiter). */
const OVERLAPS = [
  ['player_select', 'jersey_tap', 0.08],
  ['reroll', 'spin_press', 0],
  ['ev_pick_4', 'ev_climb', 0.12],
  ['result_win', 'total_settle', 0.1],
  ['level_charge', 'level_up_major', 1.1],
  ['h2h_total_win', 'result_win', 0.05],
  ['reward_claim', 'total_settle', 0],
  ['confirm', 'nav_tick', 0.02],
];
const overlapReport = OVERLAPS.map(([a, bId, offset]) => {
  const xa = rendered[a];
  const xb = rendered[bId];
  const off = Math.floor(offset * SR);
  const sum = new Float32Array(Math.max(xa.length, off + xb.length));
  xa.forEach((v, i) => { sum[i] += v; });
  xb.forEach((v, i) => { sum[off + i] += v; });
  return { pair: `${a} + ${bId} @${offset}s`, overPeakDb: Number(db(overPeak(sum)).toFixed(1)), lkfs: Number((maxMomentaryLkfs(sum) - offsetDb).toFixed(1)) };
});

const totalBytes = report.reduce((s, r) => s + r.bytes, 0);
writeFileSync(
  path.join(REPORT_DIR, 'palette-report.json'),
  `${JSON.stringify({ sampleRate: SR, peakCeilingDb: PEAK_CEILING_DB, fileOffsetDb: offsetDb, totalBytes, cues: report, overlaps: overlapReport }, null, 2)}\n`,
);
const md = [
  '# Sound palette — render report',
  '',
  `Generated by \`npm run generate:sound-palette\`. ${report.length} cues, ${(totalBytes / 1024).toFixed(0)} KB total (mono 16-bit ${SR / 1000} kHz WAV).`,
  '',
  'Loudness = max K-weighted momentary level over 100 ms windows (BS.1770 filter, short window for transients),',
  `shown relative to the balance targets (files carry a shared +${offsetDb} dB offset the runtime removes).`,
  'It is a balancing aid, not proof of equal perceived loudness — final balance needs ears on the iPhone.',
  '',
  '| Cue | ms | Target | Measured | File sample peak dBFS | File ~true peak dBFS |',
  '|-----|---:|------:|------:|------:|------:|',
  ...report.map((r) => `| ${r.id} | ${r.durationMs} | ${r.targetLkfs} | ${r.lkfs} | ${r.samplePeakDb} | ${r.overPeakDb} |`),
  '',
  '## Overlaps (file level, before master volume and runtime limiter)',
  '',
  '| Pair | ~True peak dBFS | Loudness |',
  '|------|------:|------:|',
  ...overlapReport.map((o) => `| ${o.pair} | ${o.overPeakDb} | ${o.lkfs} |`),
  '',
];
writeFileSync(path.join(REPORT_DIR, 'palette-report.md'), md.join('\n'));

console.log(`Rendered ${report.length} cues → public/sounds/palette (${(totalBytes / 1024).toFixed(0)} KB)`);
console.log(`Shared file offset: +${offsetDb} dB → set PALETTE_FILE_OFFSET_DB = ${offsetDb} in lib/tradeup/soundPalette.ts`);
const hot = overlapReport.filter((o) => o.overPeakDb > 0);
console.log(
  hot.length
    ? `Overlaps over 0 dBFS at file level (runtime attenuates + limits): ${hot.map((o) => `${o.pair} ${o.overPeakDb}`).join('; ')}`
    : 'All overlap pairs stay under 0 dBFS even at file level.',
);
