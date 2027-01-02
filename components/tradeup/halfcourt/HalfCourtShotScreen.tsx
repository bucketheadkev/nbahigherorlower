'use client';

/* eslint-disable @next/next/no-img-element -- static-export art layers positioned in image space */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  HALFCOURT_ART,
  HALFCOURT_PRIZE_LADDER_USD,
  ShotFlight,
  buildFlightGeometry,
  computeCourtLayout,
  CLASSIC_BONUS_DIFFICULTIES,
  classicBonusPrize,
  halfCourtMarkerOverlapsZone,
  halfCourtPower,
  halfCourtPrizeForStreak,
  halfCourtTargetCenter,
  planShot,
  isHalfCourtPracticeEnabled,
  useHalfCourtBonus,
  useHalfCourtPractice,
  useHalfCourtShot,
  type ClassicBonusDifficulty,
  type BallFrame,
  type CourtLayout,
  type FlightEvent,
  type FlightGeometry,
  type HalfCourtMeterSnapshot,
  type HalfCourtReleaseInfo,
} from '@/lib/tradeup/halfcourt';
import { playCue, unlockGameAudio } from '@/lib/tradeup/gameAudio';
import { requestOpenShop } from '@/lib/tradeup/openShop';
import {
  hapticHoldStart,
  hapticHoldStop,
  hapticLight,
  hapticSelection,
  hapticSuccess,
  hapticTap,
} from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { CoinBalance } from '@/components/tradeup/xp/CoinBalance';
import { RunCoinIcon } from '@/components/tradeup/xp/RunCoinIcon';
import { formatCash } from '@/lib/tradeup/bank';
import { BankDeposit, useBankBefore } from '@/components/tradeup/progression/stage/BankDeposit';
import { cancelFrame, scheduleFrame } from '@/lib/tradeup/perf/rafClock';

const COURT_SRC = '/images/halfcourt/court.webp';
const BALL_SRC = '/images/halfcourt/ball.webp';
const RIM_FRONT_SRC = '/images/halfcourt/rim-front.webp';

const DEV = process.env.NODE_ENV !== 'production';

function formatPrize(n: number): string {
  if (n >= 1_000_000) return `$${Math.round(n / 1_000_000)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K`;
  return `$${n.toLocaleString()}`;
}

function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

const ERROR_COPY: Record<string, string> = {
  insufficient_coins: 'Not enough coins for a retry.',
  timing_mismatch: 'Connection hiccup — try that shot again.',
  session_expired: 'That attempt timed out.',
  auth_required: 'Sign in to take today’s shot.',
};

function errorCopy(code: string | null): string | null {
  if (!code) return null;
  return ERROR_COPY[code] ?? 'Connection hiccup. Try again.';
}

type View = 'loading' | 'signin' | 'unavailable' | 'shoot' | 'pending' | 'made' | 'missed' | 'done';

type FrozenMeter = { power: number; center: number | null; half: number; serverPower: number | null };

type ShotDiag = {
  at: string;
  clientHoldMs: number;
  serverHoldMs: number | null;
  beforeArm: boolean;
  late: boolean;
  clientInZone: boolean | null;
  make: boolean;
  style: string | null;
  errorHalfWidths: number | null;
};

declare global {
  interface Window {
    __hcShotDiag?: ShotDiag[];
  }
}

export type HalfCourtBonusConfig = {
  runRef: string;
  rollover: number;
  onDone: (shotBonus: number, outcome: 'made' | 'missed' | 'skipped') => void;
};

export function HalfCourtShotScreen({
  open,
  onClose,
  practice = false,
  bonus = null,
}: {
  open: boolean;
  onClose: () => void;
  /** Staging-only local practice (no Bank / coins / streak). */
  practice?: boolean;
  /** Classic post-win bonus shot. */
  bonus?: HalfCourtBonusConfig | null;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!open || !mounted) return null;
  const allowPractice = practice && isHalfCourtPracticeEnabled() && !bonus;
  return createPortal(
    <HalfCourtShotScene onClose={onClose} practice={allowPractice} bonus={bonus} />,
    document.body,
  );
}

/** The shot's own result. Totals, the deposit and the Bank belong to the recap that follows. */
function BonusEarnedPanel({
  made,
  shotBonus,
  reduceMotion,
  children,
}: {
  made: boolean;
  shotBonus: number;
  reduceMotion: boolean;
  children: ReactNode;
}) {
  const amount = Math.max(0, Math.round(shotBonus));
  const [shown, setShown] = useState(reduceMotion ? amount : 0);
  const [settled, setSettled] = useState(reduceMotion);

  useEffect(() => {
    if (reduceMotion || amount <= 0) {
      setShown(amount);
      setSettled(true);
      return;
    }
    setSettled(false);
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 640);
      const eased = 1 - (1 - t) ** 3;
      setShown(Math.round(amount * eased));
      if (t < 1) raf = scheduleFrame(step);
      else setSettled(true);
    };
    raf = scheduleFrame(step);
    return () => cancelFrame(raf);
  }, [amount, reduceMotion]);

  return (
    <div className={`hc-panel is-on hc-result ${made ? 'hc-result--made' : 'hc-result--miss'}${settled ? ' is-settled' : ''}`}>
      {made ? (
        <>
          <span className="hc-result__kicker">Shot made</span>
          <strong className="hc-result__money">+{formatCash(shown)}</strong>
        </>
      ) : (
        <>
          <span className="hc-result__title">Missed</span>
          <span className="hc-result__sub">Your rollover is still yours</span>
        </>
      )}
      {children}
    </div>
  );
}

