/**
 * Creates temporary footprint-guide masters + HD presentation plates for all
 * exterior facility stages (district V2). Does not invent finished buildings.
 *
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/generate-facility-v2-placeholders.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  FACILITIES,
  PROPERTY_ASSETS,
  artworkRect,
  exteriorZone,
  registrySignature,
} from '../lib/tradeup/franchiseProperty/index';
import { PRESENTATION_ASSETS, type PresentationAsset } from '../lib/tradeup/franchiseProperty/presentationAssets';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const sharp = require('sharp');

const FINISHED_MARKER = path.join(ROOT, 'public/images/franchise-property/exterior/.finished-facilities-v2');
if (fs.existsSync(FINISHED_MARKER) && !process.argv.includes('--force')) {
  console.error(
    'Refusing to generate TEMP GUIDEs — finished Facilities V2 art is installed.\n' +
      `Marker: ${FINISHED_MARKER}\n` +
      'Pass --force only if you intentionally want to wipe finished plates.',
  );
  process.exit(2);
}

const COLORS: Record<string, string> = {
  arena_capacity: '#e55622',
  ticket_sales: '#29e490',
  concessions: '#ffc35a',
  merchandise: '#f59e0b',
  broadcasting: '#4da3ff',
  sponsorships: '#60a5fa',
  luxury_suites: '#a78bfa',
  parking: '#94a3b8',
  entertainment: '#fb7185',
  global_expansion: '#34d399',
};

async function writeGuide(relPng: string, relWebp: string, w: number, h: number, label: string, color: string, stage: number) {
  const pngPath = path.join(ROOT, relPng);
  const webpPath = path.join(ROOT, 'public', relWebp.replace(/^\//, ''));
  fs.mkdirSync(path.dirname(pngPath), { recursive: true });
  fs.mkdirSync(path.dirname(webpPath), { recursive: true });
  const pad = Math.max(8, Math.round(Math.min(w, h) * 0.04));
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <rect x="${pad}" y="${pad}" width="${w - pad * 2}" height="${h - pad * 2}" rx="10" fill="${color}" fill-opacity="${stage === 0 ? 0.12 : 0.22}" stroke="${color}" stroke-opacity="0.9" stroke-width="3" stroke-dasharray="${stage === 0 ? '10 8' : '0'}"/>
  <text x="${w / 2}" y="${h / 2 - 8}" text-anchor="middle" font-family="Segoe UI, Arial" font-size="${Math.max(14, Math.min(28, Math.round(w / 18)))}" fill="#03102c" font-weight="700">${label}</text>
  <text x="${w / 2}" y="${h / 2 + 18}" text-anchor="middle" font-family="Segoe UI, Arial" font-size="${Math.max(12, Math.min(20, Math.round(w / 22)))}" fill="#03102c">TEMP GUIDE · S${stage}</text>
</svg>`;
  const buf = Buffer.from(svg);
  await sharp(buf).png().toFile(pngPath);
  await sharp(buf).webp({ quality: 82, alphaQuality: 90 }).toFile(webpPath);
  return { file: relWebp.startsWith('/') ? relWebp : `/${relWebp}`, w, h };
}

const assets = PROPERTY_ASSETS.filter((a) => a.group === 'exterior');
const nextPresentation: Record<string, PresentationAsset> = { ...PRESENTATION_ASSETS };

// Drop obsolete exterior presentation keys that are no longer in the registry.
for (const key of Object.keys(nextPresentation)) {
  if (key.startsWith('ext.') && !PROPERTY_ASSETS.some((a) => a.id === key)) {
    delete nextPresentation[key];
  }
}

let n = 0;
for (const a of assets) {
  const color = COLORS[a.category ?? ''] ?? '#94a3b8';
  const title = FACILITIES.find((f) => f.category === a.category)?.title ?? a.category ?? a.id;
  const label = a.stage === 0 ? `${title} (pad)` : title;
  const masterRel = a.master;
  const runtimeRel = a.file;
  await writeGuide(masterRel, runtimeRel, a.rect.w, a.rect.h, label, color, a.stage ?? 0);

  const hdRel = `/images/franchise-property/hd/exterior-guides/${a.category}/${a.placementKey}_s${a.stage}.webp`;
  await writeGuide(
    masterRel.replace('design/franchise-property/masters/', 'design/franchise-property/masters/_guides/'),
    hdRel,
    a.rect.w,
    a.rect.h,
    label,
    color,
    a.stage ?? 0,
  );
  nextPresentation[a.id] = {
    file: hdRel,
    rect: [a.rect.x, a.rect.y, a.rect.w, a.rect.h] as [number, number, number, number],
  };
  n += 1;
}

// Preserve cohesive arena buildings and env entries already present.
const rows = Object.entries(nextPresentation)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([id, p]) => {
    const rect = p.rect ? `, rect: [${p.rect.join(', ')}]` : '';
    return `  '${id}': { file: '${p.file}'${rect} },`;
  });

fs.writeFileSync(
  path.join(ROOT, 'lib/tradeup/franchiseProperty/presentationAssets.ts'),
  `/**
 * Full-resolution presentation art for the owner property (cut-out exteriors, concrete plaza,
 * transparent apron plates, cohesive arena buildings, temporary facility footprint guides).
 * Facility guides are placeholders until ChatGPT replacement art is installed.
 * Generated helpers may refresh exterior guide entries — do not hand-edit building rects.
 */
export const PRESENTATION_SIGNATURE = '${registrySignature()}';

export interface PresentationAsset {
  file: string;
  /** Absolute master px (x, y, w, h) when the art was cropped to its structure. */
  rect?: readonly [number, number, number, number];
}

export const PRESENTATION_ASSETS: Readonly<Record<string, PresentationAsset>> = {
${rows.join('\n')}
};
`,
);

// Quick overlap confirm for zone boxes.
const zones = [...new Set(FACILITIES.flatMap((f) => f.placements.filter((p) => p.zone).map((p) => p.zone!)))];
for (const id of zones) artworkRect(exteriorZone(id).box);

console.log(`facility guides · ${n} exterior plates · registry ${registrySignature()}`);
