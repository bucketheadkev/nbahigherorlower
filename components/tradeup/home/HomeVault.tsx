'use client';

import {
  useRef,
  type MouseEventHandler,
  type PointerEvent as ReactPointerEvent,
  type PointerEventHandler,
} from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import { useProgression } from '@/hooks/useProgression';
import { formatCash } from '@/lib/tradeup/bank';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import {
  BANK_STEP_COINS,
  bankMilestoneDef,
  bankStepsForPeak,
  formatBankStepLabel,
} from '@/lib/tradeup/progression/config';
import { ROLLOVER_GOAL } from '@/lib/tradeup/rollover';
import { RunCoinIcon } from '../xp/RunCoinIcon';

gsap.registerPlugin(useGSAP);

/** Upward flick that counts as a tip-off (px of travel, or px/ms of release speed). */
const TIP_DISTANCE = 64;
const TIP_SPEED = 0.55;
const TAP_SLOP = 8;

/** Rail ticks at each $250M Bank milestone inside the $1B cycle. */
const RAIL_TICKS = [0.25, 0.5, 0.75] as const;
const FINAL_STEP_COINS = BANK_STEP_COINS[BANK_STEP_COINS.length - 1];

function GiftIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" width="12" height="12" aria-hidden>
      <rect x="1.6" y="5.2" width="12.8" height="3.2" rx="0.8" fill="currentColor" />
      <rect x="2.6" y="8.4" width="10.8" height="6.2" rx="0.9" fill="currentColor" opacity="0.82" />
      <rect x="7.1" y="5.2" width="1.8" height="9.4" fill="#ffffff" opacity="0.9" />
      <path
        d="M8 5.1C6.9 3 4.6 2.2 4 3.3c-.6 1.1 1.4 1.9 4 1.8Zm0 0c1.1-2.1 3.4-2.9 4-1.8.6 1.1-1.4 1.9-4 1.8Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrophyIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" width="11" height="11" aria-hidden>
      <path d="M4.6 2.2h6.8v2.6a3.4 3.4 0 0 1-6.8 0V2.2Z" fill="currentColor" />
      <path
        d="M4.6 3.2H2.6v.7a2.2 2.2 0 0 0 2.2 2.2M11.4 3.2h2v.7a2.2 2.2 0 0 1-2.2 2.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path d="M8 8.4v2.4M5.4 13.6h5.2l-.5-2.8H5.9Z" fill="currentColor" />
    </svg>
  );
}

interface HomeVaultProps {
  /** Splash is gone — counter + rail run once the hero has landed. */
  revealed?: boolean;
  /** Blocks the ball while Home is already launching a run. */
  locked?: boolean;
  onOpenBoard?: MouseEventHandler<HTMLButtonElement>;
  onOpenWall?: MouseEventHandler<HTMLButtonElement>;
  /** Ball was flicked upward — start a Classic run. */
  onTipOff?: () => void;
  /** Ball hit the floor during a dribble — `gain` is 1 for the hard bounce, lower for the rebound. */
  onDribble?: (gain: number) => void;
  onPressIn?: PointerEventHandler<HTMLButtonElement>;
  onPressOut?: PointerEventHandler<HTMLButtonElement>;
}

/**
 * Home hero — the game ball on the centre circle. Tap to dribble, flick up to tip off a run.
 * Bank readout (amount + rail toward $1B) opens the Bank board; Wall of Fame opens the wall preview.
 */
