/**
 * Classic-run perks. Coin-priced activations, capped separately from Team/Era rerolls.
 */

import {
  COINS_PERK_COST,
  MAX_PERK_ACTIVATIONS_PER_RUN,
  getXpCoins,
  setXpCoins,
  spendXpCoins,
} from '@/lib/tradeup/xp';
import {
  applyServerPerkInventory,
  chargeMatchPerkCoins,
  consumePerkCharge,
  getPerkStock,
} from '@/lib/tradeup/perkInventory';

export type PerkId = 'double_draft' | 'xray' | 'player_swap';

export interface PerkDef {
  id: PerkId;
  title: string;
  blurb: string;
  /** Ultra-short Classic bar line (1–3 words). */
  tapLine: string;
  cost: number;
  /** Short Shop / inventory label */
  shopTitle: string;
}

export const PERK_DEFS: readonly PerkDef[] = [
  {
    id: 'double_draft',
    title: 'Double Draft',
    shopTitle: 'Double Drafts',
    blurb: 'Pick two players from one rolled team/era.',
    tapLine: 'Pick two',
    cost: COINS_PERK_COST,
  },
  {
    id: 'xray',
    title: 'X-Ray Vision',
    shopTitle: 'X-Ray Vision',
    blurb: 'See every player’s $ value for the rest of this run.',
    tapLine: 'See values',
    cost: COINS_PERK_COST,
  },
  {
    id: 'player_swap',
    title: 'Player Swap',
    shopTitle: 'Player Swaps',
    blurb:
      'After a roll, replace a drafted player at any seat the new player can play (primary or alt). You can still fill an open seat instead — spin/reroll cancels without charging.',
    tapLine: 'Swap player',
    cost: COINS_PERK_COST,
  },
] as const;

/** One use of each perk per player per run (independent of rerolls). */
export const MAX_PERK_USES = MAX_PERK_ACTIVATIONS_PER_RUN;

/** True if inventory has a charge or the player can pay the coin cost. */
export function canAffordPerk(idOrCost: PerkId | number = COINS_PERK_COST): boolean {
  if (typeof idOrCost === 'string') {
    if (getPerkStock(idOrCost) > 0) return true;
    return getXpCoins() >= COINS_PERK_COST;
  }
  return getXpCoins() >= idOrCost;
}

function applyClassicPerkWallet(res: { coinsBalance?: number; inventory?: unknown }): void {
  if (typeof res.coinsBalance === 'number') setXpCoins(res.coinsBalance);
  if (res.inventory) applyServerPerkInventory(res.inventory);
}

function perkBoostKind(id: PerkId): 'perk_double_draft' | 'perk_xray' | 'perk_player_swap' {
  if (id === 'double_draft') return 'perk_double_draft';
  if (id === 'xray') return 'perk_xray';
  return 'perk_player_swap';
}

/**
 * Prefer a Shop inventory charge; otherwise spend coins.
 * Pass the perk id so inventory can be consumed correctly.
 * When `clientRunId` is set, permanent accounts also hit perk_consume /
 * classic_perk_activate so once-per-run perk use is enforced server-side.
 * Coin spends drop the live balance immediately; the server balance is applied
 * as soon as the debit returns.
 */
export function purchasePerkActivation(
  idOrCost: PerkId | number = COINS_PERK_COST,
  clientRunId?: string | null,
): boolean {
  if (typeof idOrCost === 'string') {
    const run = typeof clientRunId === 'string' ? clientRunId.trim() : '';
    if (consumePerkCharge(idOrCost)) {
      if (run) {
        void import('@/lib/tradeup/classicRunSession')
          .then(async (m) => {
            const res = await m.consumeClassicBoost(run, perkBoostKind(idOrCost));
            applyClassicPerkWallet(res);
          })
          .catch(() => {});
      }
      return true;
    }
    const req =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `p${Date.now().toString(36)}`;
    // Drop the displayed balance now. Waiting for the server left the pill unchanged
    // until Classic submit or the 1v1 settle.
    if (!spendXpCoins(COINS_PERK_COST, `perk_activate:${idOrCost}:${req}`, { mirror: false })) {
      return false;
    }
    if (run) {
      void import('@/lib/tradeup/classicRunSession')
        .then(async (m) => {
          const res = await m.consumeClassicBoost(run, perkBoostKind(idOrCost));
          applyClassicPerkWallet(res);
        })
        .catch(() => {});
      return true;
    }
    void chargeMatchPerkCoins(idOrCost, req).catch(() => {});
    return true;
  }
  return spendXpCoins(idOrCost, `perk_activate:generic:${Date.now()}`, { mirror: false });
}
