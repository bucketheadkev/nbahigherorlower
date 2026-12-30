/**
 * Coach's Clipboard artwork: masters in design/clipboard → shipped WebP in public/images/clipboard.
 *
 *   node scripts/build-clipboard-art.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const SRC = 'design/clipboard';
const OUT = 'public/images/clipboard';
await fs.mkdir(OUT, { recursive: true });

const save = async (img, name, quality) => {
  const file = `${OUT}/${name}.webp`;
  await img.webp({ quality, alphaQuality: 95, effort: 6 }).toFile(file);
  const m = await sharp(file).metadata();
  console.log(path.basename(file), `${m.width}x${m.height}`, `${Math.round((await fs.stat(file)).size / 1024)} KB`);
};

/** The steel clip, lifted off its green screen. Steel has no green of its own, so any lead green has is spill. */
{
  const { data, info } = await sharp(`${SRC}/clip-master.jpg`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const [r, g, b] = [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
    const spill = g - Math.max(r, b);
    out[i * 4] = r;
    out[i * 4 + 1] = Math.min(g, Math.max(r, b));
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, 1 - (spill - 12) / 70)) * 255);
  }
  const alpha = await sharp(out, { raw: { width: w, height: h, channels: 4 } }).extractChannel(3).blur(1).linear(2, -170).raw().toBuffer();
  for (let i = 0; i < w * h; i += 1) out[i * 4 + 3] = Math.min(out[i * 4 + 3], alpha[i]);
  const cut = await sharp(out, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  await save(sharp(await sharp(cut).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 8 }).png().toBuffer()), 'clip', 90);
}

await save(sharp(`${SRC}/board-master.jpg`), 'board', 78);
await save(sharp(`${SRC}/shot-master.jpg`), 'shot', 86);
