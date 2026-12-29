'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  armHalfCourtAttempt,
  beginHalfCourtAttempt,
  fetchHalfCourtState,
  persistHalfCourtSession,
  resolveHalfCourtAttempt,
  type HalfCourtAttemptKind,
  type HalfCourtResolveResult,
  type HalfCourtSession,
  type HalfCourtState,
} from './api';
import { isHalfCourtShotEnabled } from './featureFlag';
import { HALFCOURT_SECOND_CHANCE_COINS_DEFAULT } from './config';
import {
  finishServerCoinSpend,
  isTransportCoinError,
  reserveServerCoinSpend,
} from '@/lib/tradeup/xp/serverSpend';
import { halfCourtPower, halfCourtSample, halfCourtTargetCenter, type HalfCourtMeterParams } from './meter';
import { isHalfCourtRewardedAdAvailable, watchHalfCourtRewardedAd } from './rewardedAd';

export type HalfCourtPhase =
  | 'disabled'
  | 'loading'
  | 'idle'
  | 'ready' // session issued, waiting for hold
  | 'arming'
  | 'charging'
  | 'resolving'
  | 'result'
  | 'error';

export type HalfCourtUiModel = {
  enabled: boolean;
  phase: HalfCourtPhase;
  streak: number;
  displayStreak: number;
  todaysPrize: number;
  freeAttemptsRemaining: number;
  secondChanceRemaining: number;
  secondChanceCoins: number;
  adSecondChanceAvailable: boolean;
  madeToday: boolean;
  lastResult: 'make' | 'miss' | null;
  lastPrizeAwarded: number;
  resetsAt: string | null;
  resetCountdownMs: number;
  pacificDay: string | null;
  error: string | null;
  confirmedResult: HalfCourtResolveResult | null;
  liveMeter: { power: number; targetCenter: number; inZone: boolean } | null;
  openSession: HalfCourtSession | null;
  /** True once server arm succeeded — cancel cannot restart this attempt. */
  armed: boolean;
  state: HalfCourtState | null;
};

export type HalfCourtReleaseInfo = {
  sessionId: string;
  /** Hold measured from press (the meter origin). */
  holdMs: number;
  /** Auto-released at full charge or because the app was backgrounded. */
  auto: boolean;
  /** Released before the arm response arrived (plausibility clock not yet confirmed). */
  beforeArm: boolean;
};

export type HalfCourtMeterSnapshot = {
  charging: boolean;
  holdMs: number;
  power: number;
  /** Zone from session phase (locked at begin); visible before press. */
  targetCenter: number;
  inZone: boolean;
  halfWidth: number;
  chargeMs: number;
};

export type UseHalfCourtShotOptions = {
  autoRefresh?: boolean;
  /** Publish `liveMeter` React state every frame (dev playground). Default true. */
  liveMeter?: boolean;
  /** When true, skip network/effects (practice screen mounts this alongside practice). */
  disabled?: boolean;
  onRelease?: (info: HalfCourtReleaseInfo) => void;
};

/** Resolve errors that will not change if the same request is retried. */
const DEFINITIVE_RESOLVE_ERRORS = new Set([
  'timing_mismatch',
  'session_expired',
  'session_closed',
  'not_armed',
  'already_resolved',
  'session_not_found',
  'bad_args',
  'auth_required',
]);

/** Server accepts claimed hold up to this much past real elapsed (arm_late_slack_ms). */
const DEFAULT_LATE_SLACK_MS = 600;

function countdownMs(resetsAt: string | null | undefined, serverNow: string | null | undefined): number {
  if (!resetsAt) return 0;
  const skew = serverNow ? Date.parse(serverNow) - Date.now() : 0;
  return Math.max(0, Date.parse(resetsAt) - (Date.now() + skew));
}

function meterParamsFromSession(session: HalfCourtSession): HalfCourtMeterParams {
  return {
    chargeMs: session.chargeMs,
    periodMs: session.periodMs,
    targetHalfWidth: session.targetHalfWidth,
    phaseRad: session.phaseRad,
  };
}

