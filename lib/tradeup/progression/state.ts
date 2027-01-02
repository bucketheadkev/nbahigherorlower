/**
 * Level / Bank milestone progression for the active account.
 *
 * Signed-in players: the server is authoritative (get_my_progression / claim_progression_reward).
 * Local storage only caches the last snapshot plus presentation flags (last celebrated level).
 * Guests: everything is on-device, keyed by the XP owner slot so accounts never share claims.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isPermanentAuthUser } from '@/lib/account/userKind';
import { appendLocalLedger, BANK_CHANGED_EVENT, getBankBalance } from '../bank';
import {
  getActiveXpOwner,
  getXpProfile,
  grantXpCoins,
  raiseXpTotal,
  setXpCoins,
  XP_CHANGED_EVENT,
} from '../xp/storage';
import { progressFromTotalXp, type LevelProgress } from '../xp/config';
import {
  BANK_MILESTONE_STEP,
  bankAvatarsForPeak,
  bankMilestoneDef,
  bankStepsForPeak,
  compareRewardKeys,
  completedCycleSteps,
  DEFAULT_PROFILE_ICON,
  highestBankAvatar,
  isProfileIconId,
  LEVEL_REWARDS,
  levelRewardDef,
  PROFILE_ICONS,
  rewardDefForKey,
  wornProfileIcon,
  type ProfileIconId,
  type RewardDef,
} from './config';

export const PROGRESSION_KEY = 'oneb_progression_v1';
export const PROGRESSION_CHANGED_EVENT = 'oneb:progression-changed';
/** Ask the reward host to present now (post-run Rewards screen), even while a run holds the UI. */
export const PROGRESSION_PRESENT_EVENT = 'oneb:progression-present';

export interface ProgressionPresentDetail {
  /** The screen already filled the XP bar: the level-up skips its own charge-up. */
  charged?: boolean;
}

/** Ask the host to present the level-up / reward claims now. */
export function requestProgressionPresent(detail: ProgressionPresentDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ProgressionPresentDetail>(PROGRESSION_PRESENT_EVENT, { detail }));
}

const MISSING_RPC = new Set(['PGRST202', '42883']);

interface ServerSnapshot {
  totalXp: number;
  level: number;
  bankPeak: number;
  bankBalance: number;
  bankBaseline: number;
  claimed: string[];
  claimable: string[];
  unlockedIcons: ProfileIconId[];
  icon: ProfileIconId;
  at: number;
}

interface OwnerState {
  /** Guest claims (signed-in: mirror of server claims). */
  claimed: string[];
  /** Highest level already celebrated with the level-up sequence. */
  celebratedLevel: number | null;
  icon: ProfileIconId;
  unlocked: ProfileIconId[];
  /** Guest only: Bank steps from cycles finished before progression launched. */
  bankBaseline: number | null;
  server: ServerSnapshot | null;
}

export type ProgressionSource = 'guest' | 'server' | 'pending' | 'unavailable';

export interface ProgressionView {
  source: ProgressionSource;
  progress: LevelProgress;
  level: number;
  claimed: Set<string>;
  /** Reached and not yet claimed, in reveal order. */
  claimable: RewardDef[];
  nextLevelReward: RewardDef | null;
  nextBankMilestone: RewardDef | null;
  bankPeak: number;
  bankBaseline: number;
  icon: ProfileIconId;
  unlockedIcons: ProfileIconId[];
  celebratedLevel: number | null;
}

export type ClaimResult =
  | { ok: true; def: RewardDef; already: boolean; wallOfFame: boolean; paid?: { coins: number; bank: number; coinBalance: number; bankBalance: number } }
  | { ok: false; error: string };

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

const LEGACY_BANK750_KEY = 'oneb_legacy_bank750_v1';
const AVATAR_SWAP_SEEN_KEY = 'oneb_avatar_swap_seen_v1';

