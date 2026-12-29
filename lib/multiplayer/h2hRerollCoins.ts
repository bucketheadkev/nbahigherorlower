/**
 * Durable, idempotent charges for paid 1v1 Team and Era rerolls.
 * The queue survives leaving a match and refreshing the app.
 */
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isAnonymousUser } from '@/lib/account/userKind';
import {
  beginCoinSpend,
  cancelCoinSpend,
  getActiveXpOwner,
  getCoinBalanceVersion,
  restoreCoinSpend,
  settleCoinSpend,
  type CoinSpend,
} from '@/lib/tradeup/xp/storage';

export const H2H_PENDING_REROLLS_KEY = 'oneb_h2h_pending_rerolls_v1';

type Kind = 'team' | 'era';

interface PendingReroll {
  id: string;
  match: string;
  kind: Kind;
  owner: string;
  userId: string | null;
  amount: number;
}

export interface H2HRerollResult {
  status: 'charged' | 'rejected';
  error?: string;
  paidRerolls?: number;
}

interface Tracked {
  entry: PendingReroll;
  spend: CoinSpend;
  promise: Promise<H2HRerollResult>;
  resolve: (result: H2HRerollResult) => void;
}

const tracked = new Map<string, Tracked>();
const legacyMatches = new Map<string, Promise<string | null>>();
let listening = false;
let running: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 2000;
let knownUserId: string | null = null;

function uuid(): string {
  const c = typeof crypto !== 'undefined' ? crypto : null;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = c && typeof c.getRandomValues === 'function'
      ? c.getRandomValues(new Uint8Array(1))[0]!
      : Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function readStored(): PendingReroll[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(H2H_PENDING_REROLLS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (r): r is PendingReroll =>
        Boolean(r) &&
        typeof r.id === 'string' &&
        typeof r.match === 'string' &&
        (r.kind === 'team' || r.kind === 'era') &&
        typeof r.owner === 'string' &&
        typeof r.amount === 'number',
    );
  } catch {
    return [];
  }
}

function writeStored(rows: PendingReroll[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (rows.length) window.localStorage.setItem(H2H_PENDING_REROLLS_KEY, JSON.stringify(rows));
    else window.localStorage.removeItem(H2H_PENDING_REROLLS_KEY);
  } catch {
    /* The in-memory queue still retries. */
  }
}

function saveEntry(entry: PendingReroll): void {
  const rows = readStored().filter((r) => r.id !== entry.id);
  rows.push(entry);
  writeStored(rows);
}

function removeEntry(id: string): void {
  writeStored(readStored().filter((r) => r.id !== id));
}

function storedSessionUser(): string | null {
  if (typeof window === 'undefined') return knownUserId;
  try {
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (base) {
      const ref = new URL(base).hostname.split('.')[0];
      const raw = window.localStorage.getItem(`sb-${ref}-auth-token`);
      if (raw) {
        const session = JSON.parse(raw) as { user?: { id?: string } };
        if (session?.user?.id) return session.user.id;
      }
    }
  } catch {
    /* Fall back to the session seen by this module. */
  }
  return knownUserId;
}

function track(entry: PendingReroll, spend: CoinSpend): Tracked {
  let resolve!: (result: H2HRerollResult) => void;
  const promise = new Promise<H2HRerollResult>((r) => {
    resolve = r;
  });
  const item = { entry, spend, promise, resolve };
  tracked.set(entry.id, item);
  return item;
}

function ownerMatches(entry: PendingReroll): boolean {
  return entry.owner === getActiveXpOwner();
}

export function restorePendingH2HRerolls(): void {
  if (typeof window === 'undefined') return;
  for (const entry of readStored()) {
    if (!tracked.has(entry.id)) {
      track(entry, restoreCoinSpend(entry.owner, entry.amount));
    }
  }
  listen();
}

function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const retry = () => {
    restorePendingH2HRerolls();
    if (tracked.size) void flushPendingH2HRerolls();
  };
  window.addEventListener('online', retry);
  window.addEventListener('focus', retry);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') retry();
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== H2H_PENDING_REROLLS_KEY) return;
    const stored = new Set(readStored().map((r) => r.id));
    let changed = false;
    for (const [id, item] of tracked) {
      if (!stored.has(id)) {
        // Another tab finished this purchase. Read the authoritative balance.
        tracked.delete(id);
        settleCoinSpend(item.spend);
        changed = true;
      }
    }
    restorePendingH2HRerolls();
    if (changed) void syncAfterChange();
  });
}

