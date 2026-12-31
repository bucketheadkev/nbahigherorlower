/**
 * Presentation-only ball flight for the Daily Half-Court Shot.
 *
 * The flight starts on release with a shared rise toward an apex above the hoop.
 * The outcome branch (make / rim / board / airball) is only appended once the
 * server has confirmed the result; until then the clock eases into hang time at
 * the apex. Nothing here decides an outcome.
 */

import { halfCourtPower, halfCourtTargetCenter } from './meter';

/** Court artwork (public/images/halfcourt/court.webp) source dimensions. */
export const HALFCOURT_ART = {
  width: 576,
  height: 1024,
  /** Vertical cover anchor — keeps the rim at the same screen fraction on every device. */
  anchorY: 424 / 1024,
  /** The camera is below the rim, so the near lip is the upper arc of the ring. */
  rim: { cx: 288, cy: 424, halfW: 34, topY: 417, frontY: 418 },
  net: { bottomY: 497, bottomHalfW: 20.5 },
  board: { cy: 374, halfW: 100, topY: 309, bottomY: 459 },
  /** Floor line directly under the hoop (just in front of the stanchion base). */
  floorY: 728,
  /** Occlusion layer crop (rim-front.webp), printed by scripts/_halfcourt-assets.mjs. */
  rimFront: { left: 248, top: 411.5, width: 80, height: 91 },
  /** Ball diameter at hoop depth in source px (≈0.55 × rim width). */
  ballAtHoop: 37,
} as const;

export type CourtLayout = {
  w: number;
  h: number;
  scale: number;
  ox: number;
  oy: number;
};

export function computeCourtLayout(w: number, h: number): CourtLayout {
  const scale = Math.max(w / HALFCOURT_ART.width, h / HALFCOURT_ART.height);
  const ox = (w - HALFCOURT_ART.width * scale) / 2;
  const oy = (h - HALFCOURT_ART.height * scale) * HALFCOURT_ART.anchorY;
  return { w, h, scale, ox, oy };
}

export const artX = (l: CourtLayout, sx: number) => l.ox + sx * l.scale;
export const artY = (l: CourtLayout, sy: number) => l.oy + sy * l.scale;

export type FlightGeometry = {
  w: number;
  h: number;
  rest: { x: number; y: number; d: number };
  restFloorY: number;
  hoopD: number;
  hoop: {
    x: number;
    y: number;
    rimHalfW: number;
    rimTopY: number;
    rimFrontY: number;
    netBottomY: number;
    boardY: number;
    boardHalfW: number;
    floorY: number;
  };
  apex: { x: number; y: number };
};

export function buildFlightGeometry(
  layout: CourtLayout,
  rest: { x: number; y: number; d: number },
  safeTop: number,
): FlightGeometry {
  const A = HALFCOURT_ART;
  const hoopX = artX(layout, A.rim.cx);
  const rimY = artY(layout, A.rim.cy);
  const apexY = Math.max(safeTop + layout.h * 0.04, rimY - layout.h * 0.17);
  return {
    w: layout.w,
    h: layout.h,
    rest,
    restFloorY: rest.y + rest.d * 0.5,
    hoopD: A.ballAtHoop * layout.scale,
    hoop: {
      x: hoopX,
      y: rimY,
      rimHalfW: A.rim.halfW * layout.scale,
      rimTopY: artY(layout, A.rim.topY),
      rimFrontY: artY(layout, A.rim.frontY),
      netBottomY: artY(layout, A.net.bottomY),
      boardY: artY(layout, A.board.cy),
      boardHalfW: A.board.halfW * layout.scale,
      floorY: artY(layout, A.floorY),
    },
    apex: { x: hoopX + (rest.x - hoopX) * 0.08, y: apexY },
  };
}

export type ShotStyle =
  | 'swish'
  | 'rattle-in'
  | 'front-rim'
  | 'rattle-out'
  | 'back-rim'
  | 'board'
  | 'board-rim'
  | 'airball';

export type ShotPlan = {
  make: boolean;
  style: ShotStyle;
  side: 1 | -1;
  /** 0..1 deterministic variation. */
  jitter: number;
  /** Signed error in zone half-widths (power − target). */
  errorHalfWidths: number;
};

function hash01(key: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10007) / 10007;
}

