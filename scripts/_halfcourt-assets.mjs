#!/usr/bin/env node
/**
 * Half-Court Shot art: composite the detailed hoop into the arena and cut the
 * near-rim / net layer that the ball passes behind.
 *
 *   node scripts/_halfcourt-assets.mjs
 *
 * Masters (design/halfcourt):
 *   arena.jpg  720×1280 full scene
 *   hoop.jpg   the hoop region of the arena, remastered at higher detail
 *   net.jpg    rim + net on black, used only as a mask
 *
 * The camera sits below the rim, so the NEAR half of the ring is the upper arc.
 * The lower arc, the bracket and the backboard all stay behind the ball.
 */
import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';

const SRC = path.resolve('design/halfcourt');
const OUT = path.resolve('public/images/halfcourt');

/** Output pixels per art unit (the scene is laid out at 576×1024). */
const D = 2;
/** Hoop region of the arena, in art units. */
const REGION = { left: 128, top: 290.4, width: 320, height: 240 };
const HW = REGION.width * D;
const HH = REGION.height * D;
/** Exposure lift, shared by the court and the rim layer so they always match. */
const GAIN = 1.24;

const hoopPng = await sharp(path.join(SRC, 'hoop.jpg')).resize(HW, HH, { kernel: 'lanczos3' }).removeAlpha().linear(GAIN, 0).png().toBuffer();
const hoop = await sharp(hoopPng).raw().toBuffer();
const key = await sharp(path.join(SRC, 'net.jpg')).resize(HW, HH, { kernel: 'lanczos3' }).removeAlpha().raw().toBuffer();

// Court: feather the detailed hoop into the arena so no seam shows.
const feather = 44;
const mask = Buffer.alloc(HW * HH);
for (let y = 0; y < HH; y++) {
  for (let x = 0; x < HW; x++) {
    const e = Math.min(x, y, HW - 1 - x, HH - 1 - y) / feather;
    const k = Math.max(0, Math.min(1, e));
    mask[y * HW + x] = Math.round(255 * k * k * (3 - 2 * k));
  }
}
const patch = await sharp(hoopPng).joinChannel(mask, { raw: { width: HW, height: HH, channels: 1 } }).png().toBuffer();
const base = await sharp(path.join(SRC, 'arena.jpg')).resize(576 * D, 1024 * D, { kernel: 'lanczos3' }).linear(GAIN, 0).png().toBuffer();
await sharp(base)
  .composite([{ input: patch, left: Math.round(REGION.left * D), top: Math.round(REGION.top * D) }])
  .webp({ quality: 84, effort: 6 })
  .toFile(path.join(OUT, 'court.webp'));

// Fit the mask to the hoop (the two renders differ by a pixel or two).
const S = HW / 1024;
const lum = (buf, x, y) => {
  const i = (y * HW + x) * 3;
  return 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
};
const cx = 512 * S;
const cy = 530 * S;
const keyAt = (f, x, y) => {
  const kx = Math.round(cx + (x - cx) * f.sx + f.tx);
  const ky = Math.round(cy + (y - cy) * f.sy + f.ty);
  return kx < 0 || ky < 0 || kx >= HW || ky >= HH ? -1 : (ky * HW + kx) * 3;
};
let best = { score: -Infinity };
for (let sx = 0.98; sx <= 1.041; sx += 0.01) {
  for (let sy = 0.98; sy <= 1.041; sy += 0.01) {
    for (let tx = -3; tx <= 3; tx++) {
      for (let ty = -3; ty <= 3; ty++) {
        const f = { sx, sy, tx, ty };
        let score = 0;
        // Open net only: nothing pale sits behind it there.
        for (let y = Math.round(545 * S); y < 670 * S; y += 1) {
          for (let x = Math.round(430 * S); x < 595 * S; x += 1) {
            const i = keyAt(f, x, y);
            if (i < 0) continue;
            const k = 0.299 * key[i] + 0.587 * key[i + 1] + 0.114 * key[i + 2];
            score += (k > 90 ? 1 : -0.6) * (lum(hoop, x, y) > 90 ? 1 : 0);
          }
        }
        if (score > best.score) best = { score, ...f };
      }
    }
  }
}

const crop = { left: 386 * S, top: 390 * S, right: 640 * S, bottom: 676 * S };
const L = Math.floor(crop.left / D) * D;
const T = Math.floor(crop.top / D) * D;
const CW = Math.ceil((crop.right - L) / D) * D;
const CH = Math.ceil((crop.bottom - T) / D) * D;
const rgba = Buffer.alloc(CW * CH * 4);
const ramp = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
for (let y = 0; y < CH; y++) {
  for (let x = 0; x < CW; x++) {
    const sx = L + x;
    const sy = T + y;
    const i = (sy * HW + sx) * 3;
    const [r, g, b] = [hoop[i], hoop[i + 1], hoop[i + 2]];
    const mx = sx / S;
    const my = sy / S;
    let a = 0;
    if (r > g * 1.45 && r > b * 1.6) {
      const side = mx < 412 || mx > 613;
      if (my < 428 || (side && my < 446)) a = ramp(r, 45, 110);
    } else if (my > 404) {
      let near = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const k = keyAt(best, sx + dx, sy + dy);
          if (k < 0) continue;
          const pale = key[k + 2] > key[k] * 0.55;
          if (pale) near = Math.max(near, key[k]);
        }
      }
      a = ramp(near, 60, 130) * ramp(lum(hoop, sx, sy), 60, 130);
    }
    const o = (y * CW + x) * 4;
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = Math.round(a * 255);
  }
}
await sharp(rgba, { raw: { width: CW, height: CH, channels: 4 } })
  .webp({ quality: 92, alphaQuality: 100, effort: 6 })
  .toFile(path.join(OUT, 'rim-front.webp'));

const art = (x, y) => [REGION.left + (x * REGION.width) / 1024, REGION.top + (y * REGION.height) / 768].map((n) => +n.toFixed(1));
console.log('mask fit', best);
console.log('rimFront', { left: REGION.left + L / D, top: Math.round(REGION.top * D) / D + T / D, width: CW / D, height: CH / D });
console.log('rim L/R', art(396, 430), art(629, 430), 'top', art(512, 398), 'far lip', art(512, 462), 'net', art(512, 663));
console.log('board', art(128, 61), art(895, 540));
for (const f of fs.readdirSync(OUT)) console.log(f, fs.statSync(path.join(OUT, f)).size);
