/** Session resume when leaving Quick Match prematch for the Shop. */

const KEY = 'h2h:quick:resume:v1';

export function markQuickPrematchResume(): void {
  try {
    sessionStorage.setItem(KEY, '1');
  } catch {
    /* ignore */
  }
}

export function consumeQuickPrematchResume(): boolean {
  try {
    if (sessionStorage.getItem(KEY) !== '1') return false;
    sessionStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
