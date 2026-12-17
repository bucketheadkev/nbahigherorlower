'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collectTycoonEarnings,
  fetchTycoonState,
  purchaseTycoon,
  setTycoonIdentity,
  upgradeTycoon,
  type TycoonFailure,
  type TycoonSnapshot,
} from '@/lib/account/tycoonCloud';
import { BANK_CHANGED_EVENT } from '@/lib/tradeup/bank';
import { applyAuthoritativeServerBankBalance } from '@/hooks/useBankBalance';
import { tycoonArenaImageForLevel } from '@/lib/tradeup/tycoon/assets';
import { isFranchiseTycoonUiEnabled } from '@/lib/tradeup/tycoon/featureFlag';
import { estimateLiveTycoonEarnings, type LiveEarningsView } from '@/lib/tradeup/tycoon/liveEarnings';

export type TycoonBusyAction = 'refresh' | 'purchase' | 'upgrade' | 'collect' | 'identity' | null;

/** Server-confirmed snapshot on success, null on failure (or when another action holds the lock). */
export type TycoonMutationResult = Promise<TycoonSnapshot | null>;

export interface TycoonFranchiseModel {
  enabled: boolean;
  loading: boolean;
  busy: TycoonBusyAction;
  error: { code: TycoonFailure | 'unknown'; message: string } | null;
  state: TycoonSnapshot | null;
  live: LiveEarningsView;
  arenaImage: string;
  refresh: () => Promise<void>;
  purchase: (input?: {
    displayName?: string;
    primaryColor?: string;
    secondaryColor?: string;
  }) => TycoonMutationResult;
  upgrade: (category: string, toLevel: number) => TycoonMutationResult;
  collect: () => TycoonMutationResult;
  setIdentity: (input: {
    displayName: string;
    primaryColor?: string | null;
    secondaryColor?: string | null;
  }) => TycoonMutationResult;
  clearError: () => void;
}

function notifyBankChanged() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
}

export function useTycoonFranchise(opts?: { active?: boolean; skip?: boolean }): TycoonFranchiseModel {
  const enabled = isFranchiseTycoonUiEnabled() && !opts?.skip;
  const active = opts?.active ?? true;
  const [loading, setLoading] = useState(enabled);
  const [busy, setBusy] = useState<TycoonBusyAction>(null);
  const [error, setError] = useState<TycoonFranchiseModel['error']>(null);
  const [state, setState] = useState<TycoonSnapshot | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const busyLock = useRef(false);
  const mounted = useRef(true);
  const wasActive = useRef(active);

  const applyState = useCallback((next: TycoonSnapshot) => {
    if (!mounted.current) return;
    setState(next);
    setError(null);
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    if (busyLock.current) return;
    busyLock.current = true;
    setBusy('refresh');
    try {
      const res = await fetchTycoonState();
      if (!mounted.current) return;
      if (res.ok === false) {
        setError({ code: res.code, message: res.message });
      } else {
        applyState(res.state);
      }
    } finally {
      if (mounted.current) {
        setLoading(false);
        setBusy(null);
      }
      busyLock.current = false;
    }
  }, [applyState, enabled]);

  useEffect(() => {
    mounted.current = true;
    if (!enabled) {
      setLoading(false);
      return () => {
        mounted.current = false;
      };
    }
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [enabled, refresh]);

  // Returning to the tab reconciles Bank / Classic changes made elsewhere.
  useEffect(() => {
    if (active && !wasActive.current) void refresh();
    wasActive.current = active;
  }, [active, refresh]);

  // Live counter — local only, no DB polling.
  useEffect(() => {
    if (!enabled || !active) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, enabled]);

  // Background / resume reconciliation.
  useEffect(() => {
    if (!enabled || !active) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const onFocus = () => void refresh();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
    };
  }, [active, enabled, refresh]);

  const runMutate = useCallback(
    async (
      action: Exclude<TycoonBusyAction, 'refresh' | null>,
      fn: () => Promise<{ ok: true; state: TycoonSnapshot } | { ok: false; code: TycoonFailure; message: string }>,
      opts?: { bank?: boolean },
    ): Promise<TycoonSnapshot | null> => {
      if (!enabled || busyLock.current) return null;
      busyLock.current = true;
      setBusy(action);
      setError(null);
      try {
        const res = await fn();
        if (!mounted.current) return null;
        if (res.ok === false) {
          setError({ code: res.code, message: res.message });
          return null;
        }
        applyState(res.state);
        setNowMs(Date.now());
        if (opts?.bank) {
          // Seed Home/Franchise from the same ledger total the RPC just returned.
          applyAuthoritativeServerBankBalance(res.state.bank.balance);
          notifyBankChanged();
        }
        return res.state;
      } finally {
        if (mounted.current) setBusy(null);
        busyLock.current = false;
      }
    },
    [applyState, enabled],
  );

  const purchase = useCallback(
    (input?: { displayName?: string; primaryColor?: string; secondaryColor?: string }) =>
      runMutate('purchase', () => purchaseTycoon(input), { bank: true }),
    [runMutate],
  );

  const upgrade = useCallback(
    (category: string, toLevel: number) =>
      runMutate('upgrade', () => upgradeTycoon(category, toLevel), { bank: true }),
    [runMutate],
  );

  const collect = useCallback(
    () => runMutate('collect', () => collectTycoonEarnings(), { bank: true }),
    [runMutate],
  );

  const setIdentity = useCallback(
    (input: {
      displayName: string;
      primaryColor?: string | null;
      secondaryColor?: string | null;
    }) => runMutate('identity', () => setTycoonIdentity(input)),
    [runMutate],
  );

  const clearError = useCallback(() => setError(null), []);

  const live = estimateLiveTycoonEarnings(state, nowMs);
  const arenaImage = tycoonArenaImageForLevel(state?.owned?.level ?? null);

  return {
    enabled,
    loading,
    busy,
    error,
    state,
    live,
    arenaImage,
    refresh,
    purchase,
    upgrade,
    collect,
    setIdentity,
    clearError,
  };
}
