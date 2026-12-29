'use client';

/**
 * Classic post-win bonus shot — oscillating meter, overlap scoring.
 * Permanent accounts: server begin/arm/resolve + 100-coin miss retries.
 * Guests: local overlap + device ledger (+ local coin retries).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { appendLocalLedger, BANK_CHANGED_EVENT, getLocalLedgerRefs } from '@/lib/tradeup/bank';
import {
  CLASSIC_BONUS_RETRY_COINS_DEFAULT,
  classicBonusChargeMs,
  classicBonusPrize,
  HALFCOURT_DEFAULT_DIFFICULTY,
  type ClassicBonusDifficulty,
} from './config';
import {
  armClassicBonusShot,
  beginClassicBonusShot,
  fetchClassicBonusShotState,
  resolveClassicBonusShot,
  retryClassicBonusShot,
  skipClassicBonusShot,
  type ClassicBonusShotState,
} from './bonusApi';
import { halfCourtMarkerOverlapsZone, halfCourtPower, halfCourtTargetCenter } from './meter';
import { spendXpCoins } from '@/lib/tradeup/xp/storage';
import {
  finishServerCoinSpend,
  isTransportCoinError,
  reserveServerCoinSpend,
} from '@/lib/tradeup/xp/serverSpend';
import type { HalfCourtResolveResult, HalfCourtSession, HalfCourtState } from './api';
import type {
  HalfCourtMeterSnapshot,
  HalfCourtPhase,
  HalfCourtReleaseInfo,
  HalfCourtUiModel,
  UseHalfCourtShotOptions,
} from './useHalfCourtShot';

const HOLD_KEY = 'oneb_classic_bonus_hold_v1';
const GUEST_RETRY_KEY = 'oneb_classic_bonus_guest_retry_v1';

function guestSession(difficulty: ClassicBonusDifficulty): HalfCourtSession {
  const now = new Date();
  return {
    id: `bonus-${now.getTime()}-${Math.floor(Math.random() * 1e6)}`,
    attemptKind: 'free',
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 180_000).toISOString(),
    armedAt: null,
    armed: false,
    chargeMs: classicBonusChargeMs(difficulty),
    periodMs: HALFCOURT_DEFAULT_DIFFICULTY.periodMs,
    targetHalfWidth: HALFCOURT_DEFAULT_DIFFICULTY.targetHalfWidth,
    phaseRad: Math.random() * Math.PI * 2,
    prizeAmount: classicBonusPrize(difficulty),
    seed: Math.floor(Math.random() * 1e9),
  };
}

function stubState(session: HalfCourtSession | null): HalfCourtState {
  const resets = new Date(Date.now() + 3600_000);
  return {
    ok: true,
    pacificDay: new Date().toISOString().slice(0, 10),
    serverNow: new Date().toISOString(),
    resetsAt: resets.toISOString(),
    participationStreak: 0,
    displayStreak: 1,
    nextPrize: session?.prizeAmount ?? classicBonusPrize('easy'),
    prizeLadder: [],
    freeAttemptRemaining: true,
    secondChanceRemaining: 0,
    secondChanceCoins: 0,
    adSecondChanceAvailable: false,
    madeToday: false,
    lastResult: null,
    lastPrizeAwarded: 0,
    difficulty: {
      chargeMs: session?.chargeMs ?? classicBonusChargeMs('easy'),
      periodMs: HALFCOURT_DEFAULT_DIFFICULTY.periodMs,
      targetHalfWidth: HALFCOURT_DEFAULT_DIFFICULTY.targetHalfWidth,
      sessionTtlSec: 180,
      armEarlySlackMs: 200,
      armLateSlackMs: 600,
      minHoldMs: 40,
    },
    openSession: session,
  };
}

function persistHold(shotId: string, holdMs: number, trackW: number) {
  try {
    sessionStorage.setItem(HOLD_KEY, JSON.stringify({ shotId, holdMs, trackW }));
  } catch {
    /* private mode */
  }
}

