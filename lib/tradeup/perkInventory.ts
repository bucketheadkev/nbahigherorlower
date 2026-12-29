/**
 * Shop-purchased perk charges.
 * Permanent accounts: server-atomic coin_buy_perk_* (debit + inventory) — await only.
 * Guests: localStorage + local coin spend (single commit, no double apply).
 */

import type { User } from '@supabase/supabase-js';
import { COINS_PERK_COST, getActiveXpOwner, getXpCoins, spendXpCoins, setXpCoins } from '@/lib/tradeup/xp';
import type { PerkId } from '@/lib/tradeup/perks';
import { beginCoinSpend, cancelCoinSpend, settleCoinSpend, type CoinSpend } from '@/lib/tradeup/xp/storage';
import { isTransportCoinError } from '@/lib/tradeup/xp/serverSpend';

const KEY_BASE = 'oneb:perk-inventory:v1';
const LEGACY_KEY = KEY_BASE;
/** 1v1 coin activations buy a stored charge, then use it. Hide that grant until the server stock drops. */
const MATCH_HOLD_KEY = 'oneb:perk-match-hold:v1';

export const PERK_PACK_QTY = 5;
export const PERK_BUNDLE_QTY = 20;
/** Starter Bundle (Premium IAP): Double Draft + Player Swap charges granted on verified buy. */
export const STARTER_BUNDLE_PERK_QTY = 10;

/** Coin prices for Shop perk packs (display + spend). */
export const PERK_PACK_PRICE: Record<PerkId, number> = {
  double_draft: 500,
  xray: 600,
  player_swap: 750,
};

/** Ultimate bundle: 20 of each perk at 3,000. Signed-in grants still follow coin_buy_perk_bundle. */
export const PERK_BUNDLE_PRICE = 3000;

export type PerkInventory = Record<PerkId, number>;

/** Safe SSR / pre-hydration default — never read storage into initial React state. */
export const EMPTY_PERK_INVENTORY: PerkInventory = {
  double_draft: 0,
  xray: 0,
  player_swap: 0,
};

const EMPTY = EMPTY_PERK_INVENTORY;

/** Prevent overlapping buys (double-charge / double-grant). */
let purchaseInFlight = false;

function storageKey(): string {
  return `${KEY_BASE}:${getActiveXpOwner()}`;
}

function holdKey(): string {
  return `${MATCH_HOLD_KEY}:${getActiveXpOwner()}`;
}

function readHolds(): PerkInventory {
  if (typeof window === 'undefined') return { ...EMPTY };
  try {
    return parseInventory(window.localStorage.getItem(holdKey())) ?? { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

function writeHolds(next: PerkInventory): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(holdKey(), JSON.stringify(next));
  } catch {
    /* ignore quota */
  }
}

function holdMatchPerkGrant(id: PerkId): void {
  const hold = readHolds();
  writeHolds({ ...hold, [id]: (hold[id] ?? 0) + 1 });
}

function visibleServerInventory(server: PerkInventory): PerkInventory {
  const hold = readHolds();
  const nextHold = { ...EMPTY };
  const visible = { ...EMPTY };
  (Object.keys(EMPTY) as PerkId[]).forEach((id) => {
    const held = Math.min(hold[id] ?? 0, server[id] ?? 0);
    nextHold[id] = held;
    visible[id] = Math.max(0, (server[id] ?? 0) - held);
  });
  writeHolds(nextHold);
  return visible;
}

function parseInventory(raw: string | null): PerkInventory | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PerkInventory>;
    return {
      double_draft: Math.max(0, Math.floor(Number(parsed.double_draft) || 0)),
      xray: Math.max(0, Math.floor(Number(parsed.xray) || 0)),
      player_swap: Math.max(0, Math.floor(Number(parsed.player_swap) || 0)),
    };
  } catch {
    return null;
  }
}

