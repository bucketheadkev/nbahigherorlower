/**
 * Builds the on-device presentation set for the Franchise property from the installed masters
 * and writes lib/tradeup/franchiseProperty/presentationAssets.ts.
 *
 * - Full master resolution (the progression camera frames the gym up close on 3× phones).
 * - env.base → one continuous lawn in the arena apron's grass: no service road, side lanes,
 *   plot kerbs or photographic skyline; an illustrated tree line (foreground tree sprites)
 *   closes the back of the lot; the arena walkway continues to the street.
 * - Exterior stage tiles → the built structure only (plot rectangle, dot markers and stage-0
 *   dressing removed). Baked plot shadows become real translucent shadows.
 * - Arena apron → feathered edges so it melts into the lawn.
 *
 * Run after installing or replacing artwork: npm run franchise:presentation
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PROPERTY_ASSETS, registrySignature, type PropertyAsset } from '../lib/tradeup/franchiseProperty/index';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'public/images/franchise-property/hd');
const OUT_TS = path.join(ROOT, 'lib/tradeup/franchiseProperty/presentationAssets.ts');
const require = createRequire(import.meta.url);
const sharp = require('sharp');

const WEBP = { quality: 84, alphaQuality: 92, effort: 5, smartSubsample: true };

/** Lot geometry measured from env/base.png (master px). */
const LOT = { x0: 155, y0: 540, sidewalkY: 1533 };
const APRON_FEATHER = 56;
/** Zones whose stub path runs to the street sidewalk. */
const PATH_TO_STREET = new Set(['parking', 'concessions']);

interface Raw {
  data: Buffer;
  w: number;
  h: number;
}

async function raw(file: string): Promise<Raw> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

async function writeRaw(img: Raw, rel: string, opts: { scale?: number; quality?: number } = {}): Promise<string> {
  const file = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let out = sharp(img.data, { raw: { width: img.w, height: img.h, channels: 4 } });
  if (opts.scale) out = out.resize(Math.round(img.w * opts.scale));
  await out.webp({ ...WEBP, quality: opts.quality ?? WEBP.quality }).toFile(file);
  return `/images/franchise-property/hd/${rel.replace(/\\/g, '/')}`;
}

const relOf = (a: PropertyAsset) => a.master.replace('design/franchise-property/masters/', '').replace(/\.png$/, '.webp');
const isGrass = (r: number, g: number, b: number) => g > b + 40 && g >= r;

/* ── lawn ── */

/**
 * The lawn extends past the master (forest above, verge below) so a portrait camera can
 * widen to the developed complex without showing the canvas edge.
 */
const EXTEND = { top: 400, bottom: 300 };

