/**
 * Daily Half-Court Shot — disabled by default.
 * Enable with NEXT_PUBLIC_HALFCOURT_SHOT=1 (dev / staging builds).
 */
export function isHalfCourtShotEnabled(): boolean {
  return process.env.NEXT_PUBLIC_HALFCOURT_SHOT === '1';
}

const STAGING_SUPABASE_REF = 'wxifsgypdyrruxybcrcw';
const PRODUCTION_SUPABASE_REF = 'rqogjyjfatnyuoorvyix';

/**
 * Staging-only unlimited practice (no Bank / coins / streak).
 * Requires Half-Court ON, an explicit PRACTICE flag, and a staging Supabase host.
 * Cannot activate against production even if the PRACTICE flag is present.
 */
export function isHalfCourtPracticeEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_HALFCOURT_SHOT !== '1') return false;
  if (process.env.NEXT_PUBLIC_HALFCOURT_PRACTICE !== '1') return false;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  if (!url.includes(STAGING_SUPABASE_REF)) return false;
  if (url.includes(PRODUCTION_SUPABASE_REF)) return false;
  return true;
}
