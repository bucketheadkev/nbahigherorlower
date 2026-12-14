-- Daily Half-Court Shot — stationary green zone (staging).
-- Target center is fixed for the attempt (from phase_rad only).
-- The moving power marker is compared against that fixed center.
-- Difficulty (half_width / charge_ms) unchanged. Safe to re-run.

CREATE OR REPLACE FUNCTION public._halfcourt_target_center(
  p_hold_ms integer,
  p_period_ms integer,
  p_phase_rad numeric
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  u numeric;
  tri numeric;
BEGIN
  -- Stationary zone: ignore hold/period. Phase alone picks a fixed center on [0,1]
  -- using the same triangle encoding previously used at hold_ms = 0.
  u := (coalesce(p_phase_rad, 0) / (2 * pi()))::numeric;
  u := u - floor(u);
  IF u < 0.5 THEN
    tri := u * 2;
  ELSE
    tri := (1 - u) * 2;
  END IF;
  RETURN greatest(0::numeric, least(1::numeric, tri));
END;
$$;

CREATE OR REPLACE FUNCTION public._halfcourt_is_make(
  p_hold_ms integer,
  p_charge_ms integer,
  p_period_ms integer,
  p_phase_rad numeric,
  p_half_width numeric
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  power numeric;
  center numeric;
BEGIN
  IF p_hold_ms IS NULL OR p_hold_ms < 0 THEN
    RETURN false;
  END IF;
  power := least(1::numeric, greatest(0::numeric, p_hold_ms::numeric / nullif(p_charge_ms, 0)::numeric));
  center := public._halfcourt_target_center(0, p_period_ms, p_phase_rad);
  RETURN abs(power - center) <= p_half_width;
END;
$$;

COMMENT ON FUNCTION public._halfcourt_target_center(integer, integer, numeric) IS
  'Stationary Half-Court zone center from phase_rad (hold_ms ignored).';
COMMENT ON FUNCTION public._halfcourt_is_make(integer, integer, integer, numeric, numeric) IS
  'Make when power(hold) is within half_width of the stationary phase center.';
