/**
 * Franchise property v2 (layered tycoon property on the Franchise tab).
 * - Development: on by default; opt out with NEXT_PUBLIC_FRANCHISE_PROPERTY_V2=0.
 * - Release builds (website, Capacitor export, staging previews): only when the build
 *   sets NEXT_PUBLIC_FRANCHISE_PROPERTY_V2=1, and never on a Vercel production deployment.
 */
export function isFranchisePropertyV2Enabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_FRANCHISE_PROPERTY_V2;
  if (flag === '0') return false;
  if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return false;
  if (process.env.NODE_ENV === 'production') return flag === '1';
  return true;
}
