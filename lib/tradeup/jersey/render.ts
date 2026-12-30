/**
 * Draws a jersey from the back: one shading map and one mask map (scripts/build-wall-art.mjs)
 * tinted into a team, then a name and number in sewn twill that follows the folds.
 *
 * Team templates are made once per size and reused by every jersey of that team, so a wall of
 * thousands costs one small map, up to 31 tinted templates and the lettering on screen.
 */
import { colorway } from './teams';

export interface JerseyLook {
  name: string;
  num: string;
  team: string;
}

export type JerseySize = 'sm' | 'lg';

/** Everything is laid out in the master's own units. */
const W = 853;
const H = 1080;
/** Room around the cloth for its shadow. */
const PAD = 60;
/** Width / height of the whole drawing, shadow included. */
export const JERSEY_ASPECT = (W + PAD * 2) / (H + PAD * 2);
/** How much of the drawing is cloth, across and down. */
export const JERSEY_CLOTH = { w: W / (W + PAD * 2), h: H / (H + PAD * 2) };
/** Shade 1.0 in the map. Keep in step with build-wall-art.mjs. */
const UNIT = 150;

const FONT = 'OneB Jersey';
const FONT_URL = '/fonts/jersey-block.woff2';

interface Kit {
  w: number;
  h: number;
  shade: Uint8ClampedArray;
  mask: Uint8ClampedArray;
  /** Light and shadow of the folds alone, laid over the lettering. */
  folds: HTMLCanvasElement;
  teams: Map<string, HTMLCanvasElement>;
}

const kits = new Map<JerseySize, Kit>();
const loading = new Map<JerseySize, Promise<Kit>>();
let font: Promise<unknown> | null = null;

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

async function picture(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function pixels(img: HTMLImageElement): Uint8ClampedArray {
  const c = canvas(img.naturalWidth, img.naturalHeight);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data;
}

export function loadJerseyKit(size: JerseySize): Promise<Kit> {
  const have = loading.get(size);
  if (have) return have;
  font ??= new FontFace(FONT, `url(${FONT_URL})`).load().then((f) => document.fonts.add(f));
  const tail = size === 'sm' ? '-sm' : '';
  const job = Promise.all([picture(`/images/wall/jersey-shade${tail}.webp`), picture(`/images/wall/jersey-mask${tail}.webp`), font])
    .then(([shadeImg, maskImg]) => {
      const w = shadeImg.naturalWidth;
      const h = shadeImg.naturalHeight;
      const shade = pixels(shadeImg);
      const folds = canvas(w, h);
      const g = folds.getContext('2d')!;
      const out = g.createImageData(w, h);
      for (let o = 0; o < out.data.length; o += 4) {
        const s = shade[o]! / UNIT;
        if (s > 1) out.data.fill(255, o, o + 3);
        out.data[o + 3] = Math.round(255 * (s > 1 ? Math.min(0.5, (s - 1) * 0.9) : Math.min(0.85, 1 - s)));
      }
      g.putImageData(out, 0, 0);
      const kit: Kit = { w, h, shade, mask: pixels(maskImg), folds, teams: new Map() };
      kits.set(size, kit);
      return kit;
    })
    .catch((e) => {
      // A dropped connection must not leave the wall blank for the session.
      loading.delete(size);
      font = null;
      throw e;
    });
  loading.set(size, job);
  return job;
}

export const jerseyKitReady = (size: JerseySize) => kits.has(size);

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** The blank jersey in a team's colours, with the shadow it throws on the wall. */
function template(kit: Kit, team: string): HTMLCanvasElement {
  const have = kit.teams.get(team);
  if (have) return have;
  const { w, h, shade, mask } = kit;
  const look = colorway(team);
  const [body, trim, side] = [rgb(look.body), rgb(look.trim), rgb(look.side)];
  const cloth = canvas(w, h);
  const g = cloth.getContext('2d')!;
  const out = g.createImageData(w, h);
  const px = out.data;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const a = shade[o + 3]!;
      if (!a) continue;
      const s = shade[o]! / UNIT;
      const row = y * w * 2;
      const t = mask[(row + x) * 4]! / 255;
      const d = Math.min(1 - t, mask[(row + w + x) * 4]! / 255);
      const b = 1 - t - d;
      const c0 = body[0] * b + trim[0] * t + side[0] * d;
      const c1 = body[1] * b + trim[1] * t + side[1] * d;
      const c2 = body[2] * b + trim[2] * t + side[2] * d;
      // Dark cloth still catches the lights: its folds show as a faint cool sheen.
      const dark = 1 - Math.max(c0, c1, c2) / 255;
      const sheen = dark * dark * Math.max(0, s - 0.4) * 46;
      px[o] = c0 * s + sheen * 0.8;
      px[o + 1] = c1 * s + sheen * 0.9;
      px[o + 2] = c2 * s + sheen * 1.2;
      px[o + 3] = a;
    }
  }
  g.putImageData(out, 0, 0);

  const u = h / H;
  const c = canvas(Math.round((W + PAD * 2) * u), Math.round((H + PAD * 2) * u));
  const f = c.getContext('2d')!;
  f.shadowColor = 'rgba(0, 3, 14, 0.8)';
  f.shadowBlur = 34 * u;
  f.shadowOffsetY = 20 * u;
  f.drawImage(cloth, PAD * u, PAD * u, W * u, H * u);
  // Large templates are only needed one at a time.
  if (h > 600 && kit.teams.size > 3) kit.teams.delete(kit.teams.keys().next().value!);
  kit.teams.set(team, c);
  return c;
}