async function buildLawn(base: Raw, apron: Raw, apronRect: { x: number; y: number }): Promise<Raw> {
  const { w } = base;
  const H = base.h + EXTEND.top + EXTEND.bottom;
  const out = Buffer.alloc(w * H * 4);
  // Clean lawn patch from inside the apron's hedge ring (left of the walkway, no flowers).
  const src = { x: 200, y: 185, w: 340, h: 280 };
  const sample = (x: number, y: number): [number, number, number] => {
    const tx = Math.floor(x / src.w);
    const ty = Math.floor(y / src.h);
    let lx = x % src.w;
    let ly = y % src.h;
    if (tx % 2) lx = src.w - 1 - lx;
    if (ty % 2) ly = src.h - 1 - ly;
    const i = ((src.y + ly) * apron.w + (src.x + lx)) * 4;
    return [apron.data[i]!, apron.data[i + 1]!, apron.data[i + 2]!];
  };
  // Lawn everywhere except the street frontage (sidewalk, boulevard, verge) — the photographic
  // sky, skyline and tree band are replaced by an illustrated tree line (stamped later).
  for (let oy = 0; oy < H; oy++) {
    const y = oy - EXTEND.top;
    for (let x = 0; x < w; x++) {
      const o = (oy * w + x) * 4;
      if (y >= LOT.sidewalkY && y < base.h) {
        const i = (y * w + x) * 4;
        if (!isGrass(base.data[i]!, base.data[i + 1]!, base.data[i + 2]!)) {
          base.data.copy(out, o, i, i + 4);
          continue;
        }
      }
      const [r, g, b] = sample(x - LOT.x0 + src.w * 4, y + src.h * 4 - LOT.y0);
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }
  // The boulevard runs off both canvas edges instead of stopping at the block corners.
  const BLOCK = { x0: 161 + 10, x1: 3039 - 10 };
  const TILE = { x: 300, w: 100 };
  for (let y = LOT.sidewalkY; y < base.h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= BLOCK.x0 && x < BLOCK.x1) continue;
      const si = (y * w + TILE.x + (((x % TILE.w) + TILE.w) % TILE.w)) * 4;
      if (isGrass(base.data[si]!, base.data[si + 1]!, base.data[si + 2]!)) continue;
      const di = ((y + EXTEND.top) * w + x) * 4;
      out[di] = base.data[si]!;
      out[di + 1] = base.data[si + 1]!;
      out[di + 2] = base.data[si + 2]!;
      out[di + 3] = 255;
    }
  }
  // Arena walkway continues from the apron down to the street sidewalk.
  const path = { x0: 553, x1: 643 };
  const apronBottom = apronRect.y + apron.h;
  // Starts under the apron's feathered edge so the walkway never fades to grass.
  for (let y = apronBottom - APRON_FEATHER - 2; y < LOT.sidewalkY + 4; y++) {
    const sy = y < apronBottom ? y - apronRect.y : apron.h - 34 + ((y - apronBottom) % 34);
    for (let x = path.x0 - 2; x < path.x1 + 2; x++) {
      const si = (sy * apron.w + x) * 4;
      const di = ((y + EXTEND.top) * w + (apronRect.x + x)) * 4;
      out[di] = apron.data[si]!;
      out[di + 1] = apron.data[si + 1]!;
      out[di + 2] = apron.data[si + 2]!;
    }
  }
  return { data: out, w, h: H };
}

/* ── illustrated tree line ── */

