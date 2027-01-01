'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { formatCash } from '@/lib/tradeup/bank';
import { playBankCashSound, stopFinalTotalSettleSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { ROLLOVER_GOAL } from '@/lib/tradeup/rollover';
import { fitText } from './fitText';
import { FxCanvas, type FxHandle } from './FxCanvas';

gsap.registerPlugin(useGSAP);

const MONEY_LIGHT = ['#7dffc0', '#29e490', '#ffffff', '#ffe08a'] as const;

/**
 * The recap deposit, for any screen that just earned Bank money.
 * The balance stays at `balanceBefore` until the award is confirmed, then cash flies in and it counts up.
 * `balanceBefore` must be the balance from before this award was credited.
 */
export function BankDeposit({
  amount,
  confirmed,
  balanceBefore,
  sourceRef,
  play,
  reduceMotion,
}: {
  amount: number;
  confirmed: boolean;
  balanceBefore: number | null;
  sourceRef: RefObject<Element | null> | { current: Element | null };
  play: boolean;
  reduceMotion?: boolean;
}) {
  const reduce = reduceMotion ?? getPrefersReducedMotion();
  const { state: account } = useAccountAuth();
  const bank = useBankBalance(account.status);
  const root = useRef<HTMLElement>(null);
  const numRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLSpanElement>(null);
  const goalRef = useRef<HTMLSpanElement>(null);
  const fx = useRef<FxHandle>(null);
  const started = useRef(false);
  const flight = useRef<gsap.core.Timeline | null>(null);
  const [banked, setBanked] = useState(false);
  const bankedRef = useRef(false);
  bankedRef.current = banked;
  const [portal, setPortal] = useState(false);
  const [canvasEpoch, setCanvasEpoch] = useState(0);
  const playedEpoch = useRef(0);
  const onCanvasReady = useCallback(() => setCanvasEpoch((n) => n + 1), []);
  const prize = Math.max(0, Math.round(amount));
  const [splashClear, setSplashClear] = useState(false);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const covered =
        document.documentElement.classList.contains('oneb-booting') || Boolean(document.querySelector('.oneb-intro'));
      if (!covered) {
        setSplashClear(true);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    setPortal(true);
    const img = new Image();
    img.src = '/images/home-v2/money.png';
  }, []);

  const write = useCallback((value: number | null) => {
    if (numRef.current) numRef.current.textContent = value == null ? '—' : formatCash(value);
    const fill = value == null ? 0 : Math.min(1, value / ROLLOVER_GOAL);
    railRef.current?.style.setProperty('--p', fill.toFixed(4));
    root.current?.classList.toggle('is-goal', fill >= 1);
    if (goalRef.current) {
      goalRef.current.textContent =
        value == null ? '' : fill >= 1 ? '$1 billion reached' : `${formatCash(ROLLOVER_GOAL - value)} to $1 billion`;
    }
  }, []);

  const held = balanceBefore;
  const landed = confirmed && bank != null && held != null && bank >= held + prize;

  useLayoutEffect(() => {
    if (!started.current) write(held);
  }, [held, write]);

  useLayoutEffect(() => {
    fitText(numRef.current, formatCash(Math.max(bank ?? 0, (held ?? 0) + prize)), 28);
  }, [bank, held, prize]);

  const { contextSafe } = useGSAP(() => undefined, { scope: root });

  const playDeposit = contextSafe((from: number, to: number) => {
    const settle = () => {
      write(to);
      setBanked(true);
    };
    if (reduce || prize <= 0) {
      settle();
      return;
    }
    const v = { n: from };
    const lead = 0.42;
    const start = fx.current?.point(sourceRef.current, 0.5, 0.72);
    const end = fx.current?.point(railRef.current, Math.min(0.96, Math.max(0.05, to / ROLLOVER_GOAL)), 0.5);
    if (start && end) {
      fx.current?.stream({
        from: start,
        to: end,
        count: 13,
        sprite: 'cash',
        size: 30,
        duration: 0.58,
        stagger: 0.052,
        arc: 70,
        spread: 64,
      });
    }
    flight.current = gsap
      .timeline()
      .add(() => {
        // Its stack lands as the first bill does.
        playBankCashSound();
        hapticLight();
      }, lead)
      .to(v, { n: to, duration: 0.92, ease: 'power2.inOut', onUpdate: () => write(Math.round(v.n)) }, lead)
      .fromTo(railRef.current?.querySelector('.bd__hit') ?? [], { opacity: 0 }, { opacity: 0.9, duration: 0.3, ease: 'power2.out' }, lead)
      .to(railRef.current?.querySelector('.bd__hit') ?? [], { opacity: 0, duration: 0.7, ease: 'power2.out' }, lead + 0.8)
      .add(() => {
        settle();
        hapticSuccess();
        if (end) {
          fx.current?.burst({ at: end, count: 18, colors: MONEY_LIGHT, speed: [120, 340], gravity: 420, life: [0.4, 0.75] });
        }
      }, lead + 0.92);
  });

  useEffect(() => {
    // Wait until the cash canvas is mounted and sized. A remount before the deposit lands
    // wipes the stream, so that epoch plays again.
    if (!splashClear || !canvasEpoch || !play || !landed || bank == null || held == null) return;
    if (playedEpoch.current === canvasEpoch || bankedRef.current) return;
    let frame = 0;
    const start = () => {
      if (playedEpoch.current === canvasEpoch || bankedRef.current) return;
      if (!reduce && !fx.current) {
        frame = requestAnimationFrame(start);
        return;
      }
      playedEpoch.current = canvasEpoch;
      started.current = true;
      flight.current?.kill();
      playDeposit(held, bank);
    };
    start();
    return () => cancelAnimationFrame(frame);
  }, [bank, canvasEpoch, held, landed, play, playDeposit, reduce, splashClear]);

  // Dev Strict Mode remounts the canvas and wipes an in-flight stream. Replay if that happens
  // before the deposit has landed.
  useEffect(() => () => {
    flight.current?.kill();
    flight.current = null;
    fx.current?.clear();
    if (!bankedRef.current) started.current = false;
    stopFinalTotalSettleSound();
  }, []);

  useEffect(() => {
    if (!banked || bank == null) return;
    write(bank);
  }, [bank, banked, write]);

  if (prize <= 0) return null;

  const status = banked
    ? { tone: 'done', text: 'Deposited' }
    : landed
      ? null
      : { tone: 'wait', text: 'Confirming deposit' };

  return (
    <section ref={root} className={`bd${banked ? ' is-banked' : ''}`} aria-label="Bank balance">
      <div className="bd__top">
        <span className="bd__label">Bank balance</span>
        {status ? (
          <span className={`bd__status is-${status.tone}`} role="status">
            {status.tone === 'done' ? (
              <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden>
                <path d="M2 6.3 4.8 9 10 3.2" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : null}
            {status.text}
          </span>
        ) : null}
      </div>
      <p className="bd__num">
        <strong ref={numRef} />
      </p>
      <span className="bd__rail" ref={railRef} aria-hidden>
        <span className="bd__fill" />
        <span className="bd__hit" />
        <i style={{ left: '25%' }} />
        <i style={{ left: '50%' }} />
        <i style={{ left: '75%' }} />
      </span>
      <p className="bd__goal">
        <span ref={goalRef} />
      </p>
      {portal ? createPortal(<FxCanvas ref={fx} className="bd-fx" onReady={onCanvasReady} />, document.body) : null}
    </section>
  );
}

/** First Bank balance seen on this screen. Later credits do not rewrite it. */
export function useBankBefore(): number | null {
  const { state } = useAccountAuth();
  const bank = useBankBalance(state.status);
  const held = useRef<number | null>(null);
  if (held.current == null && bank != null) held.current = bank;
  return held.current;
}