interface Line {
  text: string;
  /** Height of a capital, and where its middle sits. */
  cap: number;
  y: number;
  /** Widest it may be, and the narrowest the letters may be squeezed before they shrink. */
  max: number;
  squeeze: number;
  gap: number;
  edge: number;
  /** How far the ends of the line drop below its middle. */
  arch: number;
}

/** Capital height as a share of the font size. */
let capRatio = 0;

function sew(g: CanvasRenderingContext2D, line: Line, ink: string, edge: string, fine: boolean) {
  const glyphs = [...line.text];
  if (!glyphs.length) return;
  if (!capRatio) {
    g.font = `100px "${FONT}"`;
    capRatio = g.measureText('H').actualBoundingBoxAscent / 100;
  }
  let size = line.cap / capRatio;
  g.font = `${size}px "${FONT}"`;
  let gap = line.gap;
  let widths = glyphs.map((c) => g.measureText(c).width);
  const total = () => widths.reduce((a, b) => a + b, 0) + gap * (glyphs.length - 1);
  let sx = Math.min(1, line.max / total());
  if (sx < line.squeeze) {
    const k = sx / line.squeeze;
    size *= k;
    gap *= k;
    g.font = `${size}px "${FONT}"`;
    widths = glyphs.map((c) => g.measureText(c).width);
    sx = line.squeeze;
  }
  const full = total() * sx;
  const cap = size * capRatio;
  const each = (paint: (c: string) => void) => {
    let x = -full / 2;
    glyphs.forEach((c, i) => {
      const half = (widths[i]! * sx) / 2;
      const t = full ? (x + half) / (line.max / 2) : 0;
      g.save();
      g.translate(W / 2 + x + half, line.y + cap / 2 + line.arch * t * t);
      g.rotate((line.arch * 4 * t) / line.max);
      g.scale(sx, 1);
      paint(c);
      g.restore();
      x += (widths[i]! + gap) * sx;
    });
  };
  g.textAlign = 'center';
  g.lineJoin = 'round';
  // The outline sits on the cloth and throws a hairline of shadow.
  g.strokeStyle = edge;
  g.lineWidth = line.edge;
  g.shadowColor = 'rgba(0, 0, 0, 0.55)';
  const m = g.getTransform().a;
  g.shadowBlur = 5 * m;
  g.shadowOffsetY = 3 * m;
  each((c) => g.strokeText(c, 0, 0));
  g.shadowColor = 'transparent';
  g.fillStyle = ink;
  each((c) => g.fillText(c, 0, 0));
  if (!fine) return;
  // Needlework where the letter meets its outline.
  g.lineWidth = 2;
  g.setLineDash([5, 3.4]);
  g.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  each((c) => g.strokeText(c, 0, 0.8));
  g.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  each((c) => g.strokeText(c, 0, -0.6));
  g.setLineDash([]);
}

let twill: HTMLCanvasElement | null = null;
function twillPattern(g: CanvasRenderingContext2D) {
  if (!twill) {
    twill = canvas(6, 6);
    const t = twill.getContext('2d')!;
    t.strokeStyle = 'rgba(0, 0, 0, 0.17)';
    t.lineWidth = 1.5;
    for (const k of [-6, 0, 6]) {
      t.beginPath();
      t.moveTo(k - 1, 7);
      t.lineTo(k + 7, -1);
      t.stroke();
    }
  }
  return g.createPattern(twill, 'repeat')!;
}

let scratch: HTMLCanvasElement | null = null;

/** Paints `look` across the whole of `target`. The kit for `size` must be loaded. */
export function drawJersey(target: HTMLCanvasElement, look: JerseyLook, size: JerseySize) {
  const kit = kits.get(size);
  const g = target.getContext('2d');
  if (!kit || !g) return;
  const cw = target.width;
  const ch = target.height;
  const u = ch / (H + PAD * 2);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cw, ch);
  g.imageSmoothingQuality = 'high';
  g.drawImage(template(kit, look.team), 0, 0, cw, ch);

  const { ink, edge } = colorway(look.team);
  const fine = size === 'lg';
  scratch ??= canvas(1, 1);
  if (scratch.width !== cw || scratch.height !== ch) {
    scratch.width = cw;
    scratch.height = ch;
  }
  const t = scratch.getContext('2d')!;
  t.setTransform(1, 0, 0, 1, 0, 0);
  t.globalCompositeOperation = 'source-over';
  t.clearRect(0, 0, cw, ch);
  t.setTransform(u, 0, 0, u, PAD * u, PAD * u);
  // On the wall a name is a few points tall, so it is cut larger and sits where the back is widest.
  const name: Line = fine
    ? { text: look.name, cap: 96, y: 236, max: 462, squeeze: 0.6, gap: 7, edge: 13, arch: 16 }
    : { text: look.name, cap: 126, y: 270, max: 482, squeeze: 0.54, gap: 8, edge: 15, arch: 14 };
  const num: Line = fine
    ? { text: look.num, cap: 392, y: 548, max: 520, squeeze: 0.8, gap: 16, edge: 30, arch: 0 }
    : { text: look.num, cap: 400, y: 588, max: 540, squeeze: 0.8, gap: 16, edge: 32, arch: 0 };
  sew(t, name, ink, edge, fine);
  sew(t, num, ink, edge, fine);
  t.globalCompositeOperation = 'source-atop';
  if (fine) {
    t.fillStyle = twillPattern(t);
    t.fillRect(0, 0, W, H);
  }
  t.imageSmoothingQuality = 'high';
  t.drawImage(kit.folds, 0, 0, W, H);
  g.drawImage(scratch, 0, 0);
}
