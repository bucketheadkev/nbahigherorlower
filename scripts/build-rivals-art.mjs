/**
 * Rivals artwork.
 *   node scripts/build-rivals-art.mjs <folder with rivals-emblem-src, rivals-case-closed-src and rivals-case-open-src .jpg>
 *
 * One master case makes all four: only its gold trim and inner light change with the placement.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const from = process.argv[2];
if (!from) {
  console.error('Pass the folder that holds the masters.');
  process.exit(1);
}
const OUT = 'public/images/rivals';
fs.mkdirSync(OUT, { recursive: true });

/** Lifts an object off green and takes the green back out of its reflective edges. */
async function key(file) {
  const { data, info } = await sharp(path.join(from, file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, o = 0; i < data.length; i += 3, o += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const spill = g - Math.max(r, b);
    px[o] = r;
    px[o + 1] = spill > 0 ? Math.max(r, b) : g;
    px[o + 2] = b;
    px[o + 3] = Math.round(Math.min(1, Math.max(0, 1 - (spill - 12) / 90)) * 255);
  }
  const whole = await sharp(px, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  return sharp(whole).trim({ threshold: 8 }).png().toBuffer();
}

const clamp = (n) => Math.min(255, Math.max(0, n));

/** Swaps the gold for another metal, keeping its highlights and shadows. */
async function metal(buf, [tr, tg, tb], lift = 1) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const warm = Math.min(1, Math.max(0, (r - b - 14) / 46));
    if (!warm) continue;
    const l = (0.35 * r + 0.5 * g + 0.15 * b) * lift;
    // Highlights run to white, as they do on real metal.
    const white = Math.max(0, (l - 170) / 85) ** 1.4;
    const mix = (t, was) => clamp(was + (((l * t) * (1 - white) + 255 * white) - was) * warm);
    data[i] = mix(tr, r);
    data[i + 1] = mix(tg, g);
    data[i + 2] = mix(tb, b);
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

const TIERS = {
  gold: null,
  silver: [[1.0, 1.07, 1.2], 1.22],
  bronze: [[1.42, 0.86, 0.58], 0.98],
  steel: [[0.62, 0.9, 1.42], 0.9],
};

/** Same body width and the same floor in both pictures, so the lid opens without the case jumping. */
const W = 640;
const H = 740;
const BODY = 600;
async function place(buf, file) {
  const img = await sharp(buf).resize({ width: BODY }).png().toBuffer();
  const { height } = await sharp(img).metadata();
  const canvas = sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  await canvas.composite([{ input: img, left: (W - BODY) / 2, top: H - height - 14 }]).webp({ quality: 88, alphaQuality: 95 }).toFile(file);
}

const closed = await key('rivals-case-closed-src.jpg');
const open = await key('rivals-case-open-src.jpg');
for (const [name, how] of Object.entries(TIERS)) {
  const paint = (buf) => (how ? metal(buf, ...how) : buf);
  const shut = await paint(closed);
  await place(shut, `${OUT}/case-${name}.webp`);
  await place(await paint(open), `${OUT}/case-${name}-open.webp`);
  await sharp(shut).resize({ width: 120 }).sharpen({ sigma: 0.5 }).webp({ quality: 90, alphaQuality: 95 }).toFile(`${OUT}/case-${name}-sm.webp`);
}

const emblem = await key('rivals-emblem-src.jpg');
await sharp(emblem).resize({ width: 640 }).webp({ quality: 90, alphaQuality: 95 }).toFile(`${OUT}/emblem.webp`);

for (const f of fs.readdirSync(OUT)) console.log(f, fs.statSync(path.join(OUT, f)).size);
