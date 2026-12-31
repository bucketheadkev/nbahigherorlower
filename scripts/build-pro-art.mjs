/**
 * 1B Run Pro, Player Hub and Cash Cups artwork.
 *   node scripts/build-pro-art.mjs <folder with pro-emblem-src, xp-emblem-src, cup-icon-src and cup-hero-src .jpg>
 *
 * New art is keyed off its green screen. The voting card is cut from a picture the game already has.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { writeWinglessProEmblems } from './strip-pro-wings.mjs';

const from = process.argv[2];
if (!from) {
  console.error('Pass the folder that holds the masters.');
  process.exit(1);
}
const PRO = 'public/images/pro';
const CUPS = 'public/images/cups';
fs.mkdirSync(PRO, { recursive: true });
fs.mkdirSync(CUPS, { recursive: true });

/** Lifts an object off green and takes the green back out of its reflective edges. */
async function key(file) {
  const { data, info } = await sharp(path.join(from, file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, o = 0; i < data.length; i += 3, o += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const spill = g - Math.max(r, b);
    const alpha = Math.min(1, Math.max(0, 1 - (spill - 12) / 90));
    px[o] = r;
    px[o + 1] = spill > 0 ? Math.max(r, b) : g;
    px[o + 2] = b;
    px[o + 3] = Math.round(alpha * 255);
  }
  return sharp(await sharp(px, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer())
    .trim({ threshold: 8 })
    .png()
    .toBuffer();
}

const save = async (buf, file, width, quality = 90) => {
  let img = sharp(buf).resize({ width });
  if (width <= 240) img = img.sharpen({ sigma: 0.6 });
  await img.webp({ quality, alphaQuality: 95 }).toFile(file);
};

const emblem = await key('pro-emblem-src.jpg');
await save(emblem, `${PRO}/emblem.webp`, 720);
await save(emblem, `${PRO}/emblem-sm.webp`, 200, 92);
await writeWinglessProEmblems(`${PRO}/emblem.webp`, `${PRO}/emblem-sm.webp`);
await save(await key('xp-emblem-src.jpg'), `${PRO}/xp2.webp`, 300);

const cup = await key('cup-icon-src.jpg');
await save(cup, `${CUPS}/cup.webp`, 420);
await save(cup, `${CUPS}/cup-sm.webp`, 150, 92);

const hero = sharp(path.join(from, 'cup-hero-src.jpg'));
await hero.clone().webp({ quality: 84 }).toFile(`${CUPS}/hero.webp`);
await hero.clone().extract({ left: 0, top: 40, width: 768, height: 560 }).webp({ quality: 82 }).toFile(`${CUPS}/card.webp`);

// The Community Voting card, lifted out of its own backdrop.
const card = Buffer.from(
  `<svg width="1024" height="1024"><g fill="#fff"><circle cx="531" cy="444" r="267"/>
   <path d="M334 137 750 172Q780 175 780 205L782 826Q782 856 752 856L322 856Q292 856 292 826L302 165Q303 135 334 137Z"/></g></svg>`,
);
const vote = await sharp('public/images/vote/mode.jpg').ensureAlpha().composite([{ input: card, blend: 'dest-in' }]).png().toBuffer();
await save(await sharp(vote).trim().png().toBuffer(), `${PRO}/vote.webp`, 300);

// Request Missing Players: the player mark only, with no crest behind it.
const player = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="310" viewBox="0 0 100 100">
   <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
   <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#c5d4f0"/></linearGradient></defs>
   <circle cx="50" cy="30" r="13.2" fill="url(#g)"/>
   <path d="M22 68c1.2-16.4 11.2-25.6 28-25.6S76.8 51.6 78 68Z" fill="url(#g)"/>
   <path d="M50 74.5v16M42 82.5h16" stroke="#29e490" stroke-width="5.4" stroke-linecap="round"/></svg>`,
);
await save(await sharp(player).png().toBuffer(), `${PRO}/request.webp`, 300);

for (const old of ['ball.webp', 'ball-sm.webp', 'beat-the-pro.webp']) fs.rmSync(`${PRO}/${old}`, { force: true });
for (const d of [PRO, CUPS]) for (const f of fs.readdirSync(d)) console.log(d, f, fs.statSync(path.join(d, f)).size);
