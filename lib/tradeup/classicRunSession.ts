/**
 * Server Classic run session helpers (permanent accounts).
 * Canonical id is the UUID from classic_run_begin.
 * Spins are server-authored (classic_spin) — client only animates the result.
 *
 * The active session id is module-scoped so pick/spin helpers stay sync-friendly,
 * but every begin is generation-gated: a late RPC from an unmounted engine cannot
 * overwrite the live run. Successful submit clears the id so Build Another cannot
 * reuse a completed session as its client_run_id (idempotent "ok" with no Bank pay).
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isPermanentAuthUser } from '@/lib/account/userKind';
import { listValidSpinPairs, type SpinPair } from '@/lib/tradeup/billionDollar';

const MISSING_RPC = new Set(['PGRST202', '42883']);

let activeSessionId: string | null = null;
/** Bumps on clear / new begin intent — stale beginClassicRunSession results must not apply. */
let sessionGeneration = 0;
/** In-flight pick/swap commits — must settle before classic_run_submit. */
const pendingCommits = new Set<Promise<unknown>>();
/** One spin id until that board is accepted, so a lost reply can be retried safely. */
let spinActionId: string | null = null;
/** Last spin or reroll that opened the board still waiting for a pick. */
let lastBoardAction: { kind: 'spin' | 'reroll_team' | 'reroll_era'; action: string } | null = null;
/** One reroll id until that board is accepted, so a lost reply cannot reroll twice. */
const rerollActionIds = new Map<string, string>();
/** Pick ids stay stable across retries of the same seat. */
const pickActionIds = new Map<string, string>();
/** Picks whose commit finished without a save. The next spin must land these first. */
const failedPicks = new Map<string, { session: string; playerId: string; slot: string }>();

/** Drop a failed save after the draft puts that seat back on the open board. */
export function dropFailedClassicPick(slot: string): void {
  const session = activeSessionId;
  if (!session) return;
  for (const [key, pick] of failedPicks) {
    if (pick.session === session && pick.slot === slot) failedPicks.delete(key);
  }
}

export function getActiveClassicRunId(): string | null {
  return activeSessionId;
}

export function getClassicSessionGeneration(): number {
  return sessionGeneration;
}

export function setActiveClassicRunId(id: string | null): void {
  activeSessionId = id && id.trim() ? id.trim().slice(0, 120) : null;
}

/** Drop the live session (engine unmount, successful submit, failed begin). */
export function clearClassicRunSession(): void {
  sessionGeneration += 1;
  activeSessionId = null;
  spinActionId = null;
  lastBoardAction = null;
  rerollActionIds.clear();
  pickActionIds.clear();
  failedPicks.clear();
}

/**
 * Start a new generation and clear any prior id before `classic_run_begin` returns.
 * Call this when the engine mounts / first spin so a late prior begin cannot win the race.
 */
export function prepareClassicRunSessionBegin(): number {
  sessionGeneration += 1;
  activeSessionId = null;
  lastBoardAction = null;
  rerollActionIds.clear();
  failedPicks.clear();
  return sessionGeneration;
}

function trackCommit<T>(p: Promise<T>): Promise<T> {
  pendingCommits.add(p);
  void p.finally(() => pendingCommits.delete(p));
  return p;
}

/** Wait for every classic_pick_commit / swap still in flight (5th-pick race). */
export async function flushClassicPickCommits(): Promise<void> {
  while (pendingCommits.size > 0) {
    await Promise.allSettled([...pendingCommits]);
  }
}

/**
 * Finish in-flight picks, then retry any that failed. classic_spin rejects with
 * spin_pending while the previous board is still open, so the next roll must not
 * start until every placed pick is saved.
 */
export async function settleClassicPickCommits(): Promise<boolean> {
  await flushClassicPickCommits();
  const session = activeSessionId;
  if (!session) return failedPicks.size === 0;
  for (const pick of [...failedPicks.values()]) {
    if (pick.session !== session) continue;
    const ok = await commitClassicPick(pick.playerId, pick.slot);
    if (!ok) return false;
  }
  return ![...failedPicks.values()].some((pick) => pick.session === session);
}