/** Choose the visual branch from the server-confirmed result and evaluated hold. */
export function planShot(
  make: boolean,
  serverHoldMs: number,
  params: { chargeMs: number; periodMs: number; phaseRad: number; targetHalfWidth: number },
  seedKey: string,
): ShotPlan {
  const power = halfCourtPower(serverHoldMs, params.chargeMs);
  const center = halfCourtTargetCenter(0, params.periodMs, params.phaseRad);
  const e = (power - center) / Math.max(1e-6, params.targetHalfWidth);
  const a = hash01(seedKey, 17);
  const b = hash01(seedKey, 91);
  const side: 1 | -1 = a < 0.5 ? -1 : 1;
  const jitter = b;
  let style: ShotStyle;
  if (make) style = Math.abs(e) < 0.6 ? 'swish' : 'rattle-in';
  else if (e <= -2.6) style = 'airball';
  else if (e < 0) style = b < 0.35 ? 'rattle-out' : 'front-rim';
  else if (e < 2.6) style = b < 0.3 ? 'rattle-out' : 'back-rim';
  else style = b < 0.4 ? 'board-rim' : 'board';
  return { make, style, side, jitter, errorHalfWidths: e };
}

export type BallFrame = {
  x: number;
  y: number;
  d: number;
  rot: number;
  sx: number;
  sy: number;
  opacity: number;
  /** Draw in front of the rim/net occlusion layer. */
  front: boolean;
  shadowY: number;
  shadowOpacity: number;
  shadowScale: number;
};

export type FlightEvent =
  | { type: 'rim'; strength: number }
  | { type: 'board'; strength: number }
  | { type: 'floor'; strength: number }
  | { type: 'net' }
  | { type: 'score' }
  | { type: 'settled' };

type P = { x: number; y: number; u: number };

type Segment = {
  dur: number;
  /** s in [0, dur] seconds. */
  at: (s: number) => P;
  spin: number;
  front: boolean | ((k: number) => boolean);
  fade?: boolean;
  onStart?: FlightEvent[];
};

export type FlightOptions = { reducedMotion?: boolean };

export class ShotFlight {
  private readonly geo: FlightGeometry;
  private readonly reduced: boolean;
  private readonly g: number;
  private readonly upDur: number;
  private readonly start: P & { rot: number };
  private segments: Segment[] = [];
  private segStarts: number[] = [];
  private plan: ShotPlan | null = null;
  private tAnim = 0;
  private lastNow: number | null = null;
  private emitted = new Set<number>();
  private rot0: number;
  private settledAt: number | null = null;
  private aborted = false;
  private abortT = 0;

  constructor(geo: FlightGeometry, from: { x: number; y: number; rot: number }, opts: FlightOptions = {}) {
    this.geo = geo;
    this.reduced = Boolean(opts.reducedMotion);
    this.upDur = this.reduced ? 0.55 : 0.82;
    this.start = { x: from.x, y: from.y, u: 0, rot: from.rot };
    this.rot0 = from.rot;
    const rise = Math.max(1, from.y - geo.apex.y);
    this.g = (2 * rise) / (this.upDur * this.upDur);
    const vy = (2 * rise) / this.upDur;
    const apexU = 0.8;
    const up: Segment = {
      dur: this.upDur,
      at: (s) => ({
        x: from.x + (geo.apex.x - from.x) * (s / this.upDur),
        y: from.y - vy * s + 0.5 * this.g * s * s,
        u: apexU * Math.min(1, s / this.upDur),
      }),
      spin: this.reduced ? 0 : -560,
      front: true,
    };
    this.segments = [up];
    this.segStarts = [0];
  }

  get waiting(): boolean {
    return this.plan == null && !this.aborted;
  }

  get outcomePlan(): ShotPlan | null {
    return this.plan;
  }