/** Guests who already owned Black & Gold from the old $750M gift keep that mark and are not also given Red Diamond. */
function guestBankOwnedHint(unlocked: readonly string[]): readonly string[] | undefined {
  if (!canUseStorage()) return unlocked.includes('bank750') ? unlocked : undefined;
  try {
    if (!window.localStorage.getItem(AVATAR_SWAP_SEEN_KEY)) {
      if (unlocked.includes('bank750')) window.localStorage.setItem(LEGACY_BANK750_KEY, '1');
      window.localStorage.setItem(AVATAR_SWAP_SEEN_KEY, '1');
    }
    return window.localStorage.getItem(LEGACY_BANK750_KEY) ? unlocked : undefined;
  } catch {
    return unlocked.includes('bank750') ? unlocked : undefined;
  }
}

function emptyOwner(): OwnerState {
  return { claimed: [], celebratedLevel: null, icon: DEFAULT_PROFILE_ICON, unlocked: [DEFAULT_PROFILE_ICON], bankBaseline: null, server: null };
}

function sanitizeIcons(raw: unknown): ProfileIconId[] {
  const list = Array.isArray(raw) ? raw.filter(isProfileIconId) : [];
  return [...new Set<ProfileIconId>([DEFAULT_PROFILE_ICON, ...list])];
}

function sanitizeKeys(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((k): k is string => typeof k === 'string' && rewardDefForKey(k) != null))] : [];
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

function sanitizeServer(raw: unknown): ServerSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  return {
    totalXp: num(o.totalXp ?? o.total_xp),
    level: Math.max(1, num(o.level)),
    bankPeak: num(o.bankPeak ?? o.bank_peak),
    bankBalance: num(o.bankBalance ?? o.bank_balance),
    bankBaseline: num(o.bankBaseline ?? o.bank_baseline),
    claimed: sanitizeKeys(o.claimed),
    claimable: sanitizeKeys(o.claimable),
    unlockedIcons: sanitizeIcons(o.unlockedIcons ?? o.unlocked_icons),
    icon: isProfileIconId(o.icon ?? o.profile_icon) ? ((o.icon ?? o.profile_icon) as ProfileIconId) : DEFAULT_PROFILE_ICON,
    at: num(o.at) || Date.now(),
  };
}

function sanitizeOwner(raw: unknown): OwnerState {
  if (!raw || typeof raw !== 'object') return emptyOwner();
  const o = raw as Record<string, unknown>;
  const unlocked = sanitizeIcons(o.unlocked);
  const icon = isProfileIconId(o.icon) && unlocked.includes(o.icon) ? o.icon : DEFAULT_PROFILE_ICON;
  const celebrated = o.celebratedLevel == null ? null : Math.max(1, num(o.celebratedLevel));
  return {
    claimed: sanitizeKeys(o.claimed),
    celebratedLevel: celebrated,
    icon,
    unlocked,
    bankBaseline: o.bankBaseline == null ? null : num(o.bankBaseline),
    server: sanitizeServer(o.server),
  };
}

