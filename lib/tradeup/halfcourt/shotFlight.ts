/**
 * Presentation-only ball flight for the Daily Half-Court Shot.
 *
 * One continuous ballistic arc from release toward the hoop. Outcome branches
 * only attach after (or at) rim/board contact — never a mid-air direction snap
 * when the server confirms. Hang time near the apex slows the same arc; it does
 * not rewrite velocity.
 */

import { halfCourtPower, halfCourtTargetCenter } from './meter';

/** Court artwork (public/images/halfcourt/court.webp) source dimensions. */
export const HALFCOURT_ART = {
  width: 576,
  height: 1024,
  /** Vertical cover anchor — keeps the rim at the same screen fraction on every device. */
  anchorY: 393 / 1024,
  rim: { cx: 287, cy: 393, halfW: 27, topY: 389, frontY: 397 },
  net: { bottomY: 436, bottomHalfW: 18.5 },
  board: { cy: 366, halfW: 52, bottomY: 404 },
  /** Floor line directly under the hoop (stanchion base). */
  floorY: 560,
  /** Occlusion layer crop (rim-front.webp). */
  rimFront: { left: 252, top: 392, width: 70, height: 48 },
  /** Ball diameter at hoop depth in source px (≈0.55 × rim width). */
  ballAtHoop: 30,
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
  // Aim apex on the release→rim line so the approach never yaws mid-air.
  const apexY = Math.max(safeTop + layout.h * 0.04, rimY - layout.h * 0.17);
  const tApex = 0.55;
  const apexX = rest.x + (hoopX - rest.x) * tApex;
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
    apex: { x: apexX, y: apexY },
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

export type FlightOptions = { reducedMotion?: boolean };

type Body = { x: number; y: number; vx: number; vy: number; u: number; rot: number; spin: number };

/**
 * Quadratic Bezier position + analytic derivative (for continuous velocity).
 * p(t) = (1-t)² A + 2(1-t)t B + t² C
 */
function bezier(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  t: number,
): { x: number; y: number; dx: number; dy: number } {
  const u = 1 - t;
  const x = u * u * a.x + 2 * u * t * b.x + t * t * c.x;
  const y = u * u * a.y + 2 * u * t * b.y + t * t * c.y;
  const dx = 2 * u * (b.x - a.x) + 2 * t * (c.x - b.x);
  const dy = 2 * u * (b.y - a.y) + 2 * t * (c.y - b.y);
  return { x, y, dx, dy };
}

export class ShotFlight {
  private readonly geo: FlightGeometry;
  private readonly reduced: boolean;
  private readonly approachDur: number;
  private readonly start: { x: number; y: number; rot: number };
  private readonly ctrl: { x: number; y: number };
  private readonly aim: { x: number; y: number };

  private plan: ShotPlan | null = null;
  private phase: 'approach' | 'hang' | 'branch' | 'done' | 'abort' = 'approach';
  private t = 0;
  private lastNow: number | null = null;
  private body: Body;
  private branchT = 0;
  private branchDur = 0;
  private branchFrom: Body | null = null;
  private branchPts: { x: number; y: number; u: number; front: boolean; event?: FlightEvent }[] = [];
  private branchEventsEmitted = new Set<number>();
  private settled = false;
  private abortT = 0;
  private fade = 1;

  constructor(geo: FlightGeometry, from: { x: number; y: number; rot: number }, opts: FlightOptions = {}) {
    this.geo = geo;
    this.reduced = Boolean(opts.reducedMotion);
    this.approachDur = this.reduced ? 0.7 : 1.15;
    this.start = { x: from.x, y: from.y, rot: from.rot };
    // Control point above the release→rim chord → one smooth basketball arc.
    this.ctrl = {
      x: from.x + (geo.apex.x - from.x) * 0.92,
      y: Math.min(from.y, geo.apex.y) - geo.h * 0.02,
    };
    this.aim = {
      x: geo.hoop.x,
      y: geo.hoop.rimTopY - this.dOfU(0.98) * 0.35,
    };
    this.body = {
      x: from.x,
      y: from.y,
      vx: 0,
      vy: 0,
      u: 0,
      rot: from.rot,
      spin: this.reduced ? 0 : -420,
    };
  }

  get waiting(): boolean {
    return this.plan == null && this.phase !== 'abort' && this.phase !== 'done';
  }

  get outcomePlan(): ShotPlan | null {
    return this.plan;
  }

  get stalled(): boolean {
    return this.waiting && this.phase === 'hang';
  }

  abort(): void {
    if (this.phase === 'abort' || this.phase === 'done') return;
    this.phase = 'abort';
    this.abortT = 0;
  }

  dOfU(u: number): number {
    const { rest, hoopD } = this.geo;
    const uu = Math.max(0, Math.min(1.15, u));
    return 1 / (1 / rest.d + (1 / hoopD - 1 / rest.d) * Math.min(1, uu));
  }

  floorOfU(u: number): number {
    const { rest, hoopD, restFloorY, hoop } = this.geo;
    const d = this.dOfU(u);
    const k = (d - hoopD) / Math.max(1e-6, rest.d - hoopD);
    return hoop.floorY + (restFloorY - hoop.floorY) * Math.max(0, Math.min(1, k));
  }

  setOutcome(plan: ShotPlan): void {
    if (this.plan || this.phase === 'abort' || this.phase === 'done') return;
    this.plan = plan;
    // Capture continuous state at the moment of confirmation — never snap.
    this.branchFrom = { ...this.body };
    this.branchT = 0;
    this.branchEventsEmitted.clear();
    this.buildBranch(plan, this.branchFrom);
    this.phase = 'branch';
  }

  private buildBranch(plan: ShotPlan, from: Body): void {
    const { hoop, w, h } = this.geo;
    const side = plan.side;
    const j = plan.jitter;
    const pts: typeof this.branchPts = [];
    const push = (
      x: number,
      y: number,
      u: number,
      front: boolean,
      event?: FlightEvent,
    ) => {
      pts.push({ x, y, u, front, event });
    };

    const floorY = (x: number, u: number) => this.floorOfU(u) - this.dOfU(u) * 0.46;

    if (plan.style === 'swish') {
      push(hoop.x, hoop.rimTopY - this.dOfU(1) * 0.1, 1, false);
      push(hoop.x + side * hoop.rimHalfW * 0.04, hoop.netBottomY + this.dOfU(1) * 0.2, 1, false, {
        type: 'net',
      });
      push(hoop.x + side * w * 0.02, floorY(hoop.x, 1), 1, false, { type: 'score' });
      if (!this.reduced) {
        push(hoop.x + side * w * 0.05, floorY(hoop.x, 0.95) - h * 0.02, 0.95, false, {
          type: 'floor',
          strength: 0.55,
        });
        push(hoop.x + side * w * 0.08, floorY(hoop.x, 0.9), 0.9, false, { type: 'floor', strength: 0.3 });
      }
    } else if (plan.style === 'rattle-in') {
      const hitX = hoop.x + side * hoop.rimHalfW * (0.2 + 0.25 * j);
      push(hitX, hoop.rimTopY - this.dOfU(1) * 0.55, 1.02, false);
      push(hoop.x - side * hoop.rimHalfW * 0.08, hoop.rimTopY - this.dOfU(1) * 0.4, 1, false, {
        type: 'rim',
        strength: 0.5,
      });
      push(hoop.x, hoop.netBottomY + this.dOfU(1) * 0.15, 1, false, { type: 'net' });
      push(hoop.x + side * w * 0.02, floorY(hoop.x, 1), 1, false, { type: 'score' });
      if (!this.reduced) {
        push(hoop.x + side * w * 0.06, floorY(hoop.x, 0.92), 0.92, false, { type: 'floor', strength: 0.35 });
      }
    } else if (plan.style === 'front-rim' || plan.style === 'rattle-out') {
      const hitX = hoop.x + side * hoop.rimHalfW * (0.15 + 0.4 * j);
      push(hitX, hoop.rimFrontY - this.dOfU(0.99) * 0.9, 0.99, false);
      if (plan.style === 'rattle-out') {
        push(hoop.x - side * hoop.rimHalfW * 0.25, hoop.rimTopY - this.dOfU(1) * 0.7, 1.02, false, {
          type: 'rim',
          strength: 0.85,
        });
      }
      const outX = hoop.x + side * w * (0.14 + 0.1 * j);
      push(outX, floorY(outX, 0.85) - h * 0.04, 0.88, true, { type: 'rim', strength: 0.9 });
      push(outX + side * w * 0.04, floorY(outX, 0.8), 0.82, true, { type: 'floor', strength: 0.7 });
      if (!this.reduced) {
        push(outX + side * w * 0.07, floorY(outX, 0.75), 0.78, true, { type: 'floor', strength: 0.35 });
      }
    } else if (plan.style === 'back-rim') {
      const hitX = hoop.x + side * hoop.rimHalfW * (0.08 + 0.3 * j);
      push(hitX, hoop.rimTopY - this.dOfU(1.03) * 0.8, 1.03, false);
      const outX = hoop.x + side * w * (0.2 + 0.08 * j);
      push(outX, floorY(outX, 0.9) - h * 0.06, 0.92, true, { type: 'rim', strength: 1 });
      push(outX + side * w * 0.04, floorY(outX, 0.85), 0.86, true, { type: 'floor', strength: 0.65 });
      if (!this.reduced) {
        push(outX + side * w * 0.07, floorY(outX, 0.8), 0.8, true, { type: 'floor', strength: 0.3 });
      }
    } else if (plan.style === 'board' || plan.style === 'board-rim') {
      const hitX = hoop.x + side * hoop.boardHalfW * (0.2 + 0.45 * j);
      push(hitX, hoop.boardY, 1.08, false);
      if (plan.style === 'board-rim') {
        push(hoop.x + side * hoop.rimHalfW * 0.5, hoop.rimFrontY - this.dOfU(0.99) * 0.9, 0.99, false, {
          type: 'board',
          strength: 0.9,
        });
        const outX = hoop.x + side * w * 0.18;
        push(outX, floorY(outX, 0.85) - h * 0.03, 0.88, true, { type: 'rim', strength: 0.7 });
        push(outX + side * w * 0.04, floorY(outX, 0.8), 0.82, true, { type: 'floor', strength: 0.55 });
      } else {
        const outX = hoop.x + side * w * (0.05 + 0.08 * j);
        push(outX, floorY(outX, 0.86) - h * 0.02, 0.9, true, { type: 'board', strength: 1 });
        push(outX + side * w * 0.04, floorY(outX, 0.82), 0.84, true, { type: 'floor', strength: 0.6 });
      }
    } else {
      // Airball: continue the same forward arc, short of the rim — no lateral snap.
      const landX = hoop.x + side * w * (0.01 + 0.04 * j);
      const landU = 0.82;
      push(landX, floorY(landX, landU) - h * 0.02, landU, true);
      push(landX + side * w * 0.03, floorY(landX, 0.78), 0.78, true, { type: 'floor', strength: 0.75 });
      if (!this.reduced) {
        push(landX + side * w * 0.05, floorY(landX, 0.74), 0.74, true, { type: 'floor', strength: 0.35 });
      }
    }

    // First waypoint is reached from current body — duration from distance / speed.
    this.branchPts = pts;
    const speed = Math.max(180, Math.hypot(from.vx, from.vy));
    let dist = 0;
    let px = from.x;
    let py = from.y;
    for (const p of pts) {
      dist += Math.hypot(p.x - px, p.y - py);
      px = p.x;
      py = p.y;
    }
    this.branchDur = Math.max(0.45, Math.min(this.reduced ? 0.9 : 1.55, dist / speed));
  }

  private sampleBranch(k: number): { x: number; y: number; u: number; front: boolean } {
    const from = this.branchFrom!;
    const pts = this.branchPts;
    if (!pts.length) return { x: from.x, y: from.y, u: from.u, front: true };
    const segCount = pts.length;
    const f = Math.max(0, Math.min(0.9999, k)) * segCount;
    const i = Math.min(segCount - 1, Math.floor(f));
    const local = f - i;
    const a = i === 0 ? { x: from.x, y: from.y, u: from.u, front: true } : pts[i - 1];
    const b = pts[i];
    // Smoothstep for continuous tangents between waypoints.
    const s = local * local * (3 - 2 * local);
    return {
      x: a.x + (b.x - a.x) * s,
      y: a.y + (b.y - a.y) * s,
      u: a.u + (b.u - a.u) * s,
      front: b.front,
    };
  }

  frame(nowMs: number): { frame: BallFrame; events: FlightEvent[]; done: boolean } {
    const dt = this.lastNow == null ? 0 : Math.min(0.05, (nowMs - this.lastNow) / 1000);
    this.lastNow = nowMs;
    const events: FlightEvent[] = [];

    if (this.phase === 'abort') {
      this.abortT += dt;
      const k = Math.min(1, this.abortT / 0.3);
      this.fade = 1 - k;
      return { frame: this.toFrame(this.body, true), events, done: k >= 1 };
    }

    if (this.phase === 'approach' || this.phase === 'hang') {
      // Same Bezier for the whole approach — hang only slows t, never rewrites path.
      let rate = 1;
      if (this.plan == null && this.t > this.approachDur * 0.72) {
        this.phase = 'hang';
        rate = 0.06;
      }
      this.t = Math.min(this.approachDur * 0.98, this.t + dt * rate);
      const k = this.t / this.approachDur;
      const p = bezier(this.start, this.ctrl, this.aim, k);
      const invDur = 1 / this.approachDur;
      this.body.x = p.x;
      this.body.y = p.y;
      this.body.vx = p.dx * invDur;
      this.body.vy = p.dy * invDur;
      this.body.u = Math.min(0.98, k * 1.05);
      this.body.rot += this.body.spin * dt;
      // If still waiting at hang, stay on the arc (no lateral drift).
    }

    if (this.phase === 'branch' && this.branchFrom) {
      this.branchT += dt;
      const k = Math.min(1, this.branchT / this.branchDur);
      // Emit contact events when crossing waypoint boundaries.
      const segCount = this.branchPts.length;
      const crossed = Math.min(segCount, Math.floor(k * segCount + 1e-6));
      for (let i = 0; i < crossed; i++) {
        if (this.branchEventsEmitted.has(i)) continue;
        this.branchEventsEmitted.add(i);
        const ev = this.branchPts[i]?.event;
        if (ev) events.push(ev);
      }
      const p = this.sampleBranch(k);
      // Velocity from finite difference for spin continuity.
      const prev = { x: this.body.x, y: this.body.y };
      this.body.x = p.x;
      this.body.y = p.y;
      this.body.u = p.u;
      if (dt > 0) {
        this.body.vx = (p.x - prev.x) / dt;
        this.body.vy = (p.y - prev.y) / dt;
      }
      this.body.rot += this.body.spin * dt;
      this.body.spin *= 0.995;

      if (k >= 1) {
        this.phase = 'done';
        if (!this.settled) {
          this.settled = true;
          events.push({ type: 'settled' });
        }
        // Soft fade after settle.
        this.fade = Math.max(0, this.fade - dt * 1.6);
      }
    }

    if (this.phase === 'done') {
      this.fade = Math.max(0, this.fade - dt * 1.8);
      if (!this.settled) {
        this.settled = true;
        events.push({ type: 'settled' });
      }
      return { frame: this.toFrame(this.body, true), events, done: this.fade <= 0.02 };
    }

    return {
      frame: this.toFrame(this.body, this.phase === 'branch' ? this.sampleBranch(Math.min(1, this.branchT / this.branchDur)).front : true),
      events,
      done: false,
    };
  }

  private toFrame(b: Body, front: boolean): BallFrame {
    const d = this.dOfU(b.u);
    const floorY = this.floorOfU(b.u);
    const lift = Math.max(0, floorY - (b.y + d / 2));
    const near = Math.max(0, 1 - lift / (this.geo.h * 0.14));
    return {
      x: b.x,
      y: b.y,
      d,
      rot: b.rot,
      sx: 1,
      sy: 1,
      opacity: this.fade,
      front,
      shadowY: floorY,
      shadowOpacity: near * near * 0.5 * this.fade,
      shadowScale: (d / this.geo.rest.d) * (0.75 + 0.25 * near),
    };
  }
}