export function Flame({ lit }: { lit: boolean }) {
  return (
    <svg className={`hc-flame${lit ? ' is-lit' : ''}`} viewBox="0 0 24 30" aria-hidden>
      <defs>
        <linearGradient id="hcFlameOuter" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#c44512" />
          <stop offset="0.55" stopColor="#ff6d28" />
          <stop offset="1" stopColor="#ffb057" />
        </linearGradient>
        <linearGradient id="hcFlameInner" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#ffd27a" />
          <stop offset="1" stopColor="#fff6e2" />
        </linearGradient>
      </defs>
      <g className="hc-flame__body">
        <path
          className="hc-flame__outer"
          d="M12 1.2c1.6 5.1 7.4 8.6 7.4 16.6 0 5.9-3.3 10-7.4 10s-7.4-4.1-7.4-9.7c0-4.1 2.2-6.4 3.8-8.7.4 2.5 1.6 3.9 2.7 4.4C10.4 9.4 10.9 4.8 12 1.2Z"
          fill="url(#hcFlameOuter)"
        />
        <path
          className="hc-flame__inner"
          d="M12 13c1.3 2.8 3.8 4.4 3.8 8 0 2.9-1.7 4.9-3.8 4.9s-3.8-2-3.8-4.6c0-2.1 1.3-3.3 2.1-4.6.4 1.2 1 1.9 1.6 2.1-.3-2.1-.3-4 .1-5.8Z"
          fill="url(#hcFlameInner)"
        />
      </g>
    </svg>
  );
}