function actionId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}_${crypto.randomUUID()}`.slice(0, 80);
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`.slice(0, 80);
}

/** A stalled request must fail so it can be retried. Without a limit, one lost save froze every later spin. */
const RPC_LIMIT_MS = 5000;
function limited<T>(request: PromiseLike<T>, ms = RPC_LIMIT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => resolve({ data: null, error: { message: 'timeout', code: '' } } as unknown as T),
      ms,
    );
    Promise.resolve(request).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function permanentReady(): Promise<boolean> {
  try {
    const pending = getSupabaseBrowserClient().auth.getSession();
    let { data } = await limited(pending);
    // A slow session read is not a signed-out account. Wait for the real answer
    // so a Classic pick is not rolled back before the save is even sent.
    if (!data?.session) {
      ({ data } = await pending);
    }
    const user = data.session?.user ?? null;
    return Boolean(user && isPermanentAuthUser(user));
  } catch {
    return false;
  }
}

function rpcTimedOut(error: { message?: string } | null | undefined): boolean {
  return error?.message === 'timeout';
}

function pairFromServer(teamId: string, era: string): SpinPair | null {
  const id = teamId.toUpperCase();
  const eraKey = era.trim();
  // Exact team+era only — never accept a team with a foreign/invalid era (that
  // made buildEraRoster silently remap to another franchise board).
  return listValidSpinPairs().find((p) => p.team.id === id && p.era === eraKey) ?? null;
}

export async function beginClassicRunSession(_clientHint?: string): Promise<string | null> {
  const gen = prepareClassicRunSessionBegin();
  try {
    if (!(await permanentReady())) return null;
    const { data, error } = await limited(getSupabaseBrowserClient().rpc('classic_run_begin'), 10_000);
    if (gen !== sessionGeneration) return null;
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) return null;
      console.warn('[classic-session] begin', error.message);
      return null;
    }
    const id = typeof data === 'string' ? data : String(data ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    if (gen !== sessionGeneration) return null;
    setActiveClassicRunId(id);
    return id;
  } catch {
    return null;
  }
}

/** Hold one spin action id across the retries for this roll. */
export function armClassicSpin(): void {
  spinActionId = actionId('spin');
}

/** Server-authored spin (uniform team then era among valid open-seat pairs). */
export async function requestClassicSpin(): Promise<SpinPair | null> {
  const session = activeSessionId;
  if (!session) return null;
  if (!spinActionId) spinActionId = actionId('spin');
  const action = spinActionId;
  try {
    if (!(await permanentReady())) return null;
    const { data, error } = await limited(getSupabaseBrowserClient().rpc('classic_spin', {
      p_session: session,
      p_action_id: action,
    }));
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) return null;
      console.warn('[classic-session] spin', error.message);
      // The previous board is still open. Replay the action that opened it so the list can come back.
      if (/spin_pending/i.test(error.message ?? '')) return replayOpenClassicBoard();
      return null;
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const team = String(row.spin_team ?? '');
    const era = String(row.spin_era ?? '');
    if (!team || !era) return null;
    const pair = pairFromServer(team, era);
    if (pair) {
      lastBoardAction = { kind: 'spin', action };
      spinActionId = null;
    }
    return pair;
  } catch {
    return null;
  }
}

/** Re-read the board that is still open after a lost reply or a spin_pending reject. */
export async function replayOpenClassicBoard(): Promise<SpinPair | null> {
  const session = activeSessionId;
  const open = lastBoardAction;
  if (!session || !open) return null;
  try {
    if (!(await permanentReady())) return null;
    const client = getSupabaseBrowserClient();
    const reply =
      open.kind === 'spin'
        ? await limited(client.rpc('classic_spin', { p_session: session, p_action_id: open.action }))
        : await limited(client.rpc('classic_boost_reroll', {
            p_session: session,
            p_kind: open.kind,
            p_action_id: open.action,
          }));
    if (reply.error) {
      console.warn('[classic-session] replay', reply.error.message);
      return null;
    }
    const row = (reply.data ?? {}) as Record<string, unknown>;
    const team = String(row.spin_team ?? '');
    const era = String(row.spin_era ?? '');
    if (!team || !era) return null;
    return pairFromServer(team, era);
  } catch {
    return null;
  }
}