export function HomeVault({
  revealed = true,
  locked = false,
  onOpenBoard,
  onOpenWall,
  onTipOff,
  onDribble,
  onPressIn,
  onPressOut,
}: HomeVaultProps) {
  const { t } = useLocale();
  const { state } = useAccountAuth();
  const progression = useProgression();
  const balance = useBankBalance(state.status);
  const pending = balance == null;
  const fill = pending ? 0 : Math.min(1, Math.max(0, balance / ROLLOVER_GOAL));
  const hasFill = !pending && fill > 0.004;
  const pct = pending ? null : Math.min(100, Math.max(0, Math.round(fill * 100)));

  /** Next unclaimed $250M Bank step — prefer claimable, else first step after live peak. */
  const nextReward = (() => {
    const readyBank = progression.claimable.find((r) => r.kind === 'bank');
    if (readyBank) {
      return { label: formatBankStepLabel(readyBank), coins: readyBank.coins, ready: true };
    }
    const livePeak = Math.max(progression.bankPeak, balance ?? 0);
    let nextIdx = Math.max(progression.bankBaseline, bankStepsForPeak(livePeak)) + 1;
    while (progression.claimed.has(`bank:${nextIdx}`)) nextIdx += 1;
    const def = bankMilestoneDef(nextIdx) ?? progression.nextBankMilestone;
    return def ? { label: formatBankStepLabel(def), coins: def.coins, ready: false } : null;
  })();

  const rootRef = useRef<HTMLDivElement>(null);
  const countRef = useRef({ v: 0, p: 0 });
  const swept = useRef(false);
  const drag = useRef<{ id: number; y0: number; t0: number; y: number; t: number; vy: number } | null>(null);
  const flying = useRef(false);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  const { contextSafe } = useGSAP(
    () => {
      const root = rootRef.current;
      const meter = root?.querySelector<HTMLElement>('.rh9-vault__meter');
      const value = root?.querySelector<HTMLElement>('.rh9-vault__value');
      const pctEl = root?.querySelector<HTMLElement>('.rh9-vault__pct');
      const target = pending ? 0 : balance;
      const count = countRef.current;
      /* One driver for fill width, the riding % tag, and the count-up so they never drift. */
      const write = () => {
        const p = Math.min(1, Math.max(0, count.p));
        meter?.style.setProperty('--p', String(p > 0.004 ? Math.max(p, 0.02) : 0));
        if (pctEl) pctEl.textContent = `${Math.round(p * 100)}%`;
        if (value) value.textContent = pending ? '—' : formatCash(Math.round(count.v));
      };

      if (!revealed) {
        count.v = 0;
        count.p = 0;
        write();
        return;
      }
      if (getPrefersReducedMotion() || pending) {
        count.v = target;
        count.p = fill;
        write();
        return;
      }
      const first = !swept.current;
      swept.current = true;
      gsap.to(count, {
        v: target,
        p: fill,
        duration: first ? 2.1 : 1,
        delay: first ? 1.3 : 0,
        ease: 'power3.inOut',
        onUpdate: write,
        overwrite: 'auto',
      });
    },
    { scope: rootRef, dependencies: [revealed, pending, balance, fill] },
  );

  const parts = () => {
    const root = rootRef.current;
    return {
      btn: root?.querySelector<HTMLElement>('.rh9-vault__ball-btn') ?? null,
      ball: root?.querySelector<HTMLElement>('.rh9-vault__ball') ?? null,
      pool: root?.querySelector<HTMLElement>('.rh9-vault__pool') ?? null,
    };
  };

  /*
   * Gravity-correct dribble: quad-in falls, quad-out rises, squash only at floor contact.
   * One live timeline — a new tap kills the old one and continues from wherever the ball is,
   * so rapid taps never stack competing tweens (the old jitter).
   */
  const dribbleTl = useRef<gsap.core.Timeline | null>(null);
  const dribble = contextSafe(() => {
    const { btn, ball, pool } = parts();
    if (getPrefersReducedMotion() || !btn || !ball || !pool) {
      onDribble?.(1);
      hapticLight();
      return;
    }
    dribbleTl.current?.kill();
    const contact = (gain: number, heavy: boolean) => () => {
      onDribble?.(gain);
      if (heavy) hapticLight();
    };
    gsap.killTweensOf([btn, pool]);
    dribbleTl.current = gsap
      .timeline()
      .to(btn, { y: 10, scaleX: 1, scaleY: 1, duration: 0.09, ease: 'power2.in' }, 0)
      .add(contact(1, true), 0.09)
      .to(btn, { scaleX: 1.08, scaleY: 0.9, duration: 0.045, ease: 'power1.out' }, 0.09)
      .to(btn, { y: -54, duration: 0.3, ease: 'power2.out' }, 0.135)
      .to(btn, { scaleX: 1, scaleY: 1, duration: 0.16, ease: 'sine.out' }, 0.135)
      .to(btn, { y: 6, duration: 0.27, ease: 'power2.in' }, 0.435)
      .add(contact(0.3, false), 0.705)
      .to(btn, { scaleX: 1.04, scaleY: 0.95, duration: 0.04, ease: 'power1.out' }, 0.705)
      .to(btn, { y: -11, duration: 0.15, ease: 'power2.out' }, 0.745)
      .to(btn, { scaleX: 1, scaleY: 1, duration: 0.1, ease: 'sine.out' }, 0.745)
      .to(btn, { y: 0, duration: 0.14, ease: 'power2.in' }, 0.895)
      .to(pool, { scale: 1.08, autoAlpha: 1, duration: 0.09, ease: 'power2.in' }, 0)
      .to(pool, { scale: 0.62, autoAlpha: 0.5, duration: 0.3, ease: 'power2.out' }, 0.135)
      .to(pool, { scale: 1.04, autoAlpha: 1, duration: 0.27, ease: 'power2.in' }, 0.435)
      .to(pool, { scale: 0.92, autoAlpha: 0.88, duration: 0.15, ease: 'power2.out' }, 0.745)
      .to(pool, { scale: 1, autoAlpha: 1, duration: 0.14, ease: 'power2.in' }, 0.895)
      .to(ball, { rotation: '+=36', duration: 0.9, ease: 'power2.out' }, 0.09);
  });

  const springBack = contextSafe(() => {
    const { btn, pool } = parts();
    gsap.to(btn, { y: 0, scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)', overwrite: 'auto' });
    gsap.to(pool, { scale: 1, autoAlpha: 1, duration: 0.4, ease: 'power2.out', overwrite: 'auto' });
  });

  const tipOff = contextSafe(() => {
    flying.current = true;
    dribbleTl.current?.kill();
    hapticMedium();
    const { btn, ball, pool } = parts();
    if (getPrefersReducedMotion() || !btn || !ball || !pool) {
      onTipOff?.();
      flying.current = false;
      return;
    }
    const rise = -(btn.getBoundingClientRect().bottom + 40);
    gsap
      .timeline({
        onComplete: () => {
          gsap.set(btn, { y: -260, scale: 1 });
          gsap.set(pool, { scale: 0.3, autoAlpha: 0 });
          gsap
            .timeline({ delay: 0.9, onComplete: () => void (flying.current = false) })
            .to(btn, { y: 0, duration: 0.9, ease: 'bounce.out' })
            .to(pool, { scale: 1, autoAlpha: 1, duration: 0.9, ease: 'bounce.out' }, 0);
        },
      })
      .to(btn, { y: rise, scale: 0.56, duration: 0.5, ease: 'power2.in', overwrite: 'auto' })
      .to(ball, { rotation: '-=540', duration: 0.5, ease: 'power1.in' }, 0)
      .to(pool, { scale: 0.3, autoAlpha: 0, duration: 0.35, ease: 'power2.out', overwrite: 'auto' }, 0)
      .add(() => onTipOff?.(), 0.16);
  });

  const onDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || flying.current || lockedRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    drag.current = { id: e.pointerId, y0: e.clientY, t0: now, y: e.clientY, t: now, vy: 0 };
  };

  const onMove = contextSafe((e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.t);
    d.vy = d.vy * 0.4 + ((e.clientY - d.y) / dt) * 0.6;
    d.y = e.clientY;
    d.t = now;
    if (getPrefersReducedMotion()) return;
    const dy = e.clientY - d.y0;
    const { btn, pool } = parts();
    const y = dy < 0 ? Math.max(-130, dy * 0.62) : dy * 0.14;
    const lift = Math.min(1, Math.max(0, -y / 130));
    gsap.set(btn, { y, scale: 1 + lift * 0.05 });
    gsap.set(pool, { scale: 1 - lift * 0.35, autoAlpha: 1 - lift * 0.45 });
  });

  const onUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const dy = e.clientY - d.y0;
    const quick = performance.now() - d.t0 < 320;
    if (!lockedRef.current && (dy < -TIP_DISTANCE || (dy < -20 && d.vy < -TIP_SPEED))) {
      tipOff();
    } else if (Math.abs(dy) < TAP_SLOP && quick) {
      dribble();
    } else {
      springBack();
    }
  };

  const onCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    springBack();
  };

  return (
    <div ref={rootRef} className={`rh9-vault${hasFill ? ' has-fill' : ''}${pending ? ' is-pending' : ''}`}>
      <div className="rh9-vault__dial">
        <span className="rh9-vault__pool" aria-hidden>
          <span className="rh9-vault__shadow" />
        </span>
        <button
          type="button"
          className="rh9-vault__ball-btn"
          aria-label={t('home.tipOffHint')}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onCancel}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span className="rh9-vault__orb">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="rh9-vault__ball"
              src="/images/home-v9/rh9-ball.webp"
              alt=""
              width={720}
              height={720}
              draggable={false}
            />
            <span className="rh9-vault__ball-light" />
          </span>
        </button>
      </div>

      <div className="rh9-vault__readout">
        <button
          type="button"
          className="rh9-vault__bank rh9-press"
          aria-label={`${t('home.bankProgressLabel')}${pct != null ? ` · ${pct}%` : ''}`}
          onClick={onOpenBoard}
          onPointerDown={onPressIn}
          onPointerUp={onPressOut}
          onPointerLeave={onPressOut}
          onPointerCancel={onPressOut}
        >
          <span className="rh9-vault__label">{t('home.bankMoneyTitle')}</span>
          <span className="rh9-vault__value">{pending ? '—' : formatCash(0)}</span>
          <span className="rh9-vault__track" aria-hidden>
            <span className="rh9-vault__meter">
              {pending ? null : <span className="rh9-vault__pct">0%</span>}
              <span className="rh9-vault__rail">
                <span className="rh9-vault__rail-fill">
                  <span className="rh9-vault__rail-head" />
                </span>
                {RAIL_TICKS.map((at) => (
                  <span
                    key={at}
                    className={`rh9-vault__tick${!pending && fill >= at ? ' is-passed' : ''}`}
                    style={{ left: `${at * 100}%` }}
                  />
                ))}
              </span>
            </span>
            <span className={`rh9-vault__goal${!pending && fill >= 1 ? ' is-reached' : ''}`}>
              <TrophyIcon className="rh9-vault__goal-icon" />
              $1B
            </span>
          </span>
        </button>
        <div className="rh9-vault__rewards">
          {nextReward ? (
            <span className={`rh9-vault__reward rh9-vault__reward--next${nextReward.ready ? ' is-ready' : ''}`}>
              <GiftIcon className="rh9-vault__gift" />
              <span className="rh9-vault__reward-kicker">
                {nextReward.ready ? t('home.railReady') : t('home.railNext')}
              </span>
              <span className="rh9-vault__reward-amt">{nextReward.label}</span>
              <span className="rh9-vault__reward-coins">
                +{nextReward.coins.toLocaleString('en-US')}
                <RunCoinIcon className="rh9-vault__coin" size={11} glint={false} />
              </span>
            </span>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="rh9-vault__reward rh9-vault__reward--final rh9-press"
            aria-label={`${t('home.wallOfFame')}. ${t('home.wallOfFameBlurb')}`}
            onClick={onOpenWall}
            onPointerDown={onPressIn}
            onPointerUp={onPressOut}
            onPointerLeave={onPressOut}
            onPointerCancel={onPressOut}
          >
            <span className="rh9-vault__reward-kicker">{t('home.railFinal')}</span>
            <span className="rh9-vault__reward-coins">
              +{FINAL_STEP_COINS.toLocaleString('en-US')}
              <RunCoinIcon className="rh9-vault__coin" size={11} glint={false} />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
