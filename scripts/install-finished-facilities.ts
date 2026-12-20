/**
 * Installs finished exterior facility WebPs into HD presentation, refreshes
 * presentationAssets exterior entries (permanent placement rects), and measures
 * content bounds. Never writes TEMP GUIDE plates.
 *
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/install-finished-facilities.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  PROPERTY_ASSETS,
  PRESENTATION_ASSETS,
  registrySignature,
  type PresentationAsset,
} from '../lib/tradeup/franchiseProperty/index';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const sharp = require('sharp');

const MARKER = path.join(ROOT, 'public/images/franchise-property/exterior/.finished-facilities-v2');

async function contentBounds(file: string): Promise<[number, number, number, number] | null> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = info.width;
  let y0 = info.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3]! < 12) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

const nextPres: Record<string, PresentationAsset> = { ...PRESENTATION_ASSETS };
const nextBounds: Record<string, readonly [number, number, number, number]> = {};

// Keep existing non-exterior bounds from contentBounds.ts by re-reading file.
const boundsPath = path.join(ROOT, 'lib/tradeup/franchiseProperty/contentBounds.ts');
const boundsSrc = fs.readFileSync(boundsPath, 'utf8');
for (const m of boundsSrc.matchAll(/'([^']+)': \[([0-9]+), ([0-9]+), ([0-9]+), ([0-9]+)\]/g)) {
  nextBounds[m[1]!] = [Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
}

let installed = 0;
for (const a of PROPERTY_ASSETS.filter((x) => x.group === 'exterior' && (x.stage ?? 0) >= 1)) {
  const runtime = path.join(ROOT, 'public', a.file.replace(/^\//, ''));
  if (!fs.existsSync(runtime)) throw new Error(`missing finished runtime art ${a.file}`);
  const meta = await sharp(runtime).metadata();
  if (meta.width !== a.rect.w || meta.height !== a.rect.h) {
    throw new Error(`${a.id} dim ${meta.width}x${meta.height} ≠ registry ${a.rect.w}x${a.rect.h}`);
  }

  // HD presentation copy (do not go through guide/cutout pipelines).
  const hdRel = a.file.replace('/images/franchise-property/exterior/', '/images/franchise-property/hd/exterior/');
  const hdAbs = path.join(ROOT, 'public', hdRel.replace(/^\//, ''));
  fs.mkdirSync(path.dirname(hdAbs), { recursive: true });
  fs.copyFileSync(runtime, hdAbs);

  // Keep masters in sync as PNG so future presentation regen can copy, not invent guides.
  const masterAbs = path.join(ROOT, a.master);
  fs.mkdirSync(path.dirname(masterAbs), { recursive: true });
  await sharp(runtime).png().toFile(masterAbs);

  nextPres[a.id] = {
    file: hdRel,
    rect: [a.rect.x, a.rect.y, a.rect.w, a.rect.h],
  };

  const local = await contentBounds(runtime);
  if (local) {
    // Absolute master placement = asset rect origin + local opaque bounds.
    nextBounds[a.id] = [a.rect.x + local[0], a.rect.y + local[1], local[2], local[3]];
  }
  installed += 1;
}

// Drop obsolete presentation keys for removed exterior placements (flags/plaza/billboards/food_s5).
for (const key of Object.keys(nextPres)) {
  if (!key.startsWith('ext.')) continue;
  if (!PROPERTY_ASSETS.some((a) => a.id === key)) delete nextPres[key];
}

const presRows = Object.entries(nextPres)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([id, p]) => {
    const rect = p.rect ? `, rect: [${p.rect.join(', ')}]` : '';
    return `  '${id}': { file: '${p.file}'${rect} },`;
  });

fs.writeFileSync(
  path.join(ROOT, 'lib/tradeup/franchiseProperty/presentationAssets.ts'),
  `/**
 * Full-resolution presentation art for the owner property.
 * Cohesive arena buildings + finished exterior facility plates.
 * Exterior stage art under hd/exterior/ is finished — do not replace with TEMP GUIDEs.
 * Generated/refreshed by scripts/install-finished-facilities.ts for facility entries.
 */
export const PRESENTATION_SIGNATURE = '${registrySignature()}';

export interface PresentationAsset {
  file: string;
  /** Absolute master px (x, y, w, h) when the art was cropped to its structure. */
  rect?: readonly [number, number, number, number];
}

export const PRESENTATION_ASSETS: Readonly<Record<string, PresentationAsset>> = {
${presRows.join('\n')}
};
`,
);

const boundRows = Object.entries(nextBounds)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([id, b]) => `  '${id}': [${b.join(', ')}],`);

fs.writeFileSync(
  boundsPath,
  `/**
 * Visible structure bounds per placed asset (absolute master px: x, y, w, h).
 * Exterior facility bounds refreshed by scripts/install-finished-facilities.ts.
 */
export const CONTENT_BOUNDS_SIGNATURE = '${registrySignature()}';

export const CONTENT_BOUNDS: Readonly<Record<string, readonly [number, number, number, number]>> = {
${boundRows.join('\n')}
};

/** Scaffold sprite bounds within their own image (local px: x, y, w, h). */
export const SCAFFOLD_BOUNDS: Readonly<Record<string, readonly [number, number, number, number]>> = {
  'fx.scaffold-small': [109, 216, 275, 175],
  'fx.scaffold-medium': [98, 243, 727, 367],
  'fx.scaffold-large': [1, 272, 1375, 625],
};
`,
);

fs.writeFileSync(
  MARKER,
  `finished-facilities-v2\ninstalled=${installed}\nregistry=${registrySignature()}\n${new Date().toISOString()}\n`,
);

console.log(`installed ${installed} finished facility plates · registry ${registrySignature()}`);
