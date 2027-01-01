/**
 * Wall of Fame — players whose Bank reaches $1,000,000,000.
 *
 * Signed-in players earn their place on the server (wall_of_fame) and hang a jersey on the wall
 * (lib/account/wallJerseys.ts). Guests keep an on-device record of reaching it and need an account
 * to join. Spending afterwards never removes either.
 */

export const WALL_OF_FAME_GOAL = 1_000_000_000;

const LOCAL_WALL_KEY = 'oneb_wall_of_fame_local_v1';

export function qualifiesForWall(bankBalance: number): boolean {
  return bankBalance >= WALL_OF_FAME_GOAL;
}

/** Compact bank label for the Wall progress readout ($642M, $1B). */
export function formatWallBank(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n >= WALL_OF_FAME_GOAL) {
    const billions = n / WALL_OF_FAME_GOAL;
    if (billions === 1) return '$1B';
    const rounded = Math.round(billions * 10) / 10;
    return `$${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}B`;
  }
  if (n >= 1_000_000) {
    const millions = n / 1_000_000;
    // Rounded down, so nobody reads $1000M a few dollars short of the wall.
    if (millions >= 100) return `$${Math.floor(millions)}M`;
    const rounded = Math.round(millions * 10) / 10;
    return `$${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}M`;
  }
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K`;
  return `$${n}`;
}

/**
 * Personal Wall progress from confirmed bank money.
 * Permanent induction stays complete even if the available bank later falls.
 */
export function wallBankProgress(bankBalance: number, inducted: boolean): {
  fill: number;
  pct: number;
  inducted: boolean;
} {
  if (inducted) return { fill: 1, pct: 100, inducted: true };
  const fill = Math.min(1, Math.max(0, bankBalance) / WALL_OF_FAME_GOAL);
  const raw = Math.floor(fill * 1000) / 10;
  const pct = bankBalance > 0 ? Math.max(1, raw) : 0;
  return { fill, pct, inducted: false };
}

/** Guest induction time on this device (permanent once set). */
export function getLocalInduction(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(LOCAL_WALL_KEY);
  } catch {
    return null;
  }
}

export function recordLocalInduction(bankBalance: number): string | null {
  const existing = getLocalInduction();
  if (existing || !qualifiesForWall(bankBalance)) return existing;
  const at = new Date().toISOString();
  try {
    localStorage.setItem(LOCAL_WALL_KEY, at);
  } catch {
    return null;
  }
  return at;
}
