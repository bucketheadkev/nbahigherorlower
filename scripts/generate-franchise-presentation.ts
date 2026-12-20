/**
 * Builds the on-device presentation set for the Franchise property from the installed masters
 * and writes lib/tradeup/franchiseProperty/presentationAssets.ts.
 *
 * - env.base → light-gray concrete entertainment-district plaza (subtle seams, no mirrored
 *   lawn, no dense forest). Street frontage kept; sparse perimeter planting only.
 * - Exterior stage tiles → structure-only cut-outs with translucent plot shadows.
 * - Arena apron / apron_front → fully transparent (plaza + paved entrance walkway live in env.base).
 * - Cohesive arch.a0N.building plates → registered in-place (never overwritten).
 *
 * Run after installing or replacing artwork: npm run franchise:presentation
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PROPERTY_ASSETS, registrySignature, type PropertyAsset } from '../lib/tradeup/franchiseProperty/index';
import {
  COHESIVE_ARENA_RECTS,
  cohesiveArenaAssetId,
} from '../lib/tradeup/franchiseProperty/presentation';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'public/images/franchise-property/hd');
const OUT_TS = path.join(ROOT, 'lib/tradeup/franchiseProperty/presentationAssets.ts');
const require = createRequire(import.meta.url);
const sharp = require('sharp');

const WEBP = { quality: 84, alphaQuality: 92, effort: 5, smartSubsample: true };

/** Lot geometry measured from env/base.png (master px). */
const LOT = { x0: 155, y0: 540, sidewalkY: 1533 };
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

/* ── concrete plaza ── */

/** Modest pad so portrait cameras can widen without huge empty terrain. */
const EXTEND = { top: 80, bottom: 80 };

function hash2(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Light-gray concrete entertainment district with subtle seams — no mirrored lawn. */
async function buildPlaza(base: Raw, apronRect: { x: number; y: number; w: number; h: number }): Promise<Raw> {
  const { w } = base;
  const H = base.h + EXTEND.top + EXTEND.bottom;
  const out = Buffer.alloc(w * H * 4);
  const SEAM = 96;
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
      // Base concrete with soft value variation (no tiling mirrors).
      const n = hash2(x >> 1, y >> 1) * 0.55 + hash2(x, y) * 0.45;
      let v = 168 + Math.floor(n * 22);
      // Pavement seams — thin darker lines on a large grid.
      const sx = x % SEAM;
      const sy = ((y % SEAM) + SEAM) % SEAM;
      if (sx === 0 || sy === 0) v -= 18;
      else if (sx === 1 || sy === 1 || sx === SEAM - 1 || sy === SEAM - 1) v -= 8;
      // Slight warm/cool shift so the plaza isn't flat gray.
      const warm = hash2(x + 3, y + 7) > 0.55 ? 4 : 0;
      out[o] = Math.max(0, Math.min(255, v + warm));
      out[o + 1] = Math.max(0, Math.min(255, v + 1));
      out[o + 2] = Math.max(0, Math.min(255, v - warm));
      out[o + 3] = 255;
    }
  }
  // Extend the boulevard off both canvas edges.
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
  // Paved entrance walkway from the arena doors down to the street sidewalk (no grass apron).
  // Starts at the plaza south of the arena massing so road/plaza never reads as under the building.
  const walkCx = apronRect.x + Math.round(apronRect.w / 2);
  const walkHalf = 48;
  const walkTop = Math.max(apronRect.y + Math.round(apronRect.h * 0.78), LOT.sidewalkY - 220);
  for (let y = walkTop; y < LOT.sidewalkY + 4; y++) {
    for (let x = walkCx - walkHalf; x <= walkCx + walkHalf; x++) {
      if (x < 0 || x >= w) continue;
      const edge = Math.abs(x - walkCx) / walkHalf;
      const n = hash2(x >> 1, y >> 1) * 0.4 + hash2(x, y) * 0.6;
      let v = 186 + Math.floor(n * 14) - Math.round(edge * 10);
      const di = ((y + EXTEND.top) * w + x) * 4;
      out[di] = Math.max(0, Math.min(255, v + 6));
      out[di + 1] = Math.max(0, Math.min(255, v + 2));
      out[di + 2] = Math.max(0, Math.min(255, v - 4));
      out[di + 3] = 255;
    }
  }
  return { data: out, w, h: H };
}

