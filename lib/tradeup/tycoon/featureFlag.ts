/**
 * Franchise Tycoon UI — on by default for website + iOS builds.
 * Server earnings stay fail-closed until tycoon_admin_set_earnings(true, true).
 * Force off with NEXT_PUBLIC_FRANCHISE_TYCOON_UI=0 (preview / kill switch).
 */
export function isFranchiseTycoonUiEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_FRANCHISE_TYCOON_UI === '0') return false;
  if (process.env.NEXT_PUBLIC_FRANCHISE_TYCOON_UI === '1') return true;
  return true;
}
