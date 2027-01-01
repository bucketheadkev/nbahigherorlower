/**
 * Franchise artwork: the championship trophy, the three arenas and Home's Player Hub tile.
 *
 * Run: node scripts/build-franchise-art.mjs
 * Masters: design/franchise/. Output: public/images/fran/, public/images/home-v2/player-hub.webp
 */
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const IN = 'design/franchise';
const OUT = 'public/images/fran';
mkdirSync(OUT, { recursive: true });

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Lifts a subject off its flat backdrop. `key` scores how much of the backdrop is in a pixel; `clean` takes its tint out. */
async function cut(file, key, clean, lo, hi) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
    const k = key(data[i], data[i + 1], data[i + 2]);
    const [r, g, b] = clean(data[i], data[i + 1], data[i + 2], k);
    out[j] = r; out[j + 1] = g; out[j + 2] = b;
    out[j + 3] = Math.round(255 * (1 - smooth(lo, hi, k)));
  }
  return sharp(await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()).trim({ threshold: 8 });
}

{
  // Magenta has strong red and blue with no green; gold always has green, navy has no red.
  const trophy = await cut(
    `${IN}/trophy-master.jpg`,
    (r, g, b) => Math.min(r, b * 1.55) - g,
    (r, g, b, k) => (k > 12 ? [Math.max(g, r - k * 0.9), g, Math.max(0, Math.min(b, g * 1.05))] : [r, g, b]),
    26, 110,
  );
  const png = await trophy.png().toBuffer();
  await sharp(png).resize({ height: 1000 }).webp({ quality: 88, alphaQuality: 92 }).toFile(`${OUT}/trophy.webp`);
  await sharp(png).resize({ height: 220 }).webp({ quality: 88, alphaQuality: 92 }).toFile(`${OUT}/trophy-sm.webp`);
}

for (const [id, top, brightness] of [['standard', 70, 1.22], ['premium', 40, 1.2], ['elite', 45, 1.04]]) {
  const src = sharp(`${IN}/arena-${id}-master.jpg`);
  const { width } = await src.metadata();
  const k = width / 1024;
  await src
    .extract({ left: Math.round(72 * k), top: Math.round(top * k), width: Math.round(880 * k), height: Math.round(440 * k) })
    .resize(960, 480)
    .modulate({ brightness, saturation: 1.06 })
    .webp({ quality: 82 })
    .toFile(`${OUT}/arena-${id}.webp`);
}

{
  const hub = await cut(
    `${IN}/player-hub-master.jpg`,
    (r, g, b) => g - Math.max(r, b),
    (r, g, b) => [r, Math.min(g, Math.max(r, b)), b],
    10, 90,
  );
  await hub.resize({ height: 192 }).sharpen({ sigma: 0.6 }).webp({ quality: 90, alphaQuality: 95 }).toFile('public/images/home-v2/player-hub.webp');
}