function HalfCourtShotScene({
  onClose,
  practice,
  bonus,
}: {
  onClose: () => void;
  practice: boolean;
  bonus: HalfCourtBonusConfig | null;
}) {
  const reduced = useMemo(() => getPrefersReducedMotion(), []);

  const rootRef = useRef<HTMLDivElement>(null);
  const ballRef = useRef<HTMLDivElement>(null);
  const ballSpinRef = useRef<HTMLImageElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  const rimFrontRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);
  const needleRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLDivElement>(null);

  const [layout, setLayout] = useState<CourtLayout | null>(null);
  const [geo, setGeo] = useState<FlightGeometry | null>(null);
  const geoRef = useRef<FlightGeometry | null>(null);
  const trackWRef = useRef(0);

  const flightRef = useRef<ShotFlight | null>(null);
  const [flying, setFlying] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [revealed, setRevealed] = useState(true);
  const [scoredKey, setScoredKey] = useState(0);
  const [scoredAmount, setScoredAmount] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [beginBusy, setBeginBusy] = useState(false);
  const restAppearAtRef = useRef(0);
  const frozenRef = useRef<FrozenMeter | null>(null);
  const releaseSnapRef = useRef<{ info: HalfCourtReleaseInfo; snap: HalfCourtMeterSnapshot | null } | null>(null);
  const plannedForRef = useRef<string | null>(null);
  const autoBeganAtRef = useRef(-Infinity);
  const restVisibleRef = useRef(false);
  const shootPanelRef = useRef<HTMLDivElement>(null);

  const getSnapRef = useRef<() => HalfCourtMeterSnapshot | null>(() => null);
  type HudValues = { prize: number; streak: number; made: boolean; day?: number };
  const [hudFreeze, setHudFreeze] = useState<HudValues | null>(null);
  const hudLiveRef = useRef<HudValues>({ prize: 0, streak: 0, made: false });

  const onRelease = useCallback(
    (info: HalfCourtReleaseInfo) => {
      const g = geoRef.current;
      const snap = getSnapRef.current();
      releaseSnapRef.current = { info, snap };
      hapticHoldStop();
      hapticLight();
      playCue('whoosh', { gain: 0.32, rate: 1.12 });
      if (snap) {
        // Freeze marker + stationary zone at the exact release sample — never reset mid-flight.
        frozenRef.current = {
          power: snap.power,
          center: snap.targetCenter,
          half: snap.halfWidth,
          serverPower: null,
        };
      }
      if (!g) return;
      const from = currentRestFrame(g, performance.now(), snap, reduced, 1);
      flightRef.current = new ShotFlight(g, { x: from.x, y: from.y, rot: from.rot }, { reducedMotion: reduced });
      plannedForRef.current = null;
      setHudFreeze({ ...hudLiveRef.current });
      setRevealed(false);
      setStalled(false);
      setFlying(true);
    },
    [reduced],
  );

  const liveHc = useHalfCourtShot({
    autoRefresh: !practice && !bonus,
    liveMeter: false,
    disabled: practice || Boolean(bonus),
    onRelease,
  });
  const practiceHc = useHalfCourtPractice({ liveMeter: false, onRelease });
  const getTrackWidth = useCallback(() => trackWRef.current || 320, []);
  const bonusHc = useHalfCourtBonus({
    enabled: Boolean(bonus),
    runRef: bonus?.runRef ?? '',
    getTrackWidth,
    liveMeter: false,
    onRelease,
  });
  const hc = bonus ? bonusHc : practice ? practiceHc : liveHc;
  getSnapRef.current = hc.getMeterSnapshot;
  const bonusRef = useRef(Boolean(bonus));
  bonusRef.current = Boolean(bonus);

  // Lock page scroll; tear down flight/timers on unmount so lag cannot persist.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      flightRef.current?.abort();
      flightRef.current = null;
      frozenRef.current = null;
      releaseSnapRef.current = null;
      plannedForRef.current = null;
    };
  }, []);

  // Layout: cover-fit the court in image space; derive hoop + ball rest from it.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const w = root.clientWidth;
      const h = root.clientHeight;
      if (!w || !h) return;
      const l = computeCourtLayout(w, h);
      const hud = root.querySelector<HTMLElement>('.hc-hud');
      const safeTop = hud ? parseFloat(getComputedStyle(hud).paddingTop) || 0 : 0;
      const controlsTop = shootPanelRef.current?.getBoundingClientRect().top ?? h * 0.8;
      const rootTop = root.getBoundingClientRect().top;
      const d = Math.round(Math.max(84, Math.min(w * 0.27, h * 0.135, 152)));
      const rest = { x: w / 2, y: controlsTop - rootTop - d * 0.62 - 6, d };
      const g = buildFlightGeometry(l, rest, safeTop + 64);
      geoRef.current = g;
      trackWRef.current = trackRef.current?.clientWidth ?? 0;
      if (zoneRef.current && trackWRef.current) {
        const half = hc.openSession?.targetHalfWidth ?? hc.state?.difficulty.targetHalfWidth ?? 0.02;
        zoneRef.current.style.width = `${half * 2 * trackWRef.current}px`;
      }
      setLayout(l);
      setGeo(g);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    if (shootPanelRef.current) ro.observe(shootPanelRef.current);
    window.addEventListener('orientationchange', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- zone width refreshed below
  }, []);

  const bankBefore = useBankBefore();
  const prizeRef = useRef<Element | null>(null);
  const freshPrize =
    !practice && !bonus && hc.confirmedResult?.ok && hc.confirmedResult.make
      ? Math.max(0, Math.round(hc.confirmedResult.prizeAwarded ?? 0))
      : 0;

  const halfWidth = hc.openSession?.targetHalfWidth ?? hc.state?.difficulty.targetHalfWidth ?? 0.02;
  useEffect(() => {
    if (zoneRef.current && trackWRef.current) {
      zoneRef.current.style.width = `${halfWidth * 2 * trackWRef.current}px`;
    }
  }, [halfWidth, layout]);

  // Auto-issue today's free attempt so the first press only has to arm.
  const { beginFree } = hc;
  const autoBeginReady =
    !practice &&
    !bonus &&
    Boolean(hc.state?.ok) &&
    !hc.openSession &&
    hc.freeAttemptsRemaining > 0 &&
    !hc.madeToday &&
    (hc.phase === 'idle' || hc.phase === 'ready');
  useEffect(() => {
    if (!autoBeginReady || beginBusy) return;
    if (performance.now() - autoBeganAtRef.current < 4000) return;
    autoBeganAtRef.current = performance.now();
    setBeginBusy(true);
    void beginFree().finally(() => setBeginBusy(false));
  }, [autoBeginReady, beginBusy, beginFree, practice, bonus]);

  // Practice: after the flight settles, roll a fresh local session (unlimited, no economy).
  const clearPracticeResult = hc.clearResult;
  const practiceResultKey = practice && hc.confirmedResult?.ok ? `${hc.confirmedResult.result}:${hc.confirmedResult.holdMs}` : null;
  useEffect(() => {
    if (bonus || !practice || !revealed || !practiceResultKey || flying) return;
    const t = window.setTimeout(() => {
      flightRef.current = null;
      frozenRef.current = null;
      setScoredKey(0);
      setScoredAmount(0);
      setHudFreeze(null);
      clearPracticeResult();
      setRevealed(true);
      setFlying(false);
      setStalled(false);
    }, 1200);
    return () => window.clearTimeout(t);
  }, [practice, revealed, practiceResultKey, flying, clearPracticeResult, bonus]);

  // Server-confirmed result → choose the flight branch (never before).
  useEffect(() => {
    const res = hc.confirmedResult;
    if (!res?.ok) return;
    const key = `${releaseSnapRef.current?.info.sessionId ?? res.holdMs}:${res.result}`;
    if (plannedForRef.current === key) return;
    plannedForRef.current = key;
    const meter = res.meter;
    const serverHold = res.holdMs ?? 0;
    const sessionKey = releaseSnapRef.current?.info.sessionId ?? key;
    const plan = meter
      ? planShot(Boolean(res.make), serverHold, meter, sessionKey)
      : { make: Boolean(res.make), style: res.make ? 'swish' : 'front-rim', side: 1, jitter: 0.5, errorHalfWidths: 0 } as const;

    // Keep the release-frozen meter visible; only annotate server power for diagnostics.
    if (meter && frozenRef.current) {
      const sp = halfCourtPower(serverHold, meter.chargeMs);
      frozenRef.current = {
        ...frozenRef.current,
        serverPower: DEV ? sp : null,
      };
    }
    setScoredAmount(res.prizeAwarded ?? 0);

    const rel = releaseSnapRef.current;
    const diag: ShotDiag = {
      at: new Date().toISOString(),
      clientHoldMs: Math.round(rel?.info.holdMs ?? res.clientHoldMs ?? 0),
      serverHoldMs: res.holdMs ?? null,
      beforeArm: Boolean(rel?.info.beforeArm),
      late: Boolean(res.late),
      clientInZone: rel?.snap?.inZone ?? null,
      make: Boolean(res.make),
      style: plan.style,
      errorHalfWidths: Number.isFinite(plan.errorHalfWidths) ? Number(plan.errorHalfWidths.toFixed(2)) : null,
    };
    if (DEV) {
      window.__hcShotDiag = [...(window.__hcShotDiag ?? []), diag].slice(-50);
      if (diag.clientInZone != null && diag.clientInZone !== diag.make) {
        console.warn('[halfcourt] meter/server disagreement', diag);
      }
    }

    const flight = flightRef.current;
    if (flight) {
      flight.setOutcome(plan);
    } else {
      setRevealed(true);
    }
  }, [hc.confirmedResult]);

  // Release failed before a result: drop the flight and return the ball.
  useEffect(() => {
    const flight = flightRef.current;
    if (!flight || !flight.waiting) return;
    if (hc.phase === 'ready' || hc.phase === 'idle' || hc.phase === 'error') {
      flight.abort();
      const msg = errorCopy(hc.error);
      if (msg) setToast(msg);
    }
  }, [hc.phase, hc.error]);

  useEffect(() => {
    if (revealed) setHudFreeze(null);
  }, [revealed]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const handleEvents = useCallback(
    (events: FlightEvent[]) => {
      for (const ev of events) {
        if (ev.type === 'rim') {
          playCue('ball_bounce', { gain: 0.45 + ev.strength * 0.4, rate: 1.42 });
          hapticLight();
          pulseClass(rimFrontRef.current, 'is-clank');
        } else if (ev.type === 'board') {
          playCue('ball_bounce', { gain: 0.4 + ev.strength * 0.4, rate: 0.82 });
          hapticLight();
        } else if (ev.type === 'floor') {
          playCue('ball_bounce', { gain: 0.2 + ev.strength * 0.45 });
        } else if (ev.type === 'net') {
          if (!reduced) pulseClass(rimFrontRef.current, 'is-swish');
          // Crisp nylon swish — synced to the ball through the net (not the old whoosh).
          playCue('net_swish', { gain: 0.72, rate: 1 });
        } else if (ev.type === 'score') {
          setHudFreeze(null);
          hapticSuccess();
          setScoredKey((k) => k + 1);
          // Premium achievement ~600ms after swish, with the reward reveal (no old bank settle).
          const revealMs = reduced ? 280 : 600;
          window.setTimeout(() => {
            playCue('shot_achieve', { gain: 0.85, rate: 1 });
            setRevealed(true);
          }, revealMs);
        } else if (ev.type === 'settled') {
          setRevealed(true);
        }
      }
    },
    [reduced],
  );

  // Single rAF at display refresh (≥60Hz). DOM writes only — no React state per frame.
  useEffect(() => {
    let raf = 0;
    let running = true;
    let lastStalled = false;
    const loop = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(loop);
      const g = geoRef.current;
      const flight = flightRef.current;
      const snap = getSnapRef.current();

      // Meter paint does not wait on court geometry — the green has to be on screen immediately.
      writeMeter(snap);
      if (!g) return;

      let frame: BallFrame;
      if (flight) {
        const r = flight.frame(now);
        frame = r.frame;
        if (r.events.length) handleEvents(r.events);
        const st = flight.stalled;
        if (st !== lastStalled) {
          lastStalled = st;
          setStalled(st);
        }
        if (r.done) {
          flightRef.current = null;
          restAppearAtRef.current = now + 180;
          lastStalled = false;
          setStalled(false);
          setFlying(false);
          setRevealed(true);
        }
      } else {
        const ramp = reduced ? 1 : Math.max(0, Math.min(1, (now - restAppearAtRef.current) / 320));
        const appear = restVisibleRef.current ? ramp : 0;
        // While frozen (post-release / result), keep rest ball still — no charge squash.
        const chargeSnap = frozenRef.current ? null : snap?.charging ? snap : null;
        frame = currentRestFrame(g, now, chargeSnap, reduced, appear);
      }
      writeBall(frame, g);
    };

    const writeBall = (f: BallFrame, g: FlightGeometry) => {
      const ball = ballRef.current;
      const spin = ballSpinRef.current;
      const shadow = shadowRef.current;
      if (!ball || !spin || !shadow) return;
      const base = g.rest.d;
      const k = f.d / base;
      const lift = (1 - f.sy) * f.d * 0.5;
      ball.style.transform = `translate3d(${f.x - base / 2}px, ${f.y - base / 2 + lift}px, 0) scale(${k * f.sx}, ${k * f.sy})`;
      ball.style.opacity = String(f.opacity);
      ball.style.zIndex = f.front ? '6' : '2';
      spin.style.transform = `rotate(${f.rot}deg)`;
      shadow.style.transform = `translate3d(${f.x - base * 0.55}px, ${f.shadowY - base * 0.11}px, 0) scale(${f.shadowScale})`;
      shadow.style.opacity = String(f.shadowOpacity);
    };

    const writeMeter = (snap: HalfCourtMeterSnapshot | null) => {
      const liveW = trackRef.current?.clientWidth ?? 0;
      if (liveW > 0) trackWRef.current = liveW;
      const W = trackWRef.current;
      const fill = fillRef.current;
      const zone = zoneRef.current;
      const needle = needleRef.current;
      const mark = markRef.current;
      if (!W || !fill || !zone || !needle || !mark) return;
      let power = 0;
      let center: number | null = null;
      let half = 0.02;
      let serverPower: number | null = null;
      // Frozen release wins until the next attempt clears it.
      if (frozenRef.current) {
        ({ power, center, half, serverPower } = frozenRef.current);
      } else if (snap) {
        power = snap.power;
        center = snap.targetCenter;
        half = snap.halfWidth;
      } else if (bonusRef.current) {
        // Signed-in bonus sessions arrive after auth + begin. Keep a visible green until then.
        center = 0.5;
        half = 0.02;
      }
      if (zone.style.width !== `${half * 2 * W}px`) {
        zone.style.width = `${half * 2 * W}px`;
      }
      fill.style.transform = `scaleX(${power})`;
      needle.style.transform = `translate3d(${power * W}px, 0, 0)`;
      if (center != null) {
        zone.style.transform = `translate3d(${(center - half) * W}px, 0, 0)`;
        zone.style.opacity = '1';
        zone.classList.toggle(
          'is-hit',
          bonusRef.current
            ? halfCourtMarkerOverlapsZone(power, center, half, W)
            : Math.abs(power - center) <= half,
        );
      } else {
        zone.style.opacity = '0';
      }
      if (serverPower != null && Math.abs(serverPower - power) > 0.004) {
        mark.style.transform = `translate3d(${serverPower * W}px, 0, 0)`;
        mark.style.opacity = '1';
      } else {
        mark.style.opacity = '0';
      }
    };

    raf = requestAnimationFrame(loop);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      flightRef.current?.abort();
      flightRef.current = null;
    };
  }, [handleEvents, reduced]);

  // Interrupted armed attempt: poll until the server resolves/expires it.
  const pending =
    Boolean(hc.openSession?.armed) &&
    !flying &&
    hc.phase !== 'charging' &&
    hc.phase !== 'resolving' &&
    !(bonus && bonusHc.settlementReady);
  const refreshState = hc.refresh;
  useEffect(() => {
    if (!pending) return;
    const id = window.setInterval(() => void refreshState(), 3000);
    return () => window.clearInterval(id);
  }, [pending, refreshState]);

  useEffect(() => {
    if (!bonus || bonusHc.settlementReady || bonusHc.phase !== 'resolving' || flying) return;
    const id = window.setTimeout(() => void bonusHc.refresh(), 900);
    return () => window.clearTimeout(id);
  }, [bonus, bonusHc, flying]);

  // Keep asking for the bonus session until the real green is on the meter.
  const bonusOpen = Boolean(bonus);
  const bonusSessionReady = Boolean(bonus && bonusHc.openSession);
  const bonusPhase = bonusHc.phase;
  const refreshBonus = bonusHc.refresh;
  const bonusSettled = bonusHc.settlementReady;
  useEffect(() => {
    if (!bonusOpen || bonusSessionReady || bonusSettled) return;
    if (bonusPhase !== 'loading' && bonusPhase !== 'error' && bonusPhase !== 'idle') return;
    const id = window.setTimeout(() => void refreshBonus(), 600);
    return () => window.clearTimeout(id);
  }, [bonusOpen, bonusSessionReady, bonusSettled, bonusPhase, refreshBonus]);

  // An unarmed session that sits past its TTL is voided server-side; pick that up.
  const openExpiresAt = hc.openSession && !hc.openSession.armed ? hc.openSession.expiresAt : null;
  useEffect(() => {
    if (!openExpiresAt) return;
    const ms = Date.parse(openExpiresAt) - Date.now();
    if (!Number.isFinite(ms)) return;
    const id = window.setTimeout(() => void refreshState(), Math.max(1000, ms + 1500));
    return () => window.clearTimeout(id);
  }, [openExpiresAt, refreshState]);

  // Escape closes (capture so the Coach's Clipboard underneath stays open).
  const charging = hc.phase === 'charging';

  // Buzz for exactly as long as the shot is held. `onRelease` stops it first; the cleanup
  // covers cancel, a failed press and leaving the screen.
  useEffect(() => {
    if (!charging) return;
    hapticHoldStart();
    return hapticHoldStop;
  }, [charging]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (charging) return;
      if (bonus) void finishSkipRef.current();
      else onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [bonus, charging, onClose]);

  const finishSkip = useCallback(async () => {
    if (!bonus) {
      onClose();
      return;
    }
    if (charging || flying || bonusHc.difficultyLocked) return;
    const ok = await bonusHc.skip();
    if (ok) bonus.onDone(0, bonusHc.confirmedResult?.result === 'miss' ? 'missed' : 'skipped');
  }, [bonus, bonusHc, charging, flying, onClose]);
  const finishSkipRef = useRef(finishSkip);
  finishSkipRef.current = finishSkip;

  const rollover = bonus ? (bonusHc.rolloverAmount ?? bonus.rollover) : 0;

  const state = hc.state;
  const shotToday = hc.lastResult != null;
  const liveTodayPrize = hc.madeToday
    ? hc.lastPrizeAwarded || halfCourtPrizeForStreak(hc.displayStreak)
    : shotToday
      ? halfCourtPrizeForStreak(hc.displayStreak)
      : hc.openSession?.prizeAmount ?? state?.nextPrize ?? halfCourtPrizeForStreak(hc.streak + 1);
  // The confirmed state lands mid-flight; hold the HUD until the ball tells the story.
  const liveDay = practice ? 1 : shotToday ? Math.max(1, hc.displayStreak) : Math.max(1, hc.streak + 1);
  const liveHud: HudValues = { prize: liveTodayPrize, streak: hc.displayStreak, made: hc.madeToday, day: liveDay };
  const hud = hudFreeze ?? liveHud;
  const todayPrize = hud.prize;
  const ladderIndex = Math.max(1, hud.day ?? liveDay) - 1;
  // Keep five days visible, moving the window forward as the streak grows.
  const ladderStart = Math.max(0, ladderIndex - 2);
  const ladderSteps = HALFCOURT_PRIZE_LADDER_USD.map((_, i) => {
    const index = ladderStart + i;
    return { index, prize: halfCourtPrizeForStreak(index + 1) };
  });
  const tomorrowPrize = halfCourtPrizeForStreak(ladderIndex + 2);
  const streakShown = hud.streak;
  hudLiveRef.current = liveHud;

  let view: View;
  if (!hc.enabled) view = 'unavailable';
  else if (state && !state.ok) view = state.error === 'auth_required' ? 'signin' : 'unavailable';
  else if (!state) view = hc.phase === 'error' ? 'unavailable' : 'loading';
  else if (flying || charging || hc.phase === 'resolving' || !revealed) view = 'shoot';
  else if (bonus && bonusHc.settlementReady && revealed) {
    view = hc.confirmedResult?.make ? 'made' : 'missed';
  } else if (pending) view = 'pending';
  else if (hc.openSession) view = 'shoot';
  else if (!bonus && hc.madeToday) view = 'made';
  else if (!bonus && hc.lastResult === 'miss' && hc.secondChanceRemaining > 0) view = 'missed';
  else if (hc.freeAttemptsRemaining > 0) view = 'shoot';
  else view = 'done';

  const showRetry = view === 'missed' && hc.secondChanceRemaining > 0;
  const insufficientCoins = hc.error === 'insufficient_coins' || hc.error === 'coin_post_failed';

  const restVisible = view === 'shoot' && !!hc.openSession;
  useEffect(() => {
    if (restVisible && !restVisibleRef.current && !flightRef.current) {
      restAppearAtRef.current = performance.now();
    }
    restVisibleRef.current = restVisible;
  }, [restVisible]);

  const canPress =
    view === 'shoot' &&
    !flying &&
    !!hc.openSession &&
    !hc.openSession.armed &&
    (hc.phase === 'ready' || hc.phase === 'idle' || hc.phase === 'error');

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canPress) return;
    frozenRef.current = null;
    setScoredKey(0);
    setScoredAmount(0);
    // Arm first so the server plausibility clock starts with the press.
    hc.pressShoot();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported */
    }
    window.setTimeout(unlockGameAudio, 0);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    void hc.releaseShoot();
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      if (!canPress) return;
      frozenRef.current = null;
      hc.pressShoot();
      window.setTimeout(unlockGameAudio, 0);
    }
  };
  const onKeyUp = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      void hc.releaseShoot();
    }
  };

  const takeSecondChance = async () => {
    if (beginBusy) return;
    unlockGameAudio();
    hapticSelection();
    setBeginBusy(true);
    const ok = await hc.beginCoinSecondChance();
    setBeginBusy(false);
    if (ok) {
      flightRef.current = null;
      frozenRef.current = null;
      plannedForRef.current = null;
      releaseSnapRef.current = null;
      setScoredKey(0);
      setScoredAmount(0);
      setHudFreeze(null);
      setFlying(false);
      setStalled(false);
      setRevealed(true);
      setToast(null);
    }
  };

  const goToShop = () => {
    unlockGameAudio();
    hapticTap();
    if (bonus) bonus.onDone(0, 'missed');
    else onClose();
    requestOpenShop();
  };

  useEffect(() => {
    if (hc.error === 'insufficient_coins' || hc.error === 'coin_post_failed') {
      setToast(errorCopy(hc.error));
    }
  }, [hc.error]);

  const stageStyle: CSSProperties | undefined = layout
    ? {
        width: HALFCOURT_ART.width,
        height: HALFCOURT_ART.height,
        transform: `translate3d(${layout.ox}px, ${layout.oy}px, 0) scale(${layout.scale})`,
      }
    : { opacity: 0 };
  const rf = HALFCOURT_ART.rimFront;
  const ballBase = geo?.rest.d ?? 110;

  return (
    <div
      ref={rootRef}
      className={`hc-shot${reduced ? ' is-reduced' : ''}${flying ? ' is-flying' : ''}${practice ? ' is-practice' : ''}${bonus ? ' is-bonus' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={bonus ? 'Half-Court bonus shot' : practice ? 'Half-Court Shot practice' : 'Daily Shot'}
      data-view={view}
      data-practice={practice ? '1' : undefined}
      data-bonus={bonus ? '1' : undefined}
      onContextMenu={(e) => e.preventDefault()}
      onSelectCapture={(e) => e.preventDefault()}
    >
      <div className="hc-stage hc-stage--court" style={stageStyle} aria-hidden>
        <img className="hc-court" src={COURT_SRC} alt="" width={576} height={1024} draggable={false} decoding="async" />
      </div>
      <div className="hc-light" aria-hidden />

      <div ref={shadowRef} className="hc-shadow" style={{ width: ballBase * 1.1, height: ballBase * 0.22 }} aria-hidden />
      <div ref={ballRef} className="hc-ball" style={{ width: ballBase, height: ballBase }} aria-hidden>
        <img ref={ballSpinRef} src={BALL_SRC} alt="" draggable={false} decoding="async" />
      </div>

      <div className="hc-stage hc-stage--rim" style={stageStyle} aria-hidden>
        <div
          ref={rimFrontRef}
          className="hc-rimfront"
          style={{ left: rf.left, top: rf.top, width: rf.width, height: rf.height }}
        >
          <img src={RIM_FRONT_SRC} alt="" width={rf.width} height={rf.height} draggable={false} />
        </div>
      </div>

      <div className="hc-vignette" aria-hidden />

      {scoredKey > 0 && geo ? (
        <div
          key={scoredKey}
          className="hc-score"
          style={
            {
              left: geo.hoop.x,
              top: geo.hoop.y,
              '--hc-board-rise': `${geo.hoop.y - (layout ? layout.oy + HALFCOURT_ART.board.topY * layout.scale : geo.hoop.y - 64) + 22}px`,
            } as CSSProperties
          }
          aria-hidden
        >
          <span className="hc-score__ring" />
          <span className="hc-score__sparks">
            {Array.from({ length: 10 }, (_, i) => (
              <i key={i} style={{ '--a': `${i * 36 + 8}deg`, '--d': `${0.55 + (i % 3) * 0.18}` } as CSSProperties} />
            ))}
          </span>
          <strong className="hc-score__amt">+{bonus ? formatCash(scoredAmount) : formatPrize(scoredAmount || todayPrize)}</strong>
        </div>
      ) : null}

      <header className="hc-hud">
        {bonus ? (
          <>
            <div className="hc-hud__bar">
              <span aria-hidden />
              <h1 className="hc-title">Bonus Shot</h1>
              <button
                type="button"
                className="hc-bonus__skip ui-tap"
                disabled={charging || flying || bonusHc.difficultyLocked}
                onClick={() => {
                  void finishSkip();
                }}
              >
                Skip
              </button>
            </div>

            <div className="hc-prize">
              <span className="hc-prize__label">Make it and win</span>
              <strong className="hc-prize__amt">{formatPrize(bonusHc.todaysPrize || classicBonusPrize(bonusHc.difficulty))}</strong>
            </div>

            <div className="hc-diff" role="radiogroup" aria-label="Shot difficulty">
              {(['easy', 'medium', 'hard'] as ClassicBonusDifficulty[]).map((d) => {
                const spec = CLASSIC_BONUS_DIFFICULTIES[d];
                const selected = bonusHc.difficulty === d;
                const locked = bonusHc.difficultyLocked || charging || flying;
                return (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={locked}
                    className={`hc-diff__card${selected ? ' is-on' : ''}`}
                    onClick={() => {
                      if (locked) return;
                      hapticSelection();
                      void bonusHc.setDifficulty(d);
                    }}
                  >
                    <span className="hc-diff__name">{spec.label}</span>
                    <span className="hc-diff__prize">{formatPrize(spec.prize)}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <div className="hc-hud__bar">
              <button
                type="button"
                className="hc-back ui-tap"
                onClick={onClose}
                disabled={charging}
                aria-label="Back"
              >
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M15 5 8 12l7 7" />
                </svg>
              </button>
              <h1 className="hc-title">
                {practice ? 'Practice Shot' : 'Daily Shot'}
              </h1>
              {practice ? (
                <div className="hc-streak is-on hc-streak--practice" aria-label="Practice mode">
                  <span className="hc-streak__n">∞</span>
                </div>
              ) : (
                <div className={`hc-streak${streakShown > 0 ? ' is-on' : ''}`} aria-label={`${streakShown}-day streak`}>
                  <Flame lit={streakShown > 0} />
                  <span className="hc-streak__n">{streakShown}</span>
                </div>
              )}
            </div>

            <div className="hc-prize">
              <span className="hc-prize__label">
                {practice ? 'Practice prize' : hud.made ? 'Banked today' : 'Today’s prize'}
              </span>
              <strong className="hc-prize__amt">{formatPrize(todayPrize)}</strong>
            </div>

            <ol className="hc-ladder" aria-label="Streak prizes">
              {ladderSteps.map(({ index: i, prize: v }) => (
                <li
                  key={i}
                  className={`hc-ladder__step${i < ladderIndex ? ' is-past' : ''}${i === ladderIndex ? ' is-now' : ''}`}
                >
                  <span className="hc-ladder__day">{`Day ${i + 1}`}</span>
                  <span className="hc-ladder__amt">{formatPrize(v)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </header>

      {stalled ? (
        <p className="hc-confirm" role="status">
          Checking your shot…
        </p>
      ) : null}

      <footer className="hc-controls">
        {toast ? (
          <p className="hc-toast" role="status">
            {toast}
          </p>
        ) : null}

        <div
          ref={shootPanelRef}
          className={`hc-panel hc-panel--shoot${view === 'shoot' || view === 'loading' ? ' is-on' : ''}`}
          aria-hidden={view !== 'shoot'}
        >
          <div className="hc-meter">
            <div ref={trackRef} className="hc-meter__track">
              <div ref={fillRef} className="hc-meter__fill" />
              <i className="hc-meter__ticks" aria-hidden />
              <div ref={markRef} className="hc-meter__mark" />
            </div>
            <div ref={zoneRef} className="hc-meter__zone" />
            <div ref={needleRef} className="hc-meter__needle" />
          </div>
          <p className="hc-hint">
            {bonus && !bonusHc.difficultyLocked
              ? 'Harder shots move faster. Let go in the green.'
              : 'Hold the button, then let go in the green.'}
            {bonus ? (
              <small>
                {rollover > 0 ? `Miss and you still keep your ${formatCash(rollover)} rollover.` : 'A miss costs you nothing.'}
              </small>
            ) : null}
          </p>
          <button
            type="button"
            className={`hc-shoot${charging ? ' is-charging' : ''}`}
            disabled={!canPress && !charging}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => hc.cancelCharge()}
            onLostPointerCapture={() => {
              if (charging) void hc.releaseShoot();
            }}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span className="hc-shoot__label">{charging ? 'Let go to shoot' : 'Hold to shoot'}</span>
          </button>
        </div>

        {bonus && view === 'made' && bonusHc.settlementReady ? (
          <BonusEarnedPanel
            made
            shotBonus={bonusHc.settledBonus}
            reduceMotion={getPrefersReducedMotion()}
          >
            <button
              type="button"
              className="hc-ghost ui-tap"
              onClick={() => bonus.onDone(bonusHc.settledBonus, 'made')}
            >
              Continue
            </button>
          </BonusEarnedPanel>
        ) : null}

        {bonus && view === 'missed' && bonusHc.settlementReady ? (
          <BonusEarnedPanel
            made={false}
            shotBonus={0}
            reduceMotion={getPrefersReducedMotion()}
          >
            {showRetry ? (
              <div className="hc-coins">
                <CoinBalance />
              </div>
            ) : null}
            {showRetry ? (
              <button
                type="button"
                className="hc-shoot hc-shoot--chance"
                disabled={beginBusy}
                onClick={() => void takeSecondChance()}
              >
                <span className="hc-shoot__label">Try again</span>
                <span className="hc-shoot__cost">
                  <RunCoinIcon size={22} glint={false} />
                  {hc.secondChanceCoins}
                </span>
              </button>
            ) : null}
            {insufficientCoins ? (
              <button type="button" className="hc-ghost ui-tap" onClick={goToShop}>
                Get coins
              </button>
            ) : null}
            <button
              type="button"
              className={`hc-text ui-tap${showRetry ? '' : ' hc-text--primary'}`}
              onClick={() => bonus.onDone(0, 'missed')}
            >
              Continue
            </button>
          </BonusEarnedPanel>
        ) : null}

        {!bonus && view === 'made' ? (
          <div className="hc-panel is-on hc-result hc-result--made">
            <span className="hc-result__kicker">{revealed && hc.confirmedResult ? 'Shot made' : 'Shot made today'}</span>
            <strong
              className="hc-result__money"
              ref={(el) => {
                prizeRef.current = el;
              }}
            >
              +{formatPrize(hc.lastPrizeAwarded || todayPrize)}
            </strong>
            {freshPrize > 0 ? (
              <BankDeposit
                amount={freshPrize}
                confirmed
                balanceBefore={bankBefore}
                sourceRef={prizeRef}
                play={view === 'made'}
              />
            ) : (
              <span className="hc-result__sub">Added to your Bank</span>
            )}
            <TomorrowLine prize={tomorrowPrize} ms={hc.resetCountdownMs} />
            <button type="button" className="hc-ghost ui-tap" onClick={onClose}>
              Done
            </button>
          </div>
        ) : null}

        {!bonus && view === 'missed' ? (
          <div className="hc-panel is-on hc-result hc-result--miss">
            <strong className="hc-result__title">Missed</strong>
            <span className="hc-result__streak">
              <Flame lit /> Your {Math.max(1, hc.displayStreak)}-day streak is safe
            </span>
            {showRetry ? (
              <div className="hc-coins">
                <CoinBalance />
              </div>
            ) : null}
            {showRetry ? (
              <button
                type="button"
                className="hc-shoot hc-shoot--chance"
                disabled={beginBusy}
                onClick={() => void takeSecondChance()}
              >
                <span className="hc-shoot__label">Try again</span>
                <span className="hc-shoot__cost">
                  <RunCoinIcon size={22} glint={false} />
                  {hc.secondChanceCoins}
                  <em className="hc-shoot__left">{hc.secondChanceRemaining} left</em>
                </span>
              </button>
            ) : null}
            {insufficientCoins ? (
              <button type="button" className="hc-ghost ui-tap" onClick={goToShop}>
                Get coins
              </button>
            ) : null}
            <button type="button" className="hc-text ui-tap" onClick={onClose}>
              Continue
            </button>
          </div>
        ) : null}

        {view === 'done' ? (
          <div className="hc-panel is-on hc-result hc-result--done">
            <strong className="hc-result__title">{hc.lastResult === 'miss' ? 'Back tomorrow' : 'Come back tomorrow'}</strong>
            {hc.lastResult === 'miss' ? (
              <span className="hc-result__streak">
                <Flame lit /> Your {Math.max(1, hc.displayStreak)}-day streak is safe
              </span>
            ) : null}
            <TomorrowLine prize={tomorrowPrize} ms={hc.resetCountdownMs} big />
            <button type="button" className="hc-ghost ui-tap" onClick={onClose}>
              Done
            </button>
          </div>
        ) : null}

        {view === 'pending' ? (
          <div className="hc-panel is-on hc-result hc-result--pending" role="status">
            <span className="hc-spinner" aria-hidden />
            <strong className="hc-result__title hc-result__title--sm">Confirming your shot</strong>
            <span className="hc-result__sub">Your last attempt was interrupted.</span>
          </div>
        ) : null}

        {view === 'signin' || view === 'unavailable' ? (
          <div className="hc-panel is-on hc-result">
            <strong className="hc-result__title hc-result__title--sm">
              {view === 'signin' ? 'Sign in to shoot' : 'Shot unavailable'}
            </strong>
            <button
              type="button"
              className="hc-ghost ui-tap"
              onClick={() => {
                if (bonus) onClose();
                else onClose();
              }}
            >
              Back
            </button>
          </div>
        ) : null}
      </footer>
    </div>
  );
}

function TomorrowLine({ prize, ms, big }: { prize: number; ms: number; big?: boolean }) {
  return (
    <div className={`hc-tomorrow${big ? ' is-big' : ''}`}>
      <span className="hc-tomorrow__col">
        <span className="hc-tomorrow__label">Tomorrow</span>
        <strong className="hc-tomorrow__prize">{formatPrize(prize)}</strong>
      </span>
      <span className="hc-tomorrow__rule" aria-hidden />
      <span className="hc-tomorrow__col">
        <span className="hc-tomorrow__label">Resets in</span>
        <strong className="hc-tomorrow__clock">{formatClock(ms)}</strong>
      </span>
    </div>
  );
}

function pulseClass(el: HTMLElement | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  const clear = () => {
    el.classList.remove(cls);
    el.removeEventListener('animationend', clear);
  };
  el.addEventListener('animationend', clear);
}

/** Ball resting in the foreground: idle breathing, pulled down while charging. */
function currentRestFrame(
  g: FlightGeometry,
  now: number,
  snap: HalfCourtMeterSnapshot | null,
  reduced: boolean,
  appear: number,
): BallFrame {
  const { rest } = g;
  const t = now / 1000;
  const bob = reduced ? 0 : Math.sin(t * 2.1) * 0.5 + 0.5; // 0..1
  const sway = reduced ? 0 : Math.sin(t * 0.9) * 4;
  const p = snap ? 1 - Math.pow(1 - Math.min(1, snap.power), 2) : 0;
  const hover = rest.d * 0.035 * bob * (1 - p);
  const pull = rest.d * 0.05 * p;
  const sy = 1 - 0.07 * p;
  const sx = 1 + 0.045 * p;
  const pop = 0.9 + 0.1 * appear;
  return {
    x: rest.x,
    y: rest.y - hover + pull,
    d: rest.d * pop,
    rot: sway - 16 * p,
    sx,
    sy,
    opacity: appear,
    front: true,
    shadowY: g.restFloorY + rest.d * 0.04,
    shadowOpacity: (0.62 - 0.14 * bob * (1 - p) + 0.12 * p) * appear,
    shadowScale: 1 - 0.07 * bob * (1 - p) + 0.08 * p,
  };
}
