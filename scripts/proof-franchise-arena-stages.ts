/**
 * Composite all 10 cohesive arena stages at phone dimensions for visual QA.
 * Output: Desktop/Franchise-Arena-Stages/stage-01.png … stage-10.png
 *
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/proof-franchise-arena-stages.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  ARENA_ARCHITECTURES,
  buildPropertyScene,
  presentScene,
} from '../lib/tradeup/franchiseProperty/index';
import { TYCOON_CATEGORIES, type TycoonCategoryCode } from '../lib/tradeup/tycoon/config';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const sharp = require('sharp');

const OUT = path.join(process.env.USERPROFILE || process.env.HOME || ROOT, 'Desktop', 'Franchise-Arena-Stages');
fs.mkdirSync(OUT, { recursive: true });

const PHONE = { w: 390, h: 720 };
const MASTER = { w: 3200, h: 2000 };
const CODES = TYCOON_CATEGORIES.map((c) => c.code) as TycoonCategoryCode[];

function spread(u: number): Record<TycoonCategoryCode, number> {
  const out = Object.fromEntries(CODES.map((c) => [c, 0])) as Record<TycoonCategoryCode, number>;
  let left = u;
  let i = 0;
  while (left > 0) {
    const c = CODES[i % CODES.length]!;
    out[c] += 1;
    left -= 1;
    i += 1;
  }
  return out;
}

for (const archDef of ARENA_ARCHITECTURES) {
  const raw = buildPropertyScene({ owned: true, upgradeLevels: spread(archDef.upgradesRequired) });
  const scene = presentScene(raw);
  if (scene.architecture.arch !== archDef.arch) {
    throw new Error(`expected arch ${archDef.arch}, got ${scene.architecture.arch}`);
  }
  const building = scene.layers.find((l) => /\.building$/.test(l.assetId));
  if (!building) throw new Error(`arch ${archDef.arch}: missing cohesive building layer`);
  if (scene.layers.some((l) => /\.(apron|apron_front|floor|roof_frame|shell_back|shell_front)$/.test(l.assetId))) {
    throw new Error(`arch ${archDef.arch}: old shell/apron still present`);
  }
  if (scene.layers.some((l) => l.kind === 'court' || l.kind === 'interior')) {
    throw new Error(`arch ${archDef.arch}: court/interior still present`);
  }

  const sorted = [...scene.layers].sort((a, b) => a.z - b.z);
  const comps: { input: string; left: number; top: number }[] = [];
  for (const layer of sorted) {
    const file = path.join(ROOT, 'public', layer.file.replace(/^\//, ''));
    if (!fs.existsSync(file)) {
      console.warn('missing', layer.file);
      continue;
    }
    comps.push({ input: file, left: Math.round(layer.rect.x), top: Math.round(layer.rect.y) });
  }

  const focus = {
    x: building.rect.x,
    y: Math.min(building.rect.y, 520),
    w: building.rect.w,
    h: building.rect.h + 420,
  };
  const padX = Math.round(focus.w * 0.35);
  const padY = Math.round(focus.h * 0.12);
  const fx = Math.max(0, focus.x - padX);
  const fy = Math.max(0, focus.y - padY);
  const fw = Math.min(MASTER.w - fx, focus.w + padX * 2);
  const fh = Math.min(MASTER.h - fy, focus.h + padY * 2);

  const composed = await sharp({
    create: { width: MASTER.w, height: MASTER.h, channels: 4, background: { r: 40, g: 48, b: 62, alpha: 1 } },
  })
    .composite(comps)
    .png()
    .toBuffer();

  const outFile = path.join(OUT, `stage-${String(archDef.arch).padStart(2, '0')}.png`);
  await sharp(composed)
    .extract({ left: Math.round(fx), top: Math.round(fy), width: Math.round(fw), height: Math.round(fh) })
    .resize(PHONE.w, PHONE.h, { fit: 'contain', background: { r: 28, g: 34, b: 48, alpha: 1 } })
    .png()
    .toFile(outFile);

  console.log(
    `stage ${archDef.arch} ${archDef.name} → ${outFile} layers=${scene.layers.length} building=${building.assetId}`,
  );
}

console.log(`wrote ${ARENA_ARCHITECTURES.length} proofs → ${OUT}`);
