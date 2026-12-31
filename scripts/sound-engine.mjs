/**
 * 1B Run cinematic sound engine: stereo air, weight and a real room. Original DSP, no samples.
 * Used by generate-intro-sound.mjs and generate-home-tile-sounds.mjs.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';

export const SR = 32000;
const OUT = path.join(process.cwd(), 'public', 'sounds', 'palette');
export const TAU = Math.PI * 2;

let seed = 0x51f0a3c7;
/** Same noise every render, whatever was rendered before it. */
export function reseed(n) {
  seed = n | 0;
}
export function rand() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const stereo = (sec) => [new Float32Array(Math.ceil(sec * SR)), new Float32Array(Math.ceil(sec * SR))];
export const env = (t, attack, tau) => (t < 0 ? 0 : t < attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attack) : Math.exp(-(t - attack) / tau));

/** Equal-power placement, -1 left to 1 right. */
function put(b, i, v, pan) {
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  b[0][i] += v * Math.cos(a);
  b[1][i] += v * Math.sin(a);
}

/** Air: noise through a moving state-variable filter. f, level, pan and q are functions of time. */
export function air(b, { t0, dur, f, level, pan = () => 0, q = 0.9, low = 0.35 }) {
  const start = Math.floor(t0 * SR);
  let lp = 0, bp = 0, lp2 = 0;
  for (let i = 0; i < dur * SR && start + i < b[0].length; i += 1) {
    const t = i / SR;
    const g = 2 * Math.sin((Math.PI * Math.min(f(t), SR / 7)) / SR);
    const hp = rand() * 2 - 1 - lp - bp / q;
    bp += g * hp;
    lp += g * bp;
    lp2 += 0.5 * g * (lp - lp2);
    put(b, start + i, (bp * (1 - low) + lp2 * low) * level(t), pan(t));
  }
}

/** Weight: a falling body driven hard enough that small speakers still hear it. */
export function boom(b, { t0, from, to, fall, tau, a, drive = 2.4, attack = 0.002 }) {
  const start = Math.floor(t0 * SR);
  let phase = 0;
  for (let i = 0; i < tau * 7 * SR && start + i < b[0].length; i += 1) {
    const t = i / SR;
    phase += (TAU * (to + (from - to) * Math.exp(-t / fall))) / SR;
    const e = env(t, attack, tau);
    put(b, start + i, (Math.tanh(Math.sin(phase) * drive * e) / Math.tanh(drive)) * a * Math.sqrt(e), 0);
  }
}

/** Skin on hardwood: dull, short, no ring. */
export function slap(b, { t0, a, f = 1500, tau = 0.012 }) {
  air(b, { t0, dur: tau * 8, f: (t) => 260 + f * Math.exp(-t / tau), level: (t) => a * env(t, 0.0008, tau), low: 0.6, q: 0.7 });
}

/** Low bowed bed. Detuned pairs either side of centre; `open` lifts its harmonics. */
export function bed(b, { t0, dur, notes, level, open }) {
  const start = Math.floor(t0 * SR);
  for (const [hz, amp] of notes) {
    for (const side of [-1, 1]) {
      const phases = Array.from({ length: 9 }, () => rand() * TAU);
      const f = hz * 2 ** ((side * 3.5) / 1200);
      for (let i = 0; i < dur * SR && start + i < b[0].length; i += 1) {
        const t = i / SR;
        const top = open(t);
        let v = 0;
        for (let h = 1; h <= 9; h += 1) {
          phases[h - 1] += (TAU * f * h) / SR;
          v += Math.sin(phases[h - 1]) * (1 / h) * Math.exp(-(((f * h) / top) ** 2));
        }
        put(b, start + i, v * amp * level(t) * 0.5, side * 0.55);
      }
    }
  }
}

/* ---------- the room ---------- */

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (TAU / len) * (inverse ? 1 : -1);
    for (let k = 0; k < len / 2; k += 1) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi;
        re[i] += xr; im[i] += xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i += 1) { re[i] /= n; im[i] /= n; }
}

