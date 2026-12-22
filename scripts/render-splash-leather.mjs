/**
 * Launch splash artwork — original, fully procedural.
 *
 * A macro view of Home's orange game ball, lit out of navy darkness: sphere + pebbled grain + recessed seams as one heightfield,
 * rendered once per light. The splash crossfades these registered passes, so the embossing really
 * relights as the stadium banks move instead of a gradient sliding over a flat picture.
 *
 *   left   cool key raking from the left bank
 *   right  warm key raking from the right bank
 *   mint   banknote guilloche pressed into the panels — RGBA, only visible in the green sweep
 *
 * Run: node scripts/render-splash-leather.mjs [--preview]
 * Output: public/images/splash/leather-{portrait,landscape}-{left,right,mint}.webp
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const OUT = path.join(process.cwd(), 'public', 'images', 'splash');
mkdirSync(OUT, { recursive: true });

/** Internal supersampling for clean seam edges. */
const SS = 1.5;

const FORMATS = {
  portrait: { w: 828, h: 1792, cx: 0.5, cy: 0.47, R: 1120, seam: 25 },
  landscape: { w: 1600, h: 1000, cx: 0.5, cy: 0.5, R: 1160, seam: 26 },
};

/* ---------- math ---------- */

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const norm = ([x, y, z]) => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

function hash(ix, iy, s) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, y, s) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, s);
  const b = hash(ix + 1, iy, s);
  const c = hash(ix, iy + 1, s);
  const d = hash(ix + 1, iy + 1, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Pebble grain: domed cells on a jittered grid, tightly packed with soft valleys. */
function pebble(u, v, cell) {
  const x = u / cell;
  const y = v / cell;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let size = 1;
  for (let j = -1; j <= 1; j += 1) {
    for (let i = -1; i <= 1; i += 1) {
      const gx = ix + i;
      const gy = iy + j;
      const px = gx + 0.5 + (hash(gx, gy, 11) - 0.5) * 0.72;
      const py = gy + 0.5 + (hash(gx, gy, 23) - 0.5) * 0.72;
      const d = Math.hypot(x - px, y - py);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        size = 0.72 + hash(gx, gy, 37) * 0.5;
      } else if (d < f2) f2 = d;
    }
  }
  /* Round domes standing proud of a flat valley: game-ball pebble, not a weave. */
  const dome = Math.sqrt(clamp(1 - (f1 / 0.56) ** 2));
  return dome * clamp((f2 - f1) * 3.4) * size;
}

/** View → ball rotation: tilts the seams so the crop is an asymmetric macro, not a ball icon. */
function rotation(rx, ry, rz) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
  return ([x, y, z]) => {
    let X = x * cz - y * sz;
    let Y = x * sz + y * cz;
    let Z = z;
    [Y, Z] = [Y * cx - Z * sx, Y * sx + Z * cx];
    [X, Z] = [X * cy + Z * sy, -X * sy + Z * cy];
    return [X, Y, Z];
  };
}

/** Signed-free angular distance to the nearest basketball seam (radians). */
function seamAngle(q) {
  const [x, y] = q;
  const meridian = Math.abs(Math.asin(clamp(x, -1, 1)));
  const equator = Math.abs(Math.asin(clamp(y, -1, 1)));
  /* The two parentheses: circles round ±x. */
  const parens = Math.abs(Math.acos(clamp(Math.abs(x), -1, 1)) - 0.98);
  return Math.min(meridian, equator, parens);
}

/* ---------- render ---------- */

function build(fmt) {
  const W = Math.round(fmt.w * SS);
  const H = Math.round(fmt.h * SS);
  const n = W * H;
  const height = new Float32Array(n);
  const seam = new Float32Array(n);
  const base = new Float32Array(n * 3);
  const rot = rotation(-0.2, 0.16, -0.3);
  const cell = 15.5;
  for (let j = 0; j < H; j += 1) {
    for (let i = 0; i < W; i += 1) {
      const k = j * W + i;
      const x = (i / SS - fmt.w * fmt.cx) / fmt.R;
      const y = (j / SS - fmt.h * fmt.cy) / fmt.R;
      const r = Math.min(0.985, Math.hypot(x, y));
      const z = Math.sqrt(1 - r * r);
      const N = norm([x, y, z]);
      base[k * 3] = N[0];
      base[k * 3 + 1] = N[1];
      base[k * 3 + 2] = N[2];
      /* Unwrapped surface coordinates so grain foreshortens with the curve. */
      const stretch = r > 1e-4 ? Math.asin(r) / r : 1;
      const u = x * stretch * fmt.R;
      const v = y * stretch * fmt.R;
      const d = seamAngle(rot(N)) * fmt.R + (valueNoise(u / 46, v / 46, 5) - 0.5) * 1.2;
      /* Rounded channel with rolled leather lips. */
      const inside = 1 - smooth(fmt.seam * 0.62, fmt.seam * 1.12, d);
      const lip = Math.exp(-(((d - fmt.seam * 1.55) / (fmt.seam * 0.55)) ** 2));
      seam[k] = inside;
      const grain = pebble(u, v, cell) * (1 - smooth(fmt.seam * 1.75, fmt.seam * 1.05, d));
      const wear = (valueNoise(u / 150, v / 150, 3) - 0.5) * 5 + (valueNoise(u / 58, v / 58, 9) - 0.5) * 2;
      const rubber = (valueNoise(u / 2.2, v / 2.2, 17) - 0.5) * 0.35 * inside;
      height[k] = grain * 3.1 * (0.82 + valueNoise(u / 90, v / 90, 7) * 0.36) + lip * 5.5 - inside * 17 + wear + rubber;
    }
  }
  return { W, H, height, seam, base };
}

