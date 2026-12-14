#!/usr/bin/env node
/**
 * One-off: optimize the supplied Half-Court art (court + ball) and cut the
 * front-rim / net occlusion layer from the court's own pixels.
 *
 *   node scripts/_halfcourt-assets.mjs
 */
import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';

const SRC = 'C:/Users/swang/.grok/agent-host-daemon/projects/c-Users-swang-nbahigherorlower/assets';
const court = path.join(SRC, 'image-55a3307d-d31c-4d94-bfd2-faab590189fa.jpg');
const ball = path.join(SRC, 'image-d876d8e4-0d4f-47ab-960a-0687c9c7d626.png');
const OUT = path.resolve('public/images/halfcourt');
fs.mkdirSync(OUT, { recursive: true });

const { data, info } = await sharp(court).raw().toBuffer({ resolveWithObject: true });
const W = info.width;
const ch = info.channels;

// Occlusion crop: front rim lip + side tubes + net strings.
// Back rim (y 388–391), hoop interior and the backboard edge stay behind the ball.
const crop = { left: 252, top: 392, width: 70, height: 48 };
const coneAt = (sy) => {
  const t = Math.max(0, Math.min(1, (sy - 396) / 40));
  return { l: 262 + (269 - 262) * t - 1, r: 314 + (306 - 314) * t + 1 };
};
const rgba = Buffer.alloc(crop.width * crop.height * 4);
for (let y = 0; y < crop.height; y++) {
  for (let x = 0; x < crop.width; x++) {
    const sx = crop.left + x;
    const sy = crop.top + y;
    const i = (sy * W + sx) * ch;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const cone = coneAt(sy);
    const inCone = sx >= cone.l && sx <= cone.r;
    let a = 0;
    const orange = r > 150 && r > g * 1.35 && r > b * 2;
    if (orange) {
      const sideTube = sx < 270 || sx > 305;
      if (sy <= 397 || (sideTube && sy <= 400)) a = Math.min(1, (r - 150) / 50);
    } else if (inCone && sy >= 393 && sat < 0.5 && b - r < 30) {
      const boardEdge = sy >= 404 && sy <= 408 && b - r >= 14 && lum > 140;
      if (!boardEdge) a = Math.max(0, Math.min(1, (lum - 100) / 80));
    }
    const o = (y * crop.width + x) * 4;
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = Math.round(a * 255);
  }
}

await sharp(court).webp({ quality: 84, effort: 6 }).toFile(path.join(OUT, 'court.webp'));
await sharp(rgba, { raw: { width: crop.width, height: crop.height, channels: 4 } })
  .webp({ lossless: true, effort: 6 })
  .toFile(path.join(OUT, 'rim-front.webp'));
const trimmed = await sharp(ball).trim().toBuffer();
await sharp(trimmed)
  .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .webp({ quality: 86, alphaQuality: 92, effort: 6 })
  .toFile(path.join(OUT, 'ball.webp'));

console.log('crop', crop, 'src', W, info.height);
for (const f of fs.readdirSync(OUT)) console.log(f, fs.statSync(path.join(OUT, f)).size);
