/** One shared copy of the account's membership, so Home, Shop, My Runs and the dashboard agree. */

import { useEffect, useSyncExternalStore } from 'react';
import { watchPurchases } from '@/lib/purchases';
import { fetchProState, type ProState } from './api';

export interface ProSnapshot {
  accountId: string | null;
  state: ProState | null;
  /** Why there is no state yet, once a read has failed. */
  error: string | null;
}

const EMPTY: ProSnapshot = { accountId: null, state: null, error: null };
let snap: ProSnapshot = EMPTY;
let offset = 0;
let reading: Promise<ProState | null> | null = null;
let expiry: number | null = null;
let watched: string | null = null;
const listeners = new Set<() => void>();

function set(next: ProSnapshot): void {
  snap = next;
  for (const fn of listeners) fn();
}

/** The server's clock, so countdowns are right on a device whose clock is not. */
export function serverNow(): number {
  return Date.now() + offset;
}

export function noteServerTime(iso: string): void {
  const at = Date.parse(iso);
  if (Number.isFinite(at)) offset = at - Date.now();
}

export function applyProState(accountId: string, state: ProState): void {
  if (snap.accountId !== accountId) return;
  noteServerTime(state.server_now);
  set({ accountId, state, error: null });
  if (expiry != null) window.clearTimeout(expiry);
  expiry = null;
  // Read again when the paid period or the daily reward turns over while the app is open.
  const next = [state.active ? state.until : null, state.daily.resets_at]
    .map((iso) => (iso ? Date.parse(iso) - serverNow() : Infinity))
    .filter((ms) => ms > 0)
    .reduce((a, b) => Math.min(a, b), Infinity);
  if (next < 2_000_000_000) expiry = window.setTimeout(() => void refreshPro(accountId), next + 1500);
}

export function refreshPro(accountId: string): Promise<ProState | null> {
  if (snap.accountId !== accountId) {
    reading = null;
    set({ accountId, state: null, error: null });
  }
  if (reading) return reading;
  const run = fetchProState().then((res) => {
    if (reading === run) reading = null;
    if (snap.accountId !== accountId) return null;
    if (res.ok) {
      applyProState(accountId, res.data);
      return res.data;
    }
    set({ ...snap, error: res.error });
    return null;
  });
  reading = run;
  return run;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const read = () => snap;
const readServer = () => EMPTY;

/** Membership of the signed-in account. Pass null for guests. */
export function usePro(accountId: string | null): ProSnapshot {
  const current = useSyncExternalStore(subscribe, read, readServer);
  useEffect(() => {
    if (!accountId) return;
    if (snap.accountId !== accountId || !snap.state) void refreshPro(accountId);
    if (watched !== accountId) {
      watched = accountId;
      watchPurchases(() => void refreshPro(accountId));
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshPro(accountId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [accountId]);
  return accountId && current.accountId === accountId ? current : EMPTY;
}