/** @deprecated Client-chosen spins are rejected server-side. */
export async function commitClassicSpin(_teamId: string, _era: string): Promise<boolean> {
  return (await requestClassicSpin()) != null;
}

export async function commitClassicPick(playerId: string, slot: string): Promise<boolean> {
  const session = activeSessionId;
  if (!session) return false;
  const key = `${session}:${slot}:${playerId}`;
  const action = pickActionIds.get(key) ?? actionId('pick');
  pickActionIds.set(key, action);
  return trackCommit(
    (async () => {
      try {
        if (!(await permanentReady())) {
          failedPicks.set(key, { session, playerId, slot });
          return false;
        }
        const inflight: Promise<{ data: unknown; error: { message?: string; code?: string } | null }>[] = [];
        const acceptSave = () => {
          pickActionIds.delete(key);
          failedPicks.delete(key);
          lastBoardAction = null;
        };
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const request = Promise.resolve(getSupabaseBrowserClient().rpc('classic_pick_commit', {
            p_session: session,
            p_player_id: playerId,
            p_slot: slot,
            p_action_id: action,
          }));
          inflight.push(request);
          const { error } = await limited(request);
          if (!error) {
            acceptSave();
            return true;
          }
          if (error.code && MISSING_RPC.has(error.code)) {
            failedPicks.set(key, { session, playerId, slot });
            return false;
          }
          // The 5s limit only starts a retry. The first request is still running,
          // and classic_pick_commit may already have saved this action id.
          if (!rpcTimedOut(error)) console.warn('[classic-session] pick', error.message);
          await new Promise((resolve) => window.setTimeout(resolve, 180 * (attempt + 1)));
        }
        const late = await Promise.allSettled(inflight);
        for (const result of late) {
          if (result.status !== 'fulfilled' || result.value.error) continue;
          acceptSave();
          return true;
        }
        failedPicks.set(key, { session, playerId, slot });
        return false;
      } catch (err) {
        failedPicks.set(key, { session, playerId, slot });
        console.warn('[classic-session] pick', err instanceof Error ? err.message : String(err));
        return false;
      }
    })(),
  );
}

export async function commitClassicSwap(outSlot: string, inPlayerId: string): Promise<boolean> {
  const session = activeSessionId;
  if (!session) return false;
  return trackCommit(
    (async () => {
      try {
        if (!(await permanentReady())) return false;
        const { error } = await limited(getSupabaseBrowserClient().rpc('classic_swap_commit', {
          p_session: session,
          p_out_slot: outSlot,
          p_in_player_id: inPlayerId,
          p_action_id: actionId('swap'),
        }));
        if (error) {
          if (error.code && MISSING_RPC.has(error.code)) return false;
          console.warn('[classic-session] swap', error.message);
          return false;
        }
        return true;
      } catch {
        return false;
      }
    })(),
  );
}

export async function completeClassicRunSession(_ignored?: string): Promise<{
  ok: boolean;
  verifiedValue?: number;
  coinsBalance?: number;
  /** Server user_leaderboard_runs.id — needed to read Franchise / rollover ledger rows. */
  runId?: string;
  /** True when this call owned the session submit (not a missing/stale session). */
  submitted?: boolean;
}> {
  const session = activeSessionId;
  if (!session) return { ok: false };
  try {
    if (!(await permanentReady())) return { ok: false };
    // Fifth pick is fire-and-forget in the engine — wait so submit sees 5 picks.
    await flushClassicPickCommits();
    if (activeSessionId !== session) return { ok: false };
    const { data, error } = await getSupabaseBrowserClient().rpc('classic_run_submit', {
      p_session: session,
    });
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) return { ok: false };
      console.warn('[classic-session] submit', error.message);
      return { ok: false };
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const ok = row.ok === true;
    if (ok && activeSessionId === session) {
      // Session is spent — clear so a later fallback cannot reuse this UUID.
      clearClassicRunSession();
    }
    const runIdRaw = row.run_id == null ? '' : String(row.run_id).trim();
    return {
      ok,
      submitted: ok,
      verifiedValue: Math.max(0, Math.floor(Number(row.verified_value) || 0)),
      coinsBalance:
        row.coins_balance == null ? undefined : Math.max(0, Math.floor(Number(row.coins_balance) || 0)),
      runId: runIdRaw || undefined,
    };
  } catch {
    return { ok: false };
  }
}

