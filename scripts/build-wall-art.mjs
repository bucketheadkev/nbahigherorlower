/**
 * Wall of Fame artwork.
 *   node scripts/build-wall-art.mjs
 *
 * The jersey master (design/wall-of-fame/jersey-master.jpg) is colour coded: grey body, red trim,
 * blue side panels, green screen. It becomes one shading map and one mask map, and the game tints
 * those into any team (lib/tradeup/jersey/render.ts). Nothing is baked per team.
 */
import fs from 'node:fs';
import sharp from 'sharp';

const SRC = 'design/wall-of-fame';
const OUT = 'public/images/wall';
fs.mkdirSync(OUT, { recursive: true });

/** Shade 1.0 is stored as this grey, which leaves room for highlights. Keep in step with render.ts. */
const UNIT = 150;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/* ---------- Jersey ---------- */

const { data, info } = await sharp(`${SRC}/jersey-master.jpg`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: w, height: h } = info;
const n = w * h;
const alpha = new Float32Array(n);
const trim = new Float32Array(n);
const side = new Float32Array(n);
const lum = new Float32Array(n);
for (let i = 0; i < n; i += 1) {
  const [r, g, b] = [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  // The green screen has no red or blue in it; every part of the jersey has plenty of one of them.
  alpha[i] = smooth(45, 150, Math.max(r, b));
  trim[i] = clamp((r - Math.max(g, b) - 20) / 120);
  side[i] = clamp((b - r - 20) / 110);
  lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
}
const mean = (test) => {
  let s = 0;
  let c = 0;
  for (let i = 0; i < n; i += 1) if (alpha[i] > 0.99 && test(i)) (s += lum[i]), (c += 1);
  return s / c;
};
const L = { body: mean((i) => trim[i] < 0.01 && side[i] < 0.01), trim: mean((i) => trim[i] > 0.98), side: mean((i) => side[i] > 0.98) };
const shade = new Float32Array(n);
for (let i = 0; i < n; i += 1) {
  const t = trim[i];
  const s = Math.min(side[i], 1 - t);
  shade[i] = lum[i] / (L.trim * t + L.side * s + L.body * (1 - t - s));
}

// The outermost pixels are mixed with the green screen: give them their nearest clean neighbour.
let clean = Uint8Array.from(alpha, (a) => (a > 0.995 ? 1 : 0));
for (let k = 0; k < 2; k += 1) {
  const next = clean.slice();
  for (let i = w; i < n - w; i += 1) if (clean[i] && !(clean[i - 1] && clean[i + 1] && clean[i - w] && clean[i + w])) next[i] = 0;
  clean = next;
}
for (let k = 0; k < 7; k += 1) {
  const next = clean.slice();
  for (let i = w; i < n - w; i += 1) {
    if (clean[i]) continue;
    const from = [i - 1, i + 1, i - w, i + w].filter((j) => clean[j]);
    if (!from.length) continue;
    for (const map of [shade, trim, side]) map[i] = from.reduce((a, j) => a + map[j], 0) / from.length;
    next[i] = 1;
  }
  clean = next;
}

// Bounds, then the light: overhead, falling away down the body and around the sides.
let [x0, y0, x1, y1] = [w, h, 0, 0];
for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (alpha[y * w + x] > 0.5) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
x0 -= 2; y0 -= 2; x1 += 3; y1 += 3;
const cw = x1 - x0;
const ch = y1 - y0;
const shadePx = Buffer.alloc(cw * ch * 4);
const trimPx = Buffer.alloc(cw * ch);
const sidePx = Buffer.alloc(cw * ch);
for (let y = 0; y < ch; y += 1) {
  for (let x = 0; x < cw; x += 1) {
    const i = (y + y0) * w + x + x0;
    const o = y * cw + x;
    const u = (x / cw - 0.5) * 2;
    const v = y / ch;
    const light = 1.03 - 0.24 * smooth(0.1, 1, v) - 0.2 * Math.pow(Math.abs(u), 3.2);
    // Folds a little deeper than the studio light left them.
    // The blue panels came out of the studio with twice the contrast of the grey cloth.
    const s = Math.pow(clamp(shade[i], 0.2, 1.6), 1.45 - 0.75 * side[i]) * light;
    shadePx.fill(clamp(Math.round(s * UNIT), 0, 255), o * 4, o * 4 + 3);
    shadePx[o * 4 + 3] = Math.round(alpha[i] * 255);
    trimPx[o] = Math.round(trim[i] * 255);
    sidePx[o] = Math.round(Math.min(side[i], 1 - trim[i]) * 255);
  }
}

/** A slightly wider cut than the photograph: five across a phone, six down. */
const RATIO = 0.79;
for (const [name, height] of [['', 1080], ['-sm', 320]]) {
  const width = Math.round(height * RATIO);
  const fit = { width, height, fit: 'fill', kernel: 'lanczos3' };
  let s = sharp(shadePx, { raw: { width: cw, height: ch, channels: 4 } }).resize(fit);
  s = s.sharpen({ sigma: name ? 0.7 : 0.9 });
  await s.webp({ quality: name ? 90 : 86, alphaQuality: 96 }).toFile(`${OUT}/jersey-shade${name}.webp`);
  // Trim on the left half, side panels on the right: brightness survives compression best.
  const part = (px) => sharp(px, { raw: { width: cw, height: ch, channels: 1 } }).resize(fit).toColourspace('b-w').png().toBuffer();
  await sharp({ create: { width: width * 2, height, channels: 3, background: '#000' } })
    .composite([{ input: await part(trimPx), left: 0, top: 0 }, { input: await part(sidePx), left: width, top: 0 }])
    .webp({ quality: 88 })
    .toFile(`${OUT}/jersey-mask${name}.webp`);
}

/* ---------- Arena ---------- */

// The photograph's floor starts three quarters of the way down. Stretch the plain wall so the
// floor sits under the dock and the lights keep their shape.
const AW = 780;
const AH = 1690;
const up = await sharp(`${SRC}/arena-master.jpg`).resize({ width: AW }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const sh = up.info.height;
const at = (t) => (t < 0.09 ? (t / 0.09) * 0.105 : t < 0.86 ? 0.105 + ((t - 0.09) / 0.77) * 0.63 : 0.735 + ((t - 0.86) / 0.14) * 0.265);
const arena = Buffer.alloc(AW * AH * 3);
for (let y = 0; y < AH; y += 1) {
  const f = clamp(at(y / (AH - 1)) * (sh - 1), 0, sh - 1.001);
  const a = Math.floor(f);
  const k = f - a;
  for (let x = 0; x < AW * 3; x += 1) {
    const p = up.data[a * AW * 3 + x] * (1 - k) + up.data[(a + 1) * AW * 3 + x] * k;
    // A grain of noise keeps the dark gradients from banding.
    arena[y * AW * 3 + x] = clamp(Math.round(p + (((x * 7919 + y * 104729) % 97) / 97 - 0.5) * 1.6), 0, 255);
  }
}
await sharp(arena, { raw: { width: AW, height: AH, channels: 3 } }).webp({ quality: 90 }).toFile(`${OUT}/arena.webp`);

for (const f of fs.readdirSync(OUT)) console.log(f, `${Math.round(fs.statSync(`${OUT}/${f}`).size / 1024)} KB`);