async function syncAfterChange(absolute = false): Promise<void> {
  try {
    const { syncCloudCoinsIntoLocal } = await import('@/lib/tradeup/xp/cloudCoins');
    await syncCloudCoinsIntoLocal(absolute ? { absolute: true } : undefined);
  } catch {
    /* Next sync reads the server again. */
  }
}

function scheduleRetry(): void {
  if (retryTimer || typeof window === 'undefined') return;
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, 30000);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (tracked.size) void flushPendingH2HRerolls();
  }, delay);
}

function withTimeout<T>(promise: PromiseLike<T>, ms = 10000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function prepareLegacyH2HRerollMatch(roomId: string): Promise<string | null> {
  const existing = legacyMatches.get(roomId);
  if (existing) return existing;
  const request = (async () => {
    try {
      const { data, error } = await withTimeout(
        getSupabaseBrowserClient().rpc('h2h_legacy_reroll_match', { p_room_id: roomId }),
      );
      if (error || typeof data !== 'string') return null;
      return data;
    } catch {
      return null;
    }
  })();
  legacyMatches.set(roomId, request);
  void request.then((value) => {
    if (!value && legacyMatches.get(roomId) === request) legacyMatches.delete(roomId);
  });
  return request;
}

const resolvedLegacy = new Map<string, string>();

export function forgetLegacyH2HRerollMatch(roomId: string): void {
  legacyMatches.delete(roomId);
  resolvedLegacy.delete(roomId);
}

export function legacyH2HRerollKey(roomId: string): string {
  return resolvedLegacy.get(roomId) ?? `legacy-pending:${roomId}`;
}

export function startLegacyH2HRerollMatch(roomId: string): void {
  void prepareLegacyH2HRerollMatch(roomId).then((value) => {
    if (value) resolvedLegacy.set(roomId, value);
  });
}

/** Returns null when the device balance is too low. Otherwise the coins are already deducted. */
export function purchaseH2HReroll(
  match: string,
  kind: Kind,
  amount: number,
): { promise: Promise<H2HRerollResult> } | null {
  restorePendingH2HRerolls();
  const id = uuid();
  const spend = beginCoinSpend(amount, `reroll:${kind}`);
  if (!spend) return null;
  const owner = spend.owner;
  const entry: PendingReroll = {
    id,
    match,
    kind,
    owner,
    userId: owner !== 'guest' ? owner : storedSessionUser(),
    amount,
  };
  saveEntry(entry);
  const item = track(entry, spend);
  void flushPendingH2HRerolls();
  return { promise: item.promise };
}

async function processQueue(): Promise<void> {
  restorePendingH2HRerolls();
  const skipped = new Set<string>();
  while (true) {
    const item = [...tracked.values()].find((t) => !skipped.has(t.entry.id));
    if (!item) return;
    const { entry } = item;

    try {
      const supabase = getSupabaseBrowserClient();
      const { data: sessionData, error: sessionError } = await withTimeout(supabase.auth.getSession());
      if (sessionError) throw sessionError;
      const user = sessionData.session?.user ?? null;
      if (!user) {
        scheduleRetry();
        return;
      }
      knownUserId = user.id;

      if (!entry.userId && ownerMatches(entry)) {
        entry.userId = user.id;
        saveEntry(entry);
      }
      if (entry.userId !== user.id || !ownerMatches(entry)) {
        skipped.add(entry.id);
        continue;
      }

      if (entry.match.startsWith('legacy-pending:')) {
        const roomId = entry.match.slice('legacy-pending:'.length);
        const resolved = await prepareLegacyH2HRerollMatch(roomId);
        if (!resolved) throw new Error('legacy match unavailable');
        entry.match = resolved;
        saveEntry(entry);
      }

      let result: H2HRerollResult | null = null;
      for (let attempt = 0; attempt < 2 && !result; attempt++) {
        try {
          const version = getCoinBalanceVersion();
          const { data, error } = await withTimeout(
            supabase.rpc('h2h_buy_reroll', {
              p_match: entry.match,
              p_kind: entry.kind,
              p_request_id: entry.id,
              p_user_id: entry.userId,
            }),
          );
          if (error) throw error;
          const row = data as {
            ok?: boolean;
            error?: string | null;
            balance?: number | string;
            paid_rerolls?: number;
          } | null;
          if (!row || typeof row.ok !== 'boolean') throw new Error('invalid reroll response');
          if (!row.ok && row.error === 'ACCOUNT_MISMATCH') {
            skipped.add(entry.id);
            break;
          }

          const balance =
            row.balance !== null && row.balance !== undefined && row.balance !== ''
              ? Number(row.balance)
              : NaN;
          const validBalance = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : undefined;
          const overlapped = version !== getCoinBalanceVersion();
          const guest = isAnonymousUser(user);

          removeEntry(entry.id);
          tracked.delete(entry.id);

          if (row.ok) {
            if (validBalance !== undefined && !overlapped) settleCoinSpend(item.spend, validBalance);
            else settleCoinSpend(item.spend);
            result = { status: 'charged', paidRerolls: row.paid_rerolls };
          } else {
            cancelCoinSpend(item.spend);
            if (validBalance !== undefined && !overlapped && ownerMatches(entry)) {
              settleCoinSpend(null, validBalance);
            }
            result = {
              status: 'rejected',
              error: row.error ?? 'REJECTED',
              paidRerolls: row.paid_rerolls,
            };
          }
          if (overlapped || validBalance === undefined) {
            void syncAfterChange(!guest ? false : true);
          }
          item.resolve(result);
        } catch {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 400));
            // The account may have changed during the wait.
            const { data: again } = await withTimeout(supabase.auth.getSession());
            if (again.session?.user?.id !== entry.userId) {
              skipped.add(entry.id);
              break;
            }
          }
        }
      }

      if (result) {
        retryDelay = 2000;
        continue;
      }
      if (skipped.has(entry.id)) continue;
      scheduleRetry();
      return;
    } catch {
      scheduleRetry();
      return;
    }
  }
}

