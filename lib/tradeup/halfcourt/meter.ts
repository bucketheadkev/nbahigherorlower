/**
 * Shared Half-Court meter math (must stay aligned with
 * public._halfcourt_target_center / _halfcourt_is_make in SQL).
 *
 * Zone center is stationary for an attempt (phase only).
 * Power marker advances with hold_ms while the button is held.
 */

export type HalfCourtMeterParams = {
  chargeMs: number;
  periodMs: number;
  targetHalfWidth: number;
  phaseRad: number;
};

export function halfCourtPower(holdMs: number, chargeMs: number): number {
  if (!(chargeMs > 0) || !(holdMs >= 0)) return 0;
  return Math.min(1, holdMs / chargeMs);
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
