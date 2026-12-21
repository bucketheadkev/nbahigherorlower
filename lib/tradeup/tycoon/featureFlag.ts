/**
 * Franchise Tycoon UI — off for now (hub shows My Runs in that tab slot).
 * Re-enable for the January quality pass with NEXT_PUBLIC_FRANCHISE_TYCOON_UI=1.
 * Server earnings stay fail-closed until tycoon_admin_set_earnings(true, true).
 */
export function isFranchiseTycoonUiEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_FRANCHISE_TYCOON_UI === '0') return false;
  if (process.env.NEXT_PUBLIC_FRANCHISE_TYCOON_UI === '1') return true;
  return false;
}
