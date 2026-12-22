/**
 * Local 1V1 draft memory that the room server does not own:
 * perk uses, X-Ray, Double Draft seats left, and Team/Era reroll credits.
 * Restores a refreshed match without spending those again.
 */

import type { PerkId } from '@/lib/tradeup/perks';

const PREFIX = 'h2h:draft-meta:v1:';

export interface H2HDraftMeta {
  usedPerks: Partial<Record<PerkId, boolean>>;
  xrayActive: boolean;
  doubleDraftLeft: number;
  freeTeamLeft: boolean;
  freeEraLeft: boolean;
  paidRerollsUsed: number;
  rerollsUsedCount: number;
}

export function readH2HDraftMeta(key: string): H2HDraftMeta | null {
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const row = JSON.parse(raw) as Partial<H2HDraftMeta>;
    return {
      usedPerks: row.usedPerks && typeof row.usedPerks === 'object' ? row.usedPerks : {},
      xrayActive: Boolean(row.xrayActive),
      doubleDraftLeft: Math.max(0, Math.min(2, Math.floor(Number(row.doubleDraftLeft) || 0))),
      freeTeamLeft: row.freeTeamLeft !== false,
      freeEraLeft: row.freeEraLeft !== false,
      paidRerollsUsed: Math.max(0, Math.floor(Number(row.paidRerollsUsed) || 0)),
      rerollsUsedCount: Math.max(0, Math.floor(Number(row.rerollsUsedCount) || 0)),
    };
  } catch {
    return null;
  }
}

export function writeH2HDraftMeta(key: string, meta: H2HDraftMeta): void {
  if (!key || typeof window === 'undefined') return;
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(meta));
  } catch {
    /* ignore */
  }
}

export function clearH2HDraftMeta(key: string): void {
  if (!key || typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* ignore */
  }
}