function read(): PerkInventory {
  if (typeof window === 'undefined') return { ...EMPTY };
  try {
    const keyed = parseInventory(window.localStorage.getItem(storageKey()));
    if (keyed) return keyed;
    // One-time migrate unscoped legacy guest inventory into the guest slot.
    if (getActiveXpOwner() === 'guest') {
      const legacy = parseInventory(window.localStorage.getItem(LEGACY_KEY));
      if (legacy) {
        window.localStorage.setItem(storageKey(), JSON.stringify(legacy));
        window.localStorage.removeItem(LEGACY_KEY);
        return legacy;
      }
    }
    return { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

function write(next: PerkInventory): PerkInventory {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey(), JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('oneb:perk-inventory'));
    } catch {
      /* ignore quota */
    }
  }
  return next;
}

export function getPerkInventory(): PerkInventory {
  return read();
}

export function getPerkStock(id: PerkId): number {
  return read()[id] ?? 0;
}

export function addPerkCharges(id: PerkId, qty: number): PerkInventory {
  const n = Math.max(0, Math.floor(qty));
  const cur = read();
  return write({ ...cur, [id]: (cur[id] ?? 0) + n });
}

function requestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function applyServerPerkInventory(raw: unknown): void {
  applyServerInventory(raw);
}

function applyServerInventory(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const o = raw as Record<string, unknown>;
  write(
    visibleServerInventory({
      double_draft: Math.max(0, Math.floor(Number(o.double_draft) || 0)),
      xray: Math.max(0, Math.floor(Number(o.xray) || 0)),
      player_swap: Math.max(0, Math.floor(Number(o.player_swap) || 0)),
    }),
  );
}

async function applyServerBalance(
  supabase: Awaited<ReturnType<typeof import('@/lib/supabase/client').getSupabaseBrowserClient>>,
  spend: CoinSpend | null = null,
): Promise<void> {
  const { data: bal, error } = await supabase.rpc('get_my_coin_balance');
  if (error) {
    settleCoinSpend(spend);
    const { syncCloudCoinsIntoLocal } = await import('@/lib/tradeup/xp/cloudCoins');
    await syncCloudCoinsIntoLocal();
    return;
  }
  const n = Math.max(0, Math.floor(Number(bal) || 0));
  if (spend) settleCoinSpend(spend, n);
  else setXpCoins(n);
}

/** Return a refused purchase's coins, then reconcile with the server. */
async function failShopSpend(
  spend: CoinSpend | null,
  error: { code?: string; message?: string } | null,
  sync = true,
): Promise<void> {
  const uncertain = !error || (!error.code && isTransportCoinError(error.message));
  if (uncertain) settleCoinSpend(spend);
  else cancelCoinSpend(spend);
  if (!sync && !uncertain) return;
  try {
    const { syncCloudCoinsIntoLocal } = await import('@/lib/tradeup/xp/cloudCoins');
    await syncCloudCoinsIntoLocal();
  } catch {
    /* offline */
  }
}

function buyLocalPack(id: PerkId, req: string): boolean {
  const price = PERK_PACK_PRICE[id] ?? COINS_PERK_COST * PERK_PACK_QTY;
  if (!spendXpCoins(price, `perk_pack:${id}:${req}`)) return false;
  addPerkCharges(id, PERK_PACK_QTY);
  return true;
}

function buyLocalBundle(req: string): boolean {
  if (!spendXpCoins(PERK_BUNDLE_PRICE, `perk_bundle:${req}`)) return false;
  const cur = read();
  write({
    double_draft: cur.double_draft + PERK_BUNDLE_QTY,
    xray: cur.xray + PERK_BUNDLE_QTY,
    player_swap: cur.player_swap + PERK_BUNDLE_QTY,
  });
  return true;
}

function isMissingRpc(error: { code?: string } | null | undefined): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883';
}

function isInsufficient(error: { message?: string; code?: string } | null | undefined): boolean {
  const msg = (error?.message ?? '').toLowerCase();
  return msg.includes('insufficient_coins') || msg.includes('insufficient');
}

