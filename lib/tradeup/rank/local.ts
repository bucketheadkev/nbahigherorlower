/**
 * Guest / per-account peak Bank balance on this device.
 * Signed-in players still get authoritative peak from the server for rank boards;
 * this key only tracks local peak and must not leak across account switches.
 */

import { getActiveXpOwner } from '@/lib/tradeup/xp/storage';

const PEAK_KEY = 'oneb_bank_peak_v1';
const PEAK_BY_USER_KEY = 'oneb_bank_peak_by_user_v1';
const GUEST = 'guest';

function readPeakMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(PEAK_BY_USER_KEY) ?? 'null') as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const out: Record<string, number> = {};
      for (const [owner, value] of Object.entries(raw as Record<string, unknown>)) {
        const n = Math.max(0, Math.round(Number(value) || 0));
        if (owner && n > 0) out[owner] = n;
      }
      return out;
    }
  } catch {
    /* migrate below */
  }

  // One-time: park the legacy device-wide peak under the guest bucket only.
  let legacy = 0;
  try {
    legacy = Math.max(0, Math.round(Number(localStorage.getItem(PEAK_KEY) || 0) || 0));
  } catch {
    legacy = 0;
  }
  const map: Record<string, number> = legacy > 0 ? { [GUEST]: legacy } : {};
  writePeakMap(map);
  return map;
}

function writePeakMap(map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PEAK_BY_USER_KEY, JSON.stringify(map));
    localStorage.setItem(PEAK_KEY, String(map[GUEST] ?? 0));
  } catch {
    /* private mode */
  }
}

function activeOwner(): string {
  try {
    return getActiveXpOwner() || GUEST;
  } catch {
    return GUEST;
  }
}

export function localBankPeak(current: number): number {
  if (typeof window === 'undefined') return current;
  const owner = activeOwner();
  const map = readPeakMap();
  const stored = Math.max(0, map[owner] ?? 0);
  const peak = Math.max(stored, Math.max(0, Math.round(current)));
  if (peak > stored) {
    map[owner] = peak;
    writePeakMap(map);
  }
  return peak;
}
