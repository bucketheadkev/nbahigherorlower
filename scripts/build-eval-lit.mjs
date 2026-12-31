/**
 * The evaluation bowl with its lights up, graded from the shipped plate so the two line up exactly.
 * public/images/classic/arena-eval-v7.webp -> public/images/classic/arena-eval-lit.webp
 */
import sharp from 'sharp';

const SRC = 'public/images/classic/arena-eval-v7.webp';
const OUT = 'public/images/classic/arena-eval-lit.webp';
const { width, height } = await sharp(SRC).metadata();

// The room itself, opened up.
const room = await sharp(SRC).removeAlpha().linear([2.35, 2.15, 1.7], [4, 5, 10]).toBuffer();
// Only the lamps and beams, warmed and bloomed.
const lamps = sharp(SRC).removeAlpha().greyscale().linear(2.1, -120);
const tight = await lamps.clone().toColourspace('srgb').tint('#ffdf9c').blur(6).toBuffer();
const wide = await lamps.clone().toColourspace('srgb').tint('#ffc56a').blur(46).linear(1.7, 0).toBuffer();
await sharp(room)
  .composite([
    { input: wide, blend: 'screen' },
    { input: tight, blend: 'screen' },
  ])
  .webp({ quality: 74 })
  .toFile(OUT);
console.log(OUT, width, height);