export function flushPendingH2HRerolls(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  restorePendingH2HRerolls();
  if (running) return running;
  if (!tracked.size) return Promise.resolve();
  const started = new Set(tracked.keys());
  running = processQueue().finally(() => {
    running = null;
    // Send purchases added just as the previous loop ended.
    if ([...tracked.keys()].some((id) => !started.has(id))) {
      void flushPendingH2HRerolls();
    }
  });
  return running;
}

/** Give outstanding reroll charges a short chance to finish before closing a match. */
export async function waitForH2HRerollCharges(ms = 3000): Promise<void> {
  if (typeof window === 'undefined') return;
  restorePendingH2HRerolls();
  if (!tracked.size) return;
  try {
    await withTimeout(flushPendingH2HRerolls(), ms);
  } catch {
    /* The saved queue retries when the connection returns. */
  }
}

export function newLocalAIRerollKey(): string {
  return `ai:${uuid()}`;
}

export function isH2HServerRerollMatch(key: string | null | undefined): key is string {
  if (!key) return false;
  return (
    key.startsWith('quick:') ||
    key.startsWith('legacy-pending:') ||
    key.startsWith('legacy:') ||
    /^[0-9a-f-]{36}:\d+$/i.test(key)
  );
}

export async function syncH2HRerollCoins(): Promise<void> {
  await waitForH2HRerollCharges();
  try {
    const { data } = await getSupabaseBrowserClient().auth.getSession();
    const user = data.session?.user;
    if (!user) return;
    await syncAfterChange(isAnonymousUser(user));
  } catch {
    /* Next sync reads the server again. */
  }
}

// Recover saved charges as soon as the app loads this module.
if (typeof window !== 'undefined') {
  setTimeout(() => {
    try {
      if (window.localStorage.getItem(H2H_PENDING_REROLLS_KEY)) {
        void flushPendingH2HRerolls();
      }
    } catch {
      /* Storage may be unavailable. */
    }
  }, 0);
}