/** Tree sprites cut from the foreground master (lamps and hedges are narrower / shorter). */
async function treeSprites(fg: Raw): Promise<Buffer[]> {
  // Columns of solid canopy only — soft ground shadows would join trees, lamps and hedges.
  const cols: boolean[] = [];
  for (let x = 0; x < fg.w; x++) {
    let n = 0;
    for (let y = 0; y < fg.h; y++) if (fg.data[(y * fg.w + x) * 4 + 3]! > 230) n++;
    cols.push(n > 30);
  }
  const spans: [number, number][] = [];
  for (let x = 0; x < fg.w; x++) {
    if (!cols[x]) continue;
    const s = x;
    while (x < fg.w && cols[x]) x++;
    spans.push([s, x]);
  }
  const out: Buffer[] = [];
  for (const [x0, x1] of spans) {
    let y0 = fg.h;
    let y1 = 0;
    for (let y = 0; y < fg.h; y++) {
      for (let x = x0; x < x1; x++) {
        if (fg.data[(y * fg.w + x) * 4 + 3]! <= 40) continue;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    const tw = x1 - x0;
    const th = y1 - y0 + 1;
    if (tw < 60 || tw > 125 || th < 70) continue;
    const buf = Buffer.alloc(tw * th * 4);
    for (let y = 0; y < th; y++) fg.data.copy(buf, y * tw * 4, ((y0 + y) * fg.w + x0) * 4, ((y0 + y) * fg.w + x1) * 4);
    // Drop the baked ground shadow (it is cut by the sprite bounds); keep canopy and trunk.
    for (let i = 3; i < buf.length; i += 4) if (buf[i]! < 140) buf[i] = 0;
    // Below the canopy only the trunk belongs to the tree; neighbouring hedges get cleared.
    const trunkBand = Math.round(th * 0.8);
    for (let y = trunkBand; y < th; y++)
      for (let x = 0; x < tw; x++) if (Math.abs(x - tw / 2) > 9) buf[(y * tw + x) * 4 + 3] = 0;
    out.push(await sharp(buf, { raw: { width: tw, height: th, channels: 4 } }).png().toBuffer());
  }
  return out;
}

/** Deterministic forest edge: staggered rows from the top of the master down to the lot's back edge. */
async function stampTreeLine(lawn: Raw, trees: Buffer[]): Promise<Raw> {
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const metas = await Promise.all(trees.map((t) => sharp(t).metadata()));
  const comps: { input: Buffer; left: number; top: number }[] = [];
  const BACK_EDGE = 560 + EXTEND.top;
  for (let row = 0, baseY = 30; baseY <= BACK_EDGE; row++, baseY += 34 + Math.round(rnd() * 10)) {
    const front = baseY > BACK_EDGE - 50;
    // Farther rows sit darker so the tree line reads with depth.
    const shade = 0.72 + 0.28 * (baseY / BACK_EDGE);
    for (let x = -60 + rnd() * 50; x < lawn.w + 60; x += front ? 70 + rnd() * 60 : 46 + rnd() * 34) {
      const k = Math.floor(rnd() * trees.length);
      const s = (front ? 1.0 : 0.85) + rnd() * 0.4;
      const m = metas[k]!;
      const tw = Math.round(m.width! * s);
      const th = Math.round(m.height! * s);
      const left = Math.round(x - tw / 2);
      const top = Math.round(baseY + (rnd() - 0.5) * 24 - th);
      if (left + tw <= 0 || left >= lawn.w || top + th <= 0) continue;
      let tree = sharp(trees[k]!).resize(tw, th);
      if (rnd() < 0.5) tree = tree.flop();
      const img = await tree.modulate({ brightness: shade * (0.94 + rnd() * 0.12) }).png().toBuffer();
      const cx = Math.max(0, -left);
      const cy = Math.max(0, -top);
      const cw = Math.min(tw - cx, lawn.w - Math.max(0, left));
      const ch = Math.min(th - cy, lawn.h - Math.max(0, top));
      if (cw <= 0 || ch <= 0) continue;
      const part = cx || cy || cw < tw || ch < th ? await sharp(img).extract({ left: cx, top: cy, width: cw, height: ch }).png().toBuffer() : img;
      comps.push({ input: part, left: Math.max(0, left), top: Math.max(0, top) });
    }
  }
  const { data, info } = await sharp(lawn.data, { raw: { width: lawn.w, height: lawn.h, channels: 4 } })
    .composite(comps)
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

/* ── apron ── */

/** Drop flat black / navy studio fills behind cutaway shells and floors. */
function clearBackdrop(img: Raw): Raw {
  const out = Buffer.from(img.data);
  for (let i = 0; i < out.length; i += 4) {
    const r = out[i]!;
    const g = out[i + 1]!;
    const b = out[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    // Pure black plate or near-black navy fill (max < 48, low chroma).
    if (max < 48 && max - min < 18) out[i + 3] = 0;
  }
  return { data: out, w: img.w, h: img.h };
}

/** Soften the rectangular floor plate so cutaway corners don't stamp a navy box on the lawn. */
function featherFloor(img: Raw): Raw {
  const FEATHER = 36;
  const out = Buffer.from(img.data);
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const d = Math.min(x, y, img.w - 1 - x, img.h - 1 - y);
      if (d >= FEATHER) continue;
      const t = d / FEATHER;
      const i = (y * img.w + x) * 4 + 3;
      out[i] = Math.round(out[i]! * t * t * (3 - 2 * t));
    }
  }
  return { data: out, w: img.w, h: img.h };
}

function featherApron(img: Raw): Raw {
  const out = Buffer.from(img.data);
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const d = Math.min(x, y, img.w - 1 - x, img.h - 1 - y);
      if (d >= APRON_FEATHER) continue;
      const t = d / APRON_FEATHER;
      const i = (y * img.w + x) * 4 + 3;
      out[i] = Math.round(out[i]! * t * t * (3 - 2 * t));
    }
  }
  return { data: out, w: img.w, h: img.h };
}

