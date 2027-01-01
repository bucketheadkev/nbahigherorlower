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
import { logClassicDraft } from '@/lib/tradeup/classicDraftTrace';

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

export type ClassicServerPick = { slot: string; playerId: string };
export type ClassicServerSnapshot = {
  sessionId: string;
  picks: ClassicServerPick[];
  spinTeam: string | null;
  spinEra: string | null;
};

/** Last board the server confirmed for the live session. */
let serverSnapshot: ClassicServerSnapshot | null = null;

function readServerPicks(raw: unknown): ClassicServerPick[] {
  if (!Array.isArray(raw)) return [];
  const picks: ClassicServerPick[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as { slot?: unknown; player_id?: unknown };
    const slot = String(row.slot ?? '').toUpperCase();
    const playerId = String(row.player_id ?? '').trim();
    if (!slot || !playerId) continue;
    picks.push({ slot, playerId });
  }
  return picks;
}

function rememberServerSnapshot(session: string, data: unknown): void {
  // A late reply from a previous run must not replace the live board.
  if (!session || session !== activeSessionId) return;
  const row = (data ?? {}) as Record<string, unknown>;
  const spinTeam = row.spin_team == null || row.spin_team === '' ? null : String(row.spin_team);
  const spinEra = row.spin_era == null || row.spin_era === '' ? null : String(row.spin_era);
  serverSnapshot = {
    sessionId: session,
    picks: readServerPicks(row.picks),
    spinTeam,
    spinEra,
  };
}

export function getClassicServerSnapshot(): ClassicServerSnapshot | null {
  if (!serverSnapshot || serverSnapshot.sessionId !== activeSessionId) return null;
  return serverSnapshot;
}

export function serverHasClassicPick(playerId: string, slot?: string): boolean {
  const snap = getClassicServerSnapshot();
  if (!snap) return false;
  return snap.picks.some((pick) => pick.playerId === playerId && (!slot || pick.slot === slot.toUpperCase()));
}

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
  serverSnapshot = null;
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
  serverSnapshot = null;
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

/**
 * A slow Classic RPC is not a failed save. Wait for the real reply so a late
 * success cannot be rolled back, and so a timed-out begin cannot drop the session
 * the server already created.
 */
async function settledRpc<T extends { error?: { message?: string } | null }>(
  request: PromiseLike<T>,
  label: string,
): Promise<T> {
  const pending = Promise.resolve(request);
  const first = await Promise.race([
    pending,
    new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), 5000);
    }),
  ]);
  if (first) return first;
  logClassicDraft('rpc-still-waiting', { label });
  return pending;
}

async function permanentReady(): Promise<boolean> {
  try {
    const pending = getSupabaseBrowserClient().auth.getSession();
    const { data } = await pending;
    const user = data.session?.user ?? null;
    return Boolean(user && isPermanentAuthUser(user));
  } catch {
    return false;
  }
}

/** Signed-in Classic is server-authored even while React auth is still loading. */
export async function classicSessionIsPermanent(): Promise<boolean> {
  return permanentReady();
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
    const { data, error } = await settledRpc(getSupabaseBrowserClient().rpc('classic_run_begin'), 'begin');
    if (gen !== sessionGeneration) return null;
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) return null;
      logClassicDraft('begin-failed', { message: error.message });
      console.warn('[classic-session] begin', error.message);
      return null;
    }
    const id = typeof data === 'string' ? data : String(data ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    if (gen !== sessionGeneration) return null;
    setActiveClassicRunId(id);
    serverSnapshot = { sessionId: id, picks: [], spinTeam: null, spinEra: null };
    logClassicDraft('begin-ok', { session: id.slice(0, 8) });
    return id;
  } catch (err) {
    logClassicDraft('begin-failed', { message: err instanceof Error ? err.message : String(err) });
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
    const { data, error } = await settledRpc(getSupabaseBrowserClient().rpc('classic_spin', {
      p_session: session,
      p_action_id: action,
    }), 'spin');
    if (session !== activeSessionId) return null;
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) return null;
      logClassicDraft('spin-failed', { message: error.message });
      console.warn('[classic-session] spin', error.message);
      // The previous board is still open. Replay the action that opened it so the list can come back.
      if (/spin_pending/i.test(error.message ?? '')) return replayOpenClassicBoard();
      return null;
    }
    rememberServerSnapshot(session, data);
    const row = (data ?? {}) as Record<string, unknown>;
    const team = String(row.spin_team ?? '');
    const era = String(row.spin_era ?? '');
    if (!team || !era) return null;
    const pair = pairFromServer(team, era);
    if (pair) {
      lastBoardAction = { kind: 'spin', action };
      spinActionId = null;
      logClassicDraft('spin-ok', { team, era, picks: serverSnapshot?.picks.length ?? 0 });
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
        ? await settledRpc(client.rpc('classic_spin', { p_session: session, p_action_id: open.action }), 'replay-spin')
        : await settledRpc(client.rpc('classic_boost_reroll', {
            p_session: session,
            p_kind: open.kind,
            p_action_id: open.action,
          }), 'replay-reroll');
    if (session !== activeSessionId) return null;
    if (reply.error) {
      logClassicDraft('replay-failed', { message: reply.error.message });
      console.warn('[classic-session] replay', reply.error.message);
      return null;
    }
    rememberServerSnapshot(session, reply.data);
    const row = (reply.data ?? {}) as Record<string, unknown>;
    const team = String(row.spin_team ?? '');
    const era = String(row.spin_era ?? '');
    if (!team || !era) return null;
    logClassicDraft('replay-ok', { team, era, picks: serverSnapshot?.picks.length ?? 0 });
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
  if (!session) {
    logClassicDraft('pick-no-session', { playerId, slot });
    return false;
  }
  const key = `${session}:${slot}:${playerId}`;
  const action = pickActionIds.get(key) ?? actionId('pick');
  pickActionIds.set(key, action);
  return trackCommit(
    (async () => {
      try {
        if (!(await permanentReady())) {
          if (session === activeSessionId) failedPicks.set(key, { session, playerId, slot });
          logClassicDraft('pick-not-permanent', { playerId, slot });
          return false;
        }
        const acceptSave = (data: unknown) => {
          pickActionIds.delete(key);
          failedPicks.delete(key);
          lastBoardAction = null;
          rememberServerSnapshot(session, data);
          logClassicDraft('pick-saved', { playerId, slot, picks: serverSnapshot?.picks.length ?? 0 });
        };
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (session !== activeSessionId) {
            logClassicDraft('pick-stale-session', { playerId, slot });
            return false;
          }
          const { data, error } = await settledRpc(getSupabaseBrowserClient().rpc('classic_pick_commit', {
            p_session: session,
            p_player_id: playerId,
            p_slot: slot,
            p_action_id: action,
          }), 'pick');
          if (session !== activeSessionId) {
            logClassicDraft('pick-stale-session', { playerId, slot });
            return false;
          }
          if (!error) {
            acceptSave(data);
            return true;
          }
          if (error.code && MISSING_RPC.has(error.code)) {
            if (session === activeSessionId) failedPicks.set(key, { session, playerId, slot });
            logClassicDraft('pick-missing-rpc', { playerId, slot });
            return false;
          }
          logClassicDraft('pick-retry', { playerId, slot, attempt, message: error.message });
          console.warn('[classic-session] pick', error.message);
          await new Promise((resolve) => window.setTimeout(resolve, 180 * (attempt + 1)));
        }
        if (session === activeSessionId) failedPicks.set(key, { session, playerId, slot });
        logClassicDraft('pick-failed', { playerId, slot });
        return false;
      } catch (err) {
        if (session === activeSessionId) failedPicks.set(key, { session, playerId, slot });
        console.warn('[classic-session] pick', err instanceof Error ? err.message : String(err));
        return false;
      }
    })(),
  );
}

