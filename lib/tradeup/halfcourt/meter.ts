/**
 * Shared Half-Court meter math (must stay aligned with
 * public._halfcourt_target_center / _halfcourt_is_make in SQL).
 *
 * Timing is elapsed-ms based — not frame-count — so 60Hz / 120Hz devices agree.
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

/** Triangle wave on [0,1], matching SQL _halfcourt_target_center. */
export function halfCourtTargetCenter(holdMs: number, periodMs: number, phaseRad: number): number {
  if (!(periodMs > 0)) return 0.5;
  let u = holdMs / periodMs + phaseRad / (2 * Math.PI);
  u = u - Math.floor(u);
  const tri = u < 0.5 ? u * 2 : (1 - u) * 2;
  return Math.max(0, Math.min(1, tri));
}

export function halfCourtIsMake(holdMs: number, params: HalfCourtMeterParams): boolean {
  const power = halfCourtPower(holdMs, params.chargeMs);
  const center = halfCourtTargetCenter(holdMs, params.periodMs, params.phaseRad);
  return Math.abs(power - center) <= params.targetHalfWidth;
}

export function halfCourtSample(
  holdMs: number,
  params: HalfCourtMeterParams,
): { power: number; targetCenter: number; inZone: boolean } {
  const power = halfCourtPower(holdMs, params.chargeMs);
  const targetCenter = halfCourtTargetCenter(holdMs, params.periodMs, params.phaseRad);
  return {
    power,
    targetCenter,
    inZone: Math.abs(power - targetCenter) <= params.targetHalfWidth,
  };
}