export type ClassicBoostKind =
  | 'reroll_team'
  | 'reroll_era'
  | 'perk_double_draft'
  | 'perk_xray'
  | 'perk_player_swap';

export type ClassicBoostResult = {
  boostsUsed: number | null;
  noSession?: boolean;
  spin?: SpinPair | null;
  coinsBalance?: number;
  usedInventory?: boolean;
  inventory?: unknown;
};

function coinsFromRow(row: Record<string, unknown>): number | undefined {
  if (row.coins_balance == null) return undefined;
  const n = Math.floor(Number(row.coins_balance));
  return Number.isFinite(n) ? Math.max(0, n) : undefined;
}

export async function consumeClassicBoost(
  _clientRunId: string,
  kind: ClassicBoostKind,
): Promise<ClassicBoostResult> {
  const session = activeSessionId;
  if (!session) return { boostsUsed: null, noSession: true };
  try {
    if (!(await permanentReady())) return { boostsUsed: null };
    if (kind.startsWith('perk_')) {
      const perk = kind.replace(/^perk_/, '');
      const perkAction = actionId(`perk_${perk}`);
      const sendPerk = () => limited(getSupabaseBrowserClient().rpc('classic_perk_activate', {
        p_session: session,
        p_perk: perk,
        p_action_id: perkAction,
      }));
      let reply = await sendPerk();
      // The same action id returns the original result, so a lost reply never charges twice.
      if (reply.error && !reply.error.code) reply = await sendPerk();
      const { data, error } = reply;
      if (error) {
        if (error.code && MISSING_RPC.has(error.code)) return { boostsUsed: null };
        console.warn('[classic-session] perk', error.message);
        return { boostsUsed: null };
      }
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        boostsUsed: Math.max(0, Math.floor(Number(row.boosts_used) || 0)),
        coinsBalance: coinsFromRow(row),
        usedInventory: row.used_inventory === true,
        inventory: row.inventory,
      };
    }
    const rerollKey = `${session}:${kind}`;
    const rerollAction = rerollActionIds.get(rerollKey) ?? actionId(kind);
    rerollActionIds.set(rerollKey, rerollAction);
    const sendReroll = () => limited(getSupabaseBrowserClient().rpc('classic_boost_reroll', {
      p_session: session,
      p_kind: kind,
      p_action_id: rerollAction,
    }));
    let reply = await sendReroll();
    if (reply.error && !reply.error.code) reply = await sendReroll();
    const { data, error } = reply;
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) return { boostsUsed: null };
      console.warn('[classic-session] boost', error.message);
      return { boostsUsed: null };
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const team = String(row.spin_team ?? '');
    const era = String(row.spin_era ?? '');
    const spin = team && era ? pairFromServer(team, era) : null;
    if (spin && (kind === 'reroll_team' || kind === 'reroll_era')) {
      lastBoardAction = { kind, action: rerollAction };
      rerollActionIds.delete(rerollKey);
    }
    return {
      boostsUsed: Math.max(0, Math.floor(Number(row.boosts_used) || 0)),
      spin,
      coinsBalance: coinsFromRow(row),
    };
  } catch {
    return { boostsUsed: null };
  }
}

export async function consumeServerPerk(perk: string, _runRef?: string): Promise<boolean> {
  const used = await consumeClassicBoost('', `perk_${perk}` as ClassicBoostKind);
  if (typeof used.coinsBalance === 'number') {
    const { setXpCoins } = await import('@/lib/tradeup/xp');
    setXpCoins(used.coinsBalance);
  }
  if (used.inventory) {
    const { applyServerPerkInventory } = await import('@/lib/tradeup/perkInventory');
    applyServerPerkInventory(used.inventory);
  }
  return used.boostsUsed != null;
}
