/**
 * Guest Coach's Clipboard — local Pacific-day engagement (login + challenges).
 * Permanent accounts use server RPCs; guests keep progress in owner-scoped storage.
 */

import { applyXpAward, getActiveXpOwner, grantXpCoins, XP_CHANGED_EVENT } from '@/lib/tradeup/xp/storage';
import { DAILY_CHALLENGE_REWARDS, DAILY_LOGIN_COINS, DAILY_LOGIN_XP, DAILY_QUESTION_COINS } from './config';
import type { DailyChallengeKind, DailyEngagementState } from './api';

const KEY_BASE = 'oneb:daily_engagement:v1';

const CHALLENGE_REWARDS: Record<DailyChallengeKind, { goal: number; coins: number; xp: number }> = {
  classic: { ...DAILY_CHALLENGE_REWARDS.classic },
  trivia_clear: { ...DAILY_CHALLENGE_REWARDS.trivia_clear },
  trivia_correct: { ...DAILY_CHALLENGE_REWARDS.trivia_correct },
};

interface GuestDailyRow {
  day: string;
  streak_day: number;
  last_login_claim_date: string | null;
  login_total: number;
  claimed: Partial<Record<DailyChallengeKind, string>>;
  classic_progress: number;
  trivia_clear_progress: number;
  trivia_correct_progress: number;
}

function storageKey(): string {
  return `${KEY_BASE}:${getActiveXpOwner()}`;
}

/** Pacific calendar date YYYY-MM-DD (matches server _daily_utc_today). */
export function pacificToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d) + delta * 86_400_000;
  return new Date(utc).toISOString().slice(0, 10);
}

/** Next Pacific midnight as ISO (for "Resets in …"). */
function nextPacificResetIso(now = new Date()): string {
  const today = pacificToday(now);
  let lo = now.getTime();
  let hi = lo + 50 * 3_600_000;
  while (hi - lo > 30_000) {
    const mid = Math.floor((lo + hi) / 2);
    if (pacificToday(new Date(mid)) === today) lo = mid;
    else hi = mid;
  }
  return new Date(hi).toISOString();
}

function emptyRow(day: string): GuestDailyRow {
  return {
    day,
    streak_day: 0,
    last_login_claim_date: null,
    login_total: 0,
    claimed: {},
    classic_progress: 0,
    trivia_clear_progress: 0,
    trivia_correct_progress: 0,
  };
}

function readRaw(): GuestDailyRow | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuestDailyRow>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      day: typeof parsed.day === 'string' ? parsed.day : pacificToday(),
      streak_day: Math.max(0, Math.floor(Number(parsed.streak_day) || 0)),
      last_login_claim_date:
        typeof parsed.last_login_claim_date === 'string' ? parsed.last_login_claim_date : null,
      login_total: Math.max(0, Math.floor(Number(parsed.login_total) || 0)),
      claimed: parsed.claimed && typeof parsed.claimed === 'object' ? { ...parsed.claimed } : {},
      classic_progress: Math.max(0, Math.floor(Number(parsed.classic_progress) || 0)),
      trivia_clear_progress: Math.max(0, Math.floor(Number(parsed.trivia_clear_progress) || 0)),
      trivia_correct_progress: Math.max(0, Math.floor(Number(parsed.trivia_correct_progress) || 0)),
    };
  } catch {
    return null;
  }
}

function write(row: GuestDailyRow): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify(row));
  } catch {
    /* private mode */
  }
}

function ensureToday(): GuestDailyRow {
  const today = pacificToday();
  const cur = readRaw();
  if (!cur) {
    const fresh = emptyRow(today);
    write(fresh);
    return fresh;
  }
  if (cur.day === today) return cur;
  // New Pacific day — keep streak metadata, reset daily progress counters.
  const next: GuestDailyRow = {
    ...cur,
    day: today,
    classic_progress: 0,
    trivia_clear_progress: 0,
    trivia_correct_progress: 0,
    claimed: {},
  };
  write(next);
  return next;
}