/** March toward the light through the heightfield for soft self-shadowing. */
function shadow(s, i, j, lx, ly, lz) {
  const { W, H, height } = s;
  const h0 = height[j * W + i];
  const flat = Math.hypot(lx, ly) || 1e-4;
  const rise = lz / flat;
  const dx = lx / flat;
  const dy = ly / flat;
  let block = 0;
  for (let t = 1; t <= 13; t += 1) {
    const step = t * 2.6 * SS;
    const x = Math.round(i + dx * step);
    const y = Math.round(j + dy * step);
    if (x < 0 || y < 0 || x >= W || y >= H) break;
    const need = h0 + (step / SS) * rise;
    block = Math.max(block, (height[y * W + x] - need) / (2 + t * 0.5));
  }
  return 1 - clamp(block) * 0.92;
}

function normalAt(s, i, j) {
  const { W, H, height, base } = s;
  const k = j * W + i;
  const l = height[j * W + Math.max(0, i - 1)];
  const r = height[j * W + Math.min(W - 1, i + 1)];
  const u = height[Math.max(0, j - 1) * W + i];
  const d = height[Math.min(H - 1, j + 1) * W + i];
  const gx = ((r - l) * SS) / 2;
  const gy = ((d - u) * SS) / 2;
  return norm([base[k * 3] - gx, base[k * 3 + 1] - gy, base[k * 3 + 2]]);
}

/* Linear albedo sampled from Home's game ball (public/images/home-v9/rh9-ball.webp). */
const LEATHER = [0.6, 0.079, 0.011];
const SEAM = [0.011, 0.013, 0.017];

function lightPass(s, fmt, light) {
  const { W, H, seam } = s;
  const out = Buffer.alloc(W * H * 3);
  for (let j = 0; j < H; j += 1) {
    for (let i = 0; i < W; i += 1) {
      const k = j * W + i;
      const N = normalAt(s, i, j);
      const X = i / SS / fmt.w;
      const Y = j / SS / fmt.h;
      let rgb = [0, 0, 0];
      const mix = seam[k];
      for (const L of light) {
        const dx = (L.x - X) * fmt.w;
        const dy = (L.y - Y) * fmt.h;
        const dist = Math.hypot(dx, dy, L.z);
        const dir = [dx / dist, dy / dist, L.z / dist];
        const fall = (L.reach / (L.reach + dist)) ** 2 * L.power;
        const nl = Math.max(0, N[0] * dir[0] + N[1] * dir[1] + N[2] * dir[2]);
        if (nl <= 0) continue;
        const sh = L.shadow === false ? 1 : shadow(s, i, j, dir[0], dir[1], dir[2]);
        const hv = norm([dir[0], dir[1], dir[2] + 1]);
        const nh = Math.max(0, N[0] * hv[0] + N[1] * hv[1] + N[2] * hv[2]);
        const spec = (nh ** 14 * 0.022 + nh ** 60 * 0.09) * (1 - mix * 0.72);
        for (let c = 0; c < 3; c += 1) {
          const alb = LEATHER[c] * (1 - mix) + SEAM[c] * mix;
          rgb[c] += L.color[c] * fall * sh * (alb * nl * 1.5 + spec * nl);
        }
      }
      for (let c = 0; c < 3; c += 1) {
        /* Navy ambient floor keeps shadows on palette (#010814), then a filmic shoulder. */
        const amb = [0.0004, 0.0021, 0.0068][c] * (1 - mix * 0.55);
        const v = rgb[c] + amb;
        const t = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
        const srgb = t <= 0.0031308 ? t * 12.92 : 1.055 * Math.max(t, 0) ** (1 / 2.4) - 0.055;
        /* Ordered-ish dither: these are long dark gradients on OLED. */
        out[k * 3 + c] = clamp(Math.round(srgb * 255 + (hash(i, j, 90 + c) - 0.5) * 1.4), 0, 255);
      }
    }
  }
  return { out, channels: 3 };
}

/**
 * Banknote medallion: families of phase-shifted epitrochoid-style curves, drawn as real vector
 * line-work, then masked so the seams stay clean.
 */