/* ── exterior cut-outs ── */

function cutout(img: Raw, s0: Raw, category: string): { img: Raw; crop: [number, number, number, number] } | null {
  const { w, h } = img;
  const n = w * h;
  const diff = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    diff[p] =
      Math.abs(img.data[i]! - s0.data[i]!) +
      Math.abs(img.data[i + 1]! - s0.data[i + 1]!) +
      Math.abs(img.data[i + 2]! - s0.data[i + 2]!) +
      Math.abs(img.data[i + 3]! - s0.data[i + 3]!);
  }
  // Hysteresis: strong-difference seeds grown into weaker neighbours.
  const strong = new Uint8Array(n);
  for (let p = 0; p < n; p++) strong[p] = diff[p]! > 70 ? 1 : 0;
  const grown = new Uint8Array(n);
  const R = 3;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!strong[y * w + x]) continue;
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          grown[yy * w + xx] = 1;
        }
      }
    }
  }
  const out = Buffer.alloc(n * 4);
  let sx0 = w;
  let sy0 = h;
  let sx1 = -1;
  let sy1 = -1;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const a = img.data[i + 3]!;
    if (a < 8 || !grown[p] || diff[p]! < 22) continue;
    const r = img.data[i]!;
    const g = img.data[i + 1]!;
    const b = img.data[i + 2]!;
    const qa = s0.data[i + 3]!;
    if (qa > 200) {
      const qr = s0.data[i]!;
      const qg = s0.data[i + 1]!;
      const qb = s0.data[i + 2]!;
      const s = r + g + b + 1;
      const qs = qr + qg + qb + 1;
      const chroma = Math.abs(r / s - qr / qs) + Math.abs(g / s - qg / qs) + Math.abs(b / s - qb / qs);
      const ratio = s / qs;
      if (chroma < 0.05 && ratio < 0.985) {
        // Plot shade → real shadow over whatever lawn sits underneath.
        out[i] = 18;
        out[i + 1] = 34;
        out[i + 2] = 8;
        out[i + 3] = Math.round(Math.min(0.62, (1 - ratio) * 1.15) * a);
        continue;
      }
      if (chroma < 0.05 && Math.abs(1 - ratio) < 0.04) continue;
    }
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = a;
    const x = p % w;
    const y = (p - x) / w;
    if (x < sx0) sx0 = x;
    if (y < sy0) sy0 = y;
    if (x > sx1) sx1 = x;
    if (y > sy1) sy1 = y;
  }
  if (sx1 < 0) return null;
  // Entry path: tan stub pixels under the structure, continued down to the tile edge.
  if (PATH_TO_STREET.has(category)) {
    const tan = (i: number) => {
      const r = s0.data[i]!;
      const g = s0.data[i + 1]!;
      const b = s0.data[i + 2]!;
      return r > 185 && g > 150 && b > 100 && r - b > 40 && r >= g;
    };
    for (let y = sy1 - 20; y < h; y++) {
      for (let x = sx0; x <= sx1; x++) {
        const p = y * w + x;
        const i = p * 4;
        if (out[i + 3]! > 200 || !tan(i)) continue;
        out[i] = s0.data[i]!;
        out[i + 1] = s0.data[i + 1]!;
        out[i + 2] = s0.data[i + 2]!;
        out[i + 3] = 255;
      }
    }
    sy1 = h - 1;
  }
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let p = 0; p < n; p++) {
    if (out[p * 4 + 3]! < 6) continue;
    const x = p % w;
    const y = (p - x) / w;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  const pad = 2;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad);
  y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const crop = Buffer.alloc(cw * ch * 4);
  for (let y = 0; y < ch; y++) out.copy(crop, y * cw * 4, ((y0 + y) * w + x0) * 4, ((y0 + y) * w + x1 + 1) * 4);
  return { img: { data: crop, w: cw, h: ch }, crop: [x0, y0, cw, ch] };
}