function toState(row: GuestDailyRow): DailyEngagementState {
  const today = pacificToday();
  const loginReady = row.last_login_claim_date !== today;
  const streak =
    row.last_login_claim_date == null
      ? 0
      : row.last_login_claim_date >= addDays(today, -1)
        ? row.streak_day
        : 0;
  const nextDay = !loginReady
    ? Math.max(1, row.streak_day)
    : row.last_login_claim_date === addDays(today, -1)
      ? (row.streak_day % 7) + 1
      : 1;

  const challenges = (['classic', 'trivia_clear', 'trivia_correct'] as const).map((kind) => {
    const cfg = CHALLENGE_REWARDS[kind];
    const progress =
      kind === 'classic'
        ? row.classic_progress
        : kind === 'trivia_clear'
          ? row.trivia_clear_progress
          : row.trivia_correct_progress;
    return {
      kind,
      goal: cfg.goal,
      progress: Math.min(cfg.goal, progress),
      claimed: row.claimed[kind] === today,
      coins: cfg.coins,
      xp: cfg.xp,
    };
  });

  return {
    utc_today: today,
    server_now: new Date().toISOString(),
    resets_at: nextPacificResetIso(),
    streak_day: streak,
    login: {
      claimable: loginReady,
      next_day: nextDay,
      coins: DAILY_LOGIN_COINS[nextDay - 1] ?? 25,
      xp: DAILY_LOGIN_XP[nextDay - 1] ?? 10,
      rewards_coins: [...DAILY_LOGIN_COINS],
      rewards_xp: [...DAILY_LOGIN_XP],
      login_total: row.login_total,
    },
    challenges,
    daily_trivia: {
      status: 'unissued',
      coins: DAILY_QUESTION_COINS,
      xp: 30,
      seconds: 30,
    },
  };
}

function bumpXpCoins(ref: string, xp: number, coins: number): void {
  const applied = applyXpAward({ runRef: ref, xp, coins });
  if (!applied && coins > 0) {
    // XP ref already used — still grant coins once for the guest local claim.
    grantXpCoins(coins, ref);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(XP_CHANGED_EVENT));
  }
}

export function guestDailyState(): DailyEngagementState {
  return toState(ensureToday());
}

export function guestClaimLogin():
  | { ok: true; coins: number; xp: number; day: number; state: DailyEngagementState }
  | { ok: false; error: string; state: DailyEngagementState } {
  const row = ensureToday();
  const today = pacificToday();
  const stateBefore = toState(row);
  if (row.last_login_claim_date === today) {
    return { ok: false, error: 'already_claimed', state: stateBefore };
  }
  const day =
    row.last_login_claim_date === addDays(today, -1) ? (row.streak_day % 7) + 1 : 1;
  const coins = DAILY_LOGIN_COINS[day - 1] ?? 25;
  const xp = DAILY_LOGIN_XP[day - 1] ?? 10;
  const ref = `guest_daily_login:${today}`;
  bumpXpCoins(ref, xp, coins);
  row.streak_day = day;
  row.last_login_claim_date = today;
  row.login_total += 1;
  write(row);
  return { ok: true, coins, xp, day, state: toState(row) };
}

/**
 * Challenge rewards pay out only after all three plays are cleared.
 * `kind` is kept for API compatibility; the claim is always a full-set payout.
 */
export function guestClaimChallenge(
  _kind: DailyChallengeKind,
):
  | { ok: true; coins: number; xp: number; state: DailyEngagementState }
  | { ok: false; error: string; state: DailyEngagementState } {
  const row = ensureToday();
  const today = pacificToday();
  const stateBefore = toState(row);
  const kinds = ['classic', 'trivia_clear', 'trivia_correct'] as const;

  for (const kind of kinds) {
    const cfg = CHALLENGE_REWARDS[kind];
    const progress =
      kind === 'classic'
        ? row.classic_progress
        : kind === 'trivia_clear'
          ? row.trivia_clear_progress
          : row.trivia_correct_progress;
    if (progress < cfg.goal) {
      return { ok: false, error: 'incomplete', state: stateBefore };
    }
  }

  let coins = 0;
  let xp = 0;
  for (const kind of kinds) {
    if (row.claimed[kind] === today) continue;
    const cfg = CHALLENGE_REWARDS[kind];
    coins += cfg.coins;
    xp += cfg.xp;
    row.claimed[kind] = today;
  }
  if (coins <= 0 && xp <= 0) {
    return { ok: false, error: 'already_claimed', state: stateBefore };
  }

  // One ledger ref for the full set — never award a single play on its own.
  bumpXpCoins(`guest_daily_challenge:bundle:${today}`, xp, coins);
  write(row);
  return { ok: true, coins, xp, state: toState(row) };
}

export function guestNoteClassicComplete(): DailyEngagementState {
  const row = ensureToday();
  row.classic_progress = Math.min(
    CHALLENGE_REWARDS.classic.goal,
    row.classic_progress + 1,
  );
  write(row);
  return toState(row);
}

export function guestNoteTriviaProgress(opts: {
  clears?: number;
  correct?: number;
}): DailyEngagementState {
  const row = ensureToday();
  if (opts.clears && opts.clears > 0) {
    row.trivia_clear_progress = Math.min(
      CHALLENGE_REWARDS.trivia_clear.goal,
      row.trivia_clear_progress + Math.floor(opts.clears),
    );
  }
  if (opts.correct && opts.correct > 0) {
    row.trivia_correct_progress = Math.min(
      CHALLENGE_REWARDS.trivia_correct.goal,
      row.trivia_correct_progress + Math.floor(opts.correct),
    );
  }
  write(row);
  return toState(row);
}
