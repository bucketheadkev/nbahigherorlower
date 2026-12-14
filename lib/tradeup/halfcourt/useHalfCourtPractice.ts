'use client';

/**
 * Staging-only Half-Court practice — local meter + outcome, no RPCs.
 * Never posts bank, coins, or streak. Gated by isHalfCourtPracticeEnabled().
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { HALFCOURT_DEFAULT_DIFFICULTY, halfCourtPrizeForStreak } from './config';
import { isHalfCourtPracticeEnabled, isHalfCourtShotEnabled } from './featureFlag';
import { halfCourtIsMake, halfCourtPower, halfCourtSample, halfCourtTargetCenter } from './meter';
import type { HalfCourtResolveResult, HalfCourtSession, HalfCourtState } from './api';
import type {
  HalfCourtMeterSnapshot,
  HalfCourtPhase,
  HalfCourtReleaseInfo,
  HalfCourtUiModel,
  UseHalfCourtShotOptions,
} from './useHalfCourtShot';

function newPracticeSession(streak = 1): HalfCourtSession {
  const phaseRad = Math.random() * Math.PI * 2;
  const now = new Date();
  return {
    id: `practice-${now.getTime()}-${Math.floor(Math.random() * 1e6)}`,
    attemptKind: 'free',
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 24 * 3600_000).toISOString(),
    armedAt: null,
    armed: false,
    chargeMs: HALFCOURT_DEFAULT_DIFFICULTY.chargeMs,
    periodMs: HALFCOURT_DEFAULT_DIFFICULTY.periodMs,
    targetHalfWidth: HALFCOURT_DEFAULT_DIFFICULTY.targetHalfWidth,
    phaseRad,
    prizeAmount: halfCourtPrizeForStreak(streak),
    seed: Math.floor(Math.random() * 1e9),
  };
}

function practiceState(session: HalfCourtSession | null): HalfCourtState {
  const resets = new Date();
  resets.setUTCHours(8, 0, 0, 0);
  if (resets.getTime() <= Date.now()) resets.setUTCDate(resets.getUTCDate() + 1);
  return {
    ok: true,
    pacificDay: new Date().toISOString().slice(0, 10),
    serverNow: new Date().toISOString(),
    resetsAt: resets.toISOString(),
    participationStreak: 0,
    displayStreak: 1,
    nextPrize: halfCourtPrizeForStreak(1),
    prizeLadder: [25e6, 35e6, 45e6, 55e6, 65e6],
    freeAttemptRemaining: true,
    secondChanceRemaining: false,
    secondChanceCoins: 100,
    adSecondChanceAvailable: false,
    madeToday: false,
    lastResult: null,
    lastPrizeAwarded: 0,
    difficulty: {
      ...HALFCOURT_DEFAULT_DIFFICULTY,
      armEarlySlackMs: 200,
      armLateSlackMs: 600,
      minHoldMs: 40,
    },
    openSession: session,
  };
}

export function useHalfCourtPractice(opts?: UseHalfCourtShotOptions): HalfCourtUiModel & {
  refresh: () => Promise<void>;
  beginFree: () => Promise<boolean>;
  beginCoinSecondChance: () => Promise<boolean>;
  beginAdSecondChance: () => Promise<boolean>;
  pressShoot: () => void;
  releaseShoot: () => Promise<void>;
  cancelCharge: () => void;
  clearResult: () => void;
  getMeterSnapshot: () => HalfCourtMeterSnapshot | null;
  practice: true;
} {
  const enabled = isHalfCourtShotEnabled() && isHalfCourtPracticeEnabled();
  const publishLive = opts?.liveMeter !== false;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const [phase, setPhase] = useState<HalfCourtPhase>(enabled ? 'ready' : 'disabled');
  const [session, setSession] = useState<HalfCourtSession | null>(() =>
    enabled ? newPracticeSession() : null,
  );
  const [confirmedResult, setConfirmedResult] = useState<HalfCourtResolveResult | null>(null);
  const [liveMeter, setLiveMeter] = useState<{
    power: number;
    targetCenter: number;
    inZone: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const pressPerfRef = useRef<number | null>(null);
  const releaseRef = useRef<{ holdMs: number; auto: boolean } | null>(null);
  const rafRef = useRef<number | null>(null);
  const autoReleaseTimerRef = useRef<number | null>(null);

  const stopRaf = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };
  const clearAutoRelease = () => {
    if (autoReleaseTimerRef.current != null) {
      window.clearTimeout(autoReleaseTimerRef.current);
      autoReleaseTimerRef.current = null;
    }
  };

  useEffect(
    () => () => {
      stopRaf();
      clearAutoRelease();
    },
    [],
  );

  const getMeterSnapshot = useCallback((): HalfCourtMeterSnapshot | null => {
    const sess = sessionRef.current;
    if (!sess) return null;
    const origin = pressPerfRef.current;
    const rel = releaseRef.current;
    const holdMs = origin == null ? 0 : rel ? rel.holdMs : Math.max(0, performance.now() - origin);
    const power = halfCourtPower(holdMs, sess.chargeMs);
    const center = halfCourtTargetCenter(holdMs, sess.periodMs, sess.phaseRad);
    return {
      charging: origin != null && rel == null,
      holdMs,
      power,
      targetCenter: center,
      inZone: Math.abs(power - center) <= sess.targetHalfWidth,
      halfWidth: sess.targetHalfWidth,
      chargeMs: sess.chargeMs,
    };
  }, []);

  const startMeterLoop = useCallback(() => {
    stopRaf();
    if (!publishLive) return;
    const loop = () => {
      const snap = getMeterSnapshot();
      const sess = sessionRef.current;
      if (snap && sess) {
        setLiveMeter(
          halfCourtSample(snap.holdMs, {
            chargeMs: sess.chargeMs,
            periodMs: sess.periodMs,
            targetHalfWidth: sess.targetHalfWidth,
            phaseRad: sess.phaseRad,
          }),
        );
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [getMeterSnapshot, publishLive]);

  const rollNext = useCallback(() => {
    const next = newPracticeSession();
    sessionRef.current = next;
    setSession(next);
    setConfirmedResult(null);
    setLiveMeter(null);
    setError(null);
    setPhase('ready');
  }, []);

  const releaseShoot = useCallback(
    async (auto = false) => {
      const sess = sessionRef.current;
      const origin = pressPerfRef.current;
      if (!sess || origin == null || releaseRef.current) return;
      clearAutoRelease();
      stopRaf();
      const holdMs = Math.max(0, performance.now() - origin);
      releaseRef.current = { holdMs, auto };
      setPhase('resolving');
      optsRef.current?.onRelease?.({
        sessionId: sess.id,
        holdMs,
        auto,
        beforeArm: false,
      });

      const make = halfCourtIsMake(holdMs, {
        chargeMs: sess.chargeMs,
        periodMs: sess.periodMs,
        targetHalfWidth: sess.targetHalfWidth,
        phaseRad: sess.phaseRad,
      });
      const confirmed: HalfCourtResolveResult = {
        ok: true,
        make,
        result: make ? 'make' : 'miss',
        holdMs: Math.round(holdMs),
        prizeAmount: sess.prizeAmount,
        prizeAwarded: 0,
        participationStreak: 1,
        clientHoldMs: holdMs,
        late: false,
        meter: {
          chargeMs: sess.chargeMs,
          periodMs: sess.periodMs,
          targetHalfWidth: sess.targetHalfWidth,
          phaseRad: sess.phaseRad,
        },
      };
      pressPerfRef.current = null;
      releaseRef.current = null;
      setConfirmedResult(confirmed);
      setPhase('result');
    },
    [],
  );

  const releaseShootRef = useRef(releaseShoot);
  releaseShootRef.current = releaseShoot;

  const pressShoot = useCallback(() => {
    const sess = sessionRef.current;
    if (!sess || pressPerfRef.current != null) return;
    if (phase !== 'ready' && phase !== 'idle' && phase !== 'error') return;
    pressPerfRef.current = performance.now();
    releaseRef.current = null;
    setConfirmedResult(null);
    setError(null);
    setPhase('charging');
    startMeterLoop();
    autoReleaseTimerRef.current = window.setTimeout(() => {
      autoReleaseTimerRef.current = null;
      void releaseShootRef.current(true);
    }, sess.chargeMs);
  }, [phase, startMeterLoop]);

  const cancelCharge = useCallback(() => {
    if (pressPerfRef.current != null && !releaseRef.current) {
      void releaseShootRef.current(true);
    }
  }, []);

  const clearResult = useCallback(() => {
    rollNext();
  }, [rollNext]);

  const refresh = useCallback(async () => {
    if (!sessionRef.current) rollNext();
  }, [rollNext]);

  const beginFree = useCallback(async () => {
    rollNext();
    return true;
  }, [rollNext]);

  const state = practiceState(session);

  return {
    enabled,
    phase,
    streak: 0,
    displayStreak: 1,
    todaysPrize: session?.prizeAmount ?? halfCourtPrizeForStreak(1),
    freeAttemptsRemaining: 1,
    secondChanceRemaining: 0,
    secondChanceCoins: 100,
    adSecondChanceAvailable: false,
    madeToday: false,
    lastResult: confirmedResult?.result ?? null,
    lastPrizeAwarded: 0,
    resetsAt: state.resetsAt,
    resetCountdownMs: Math.max(0, Date.parse(state.resetsAt) - Date.now()),
    pacificDay: state.pacificDay,
    error,
    confirmedResult,
    liveMeter,
    openSession: session,
    armed: pressPerfRef.current != null,
    state,
    refresh,
    beginFree,
    beginCoinSecondChance: async () => false,
    beginAdSecondChance: async () => false,
    pressShoot,
    releaseShoot: () => releaseShoot(false),
    cancelCharge,
    clearResult,
    getMeterSnapshot,
    practice: true,
  };
}