/**
 * Pull server perk stock for the signed-in permanent account into owner-scoped local cache.
 */
export async function syncPerkInventoryFromCloud(): Promise<PerkInventory | null> {
  if (typeof window === 'undefined') return null;
  try {
    const { getSupabaseBrowserClient } = await import('@/lib/supabase/client');
    const { isPermanentAuthUser } = await import('@/lib/account/userKind');
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    if (!user || !isPermanentAuthUser(user)) return null;
    const { data, error } = await supabase.rpc('perk_inventory_get');
    if (error) {
      if (!isMissingRpc(error)) console.warn('[perks] sync inventory', error.message);
      return null;
    }
    applyServerInventory(data);
    return read();
  } catch {
    return null;
  }
}

/**
 * Spend coins for a pack. Permanent: await atomic RPC (debit+stock). Guest: one local commit.
 */
export async function buyPerkPack(id: PerkId): Promise<boolean> {
  const price = PERK_PACK_PRICE[id] ?? COINS_PERK_COST * PERK_PACK_QTY;
  if (getXpCoins() < price) return false;
  if (purchaseInFlight) return false;
  purchaseInFlight = true;
  const req = requestId();
  const beforeCoins = getXpCoins();
  let spend = getActiveXpOwner() !== 'guest' ? beginCoinSpend(price, `perk_pack:${id}:${req}`) : null;

  try {
    const { getSupabaseBrowserClient } = await import('@/lib/supabase/client');
    const { isPermanentAuthUser } = await import('@/lib/account/userKind');

    let supabase: Awaited<ReturnType<typeof getSupabaseBrowserClient>> | null = null;
    let user: User | null = null;
    try {
      supabase = getSupabaseBrowserClient();
      const { data: sessionData } = await supabase.auth.getSession();
      user = sessionData.session?.user ?? null;
    } catch {
      // No client / offline — guest local commit only.
      cancelCoinSpend(spend);
      return buyLocalPack(id, req);
    }

    // Guest / anonymous: local-only, single spend + grant.
    if (!user || !isPermanentAuthUser(user)) {
      cancelCoinSpend(spend);
      return buyLocalPack(id, req);
    }

    const beforeInv = read()[id] ?? 0;
    if (!spend) spend = beginCoinSpend(price, `perk_pack:${id}:${req}`);

    const { data, error } = await supabase.rpc('coin_buy_perk_pack', {
      p_perk: id,
      p_request_id: req,
    });

    if (error) {
      // Permanent accounts must not fake a cloud debit with local-only spend.
      if (isInsufficient(error)) {
        await failShopSpend(spend, error);
        return false;
      }
      if (isMissingRpc(error)) {
        console.warn('[perks] buy pack RPC missing');
        await failShopSpend(spend, error, false);
        return false;
      }
      console.warn('[perks] buy pack', error.message);
      await failShopSpend(spend, error);
      return false;
    }

    applyServerInventory(data);
    await applyServerBalance(supabase, spend);

    const afterInv = read()[id] ?? 0;
    const afterCoins = getXpCoins();
    // Reject silent no-ops (duplicate source / no debit and no grant).
    if (afterInv <= beforeInv && afterCoins >= beforeCoins) {
      return false;
    }
    return afterInv > beforeInv || afterCoins <= beforeCoins - price;
  } catch (err) {
    console.warn('[perks] buy pack failed', err);
    settleCoinSpend(spend);
    try {
      const { syncCloudCoinsIntoLocal } = await import('@/lib/tradeup/xp/cloudCoins');
      await syncCloudCoinsIntoLocal();
    } catch {
      /* offline */
    }
    return false;
  } finally {
    settleCoinSpend(spend);
    purchaseInFlight = false;
  }
}

export type SinglePerkResult = 'ok' | 'insufficient' | 'unavailable' | 'failed';