function readHold(shotId: string): { holdMs: number; trackW: number } | null {
  try {
    const raw = sessionStorage.getItem(HOLD_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { shotId?: string; holdMs?: number; trackW?: number };
    if (o.shotId !== shotId || !(typeof o.holdMs === 'number')) return null;
    return { holdMs: o.holdMs, trackW: typeof o.trackW === 'number' ? o.trackW : 320 };
  } catch {
    return null;
  }
}

function clearHold() {
  try {
    sessionStorage.removeItem(HOLD_KEY);
  } catch {
    /* ignore */
  }
}

const DEFINITIVE = new Set([
  'session_expired',
  'session_closed',
  'session_not_found',
  'bad_args',
  'auth_required',
  'run_not_eligible',
  'run_session_required',
]);

export function useHalfCourtBonus(opts: {
  enabled: boolean;
  runRef: string;
  getTrackWidth: () => number;
  liveMeter?: boolean;
  onRelease?: UseHalfCourtShotOptions['onRelease'];
}): HalfCourtUiModel & {
  refresh: () => Promise<void>;
  beginFree: () => Promise<boolean>;
  beginCoinSecondChance: () => Promise<boolean>;
  beginAdSecondChance: () => Promise<boolean>;
  pressShoot: () => void;
  releaseShoot: () => Promise<void>;
  cancelCharge: () => void;
  clearResult: () => void;
  getMeterSnapshot: () => HalfCourtMeterSnapshot | null;
  setDifficulty: (d: ClassicBonusDifficulty) => Promise<boolean>;
  skip: () => Promise<boolean>;
  difficulty: ClassicBonusDifficulty;
  difficultyLocked: boolean;
  rolloverAmount: number | null;
  settledBonus: number;
  settlementReady: boolean;
  practice: false;
} {
  const { state: account } = useAccountAuth();
  const authReady = account.status !== 'loading';
  const permanent = account.status === 'permanent';
  const enabled = Boolean(opts.enabled && opts.runRef);
  const publishLive = opts.liveMeter !== false;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const [phase, setPhase] = useState<HalfCourtPhase>(enabled ? 'loading' : 'disabled');
  const [session, setSession] = useState<HalfCourtSession | null>(null);
  const [confirmedResult, setConfirmedResult] = useState<HalfCourtResolveResult | null>(null);
  const [liveMeter, setLiveMeter] = useState<{
    power: number;
    targetCenter: number;
    inZone: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [difficulty, setDifficultyState] = useState<ClassicBonusDifficulty>('easy');
  const [difficultyLocked, setDifficultyLocked] = useState(false);
  const [rolloverAmount, setRolloverAmount] = useState<number | null>(null);
  const [settledBonus, setSettledBonus] = useState(0);
  const [settlementReady, setSettlementReady] = useState(false);
  const [retryCoins, setRetryCoins] = useState(CLASSIC_BONUS_RETRY_COINS_DEFAULT);
  const guestRetryRef = useRef(0);
  const retryPendingRef = useRef(false);
  const authReadyRef = useRef(authReady);
  authReadyRef.current = authReady;
  const permanentRef = useRef(permanent);
  permanentRef.current = permanent;
  const pendingDifficultyRef = useRef<ClassicBonusDifficulty | null>(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const pressPerfRef = useRef<number | null>(null);
  const releaseRef = useRef<{ holdMs: number; auto: boolean } | null>(null);
  const rafRef = useRef<number | null>(null);
  const resolvingRef = useRef(false);
  const armPromiseRef = useRef<Promise<boolean> | null>(null);
  const difficultyRef = useRef(difficulty);
  difficultyRef.current = difficulty;
  const lockedRef = useRef(false);
  const recoverRef = useRef(false);

  const stopRaf = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  useEffect(() => () => stopRaf(), []);

  const getMeterSnapshot = useCallback((): HalfCourtMeterSnapshot | null => {
    const sess = sessionRef.current;
    if (!sess) return null;
    const origin = pressPerfRef.current;
    const rel = releaseRef.current;
    const holdMs = origin == null ? 0 : rel ? rel.holdMs : Math.max(0, performance.now() - origin);
    const power = halfCourtPower(holdMs, sess.chargeMs);
    const center = halfCourtTargetCenter(0, sess.periodMs, sess.phaseRad);
    const trackW = optsRef.current.getTrackWidth();
    return {
      charging: origin != null && rel == null,
      holdMs,
      power,
      targetCenter: center,
      inZone: halfCourtMarkerOverlapsZone(power, center, sess.targetHalfWidth, trackW),
      halfWidth: sess.targetHalfWidth,
      chargeMs: sess.chargeMs,
    };
  }, []);

  const startMeterLoop = useCallback(() => {
    stopRaf();
    if (!publishLive) return;
    const loop = () => {
      const snap = getMeterSnapshot();
      if (snap) {
        setLiveMeter({ power: snap.power, targetCenter: snap.targetCenter, inZone: snap.inZone });
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [getMeterSnapshot, publishLive]);

  const applySession = (next: HalfCourtSession | null, nextPhase: HalfCourtPhase) => {
    sessionRef.current = next;
    setSession(next);
    setPhase(nextPhase);
  };

  const adoptConfirmed = (res: HalfCourtResolveResult, bonus: number) => {
    setConfirmedResult(res);
    setSettledBonus(bonus);
    setSettlementReady(true);
    setDifficultyLocked(true);
    lockedRef.current = true;
    setPhase('result');
    clearHold();
  };

  const settlePermanent = useCallback(async (shotId: string, holdMs: number, trackW: number) => {
    if (armPromiseRef.current) await armPromiseRef.current;
    let last: Awaited<ReturnType<typeof resolveClassicBonusShot>> | null = null;
    for (let i = 0; i < 6; i++) {
      last = await resolveClassicBonusShot(shotId, holdMs, trackW);
      if (last.ok) return last;
      if (last.error && DEFINITIVE.has(last.error)) return last;
      if (last.error === 'timing_mismatch' && last.disarmed) return last;
      if (last.error === 'timing_mismatch' && last.retryable) {
        await new Promise((r) => setTimeout(r, 80));
        continue;
      }
      if (last.error === 'timing_mismatch') return last;
      if (last.error === 'not_armed') {
        const armed = await armClassicBonusShot(shotId, trackW);
        if (armed.ok) continue;
      }
      await new Promise((r) => setTimeout(r, 180 * (i + 1)));
    }
    return last ?? ({ ok: false, error: 'resolve_failed' } as ClassicBonusShotState);
  }, []);

  const applyResolveSuccess = (res: Awaited<ReturnType<typeof resolveClassicBonusShot>>, holdMs: number) => {
    adoptConfirmed(
      {
        ok: true,
        make: Boolean(res.make),
        result: res.result === 'make' ? 'make' : 'miss',
        holdMs: res.holdMs ?? Math.round(holdMs),
        prizeAmount: res.prizeAmount,
        prizeAwarded: res.prizeAwarded ?? 0,
        clientHoldMs: holdMs,
        duplicate: res.duplicate,
        meter: res.meter,
      },
      res.prizeAwarded ?? 0,
    );
  };

  const refresh = useCallback(async () => {
    if (!enabled) {
      setPhase('disabled');
      return;
    }
    if (!authReady) {
      setPhase('loading');
      return;
    }
    if (!permanent) {
      const sess = sessionRef.current ?? guestSession(difficultyRef.current);
      applySession(sess, 'ready');
      setError(null);
      return;
    }
    const st = await fetchClassicBonusShotState(optsRef.current.runRef);
    if (!st.ok) {
      // A failed state read must not leave the meter empty. Begin still issues the session.
      const begun = await beginClassicBonusShot(optsRef.current.runRef, difficultyRef.current);
      if (begun.ok && begun.session) {
        if (typeof begun.rolloverAmount === 'number') setRolloverAmount(begun.rolloverAmount);
        applySession(begun.session, 'ready');
        setError(null);
        return;
      }
      setError(st.error ?? begun.error ?? 'state_failed');
      setPhase('error');
      return;
    }
    if (typeof st.rolloverAmount === 'number') setRolloverAmount(st.rolloverAmount);
    if (typeof st.retryCoins === 'number') setRetryCoins(st.retryCoins);
    if (st.skipped) {
      setSettlementReady(true);
      setSettledBonus(0);
      setPhase('result');
      return;
    }
    if (st.resolved && st.session) {
      applySession(st.session, 'result');
      adoptConfirmed(
        {
          ok: true,
          make: st.result === 'make',
          result: st.result ?? 'miss',
          holdMs: 0,
          prizeAmount: st.prizeAmount,
          prizeAwarded: st.prizeAwarded ?? 0,
          meter: {
            chargeMs: st.session.chargeMs,
            periodMs: st.session.periodMs,
            targetHalfWidth: st.session.targetHalfWidth,
            phaseRad: st.session.phaseRad,
          },
        },
        st.prizeAwarded ?? 0,
      );
      return;
    }
    if (st.session) {
      applySession(st.session, 'ready');
      if (st.difficulty) setDifficultyState(st.difficulty);
      if (st.session.armed) {
        const stored = readHold(st.session.id);
        if (stored && !recoverRef.current && !resolvingRef.current) {
          recoverRef.current = true;
          resolvingRef.current = true;
          setPhase('resolving');
          const recovered = await settlePermanent(st.session.id, stored.holdMs, stored.trackW);
          resolvingRef.current = false;
          recoverRef.current = false;
          if (recovered.ok) {
            applyResolveSuccess(recovered, stored.holdMs);
            return;
          }
        }
        setDifficultyLocked(true);
        lockedRef.current = true;
      }
      setError(null);
      return;
    }
    const begun = await beginClassicBonusShot(optsRef.current.runRef, difficultyRef.current);
    if (!begun.ok || !begun.session) {
      setError(begun.error ?? 'begin_failed');
      setPhase('error');
      return;
    }
    if (typeof begun.rolloverAmount === 'number') setRolloverAmount(begun.rolloverAmount);
    applySession(begun.session, 'ready');
    setError(null);
  }, [authReady, enabled, permanent, settlePermanent]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh, opts.runRef, authReady]);

  const setDifficulty = useCallback(
    async (d: ClassicBonusDifficulty) => {
      if (lockedRef.current || pressPerfRef.current != null || resolvingRef.current) return false;
      setDifficultyState(d);
      difficultyRef.current = d;
      if (!authReadyRef.current) {
        pendingDifficultyRef.current = d;
        return true;
      }
      if (!permanentRef.current) {
        const sess = guestSession(d);
        applySession(sess, 'ready');
        return true;
      }
      const begun = await beginClassicBonusShot(optsRef.current.runRef, d);
      if (!begun.ok || !begun.session) {
        setError(begun.error ?? 'begin_failed');
        return false;
      }
      if (typeof begun.rolloverAmount === 'number') setRolloverAmount(begun.rolloverAmount);
      applySession(begun.session, 'ready');
      return true;
    },
    [],
  );

  useEffect(() => {
    if (!enabled || !authReady) return;
    const pending = pendingDifficultyRef.current;
    if (!pending) return;
    pendingDifficultyRef.current = null;
    void setDifficulty(pending);
  }, [authReady, enabled, setDifficulty]);

  const releaseShoot = useCallback(
    async (auto = false) => {
      const sess = sessionRef.current;
      const origin = pressPerfRef.current;
      if (!sess || origin == null || releaseRef.current) return;
      stopRaf();
      const holdMs = Math.max(0, performance.now() - origin);
      const trackW = optsRef.current.getTrackWidth();
      releaseRef.current = { holdMs, auto };
      resolvingRef.current = true;
      setPhase('resolving');
      optsRef.current.onRelease?.({
        sessionId: sess.id,
        holdMs,
        auto,
        beforeArm: false,
      });
      persistHold(sess.id, holdMs, trackW);

      if (!permanent) {
        const power = halfCourtPower(holdMs, sess.chargeMs);
        const center = halfCourtTargetCenter(0, sess.periodMs, sess.phaseRad);
        const make = holdMs >= 40 && halfCourtMarkerOverlapsZone(power, center, sess.targetHalfWidth, trackW);
        const prize = make ? sess.prizeAmount : 0;
        if (prize > 0) {
          const ref = `classic_shot:${optsRef.current.runRef}`;
          if (!getLocalLedgerRefs('classic_shot_bonus').has(ref)) {
            appendLocalLedger({ ref, amount: prize, kind: 'classic_shot_bonus' });
            window.dispatchEvent(new Event(BANK_CHANGED_EVENT));
          }
        }
        pressPerfRef.current = null;
        resolvingRef.current = false;
        adoptConfirmed(
          {
            ok: true,
            make,
            result: make ? 'make' : 'miss',
            holdMs: Math.round(holdMs),
            prizeAmount: sess.prizeAmount,
            prizeAwarded: prize,
            clientHoldMs: holdMs,
            meter: {
              chargeMs: sess.chargeMs,
              periodMs: sess.periodMs,
              targetHalfWidth: sess.targetHalfWidth,
              phaseRad: sess.phaseRad,
            },
          },
          prize,
        );
        return;
      }

      const res = await settlePermanent(sess.id, holdMs, trackW);
      pressPerfRef.current = null;
      resolvingRef.current = false;
      if (res.ok) {
        applyResolveSuccess(res, holdMs);
        return;
      }
      if (res.disarmed && res.session) {
        releaseRef.current = null;
        clearHold();
        const next = { ...res.session, armed: false, armedAt: null };
        applySession(next, 'ready');
        setError(res.error ?? 'timing_mismatch');
        return;
      }
      setError(res.error ?? 'resolve_failed');
      setPhase('resolving');
    },
    [permanent, settlePermanent],
  );

  const releaseShootRef = useRef(releaseShoot);
  releaseShootRef.current = releaseShoot;

  const pressShoot = useCallback(() => {
    const sess = sessionRef.current;
    if (!sess || resolvingRef.current || pressPerfRef.current != null) return;
    if (phase !== 'ready' && phase !== 'idle' && phase !== 'error') return;
    lockedRef.current = true;
    setDifficultyLocked(true);
    pressPerfRef.current = performance.now();
    releaseRef.current = null;
    setConfirmedResult(null);
    setError(null);
    setPhase('charging');
    startMeterLoop();
    if (permanent) {
      const trackW = optsRef.current.getTrackWidth();
      armPromiseRef.current = armClassicBonusShot(sess.id, trackW).then((res) => {
        if (res.ok && res.session) {
          sessionRef.current = res.session;
          setSession(res.session);
          return true;
        }
        return false;
      });
    }
  }, [permanent, phase, startMeterLoop]);

  const cancelCharge = useCallback(() => {
    if (pressPerfRef.current != null && !releaseRef.current) {
      void releaseShootRef.current(true);
    }
  }, []);

  const skip = useCallback(async () => {
    if (pressPerfRef.current != null) return settlementReady;
    // After a miss, Continue ends the opportunity without another charge.
    if (settlementReady && confirmedResult?.result === 'miss') {
      return true;
    }
    if (lockedRef.current) return settlementReady;
    if (permanent) {
      const res = await skipClassicBonusShot(optsRef.current.runRef);
      if (!res.ok) {
        setError(res.error ?? 'skip_failed');
        return false;
      }
      setSettlementReady(true);
      setSettledBonus(0);
      return true;
    }
    setSettlementReady(true);
    setSettledBonus(0);
    return true;
  }, [confirmedResult?.result, permanent, settlementReady]);

  const beginCoinSecondChance = useCallback(async () => {
    if (pressPerfRef.current != null || resolvingRef.current) return false;
    if (!(settlementReady && confirmedResult?.result === 'miss')) {
      setError('retry_locked');
      return false;
    }
    const cost = retryCoins || CLASSIC_BONUS_RETRY_COINS_DEFAULT;

    if (!permanent) {
      const nextN = guestRetryRef.current + 1;
      const ref = `classic_bonus_retry:${optsRef.current.runRef}:${nextN}`;
      let paid: Record<string, number> = {};
      try {
        const raw = sessionStorage.getItem(GUEST_RETRY_KEY);
        const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        if (parsed && typeof parsed === 'object') paid = parsed;
      } catch {
        /* private mode */
      }
      if ((paid[ref] ?? 0) < 1) {
        if (!spendXpCoins(cost, ref)) {
          setError('insufficient_coins');
          return false;
        }
        paid[ref] = 1;
        try {
          sessionStorage.setItem(GUEST_RETRY_KEY, JSON.stringify(paid));
        } catch {
          /* The coin deduction is already saved. */
        }
      }
      guestRetryRef.current = nextN;
      const sess = guestSession(difficultyRef.current);
      // Preserve the original prize / difficulty chosen for this opportunity.
      sess.prizeAmount = sessionRef.current?.prizeAmount ?? classicBonusPrize(difficultyRef.current);
      sess.chargeMs = sessionRef.current?.chargeMs ?? classicBonusChargeMs(difficultyRef.current);
      sess.periodMs = sessionRef.current?.periodMs ?? HALFCOURT_DEFAULT_DIFFICULTY.periodMs;
      sess.targetHalfWidth =
        sessionRef.current?.targetHalfWidth ?? HALFCOURT_DEFAULT_DIFFICULTY.targetHalfWidth;
      clearHold();
      setConfirmedResult(null);
      setSettlementReady(false);
      setSettledBonus(0);
      lockedRef.current = false;
      setDifficultyLocked(true); // difficulty already locked after first press / miss
      applySession(sess, 'ready');
      setError(null);
      return true;
    }

    if (retryPendingRef.current) return false;
    retryPendingRef.current = true;
    const spend = reserveServerCoinSpend(cost, `classic_bonus_retry:${optsRef.current.runRef}`);
    let res: ClassicBonusShotState;
    try {
      res = await retryClassicBonusShot(optsRef.current.runRef);
    } catch (err) {
      finishServerCoinSpend(spend, { status: 'unknown' });
      throw err;
    } finally {
      retryPendingRef.current = false;
    }
    if (!res.ok || !res.session) {
      finishServerCoinSpend(spend, {
        status: isTransportCoinError(res.error) ? 'unknown' : 'failed',
      });
      setError(res.error ?? 'retry_failed');
      if (typeof res.retryCoins === 'number') setRetryCoins(res.retryCoins);
      return false;
    }
    finishServerCoinSpend(spend, { status: res.reused ? 'free' : 'charged' });
    if (typeof res.retryCoins === 'number') setRetryCoins(res.retryCoins);
    if (typeof res.rolloverAmount === 'number') setRolloverAmount(res.rolloverAmount);
    clearHold();
    setConfirmedResult(null);
    setSettlementReady(false);
    setSettledBonus(0);
    lockedRef.current = false;
    setDifficultyLocked(true);
    applySession(res.session, 'ready');
    setError(null);
    return true;
  }, [confirmedResult?.result, permanent, retryCoins, settlementReady]);

  const canRetry =
    settlementReady && confirmedResult?.result === 'miss' && confirmedResult?.make !== true;

  const state = stubState(session);

  return {
    enabled,
    phase,
    streak: 0,
    displayStreak: 1,
    todaysPrize: session?.prizeAmount ?? classicBonusPrize(difficulty),
    freeAttemptsRemaining: 1,
    secondChanceRemaining: canRetry ? 1 : 0,
    secondChanceCoins: retryCoins || CLASSIC_BONUS_RETRY_COINS_DEFAULT,
    adSecondChanceAvailable: false,
    madeToday: confirmedResult?.result === 'make',
    lastResult: confirmedResult?.result ?? null,
    lastPrizeAwarded: settledBonus,
    resetsAt: state.resetsAt,
    resetCountdownMs: 0,
    pacificDay: state.pacificDay,
    error,
    confirmedResult,
    liveMeter,
    openSession: session,
    armed: Boolean(session?.armed || pressPerfRef.current != null),
    state: !enabled || !authReady || (phase === 'loading' && !session) ? null : state,
    refresh,
    beginFree: async () => true,
    beginCoinSecondChance,
    beginAdSecondChance: async () => false,
    pressShoot,
    releaseShoot: () => releaseShoot(false),
    cancelCharge,
    clearResult: () => {},
    getMeterSnapshot,
    setDifficulty,
    skip,
    difficulty,
    difficultyLocked,
    rolloverAmount,
    settledBonus,
    settlementReady,
    practice: false,
  };
}