/** An empty arena: separate tails left and right, highs gone first. */
export function hall(b, { seconds, wet }) {
  const len = b[0].length;
  const n = 2 ** Math.ceil(Math.log2(len + seconds * 1.4 * SR));
  return b.map((dry) => {
    const ir = new Float64Array(n);
    let lp = 0, power = 0;
    const pre = Math.floor(0.022 * SR);
    for (let i = 0; i < seconds * 1.4 * SR; i += 1) {
      const t = i / SR;
      lp += (1 - Math.exp((-TAU * (280 + 3600 * Math.exp(-t / (seconds * 0.16)))) / SR)) * (rand() * 2 - 1 - lp);
      const v = lp * Math.exp((-6.9 * t) / seconds) * smooth(0, 0.03, t);
      ir[i + pre] = v;
      power += v * v;
    }
    const norm = 1 / Math.sqrt(power);
    const a = new Float64Array(n), ai = new Float64Array(n), bi = new Float64Array(n);
    a.set(dry);
    fft(a, ai); fft(ir, bi);
    for (let i = 0; i < n; i += 1) [a[i], ai[i]] = [a[i] * ir[i] - ai[i] * bi[i], a[i] * bi[i] + ai[i] * ir[i]];
    fft(a, ai, true);
    return dry.map((v, i) => v + a[i] * norm * wet);
  });
}

/* ---------- master ---------- */

function biquad(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i += 1) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
function highpass(f, q = 0.707) {
  const w = (TAU * f) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
  return [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0];
}
function shelf(f, q, gain) {
  const w = (TAU * f) / SR, c = Math.cos(w), A = 10 ** (gain / 40), k = (Math.sqrt(A) * Math.sin(w)) / q;
  const a0 = A + 1 - (A - 1) * c + k;
  return [(A * (A + 1 + (A - 1) * c + k)) / a0, (-2 * A * (A - 1 + (A + 1) * c)) / a0, (A * (A + 1 + (A - 1) * c - k)) / a0, (2 * (A - 1 - (A + 1) * c)) / a0, (A + 1 - (A - 1) * c - k) / a0];
}

/** Loudest 100 ms, K-weighted, both channels. Same yardstick as the sound palette. */
function loudness(b) {
  const k = b.map((x) => biquad(biquad(x, shelf(1682, 0.7072, 4)), highpass(38.1, 0.5)));
  const win = SR / 10;
  let best = 1e-12;
  for (let at = 0; at + win < k[0].length; at += SR / 100) {
    let sum = 0;
    for (let i = at; i < at + win; i += 1) sum += k[0][i] ** 2 + k[1][i] ** 2;
    best = Math.max(best, sum / win / 2);
  }
  return -0.691 + 10 * Math.log10(best);
}

export function master(b, { target, fade }) {
  let x = b.map((c) => biquad(c, highpass(30)));
  /* Settle on the loudness, then round only the tallest peaks. */
  for (let pass = 0; pass < 4; pass += 1) {
    const gain = 10 ** ((target - loudness(x)) / 20);
    x = x.map((c) => c.map((v) => {
      const y = v * gain, a = Math.abs(y);
      return a < 0.45 ? y : Math.sign(y) * (0.45 + 0.24 * Math.tanh((a - 0.45) / 0.24));
    }));
  }
  const n = x[0].length, tail = Math.floor(fade * SR);
  x.forEach((c) => { for (let i = 0; i < tail; i += 1) c[n - 1 - i] *= (i / tail) ** 2; });
  return x;
}

export function write(name, x) {
  const n = x[0].length;
  const out = Buffer.alloc(44 + n * 4);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 4, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
  out.writeUInt32LE(SR, 24); out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(n * 4, 40);
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    for (let c = 0; c < 2; c += 1) {
      peak = Math.max(peak, Math.abs(x[c][i]));
      out.writeInt16LE(Math.round(clamp(x[c][i] + (rand() - rand()) / 32768, -1, 1) * 32767), 44 + i * 4 + c * 2);
    }
  }
  writeFileSync(path.join(OUT, `${name}.wav`), out);
  const rms = [];
  for (let at = 0; at < n; at += SR / 10) {
    let e = 0;
    const end = Math.min(n, at + SR / 10);
    for (let i = at; i < end; i += 1) e += x[0][i] ** 2 + x[1][i] ** 2;
    rms.push(Math.round(10 * Math.log10(e / (end - at) / 2 + 1e-9)));
  }
  console.log(`${name}: ${(n / SR).toFixed(2)}s ${(out.length / 1024).toFixed(0)} KB, loudest ${loudness(x).toFixed(1)}, peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS`);
  console.log(`  level every 100 ms: ${rms.join(' ')}`);
}