/**
 * Buy one charge for COINS_PERK_COST. It goes into stock: nothing is activated or consumed.
 * The server debits first (guests too, since their 1v1 coins live there); a guest's stock stays
 * on the device like every other guest perk.
 */
export async function buySinglePerk(id: PerkId): Promise<SinglePerkResult> {
  if (getXpCoins() < COINS_PERK_COST) return 'insufficient';
  if (purchaseInFlight) return 'failed';
  purchaseInFlight = true;
  const req = requestId();
  const spend = beginCoinSpend(COINS_PERK_COST, `perk_single:${id}:${req}`);
  const buyLocal = (): SinglePerkResult => {
    if (spend && spend.owner === getActiveXpOwner()) {
      settleCoinSpend(spend);
      addPerkCharges(id, 1);
      return 'ok';
    }
    if (spend) {
      settleCoinSpend(spend);
      return 'failed';
    }
    if (!spendXpCoins(COINS_PERK_COST, `perk_single:${id}:${req}`)) return 'insufficient';
    addPerkCharges(id, 1);
    return 'ok';
  };

  try {
    const { getSupabaseBrowserClient } = await import('@/lib/supabase/client');
    const { isPermanentAuthUser } = await import('@/lib/account/userKind');
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    if (!user) return buyLocal();
    const permanent = isPermanentAuthUser(user);

    // A dropped reply may have been charged. The same request id makes the retry safe.
    let reply = await supabase.rpc('coin_buy_perk_single', { p_perk: id, p_request_id: req });
    if (reply.error && !reply.error.code) {
      reply = await supabase.rpc('coin_buy_perk_single', { p_perk: id, p_request_id: req });
    }
    const { data, error } = reply;

    if (error) {
      // Coins a guest earned in Classic exist only on this device; those can still pay.
      if (!permanent && (isInsufficient(error) || isMissingRpc(error))) return buyLocal();
      if (isMissingRpc(error)) {
        cancelCoinSpend(spend);
        return 'unavailable';
      }
      await failShopSpend(spend, error);
      if (isInsufficient(error)) return 'insufficient';
      console.warn('[perks] buy single', error.message);
      return 'failed';
    }

    const row = (data ?? {}) as { balance?: number; inventory?: unknown };
    if (permanent) {
      applyServerInventory(row.inventory);
      settleCoinSpend(spend, typeof row.balance === 'number' ? row.balance : undefined);
      return 'ok';
    }
    return buyLocal();
  } catch (err) {
    console.warn('[perks] buy single failed', err);
    settleCoinSpend(spend);
    void import('@/lib/tradeup/xp/cloudCoins')
      .then((m) => m.syncCloudCoinsIntoLocal())
      .catch(() => {});
    return 'failed';
  } finally {
    settleCoinSpend(spend);
    purchaseInFlight = false;
  }
}

/**
 * Debit a 1v1 perk that was already reserved on the live coin pill.
 * Guests are charged on the server and keep stock on the device only when buying
 * ahead of time; an in-match activation spends the coins and grants nothing.
 * Permanent accounts receive a charge from coin_buy_perk_single, then that charge
 * is consumed so the activation does not leave an unused perk behind.
 */