function readMap(): Record<string, OwnerState> {
  if (!canUseStorage()) return {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(PROGRESSION_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, OwnerState> = {};
    for (const [owner, value] of Object.entries(raw as Record<string, unknown>)) out[owner] = sanitizeOwner(value);
    return out;
  } catch {
    return {};
  }
}

function emit(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new Event(PROGRESSION_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
}

function readOwner(owner = getActiveXpOwner()): OwnerState {
  return readMap()[owner] ?? emptyOwner();
}

function writeOwner(state: OwnerState, owner = getActiveXpOwner()): void {
  if (!canUseStorage()) return;
  const map = readMap();
  map[owner] = state;
  try {
    window.localStorage.setItem(PROGRESSION_KEY, JSON.stringify(map));
  } catch {
    /* quota / private mode */
  }
  emit();
}

const isGuestOwner = (owner: string) => owner === 'guest';

let serverStatus: 'idle' | 'ok' | 'unavailable' = 'idle';

/** Current progression for the active account (pure read). */
export function getProgressionView(): ProgressionView {
  const owner = getActiveXpOwner();
  const state = readOwner(owner);
  const guest = isGuestOwner(owner);
  const progress = progressFromTotalXp(getXpProfile().totalXp);
  const level = progress.level;

  let claimed: Set<string>;
  let claimableKeys: string[];
  let bankPeak: number;
  let bankBaseline: number;
  let source: ProgressionSource;
  let icon = state.icon;
  let unlocked = state.unlocked;

  if (guest) {
    source = 'guest';
    claimed = new Set(state.claimed);
    bankPeak = getBankBalance();
    bankBaseline = state.bankBaseline ?? completedCycleSteps(bankPeak);
    unlocked = sanitizeIcons([...state.unlocked, ...bankAvatarsForPeak(bankPeak, guestBankOwnedHint(state.unlocked))]);
    const keys: string[] = [];
    for (const r of LEVEL_REWARDS) if (r.level <= level) keys.push(`level:${r.level}`);
    for (let n = bankBaseline + 1; n <= bankStepsForPeak(bankPeak) && keys.length < 200; n += 1) keys.push(`bank:${n}`);
    claimableKeys = keys.filter((k) => !claimed.has(k));
  } else if (state.server) {
    source = serverStatus === 'unavailable' ? 'unavailable' : 'server';
    claimed = new Set([...state.server.claimed, ...state.claimed]);
    claimableKeys = state.server.claimable.filter((k) => !claimed.has(k));
    bankPeak = state.server.bankPeak;
    bankBaseline = state.server.bankBaseline;
    icon = state.server.icon;
    unlocked = state.server.unlockedIcons;
  } else {
    source = serverStatus === 'unavailable' ? 'unavailable' : 'pending';
    claimed = new Set(state.claimed);
    claimableKeys = [];
    bankPeak = 0;
    bankBaseline = 0;
  }

  const claimable = claimableKeys
    .sort(compareRewardKeys)
    .map((k) => rewardDefForKey(k))
    .filter((d): d is RewardDef => d != null && (d.coins > 0 || d.bank > 0 || (d.kind === 'bank' && d.step === 4)));

  const nextLevel = LEVEL_REWARDS.find((r) => r.level > level && !claimed.has(`level:${r.level}`));
  const nextBankIndex = Math.max(bankBaseline, bankStepsForPeak(bankPeak)) + 1;

  return {
    source,
    progress,
    level,
    claimed,
    claimable,
    nextLevelReward: nextLevel ? levelRewardDef(nextLevel.level) : null,
    nextBankMilestone: bankMilestoneDef(nextBankIndex),
    bankPeak,
    bankBaseline,
    icon: wornProfileIcon(icon, unlocked, bankPeak),
    unlockedIcons: PROFILE_ICONS.map((i) => i.id).filter((id) => id === 'chrome' || unlocked.includes(id)),
    celebratedLevel: state.celebratedLevel,
  };
}

/** First sight of an account: celebrate nothing retroactively (rewards still queue). */
export function ensureCelebrationBaseline(): void {
  const owner = getActiveXpOwner();
  const state = readOwner(owner);
  if (state.celebratedLevel != null) return;
  if (!isGuestOwner(owner) && !state.server) return;
  const level = progressFromTotalXp(getXpProfile().totalXp).level;
  const guestBaseline =
    isGuestOwner(owner) && state.bankBaseline == null ? completedCycleSteps(getBankBalance()) : state.bankBaseline;
  writeOwner({ ...state, celebratedLevel: level, bankBaseline: guestBaseline }, owner);
}

export function markLevelCelebrated(level: number): void {
  const owner = getActiveXpOwner();
  const state = readOwner(owner);
  if ((state.celebratedLevel ?? 0) >= level) return;
  writeOwner({ ...state, celebratedLevel: level }, owner);
}

async function permanentUserId(): Promise<string | null> {
  try {
    const { data } = await getSupabaseBrowserClient().auth.getSession();
    const user = data.session?.user ?? null;
    return user && isPermanentAuthUser(user) ? user.id : null;
  } catch {
    return null;
  }
}

function applySnapshot(owner: string, raw: unknown): ServerSnapshot | null {
  const snap = sanitizeServer(raw);
  if (!snap) return null;
  if (getActiveXpOwner() !== owner) return snap;
  const state = readOwner(owner);
  writeOwner(
    {
      ...state,
      server: snap,
      claimed: [],
      icon: snap.icon,
      unlocked: snap.unlockedIcons,
    },
    owner,
  );
  raiseXpTotal(snap.totalXp);
  return snap;
}

let refreshInFlight: Promise<void> | null = null;

/** Pull the server snapshot (signed-in) and raise local XP to it. Guests: no network. */
export function refreshProgression(): Promise<void> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const owner = getActiveXpOwner();
    if (isGuestOwner(owner)) {
      ensureCelebrationBaseline();
      return;
    }
    const uid = await permanentUserId();
    if (!uid || uid !== owner) return;
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc('get_my_progression');
      if (error) {
        if (error.code && MISSING_RPC.has(error.code)) {
          serverStatus = 'unavailable';
          emit();
        }
        return;
      }
      serverStatus = 'ok';
      applySnapshot(owner, data);
      ensureCelebrationBaseline();
    } catch {
      /* offline — keep the cached snapshot */
    }
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

const claimsInFlight = new Map<string, Promise<ClaimResult>>();

/** Claim one reached reward. Safe to call twice — the second call joins the first. */
export function claimProgressionReward(key: string): Promise<ClaimResult> {
  const running = claimsInFlight.get(key);
  if (running) return running;
  const job = runClaim(key).finally(() => claimsInFlight.delete(key));
  claimsInFlight.set(key, job);
  return job;
}

async function runClaim(key: string): Promise<ClaimResult> {
  const def = rewardDefForKey(key);
  if (!def) return { ok: false, error: 'invalid_reward' };
  const owner = getActiveXpOwner();

  if (isGuestOwner(owner)) {
    const view = getProgressionView();
    if (view.claimed.has(key)) return { ok: true, def, already: true, wallOfFame: false };
    if (!view.claimable.some((r) => r.key === key)) return { ok: false, error: 'reward_locked' };
    const state = readOwner(owner);
    writeOwner(
      {
        ...state,
        claimed: [...state.claimed, key],
        unlocked: state.unlocked,
      },
      owner,
    );
    if (def.coins > 0) grantXpCoins(def.coins, key, 'run_award');
    if (def.bank > 0 && appendLocalLedger({ ref: key, amount: def.bank, kind: 'level_reward' })) {
      window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
    }
    return { ok: true, def, already: false, wallOfFame: false };
  }

  const uid = await permanentUserId();
  if (!uid || uid !== owner) return { ok: false, error: 'sign_in_required' };
  try {
    const { data, error } = await getSupabaseBrowserClient().rpc('claim_progression_reward', { p_key: key });
    if (error) {
      if (error.code && MISSING_RPC.has(error.code)) serverStatus = 'unavailable';
      return { ok: false, error: error.message || 'claim_failed' };
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const snap = applySnapshot(owner, row.state);
    if (snap) setXpCoins(coinBalanceFrom(row.state));
    if (num(row.bank) > 0) window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
    window.dispatchEvent(new Event(XP_CHANGED_EVENT));
    return {
      ok: true,
      def,
      already: row.already === true,
      wallOfFame: row.wall_of_fame === true,
      paid: snap
        ? { coins: num(row.coins), bank: num(row.bank), coinBalance: coinBalanceFrom(row.state), bankBalance: snap.bankBalance }
        : undefined,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'claim_failed' };
  }
}

/**
 * Collects every waiting level and Bank milestone reward for a screen that shows them alongside its
 * own prize, so none of them opens a screen of its own afterwards. The $1B milestone keeps its own
 * reveal because it carries the Wall of Fame. Stops at the first failure and leaves the rest waiting.
 */
export async function collectProgressionRewards(): Promise<{ coins: number; bank: number; coinBalance: number | null; bankBalance: number | null }> {
  const out = { coins: 0, bank: 0, coinBalance: null as number | null, bankBalance: null as number | null };
  const owner = getActiveXpOwner();
  if (isGuestOwner(owner)) return out;
  // A read already under way may have started before the prize was paid.
  await refreshInFlight;
  await refreshProgression();
  const tried = new Set<string>();
  for (;;) {
    if (getActiveXpOwner() !== owner) return out;
    const view = getProgressionView();
    if (view.source !== 'server') break;
    const next = view.claimable.find((d) => !tried.has(d.key) && !(d.kind === 'bank' && d.step === 4));
    if (!next) break;
    tried.add(next.key);
    const res = await claimProgressionReward(next.key);
    if (!res.ok) break;
    if (res.paid) {
      out.coinBalance = res.paid.coinBalance;
      out.bankBalance = res.paid.bankBalance;
      if (!res.already) {
        out.coins += res.paid.coins;
        out.bank += res.paid.bank;
      }
    }
  }
  if (getActiveXpOwner() === owner) markLevelCelebrated(getProgressionView().level);
  return out;
}

function coinBalanceFrom(state: unknown): number {
  if (!state || typeof state !== 'object') return getXpProfile().coins;
  const raw = (state as Record<string, unknown>).coin_balance;
  return raw == null ? getXpProfile().coins : num(raw);
}

let equipInFlight = false;

/**
 * Keep the saved mark on the Bank avatar for the increment this peak has reached.
 * Exclusive Rivals or legacy $750M marks stay equipped when the player owns them and chose them.
 */
export function ensureWornAvatar(): void {
  if (equipInFlight || typeof window === 'undefined') return;
  const owner = getActiveXpOwner();
  const state = readOwner(owner);
  const guest = isGuestOwner(owner);
  if (!guest && !state.server) return;
  const peak = guest ? getBankBalance() : state.server!.bankPeak;
  const unlocked = guest
    ? sanitizeIcons([...state.unlocked, ...bankAvatarsForPeak(peak, guestBankOwnedHint(state.unlocked))])
    : state.server!.unlockedIcons;
  const stored = guest ? state.icon : state.server!.icon;
  if (stored === 'red-diamond' && unlocked.includes('red-diamond')) return;
  if (stored === 'bank750' && unlocked.includes('bank750')) return;
  const highest = highestBankAvatar(peak, unlocked);
  if (!highest || !unlocked.includes(highest) || stored === highest) return;
  equipInFlight = true;
  void setProfileIcon(highest).finally(() => {
    equipInFlight = false;
  });
}

/** Equip an unlocked icon. Signed-in players save it on the server. */
export async function setProfileIcon(icon: ProfileIconId): Promise<boolean> {
  const owner = getActiveXpOwner();
  const view = getProgressionView();
  if (!view.unlockedIcons.includes(icon)) return false;
  const state = readOwner(owner);
  const prev = view.icon;
  const optimistic: OwnerState = {
    ...state,
    icon,
    server: state.server ? { ...state.server, icon } : null,
  };
  writeOwner(optimistic, owner);
  if (isGuestOwner(owner)) return true;
  try {
    const { error } = await getSupabaseBrowserClient().rpc('set_my_profile_icon', { p_icon: icon });
    if (!error) return true;
  } catch {
    /* fall through */
  }
  const back = readOwner(owner);
  writeOwner({ ...back, icon: prev, server: back.server ? { ...back.server, icon: prev } : null }, owner);
  return false;
}

/** Fraction (0–1) of the current $1B cycle reached by this peak. */
export function bankCycleFill(peak: number): number {
  const into = Math.max(0, peak) % (BANK_MILESTONE_STEP * 4);
  return into / (BANK_MILESTONE_STEP * 4);
}