/** Move or trade drafted seats. The server rewrites picks; spin, perks, and coins stay put. */
export async function commitClassicMove(fromSlot: string, toSlot: string): Promise<boolean> {
  const session = activeSessionId;
  if (!session) {
    logClassicDraft('move-no-session', { fromSlot, toSlot });
    return false;
  }
  const key = `${session}:${fromSlot}:${toSlot}:${serverSnapshot?.picks.map((pick) => `${pick.slot}:${pick.playerId}`).join(',') ?? ''}`;
  const action = pickActionIds.get(key) ?? actionId('move');
  pickActionIds.set(key, action);
  return trackCommit(
    (async () => {
      try {
        if (!(await permanentReady())) return false;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (session !== activeSessionId) {
            logClassicDraft('move-stale-session', { fromSlot, toSlot });
            return false;
          }
          const { data, error } = await settledRpc(getSupabaseBrowserClient().rpc('classic_move_commit', {
            p_session: session,
            p_from_slot: fromSlot,
            p_to_slot: toSlot,
            p_action_id: action,
          }), 'move');
          if (session !== activeSessionId) {
            logClassicDraft('move-stale-session', { fromSlot, toSlot });
            return false;
          }
          if (!error) {
            pickActionIds.delete(key);
            rememberServerSnapshot(session, data);
            logClassicDraft('move-saved', {
              fromSlot,
              toSlot,
              picks: serverSnapshot?.picks.length ?? 0,
            });
            return true;
          }
          if (error.code && MISSING_RPC.has(error.code)) {
            logClassicDraft('move-missing-rpc', { fromSlot, toSlot });
            return false;
          }
          logClassicDraft('move-retry', { fromSlot, toSlot, attempt, message: error.message });
          await new Promise((resolve) => window.setTimeout(resolve, 180 * (attempt + 1)));
        }
        logClassicDraft('move-failed', { fromSlot, toSlot });
        return false;
      } catch (err) {
        logClassicDraft('move-failed', {
          fromSlot,
          toSlot,
          message: err instanceof Error ? err.message : String(err),
        });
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
        const { data, error } = await settledRpc(getSupabaseBrowserClient().rpc('classic_swap_commit', {
          p_session: session,
          p_out_slot: outSlot,
          p_in_player_id: inPlayerId,
          p_action_id: actionId('swap'),
        }), 'swap');
        if (session !== activeSessionId) return false;
        if (error) {
          if (error.code && MISSING_RPC.has(error.code)) return false;
          logClassicDraft('swap-failed', { message: error.message, outSlot, inPlayerId });
          console.warn('[classic-session] swap', error.message);
          return false;
        }
        rememberServerSnapshot(session, data);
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
      const sendPerk = () => settledRpc(getSupabaseBrowserClient().rpc('classic_perk_activate', {
        p_session: session,
        p_perk: perk,
        p_action_id: perkAction,
      }), 'perk');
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
    const sendReroll = () => settledRpc(getSupabaseBrowserClient().rpc('classic_boost_reroll', {
      p_session: session,
      p_kind: kind,
      p_action_id: rerollAction,
    }), 'reroll');
    let reply = await sendReroll();
    if (reply.error && !reply.error.code) reply = await sendReroll();
    const { data, error } = reply;
    if (session !== activeSessionId) return { boostsUsed: null };
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) return { boostsUsed: null };
      console.warn('[classic-session] boost', error.message);
      return { boostsUsed: null };
    }
    rememberServerSnapshot(session, data);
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
