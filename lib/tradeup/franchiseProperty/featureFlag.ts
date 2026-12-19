/**
 * Franchise property v2 (modular tycoon property) — development only.
 * Always off in release builds (website + Capacitor export), regardless of env.
 * Opt out locally with NEXT_PUBLIC_FRANCHISE_PROPERTY_V2=0.
 */
export function isFranchisePropertyV2Enabled(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return process.env.NEXT_PUBLIC_FRANCHISE_PROPERTY_V2 !== '0';
}