export async function chargeMatchPerkCoins(
  id: PerkId,
  requestId: string,
  spend: CoinSpend | null = null,
): Promise<void> {
  const req = requestId.trim();
  if (req.length < 8) {
    settleCoinSpend(spend);
    return;
  }
  try {
    const { getSupabaseBrowserClient } = await import('@/lib/supabase/client');
    const { isPermanentAuthUser } = await import('@/lib/account/userKind');
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    if (!user) return;
    const permanent = isPermanentAuthUser(user);

    let reply = await supabase.rpc('coin_buy_perk_single', { p_perk: id, p_request_id: req });
    if (reply.error && !reply.error.code) {
      reply = await supabase.rpc('coin_buy_perk_single', { p_perk: id, p_request_id: req });
    }
    const { data, error } = reply;
    if (error) {
      if (isMissingRpc(error)) return;
      settleCoinSpend(spend);
      const { syncCloudCoinsIntoLocal } = await import('@/lib/tradeup/xp/cloudCoins');
      await syncCloudCoinsIntoLocal(permanent ? undefined : { absolute: true });
      if (!isInsufficient(error)) console.warn('[perks] match perk', error.message);
      return;
    }

    const row = (data ?? {}) as { balance?: number; inventory?: unknown; granted?: boolean };
    settleCoinSpend(spend, typeof row.balance === 'number' ? row.balance : undefined);
    if (permanent && row.granted !== false) {
      // The debit RPC stores a charge. Hide it before the inventory sync can
      // put that unused perk back on the shelf.
      holdMatchPerkGrant(id);
      applyServerInventory(row.inventory);
    }
  } catch (err) {
    console.warn('[perks] match perk failed', err);
  } finally {
    settleCoinSpend(spend);
  }
}

/** Spend coins for 20 of every perk. Permanent: await atomic RPC. Guest: one local commit. */
export async function buyUltimatePerkBundle(): Promise<boolean> {
  if (getXpCoins() < PERK_BUNDLE_PRICE) return false;
  if (purchaseInFlight) return false;
  purchaseInFlight = true;
  const req = requestId();
  const beforeCoins = getXpCoins();
  let spend =
    getActiveXpOwner() !== 'guest'
      ? beginCoinSpend(PERK_BUNDLE_PRICE, `perk_bundle:${req}`)
      : null;

  try {
    const { getSupabaseBrowserClient } = await import('@/lib/supabase/client');
    const { isPermanentAuthUser } = await import('@/lib/account/userKind');

    let supabase: Awaited<ReturnType<typeof getSupabaseBrowserClient>> | null = null;
    let user: User | null = null;
    try {
      supabase = getSupabaseBrowserClient();
      const { data: sessionData } = await supabase.auth.getSession();
      user = sessionData.session?.user ?? null;
    } catch {
      cancelCoinSpend(spend);
      return buyLocalBundle(req);
    }

    if (!user || !isPermanentAuthUser(user)) {
      cancelCoinSpend(spend);
      return buyLocalBundle(req);
    }

    const before = read();
    const beforeTotal = before.double_draft + before.xray + before.player_swap;
    if (!spend) spend = beginCoinSpend(PERK_BUNDLE_PRICE, `perk_bundle:${req}`);

    const { data, error } = await supabase.rpc('coin_buy_perk_bundle', {
      p_request_id: req,
    });

    if (error) {
      if (isInsufficient(error)) {
        await failShopSpend(spend, error);
        return false;
      }
      if (isMissingRpc(error)) {
        console.warn('[perks] buy bundle RPC missing');
        await failShopSpend(spend, error, false);
        return false;
      }
      console.warn('[perks] buy bundle', error.message);
      await failShopSpend(spend, error);
      return false;
    }

    applyServerInventory(data);
    await applyServerBalance(supabase, spend);

    const after = read();
    const afterCoins = getXpCoins();
    const afterTotal = after.double_draft + after.xray + after.player_swap;
    if (afterTotal <= beforeTotal && afterCoins >= beforeCoins) {
      return false;
    }
    return afterTotal > beforeTotal || afterCoins <= beforeCoins - PERK_BUNDLE_PRICE;
  } catch (err) {
    console.warn('[perks] buy bundle failed', err);
    settleCoinSpend(spend);
    try {
      const { syncCloudCoinsIntoLocal } = await import('@/lib/tradeup/xp/cloudCoins');
      await syncCloudCoinsIntoLocal();
    } catch {
      /* offline */
    }
    return false;
  } finally {
    purchaseInFlight = false;
  }
}

/** Consume one stored charge. Returns false if none left. */
export function consumePerkCharge(id: PerkId): boolean {
  const cur = read();
  if ((cur[id] ?? 0) <= 0) return false;
  write({ ...cur, [id]: cur[id] - 1 });
  return true;
}