/** Street-side stub paths stop at the tile edge; extend them to the sidewalk. */
function extendPath(cut: { img: Raw; crop: [number, number, number, number] }, tileBottom: number): typeof cut {
  const gap = LOT.sidewalkY + 2 - tileBottom;
  if (gap <= 0) return cut;
  const { img } = cut;
  const h = img.h + gap;
  const data = Buffer.alloc(img.w * h * 4);
  img.data.copy(data);
  const last = (img.h - 1) * img.w * 4;
  for (let y = img.h; y < h; y++) {
    for (let x = 0; x < img.w; x++) {
      const si = last + x * 4;
      if (img.data[si + 3]! < 250) continue;
      img.data.copy(data, (y * img.w + x) * 4, si, si + 4);
    }
  }
  return { img: { data, w: img.w, h }, crop: [cut.crop[0], cut.crop[1], cut.crop[2], h] };
}

/* ── run ── */

const byId = new Map(PROPERTY_ASSETS.map((a) => [a.id, a]));
const rows: string[] = [];
const masterOf = (a: PropertyAsset) => path.join(ROOT, a.master);

const apronAsset = byId.get('arch.a01.apron')!;
const apronRaw = await raw(masterOf(apronAsset));
const baseAsset = byId.get('env.base')!;
const fgAsset = byId.get('env.foreground')!;
const lawn = await stampTreeLine(
  await buildLawn(await raw(masterOf(baseAsset)), apronRaw, apronAsset.rect),
  await treeSprites(await raw(masterOf(fgAsset))),
);
rows.push(
  `  'env.base': { file: '${await writeRaw(lawn, 'env/base-lawn.webp', { scale: 0.75, quality: 74 })}', rect: [0, ${-EXTEND.top}, ${lawn.w}, ${lawn.h}] },`,
);

let cuts = 0;
let copies = 0;
for (const a of PROPERTY_ASSETS) {
  if (a.group === 'fx' || a.group === 'icon' || a.id === 'env.base') continue;
  const file = masterOf(a);
  if (!fs.existsSync(file)) throw new Error(`missing master for ${a.id}`);
  if (a.group === 'exterior' && /\.s0$/.test(a.id)) continue;
  const img = await raw(file);
  if (a.group === 'arch' && a.archLayer === 'apron') {
    rows.push(`  '${a.id}': { file: '${await writeRaw(featherApron(img), relOf(a))}' },`);
    continue;
  }
  const dressing = a.group === 'exterior' ? byId.get(a.id.replace(/\.s\d+$/, '.s0')) : undefined;
  if (dressing) {
    let cut = cutout(img, await raw(masterOf(dressing)), a.category ?? '');
    if (!cut) continue;
    if (a.category && PATH_TO_STREET.has(a.category)) cut = extendPath(cut, a.rect.y + a.rect.h);
    const [cx, cy, cw, ch] = cut.crop;
    const out = await writeRaw(cut.img, relOf(a).replace(/^exterior\//, 'exterior-cut/'));
    rows.push(`  '${a.id}': { file: '${out}', rect: [${a.rect.x + cx}, ${a.rect.y + cy}, ${cw}, ${ch}] },`);
    cuts++;
    continue;
  }
  let outImg = img;
  if (a.group === 'arch' && (a.archLayer === 'shell_back' || a.archLayer === 'shell_front' || a.archLayer === 'floor')) {
    outImg = clearBackdrop(img);
    if (a.archLayer === 'floor') outImg = featherFloor(outImg);
  }
  rows.push(`  '${a.id}': { file: '${await writeRaw(outImg, relOf(a))}' },`);
  copies++;
}

fs.writeFileSync(
  OUT_TS,
  `/**
 * Full-resolution presentation art for the owner property (cut-out exteriors, continuous lawn,
 * feathered apron). Generated by \`npm run franchise:presentation\`. Do not hand-edit.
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
console.log(`presentation · ${cuts} cut-outs · ${copies} copies · registry ${registrySignature()}`);
