/**
 * Shared Half-Court meter math (must stay aligned with
 * public._halfcourt_power / _halfcourt_target_center / _halfcourt_is_make in SQL).
 *
 * Zone center is stationary for an attempt (phase only).
 * Power marker oscillates left↔right for the entire hold (no auto-release).
 */

export type HalfCourtMeterParams = {
  /** One-way travel time across the meter (ms). Full round-trip = 2× chargeMs. */
  chargeMs: number;
  periodMs: number;
  /** Half-width of the green zone (total width = 2 × this). */
  targetHalfWidth: number;
  phaseRad: number;
};

/**
 * Oscillating marker position in [0, 1].
 * Starts at 0 (far left), travels to 1 in `chargeMs`, reverses to 0, repeats.
 * Never clamps hold — long holds keep sweeping.
 */
export function halfCourtPower(holdMs: number, chargeMs: number): number {
  if (!(chargeMs > 0) || !(holdMs >= 0)) return 0;
  const cycle = chargeMs * 2;
  const t = holdMs % cycle;
  if (t <= chargeMs) return Math.min(1, t / chargeMs);
  return Math.max(0, 1 - (t - chargeMs) / chargeMs);
}

/**
 * Fixed green-zone center for this attempt.
 * `holdMs` / `periodMs` are ignored (kept for call-site compatibility).
 */
export function halfCourtTargetCenter(_holdMs: number, _periodMs: number, phaseRad: number): number {
  let u = phaseRad / (2 * Math.PI);
  u = u - Math.floor(u);
  const tri = u < 0.5 ? u * 2 : (1 - u) * 2;
  return Math.max(0, Math.min(1, tri));
}

export function halfCourtIsMake(holdMs: number, params: HalfCourtMeterParams): boolean {
  const power = halfCourtPower(holdMs, params.chargeMs);
  const center = halfCourtTargetCenter(0, params.periodMs, params.phaseRad);
  return Math.abs(power - center) <= params.targetHalfWidth;
}

export function halfCourtSample(
  holdMs: number,
  params: HalfCourtMeterParams,
): { power: number; targetCenter: number; inZone: boolean } {
  const power = halfCourtPower(holdMs, params.chargeMs);
  const targetCenter = halfCourtTargetCenter(0, params.periodMs, params.phaseRad);
  return {
    power,
    targetCenter,
    inZone: Math.abs(power - targetCenter) <= params.targetHalfWidth,
  };
}

/** Visible needle geometry (matches `.hc-meter__needle`: 6px wide, centered on power). */
export const HALFCOURT_NEEDLE_WIDTH_PX = 6;
export const HALFCOURT_NEEDLE_HALF_PX = 3;

export function clampHalfCourtTrackWidth(trackWidthPx: number): number {
  if (!Number.isFinite(trackWidthPx)) return 320;
  return Math.max(160, Math.min(640, trackWidthPx));
}

/**
 * Bonus-shot hit: any visible portion of the needle overlaps the green zone,
 * including a touch at either edge. Daily/practice keep center-in-zone scoring.
 */
export function halfCourtMarkerOverlapsZone(
  power: number,
  center: number,
  halfWidth: number,
  trackWidthPx: number,
): boolean {
  const w = clampHalfCourtTrackWidth(trackWidthPx);
  const needleHalf = HALFCOURT_NEEDLE_HALF_PX / w;
  const markerLeft = power - needleHalf;
  const markerRight = power + needleHalf;
  const zoneLeft = center - halfWidth;
  const zoneRight = center + halfWidth;
  return markerLeft <= zoneRight && markerRight >= zoneLeft;
}