function elapsedSinceArmIso(armedAtIso: string | null, serverSkewMs: number): number {
  if (!armedAtIso) return 0;
  const armedMs = Date.parse(armedAtIso);
  if (!Number.isFinite(armedMs)) return 0;
  return Math.max(0, Date.now() + serverSkewMs - armedMs);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useHalfCourtShot(opts?: UseHalfCourtShotOptions): HalfCourtUiModel & {
  refresh: () => Promise<void>;
  beginFree: () => Promise<boolean>;
  beginCoinSecondChance: () => Promise<boolean>;
  beginAdSecondChance: () => Promise<boolean>;
  pressShoot: () => void;
  releaseShoot: () => Promise<void>;
  cancelCharge: () => void;
  clearResult: () => void;
  getMeterSnapshot: () => HalfCourtMeterSnapshot | null;
} {
  const enabled = isHalfCourtShotEnabled() && !opts?.disabled;
  const publishLive = opts?.liveMeter !== false && enabled;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const [phase, setPhase] = useState<HalfCourtPhase>(enabled ? 'loading' : 'disabled');
  const [state, setState] = useState<HalfCourtState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmedResult, setConfirmedResult] = useState<HalfCourtResolveResult | null>(null);
  const [liveMeter, setLiveMeter] = useState<{
    power: number;
    targetCenter: number;
    inZone: boolean;
  } | null>(null);
  const [tick, setTick] = useState(0);

  const sessionRef = useRef<HalfCourtSession | null>(null);
  const coinBeginRef = useRef(false);
  /**
   * Meter origin (performance.now at press). The arm request leaves at press, so the
   * server's arm clock starts ≈ one uplink later — and the resolve request reaches the
   * server ≈ one uplink after release. The two offsets cancel, leaving only jitter.
   */
  const pressPerfRef = useRef<number | null>(null);
  const releaseRef = useRef<{ perf: number; holdMs: number; auto: boolean; beforeArm: boolean } | null>(
    null,
  );
  const serverSkewRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const autoReleaseTimerRef = useRef<number | null>(null);
  const resolvingRef = useRef(false);
  const armingRef = useRef(false);
  /** Settles true/false when the in-flight arm for the current press completes. */
  const armPromiseRef = useRef<Promise<boolean> | null>(null);
  const lateSlackRef = useRef(DEFAULT_LATE_SLACK_MS);

  const applyOpenSession = useCallback((session: HalfCourtSession | null, preferPhase?: HalfCourtPhase) => {
    sessionRef.current = session;
    persistHalfCourtSession(session);
    if (!session) return;
    if (preferPhase) {
      setPhase(preferPhase);
      return;
    }
    setPhase((p) => {
      if (p === 'charging' || p === 'arming' || p === 'resolving') return p;
      return 'ready';
    });
  }, []);

  const adoptState = useCallback((next: HalfCourtState) => {
    setState(next);
    if (next.serverNow) serverSkewRef.current = Date.parse(next.serverNow) - Date.now();
    if (next.difficulty?.armLateSlackMs) lateSlackRef.current = next.difficulty.armLateSlackMs;
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setPhase('disabled');
      return;
    }
    const next = await fetchHalfCourtState();
    if (!next) {
      setError('state_unavailable');
      setPhase('error');
      return;
    }
    if (!next.ok) {
      setError(next.error ?? 'state_error');
      setState(next);
      setPhase('error');
      return;
    }
    setError(null);
    adoptState(next);
    if (resolvingRef.current || armingRef.current || pressPerfRef.current != null) return;
    if (next.openSession) {
      applyOpenSession(next.openSession);
    } else {
      sessionRef.current = null;
      persistHalfCourtSession(null);
      setPhase((p) => (p === 'result' ? p : 'idle'));
    }
  }, [adoptState, applyOpenSession, enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  useEffect(() => {
    if (!opts?.autoRefresh) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [opts?.autoRefresh]);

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

  useEffect(() => {
    return () => {
      stopRaf();
      clearAutoRelease();
    };
  }, []);

  const beginWithKind = useCallback(
    async (kind: HalfCourtAttemptKind): Promise<boolean> => {
      if (!enabled || resolvingRef.current || armingRef.current || pressPerfRef.current != null) return false;
      if (coinBeginRef.current) return false;
      setError(null);
      setConfirmedResult(null);
      let res: Awaited<ReturnType<typeof beginHalfCourtAttempt>>;
      if (kind === 'coin') {
        coinBeginRef.current = true;
        const cost = state?.secondChanceCoins ?? HALFCOURT_SECOND_CHANCE_COINS_DEFAULT;
        const spend = reserveServerCoinSpend(cost, 'halfcourt_second_chance');
        try {
          res = await beginHalfCourtAttempt(kind);
        } catch (err) {
          finishServerCoinSpend(spend, { status: 'unknown' });
          throw err;
        } finally {
          coinBeginRef.current = false;
        }
        if (res.ok && res.session) {
          finishServerCoinSpend(spend, { status: res.reused ? 'free' : 'charged' });
        } else {
          finishServerCoinSpend(
            spend,
            { status: isTransportCoinError(res.error) ? 'unknown' : 'failed' },
          );
        }
      } else {
        res = await beginHalfCourtAttempt(kind);
      }
      if (!res.ok || !res.session) {
        setError(res.error ?? 'begin_failed');
        if (res.state) adoptState(res.state);
        return false;
      }
      if (res.state) adoptState(res.state);
      applyOpenSession(res.session, 'ready');
      return true;
    },
    [adoptState, applyOpenSession, enabled, state?.secondChanceCoins],
  );

  const beginFree = useCallback(() => beginWithKind('free'), [beginWithKind]);
  const beginCoinSecondChance = useCallback(() => beginWithKind('coin'), [beginWithKind]);

  const beginAdSecondChance = useCallback(async () => {
    if (!enabled) return false;
    if (!isHalfCourtRewardedAdAvailable()) {
      setError('ad_unavailable');
      return false;
    }
    const ad = await watchHalfCourtRewardedAd();
    if (ad !== 'rewarded') {
      setError(ad === 'dismissed' ? 'ad_dismissed' : 'ad_unavailable');
      return false;
    }
    return beginWithKind('ad');
  }, [beginWithKind, enabled]);

  const getMeterSnapshot = useCallback((): HalfCourtMeterSnapshot | null => {
    const session = sessionRef.current;
    if (!session) return null;
    const origin = pressPerfRef.current;
    const rel = releaseRef.current;
    // Rest: zone visible at t=0; fill stays empty until press.
    const holdMs =
      origin == null ? 0 : rel ? rel.holdMs : Math.max(0, performance.now() - origin);
    const power = halfCourtPower(holdMs, session.chargeMs);
    // Stationary zone — phase alone; hold only drives the marker.
    const center = halfCourtTargetCenter(0, session.periodMs, session.phaseRad);
    return {
      charging: origin != null && rel == null,
      holdMs,
      power,
      targetCenter: center,
      inZone: Math.abs(power - center) <= session.targetHalfWidth,
      halfWidth: session.targetHalfWidth,
      chargeMs: session.chargeMs,
    };
  }, []);

  const startMeterLoop = useCallback(() => {
    stopRaf();
    if (!publishLive) return;
    const loop = () => {
      const snap = getMeterSnapshot();
      const session = sessionRef.current;
      if (snap && session) {
        setLiveMeter(halfCourtSample(snap.holdMs, meterParamsFromSession(session)));
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [getMeterSnapshot, publishLive]);

  const finishShot = useCallback(() => {
    pressPerfRef.current = null;
    releaseRef.current = null;
    resolvingRef.current = false;
    armPromiseRef.current = null;
  }, []);

  const runResolve = useCallback(async () => {
    const session = sessionRef.current;
    const origin = pressPerfRef.current;
    const rel = releaseRef.current;
    if (!session || origin == null || !rel) return;

    // Always send the meter-measured hold. Outcome is judged on this value;
    // network only affects the arm-elapsed plausibility window.
    const holdMs = rel.holdMs;
    let late = false;

    let res: HalfCourtResolveResult = { ok: false, error: 'resolve_failed' };
    let mismatchRetried = false;
    let notArmedRetried = false;
    for (let i = 0; i < 4; i++) {
      res = await resolveHalfCourtAttempt(session.id, holdMs);
      if (res.ok) break;
      if (res.error === 'not_armed' && !notArmedRetried && armPromiseRef.current) {
        notArmedRetried = true;
        const armed = await armPromiseRef.current;
        if (!armed) break;
        late = true;
        continue;
      }
      if (
        res.error === 'timing_mismatch' &&
        !mismatchRetried &&
        res.skewMs != null &&
        res.skewMs > 0 &&
        res.skewMs <= lateSlackRef.current + 250
      ) {
        // Positive skew: arm uplink was late / resolve raced ahead of elapsed growth.
        // Waiting briefly lets elapsed catch the claimed hold; never rewrite holdMs.
        // Oscillating meter allows long holds — retry is skew-bounded, not charge-capped.
        mismatchRetried = true;
        late = true;
        await wait(Math.min(200, Math.max(40, res.skewMs)));
        continue;
      }
      if (res.error === 'timing_mismatch') break;
      if (res.error && DEFINITIVE_RESOLVE_ERRORS.has(res.error)) break;
      await wait(180 * (i + 1));
      late = true;
    }

    if (armPromiseRef.current) await armPromiseRef.current;
    const armedSession = sessionRef.current?.id === session.id ? sessionRef.current : session;
    if (res.state) adoptState(res.state);
    if (!res.ok) {
      finishShot();
      setError(res.error ?? 'resolve_failed');
      const stillOpen = res.state?.openSession ?? null;
      // timing_mismatch / transient: keep the open session for fair recovery (not a miss).
      if (stillOpen) {
        applyOpenSession(stillOpen, 'ready');
      } else {
        sessionRef.current = null;
        persistHalfCourtSession(null);
        setPhase('idle');
      }
      return;
    }
    const confirmed: HalfCourtResolveResult = {
      ...res,
      clientHoldMs: holdMs,
      late,
      meter: meterParamsFromSession(armedSession),
    };
    finishShot();
    setConfirmedResult(confirmed);
    sessionRef.current = res.state?.openSession ?? null;
    persistHalfCourtSession(sessionRef.current);
    setPhase('result');
  }, [adoptState, applyOpenSession, finishShot]);

  const releaseShoot = useCallback(
    async (auto = false) => {
      const session = sessionRef.current;
      const origin = pressPerfRef.current;
      if (!session || origin == null || releaseRef.current) return;
      clearAutoRelease();
      stopRaf();
      const holdMs = Math.max(0, performance.now() - origin);
      const beforeArm = armingRef.current;
      releaseRef.current = { perf: performance.now(), holdMs, auto, beforeArm };
      resolvingRef.current = true;
      if (publishLive) setLiveMeter(halfCourtSample(holdMs, meterParamsFromSession(session)));
      setPhase('resolving');
      optsRef.current?.onRelease?.({ sessionId: session.id, holdMs, auto, beforeArm });
      await runResolve();
    },
    [publishLive, runResolve],
  );

  const releaseShootRef = useRef(releaseShoot);
  releaseShootRef.current = releaseShoot;

  const pressShoot = useCallback(() => {
    const session = sessionRef.current;
    if (!session || resolvingRef.current || armingRef.current || pressPerfRef.current != null) return;
    if (phase !== 'ready' && phase !== 'idle' && phase !== 'error') return;

    // Recovered armed session (reload mid-shot): the server clock already ran, so the
    // only legitimate claim is the elapsed time since armed_at.
    if (session.armed) {
      armPromiseRef.current = null;
      pressPerfRef.current =
        performance.now() - elapsedSinceArmIso(session.armedAt, serverSkewRef.current);
      void releaseShootRef.current(true);
      return;
    }

    pressPerfRef.current = performance.now();
    releaseRef.current = null;
    armingRef.current = true;
    setError(null);
    setConfirmedResult(null);
    setPhase('charging');
    startMeterLoop();
    // Marker oscillates until the player releases — never auto-fire at either end.

    let settleArm: (ok: boolean) => void = () => {};
    armPromiseRef.current = new Promise<boolean>((r) => {
      settleArm = r;
    });
    void (async () => {
      const res = await armHalfCourtAttempt(session.id);
      armingRef.current = false;
      if (res.ok && res.session) {
        if (res.serverNow) serverSkewRef.current = Date.parse(res.serverNow) - Date.now();
        if (res.state) adoptState(res.state);
        sessionRef.current = res.session;
        persistHalfCourtSession(res.session);
        settleArm(true);
        return;
      }
      settleArm(false);
      if (releaseRef.current) {
        // Resolve is already in flight and owns the outcome / failure path.
        if (res.state) adoptState(res.state);
        return;
      }
      {
        clearAutoRelease();
        stopRaf();
        pressPerfRef.current = null;
        releaseRef.current = null;
        resolvingRef.current = false;
        setLiveMeter(null);
        setError(res.error ?? 'arm_failed');
        if (res.state) adoptState(res.state);
        const stillOpen = res.state?.openSession ?? sessionRef.current;
        if (stillOpen && !stillOpen.armed) applyOpenSession(stillOpen, 'ready');
        else void refresh();
      }
    })();
  }, [adoptState, applyOpenSession, phase, refresh, startMeterLoop]);

  const cancelCharge = useCallback(() => {
    // Once pressed, arm is in flight / done and the attempt cannot be restarted —
    // treat any cancel as a release so the server clock and the UI agree.
    if (pressPerfRef.current != null && !releaseRef.current) {
      void releaseShootRef.current(true);
      return;
    }
    stopRaf();
    setLiveMeter(null);
    if (sessionRef.current && !resolvingRef.current) setPhase('ready');
  }, []);

  // Backgrounding mid-charge: release immediately (best effort) instead of leaving
  // the server clock to run past the claim window.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'hidden') return;
      if (pressPerfRef.current != null && !releaseRef.current) {
        void releaseShootRef.current(true);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onVis);
    };
  }, []);

  const clearResult = useCallback(() => {
    setConfirmedResult(null);
    setLiveMeter(null);
    setPhase(sessionRef.current ? 'ready' : 'idle');
  }, []);

  void tick;

  const openSession = state?.openSession ?? sessionRef.current;
  const resetCountdownMs = countdownMs(state?.resetsAt, state?.serverNow);
  const armed = Boolean(openSession?.armed || pressPerfRef.current != null);

  return {
    enabled,
    phase,
    streak: state?.participationStreak ?? 0,
    displayStreak: state?.displayStreak ?? 0,
    todaysPrize: openSession?.prizeAmount ?? state?.nextPrize ?? 0,
    freeAttemptsRemaining: state?.freeAttemptRemaining ? 1 : 0,
    secondChanceRemaining: Math.max(0, state?.secondChanceRemaining ?? 0),
    secondChanceCoins: state?.secondChanceCoins ?? 100,
    adSecondChanceAvailable: Boolean(state?.adSecondChanceAvailable) && isHalfCourtRewardedAdAvailable(),
    madeToday: Boolean(state?.madeToday),
    lastResult: state?.lastResult ?? null,
    lastPrizeAwarded: state?.lastPrizeAwarded ?? 0,
    resetsAt: state?.resetsAt ?? null,
    resetCountdownMs,
    pacificDay: state?.pacificDay ?? null,
    error,
    confirmedResult,
    liveMeter,
    openSession,
    armed,
    state,
    refresh,
    beginFree,
    beginCoinSecondChance,
    beginAdSecondChance,
    pressShoot,
    releaseShoot: () => releaseShoot(false),
    cancelCharge,
    clearResult,
    getMeterSnapshot,
  };
}
