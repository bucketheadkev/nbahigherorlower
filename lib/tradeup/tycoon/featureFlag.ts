/**
 * Franchise Tycoon UI is incomplete — keep it off for production users.
 * Enable in local/dev builds, or force with NEXT_PUBLIC_FRANCHISE_TYCOON_UI=1.
 */
export function isFranchiseTycoonUiEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_FRANCHISE_TYCOON_UI === '1') return true;
  if (process.env.NEXT_PUBLIC_FRANCHISE_TYCOON_UI === '0') return false;
  return process.env.NODE_ENV !== 'production';
}