/** Fully transparent plate — keeps apron registry keys without drawing green landscaping. */
function transparentPlate(w: number, h: number): Raw {
  return { data: Buffer.alloc(w * h * 4), w, h };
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

/** Sparse perimeter planting only — no dense forest wall. */
async function stampPerimeterPlanting(plaza: Raw, trees: Buffer[]): Promise<Raw> {
  if (!trees.length) return plaza;
  let seed = 424242;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const metas = await Promise.all(trees.map((t) => sharp(t).metadata()));
  const comps: { input: Buffer; left: number; top: number }[] = [];
  const place = async (x: number, baseY: number, scale: number, shade: number) => {
    const k = Math.floor(rnd() * trees.length);
    const m = metas[k]!;
    const tw = Math.round(m.width! * scale);
    const th = Math.round(m.height! * scale);
    const left = Math.round(x - tw / 2);
    const top = Math.round(baseY - th);
    if (left + tw <= 0 || left >= plaza.w || top + th <= 0 || top >= plaza.h) return;
    let tree = sharp(trees[k]!).resize(tw, th);
    if (rnd() < 0.5) tree = tree.flop();
    const img = await tree.modulate({ brightness: shade }).png().toBuffer();
    const cx = Math.max(0, -left);
    const cy = Math.max(0, -top);
    const cw = Math.min(tw - cx, plaza.w - Math.max(0, left));
    const ch = Math.min(th - cy, plaza.h - Math.max(0, top));
    if (cw <= 0 || ch <= 0) return;
    const part =
      cx || cy || cw < tw || ch < th
        ? await sharp(img).extract({ left: cx, top: cy, width: cw, height: ch }).png().toBuffer()
        : img;
    comps.push({ input: part, left: Math.max(0, left), top: Math.max(0, top) });
  };
  // One restrained row along the back lot edge.
  const backY = 520 + EXTEND.top;
  for (let x = 120 + rnd() * 80; x < plaza.w - 80; x += 220 + rnd() * 160) {
    await place(x, backY + rnd() * 20, 0.7 + rnd() * 0.25, 0.88 + rnd() * 0.1);
  }
  // A few intentional side plantings — not a continuous wall.
  for (const x of [90, plaza.w - 90]) {
    for (let i = 0; i < 3; i++) {
      await place(x + (rnd() - 0.5) * 40, 720 + EXTEND.top + i * 220 + rnd() * 40, 0.55 + rnd() * 0.2, 0.9);
    }
  }
  if (!comps.length) return plaza;
  const { data, info } = await sharp(plaza.data, { raw: { width: plaza.w, height: plaza.h, channels: 4 } })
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
const baseAsset = byId.get('env.base')!;
const fgAsset = byId.get('env.foreground')!;
const plaza = await stampPerimeterPlanting(
  await buildPlaza(await raw(masterOf(baseAsset)), apronAsset.rect),
  await treeSprites(await raw(masterOf(fgAsset))),
);
rows.push(
  `  'env.base': { file: '${await writeRaw(plaza, 'env/base-plaza.webp', { scale: 0.75, quality: 74 })}', rect: [0, ${-EXTEND.top}, ${plaza.w}, ${plaza.h}] },`,
);

let cuts = 0;
let copies = 0;
let buildings = 0;
for (const a of PROPERTY_ASSETS) {
  if (a.group === 'fx' || a.group === 'icon' || a.id === 'env.base') continue;
  const file = masterOf(a);
  if (!fs.existsSync(file)) throw new Error(`missing master for ${a.id}`);
  if (a.group === 'exterior' && /\.s0$/.test(a.id)) continue;
  const img = await raw(file);
  // Green landscaped apron / apron_front are retired — plaza + walkway live in env.base.
  if (a.group === 'arch' && (a.archLayer === 'apron' || a.archLayer === 'apron_front')) {
    rows.push(`  '${a.id}': { file: '${await writeRaw(transparentPlate(img.w, img.h), relOf(a))}' },`);
    continue;
  }
  // Finished Facilities V2 plates: keep permanent registry rects; never cutout/crop.
  const finishedHd = path.join(OUT_DIR, relOf(a));
  const finishedMarker = path.join(ROOT, 'public/images/franchise-property/exterior/.finished-facilities-v2');
  if (a.group === 'exterior' && (a.stage ?? 0) >= 1 && fs.existsSync(finishedMarker)) {
    const runtime = path.join(ROOT, 'public', a.file.replace(/^\//, ''));
    if (!fs.existsSync(runtime)) throw new Error(`missing finished facility ${a.file}`);
    fs.mkdirSync(path.dirname(finishedHd), { recursive: true });
    fs.copyFileSync(runtime, finishedHd);
    rows.push(
      `  '${a.id}': { file: '/images/franchise-property/hd/${relOf(a).replace(/\\/g, '/')}', rect: [${a.rect.x}, ${a.rect.y}, ${a.rect.w}, ${a.rect.h}] },`,
    );
    copies++;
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

// Register cohesive arena buildings already installed under hd/arch/a0N-*/building.webp.
// Never overwrite those files — only append registry entries so regen survives.
const ARCH_DIRS: Readonly<Record<number, string>> = {
  1: 'a01-neighborhood-gym',
  2: 'a02-community-center',
  3: 'a03-high-school-arena',
  4: 'a04-college-fieldhouse',
  5: 'a05-division-one-arena',
  6: 'a06-minor-league-arena',
  7: 'a07-professional-arena',
  8: 'a08-luxury-arena',
  9: 'a09-championship-arena',
  10: 'a10-billionaires-arena',
};
for (const [archStr, slug] of Object.entries(ARCH_DIRS)) {
  const arch = Number(archStr);
  const rel = `arch/${slug}/building.webp`;
  const file = path.join(OUT_DIR, rel);
  if (!fs.existsSync(file)) continue;
  const id = cohesiveArenaAssetId(arch);
  const rect = COHESIVE_ARENA_RECTS[arch];
  if (!rect) throw new Error(`missing COHESIVE_ARENA_RECTS for arch ${arch}`);
  const [x, y, rw, rh] = rect;
  rows.push(`  '${id}': { file: '/images/franchise-property/hd/${rel}', rect: [${x}, ${y}, ${rw}, ${rh}] },`);
  buildings++;
}
if (buildings !== 10) {
  throw new Error(`expected 10 cohesive arena buildings, found ${buildings}`);
}

fs.writeFileSync(
  OUT_TS,
  `/**
 * Full-resolution presentation art for the owner property (cut-out exteriors, concrete plaza,
 * transparent apron plates, cohesive arena buildings). Generated by \`npm run franchise:presentation\`.
 * Do not hand-edit.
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
console.log(
  `presentation · ${cuts} cut-outs · ${copies} copies · ${buildings} buildings · registry ${registrySignature()}`,
);