  /** Apex hang time has gone long enough to warrant a "confirming" cue. */
  get stalled(): boolean {
    return this.waiting && this.tAnim >= this.upDur - 0.002;
  }

  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    this.abortT = this.tAnim;
  }

  dOfU(u: number): number {
    const { rest, hoopD } = this.geo;
    return 1 / (1 / rest.d + (1 / hoopD - 1 / rest.d) * u);
  }

  floorOfU(u: number): number {
    const { rest, hoopD, restFloorY, hoop } = this.geo;
    const k = (this.dOfU(u) - hoopD) / (rest.d - hoopD);
    return hoop.floorY + (restFloorY - hoop.floorY) * k;
  }

  private arc(from: P, to: P, rise: number, gScale = 1): (s: number) => P & { dur: number } {
    const g = this.g * gScale;
    const r = Math.max(rise, from.y - to.y + 0.5, 0);
    const vy = Math.sqrt(2 * g * r);
    const ta = vy / g;
    const tf = Math.sqrt(Math.max(0, (2 * (to.y - (from.y - r))) / g));
    const dur = Math.max(0.05, ta + tf);
    return (s: number) => ({
      x: from.x + (to.x - from.x) * (s / dur),
      y: from.y - vy * s + 0.5 * g * s * s,
      u: from.u + (to.u - from.u) * (s / dur),
      dur,
    });
  }

  private push(seg: Omit<Segment, 'dur' | 'at'> & { path: (s: number) => P & { dur: number } }): P {
    const dur = seg.path(0).dur;
    const end = seg.path(dur);
    const last = this.segStarts.length - 1;
    this.segStarts.push(this.segStarts[last] + this.segments[last].dur);
    this.segments.push({ ...seg, dur, at: seg.path });
    return { x: end.x, y: end.y, u: end.u };
  }

  private pushLinear(
    from: P,
    to: P,
    dur: number,
    ease: (k: number) => number,
    rest: Omit<Segment, 'dur' | 'at'>,
  ): P {
    const last = this.segStarts.length - 1;
    this.segStarts.push(this.segStarts[last] + this.segments[last].dur);
    this.segments.push({
      ...rest,
      dur,
      at: (s) => {
        const k = ease(Math.min(1, s / dur));
        return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, u: from.u + (to.u - from.u) * k };
      },
    });
    return to;
  }

  private ballR(u: number): number {
    return this.dOfU(u) / 2;
  }

  private floorPoint(x: number, u: number): P {
    return { x, y: this.floorOfU(u) - this.ballR(u) * 0.92, u };
  }

  private bounces(from: P, dx: number, du: number, rises: number[], front: boolean): P {
    let p = from;
    const h = this.geo.h;
    rises.forEach((r, i) => {
      const u = Math.max(0, p.u + du);
      const to = this.floorPoint(p.x + dx * (1 - i * 0.35), u);
      p = this.push({
        path: this.arc(p, to, r * h, 1.15),
        spin: (dx >= 0 ? 1 : -1) * 260 * (1 - i * 0.4),
        front,
        onStart: [{ type: 'floor', strength: Math.max(0.25, 0.85 - i * 0.3) }],
      });
    });
    return p;
  }

  private fadeOut(from: P, dx: number, front: boolean): void {
    this.pushLinear(from, { x: from.x + dx, y: from.y, u: from.u }, this.reduced ? 0.25 : 0.42, (k) => 1 - (1 - k) * (1 - k), {
      spin: dx >= 0 ? 160 : -160,
      front,
      fade: true,
    });
  }

  setOutcome(plan: ShotPlan): void {
    if (this.plan || this.aborted) return;
    this.plan = plan;
    const { hoop, w, h } = this.geo;
    const apex: P = { x: this.geo.apex.x, y: this.geo.apex.y, u: 0.8 };
    const side = plan.side;
    const j = plan.jitter;
    const rH = (u: number) => this.ballR(u);
    const reduced = this.reduced;

    const throughNet = (from: P) => {
      const entry: P = { x: hoop.x, y: hoop.rimTopY - rH(1) * 0.15, u: 1 };
      const into = this.push({ path: this.arc(from, entry, 0), spin: -420, front: false });
      const exit: P = { x: hoop.x + side * hoop.rimHalfW * 0.05, y: hoop.netBottomY + rH(1) * 0.15, u: 1 };
      const out = this.pushLinear(into, exit, reduced ? 0.18 : 0.26, (k) => 1 - Math.pow(1 - k, 2.2), {
        spin: -140,
        front: false,
        onStart: [{ type: 'net' }, { type: 'score' }],
      });
      if (reduced) {
        this.fadeOut(out, 0, false);
        return;
      }
      const land = this.floorPoint(out.x + side * w * 0.015, 1);
      const floor = this.push({ path: this.arc(out, land, 0, 0.9), spin: -120, front: false });
      const end = this.bounces(floor, side * w * 0.04, -0.03, [0.03, 0.012], false);
      this.fadeOut(end, side * w * 0.03, false);
    };

    if (plan.style === 'swish') {
      throughNet(apex);
    } else if (plan.style === 'rattle-in') {
      const contact: P = { x: hoop.x + side * hoop.rimHalfW * (0.15 + 0.2 * j), y: hoop.rimTopY - rH(1.02) * 0.7, u: 1.02 };
      const c = this.push({
        path: this.arc(apex, contact, 0),
        spin: -480,
        front: false,
      });
      const hopTo: P = { x: hoop.x - side * hoop.rimHalfW * 0.12, y: hoop.rimTopY - rH(1) * 0.55, u: 1 };
      const hop = this.push({
        path: this.arc(c, hopTo, h * 0.018),
        spin: 300,
        front: false,
        onStart: [{ type: 'rim', strength: 0.45 }],
      });
      throughNet(hop);
    } else if (plan.style === 'front-rim' || plan.style === 'rattle-out') {
      const contact: P = {
        x: hoop.x + side * hoop.rimHalfW * (0.1 + 0.45 * j),
        y: hoop.rimFrontY - rH(0.99) * 0.95,
        u: 0.99,
      };
      let p = this.push({ path: this.arc(apex, contact, 0), spin: -520, front: false });
      if (plan.style === 'rattle-out') {
        const back: P = { x: hoop.x - side * hoop.rimHalfW * 0.2, y: hoop.rimTopY - rH(1.03) * 0.8, u: 1.03 };
        p = this.push({
          path: this.arc(p, back, h * 0.026),
          spin: 380,
          front: false,
          onStart: [{ type: 'rim', strength: 0.8 }],
        });
        const outTo = this.floorPoint(hoop.x + side * w * (0.2 + 0.08 * j), 0.92);
        p = this.push({
          path: this.arc(p, outTo, h * 0.05),
          spin: side * 420,
          front: (k) => k > 0.35,
          onStart: [{ type: 'rim', strength: 0.55 }],
        });
      } else {
        const outTo = this.floorPoint(hoop.x + side * w * (0.12 + 0.1 * j), 0.82);
        p = this.push({
          path: this.arc(p, outTo, h * (0.055 + 0.02 * j)),
          spin: side * 520,
          front: (k) => k > 0.28,
          onStart: [{ type: 'rim', strength: 0.9 }],
        });
      }
      if (reduced) return this.fadeOut(p, 0, true);
      const end = this.bounces(p, side * w * 0.05, -0.05, [0.04, 0.016], true);
      this.fadeOut(end, side * w * 0.04, true);
    } else if (plan.style === 'back-rim') {
      const contact: P = {
        x: hoop.x + side * hoop.rimHalfW * (0.05 + 0.35 * j),
        y: hoop.rimTopY - rH(1.03) * 0.85,
        u: 1.03,
      };
      let p = this.push({ path: this.arc(apex, contact, 0), spin: -540, front: false });
      const outTo = this.floorPoint(hoop.x + side * w * (0.22 + 0.08 * j), 0.95);
      p = this.push({
        path: this.arc(p, outTo, h * (0.085 + 0.03 * j)),
        spin: side * 480,
        front: (k) => k > 0.45,
        onStart: [{ type: 'rim', strength: 1 }],
      });
      if (reduced) return this.fadeOut(p, 0, true);
      const end = this.bounces(p, side * w * 0.05, -0.04, [0.035, 0.014], true);
      this.fadeOut(end, side * w * 0.04, true);
    } else if (plan.style === 'board' || plan.style === 'board-rim') {
      const hit: P = {
        x: hoop.x + side * hoop.boardHalfW * (0.15 + 0.5 * j),
        y: hoop.boardY - h * 0.004 * j,
        u: 1.08,
      };
      let p = this.push({ path: this.arc(apex, hit, 0, 0.85), spin: -560, front: false });
      if (plan.style === 'board-rim') {
        const rim: P = { x: hoop.x + side * hoop.rimHalfW * 0.55, y: hoop.rimFrontY - rH(0.99) * 0.95, u: 0.99 };
        p = this.push({
          path: this.arc(p, rim, h * 0.006),
          spin: 420,
          front: false,
          onStart: [{ type: 'board', strength: 0.9 }],
        });
        const outTo = this.floorPoint(hoop.x + side * w * 0.2, 0.86);
        p = this.push({
          path: this.arc(p, outTo, h * 0.04),
          spin: side * 420,
          front: (k) => k > 0.3,
          onStart: [{ type: 'rim', strength: 0.7 }],
        });
      } else {
        const outTo = this.floorPoint(hoop.x + side * w * (0.06 + 0.08 * j), 0.86);
        p = this.push({
          path: this.arc(p, outTo, h * 0.018),
          spin: 380,
          front: (k) => k > 0.22,
          onStart: [{ type: 'board', strength: 1 }],
        });
      }
      if (reduced) return this.fadeOut(p, 0, true);
      const end = this.bounces(p, side * w * 0.04, -0.05, [0.04, 0.016], true);
      this.fadeOut(end, side * w * 0.04, true);
    } else {
      // Airball short: never reaches hoop depth, falls in front of the rim.
      const land = this.floorPoint(hoop.x + side * w * (0.02 + 0.05 * j), 0.84);
      const p = this.push({ path: this.arc(apex, land, 0, 0.95), spin: -440, front: true });
      if (reduced) return this.fadeOut(p, 0, true);
      const end = this.bounces(p, side * w * 0.04, -0.04, [0.05, 0.02], true);
      this.fadeOut(end, side * w * 0.04, true);
    }
  }

  private totalDur(): number {
    const last = this.segments.length - 1;
    return this.segStarts[last] + this.segments[last].dur;
  }

  /** Advance to `nowMs`; returns the frame plus contact events crossed this tick. */
  frame(nowMs: number): { frame: BallFrame; events: FlightEvent[]; done: boolean } {
    const dt = this.lastNow == null ? 0 : Math.min(0.1, (nowMs - this.lastNow) / 1000);
    this.lastNow = nowMs;
    const events: FlightEvent[] = [];

    if (this.aborted) {
      this.tAnim += dt;
      const k = Math.min(1, (this.tAnim - this.abortT) / 0.35);
      const f = this.sampleAt(Math.min(this.abortT, this.upDur));
      f.opacity = 1 - k;
      return { frame: f, events, done: k >= 1 };
    }

    if (this.plan == null) {
      // Ease into hang time as the apex approaches without a confirmed result.
      const soft = this.upDur * 0.6;
      let scale = 1;
      if (this.tAnim > soft) scale = Math.max(0.08, 1 - ((this.tAnim - soft) / (this.upDur - soft)) * 0.92);
      this.tAnim = Math.min(this.upDur - 0.001, this.tAnim + dt * scale);
    } else {
      this.tAnim += dt;
    }

    for (let i = 1; i < this.segments.length; i++) {
      if (this.emitted.has(i)) continue;
      if (this.tAnim >= this.segStarts[i]) {
        this.emitted.add(i);
        const ev = this.segments[i].onStart;
        if (ev) events.push(...ev);
      }
    }

    const total = this.totalDur();
    const done = this.plan != null && this.tAnim >= total;
    if (done && this.settledAt == null) {
      this.settledAt = nowMs;
      events.push({ type: 'settled' });
    }
    return { frame: this.sampleAt(Math.min(this.tAnim, total)), events, done };
  }

  private sampleAt(t: number): BallFrame {
    let i = this.segments.length - 1;
    while (i > 0 && t < this.segStarts[i]) i--;
    const seg = this.segments[i];
    const s = Math.max(0, Math.min(seg.dur, t - this.segStarts[i]));
    const p = seg.at(s);
    const k = seg.dur > 0 ? s / seg.dur : 1;

    let rot = this.rot0;
    for (let j = 0; j < i; j++) rot += this.segments[j].spin * this.segments[j].dur;
    rot += seg.spin * s;

    const d = this.dOfU(p.u);
    const floorY = this.floorOfU(p.u);
    const lift = Math.max(0, floorY - (p.y + d / 2));
    const near = Math.max(0, 1 - lift / (this.geo.h * 0.14));
    const front = typeof seg.front === 'function' ? seg.front(k) : seg.front;
    const opacity = seg.fade ? 1 - k : 1;
    // Squash slightly right after the launch.
    const launch = i === 0 ? Math.max(0, 1 - s / 0.12) : 0;
    return {
      x: p.x,
      y: p.y,
      d,
      rot,
      sx: 1 - launch * 0.04,
      sy: 1 + launch * 0.06,
      opacity,
      front,
      shadowY: floorY,
      shadowOpacity: near * near * 0.55 * opacity,
      shadowScale: (d / this.geo.rest.d) * (0.75 + 0.25 * near),
    };
  }
}