async function mintPass(s, fmt) {
  const { W, H, seam } = s;
  const cx = fmt.w * 0.5;
  const cy = fmt.h * MEDALLION_Y;
  const R = Math.min(fmt.w * 0.62, fmt.h * 0.6);
  const paths = [];
  const ring = ({ r, amp, lobes, strands, harmonic = 0, width, opacity }) => {
    for (let k = 0; k < strands; k += 1) {
      const phase = (k / strands) * Math.PI * 2;
      let d = '';
      const steps = 900;
      for (let i = 0; i <= steps; i += 1) {
        const a = (i / steps) * Math.PI * 2;
        const rr = R * (r + amp * Math.cos(a * lobes + phase) + harmonic * Math.cos(a * lobes * 2 - phase));
        d += `${i ? 'L' : 'M'}${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`;
      }
      paths.push(`<path d="${d}Z" fill="none" stroke="#fff" stroke-width="${width}" stroke-opacity="${opacity}"/>`);
    }
  };
  ring({ r: 0.9, amp: 0.085, lobes: 24, strands: 10, width: 1.5, opacity: 0.95 });
  ring({ r: 0.66, amp: 0.13, lobes: 12, strands: 10, harmonic: 0.03, width: 1.4, opacity: 0.8 });
  ring({ r: 0.38, amp: 0.12, lobes: 8, strands: 12, harmonic: 0.03, width: 1.3, opacity: 0.62 });
  ring({ r: 1.22, amp: 0.13, lobes: 30, strands: 6, width: 1.3, opacity: 0.4 });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${fmt.w} ${fmt.h}">${paths.join('')}</svg>`;
  const ink = await sharp(Buffer.from(svg)).ensureAlpha().extractChannel(3).raw().toBuffer();
  const out = Buffer.alloc(W * H * 4);
  for (let k = 0; k < W * H; k += 1) {
    /* One flat ink colour: all detail lives in alpha, so the file stays small. */
    out[k * 4] = 72;
    out[k * 4 + 1] = 236;
    out[k * 4 + 2] = 160;
    out[k * 4 + 3] = Math.round(ink[k] * (1 - seam[k]));
  }
  return { out, channels: 4 };
}

/** Medallion centre as a fraction of art height — sits behind the splash wordmark. */
const MEDALLION_Y = 0.5;

const COOL = [0.94, 0.98, 1.08];
const HEAT = [1.1, 0.96, 0.84];
const RIM = [0.32, 0.52, 1.1];

/* House light: keeps the whole ball Home-orange instead of falling to brown. */
const FILL = { x: 0.5, y: 0.66, z: 1100, reach: 1500, power: 1.9, color: [1.05, 0.98, 0.9], shadow: false };

const LIGHTS = {
  left: [
    FILL,
    { x: -0.32, y: 0.1, z: 330, reach: 900, power: 4.2, color: COOL },
    { x: 1.25, y: 0.95, z: 420, reach: 520, power: 2.4, color: RIM, shadow: false },
  ],
  right: [
    FILL,
    { x: 1.3, y: 0.2, z: 240, reach: 760, power: 4.6, color: HEAT },
    { x: 0.62, y: -0.16, z: 460, reach: 760, power: 1.5, color: COOL },
    { x: -0.25, y: 0.9, z: 420, reach: 520, power: 2.4, color: RIM, shadow: false },
  ],
};

for (const [name, fmt] of Object.entries(FORMATS)) {
  const started = Date.now();
  const s = build(fmt);
  const passes = {
    left: lightPass(s, fmt, LIGHTS.left),
    right: lightPass(s, fmt, LIGHTS.right),
    mint: await mintPass(s, fmt),
  };
  for (const [pass, { out, channels }] of Object.entries(passes)) {
    const file = path.join(OUT, `leather-${name}-${pass}.webp`);
    /* Line-work holds up at a lower resolution and costs far less to decode. */
    const k = pass === 'mint' ? 0.72 : 1;
    const info = await sharp(out, { raw: { width: s.W, height: s.H, channels } })
      .resize(Math.round(fmt.w * k), Math.round(fmt.h * k), { kernel: 'lanczos3' })
      .webp(pass === 'mint' ? { quality: 40, alphaQuality: 20, effort: 6 } : { quality: 58, effort: 6, smartSubsample: true })
      .toFile(file);
    console.log(`${path.basename(file)} ${fmt.w}x${fmt.h} ${(info.size / 1024).toFixed(0)} KB`);
  }
  console.log(`${name}: ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

if (process.argv.includes('--preview')) {
  const h = 900;
  const tiles = [];
  let x = 0;
  for (const pass of ['left', 'right', 'mint']) {
    const w = Math.round((h * 828) / 1792);
    const input = await sharp(path.join(OUT, `leather-portrait-${pass}.webp`)).resize(w, h).png().toBuffer();
    tiles.push({ input, left: x, top: 0 });
    x += w + 12;
  }
  const file = path.join(process.env.TEMP ?? '.', 'splash-leather-preview.png');
  await sharp({ create: { width: x - 12, height: h, channels: 3, background: '#010814' } })
    .composite(tiles)
    .png()
    .toFile(file);
  console.log(file);
}
