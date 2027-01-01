'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type MouseEventHandler,
  type PointerEvent as ReactPointerEvent,
  type PointerEventHandler,
} from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import { useProgression } from '@/hooks/useProgression';
import { formatCash, readBankGainPreview, readBankShowPreview } from '@/lib/tradeup/bank';
import { BANK_COLLECT_LAND, playBankCollectSound, playLevelChargeSound, playLevelUpSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium, hapticSlam, hapticSuccess } from '@/lib/tradeup/haptics';
import { holdInterruptions, interruptionsHeld } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { bankMilestoneDef, type RewardDef } from '@/lib/tradeup/progression/config';
import { PROGRESSION_PRESENT_EVENT } from '@/lib/tradeup/progression/state';
import { ROLLOVER_GOAL } from '@/lib/tradeup/rollover';
import { RewardInspect, type RewardRowState } from '../progression/RewardInspect';
import { WallOfFameGlyph } from '../WallOfFameGlyph';
import { PresentIcon, type PresentTier } from './PresentIcon';

gsap.registerPlugin(useGSAP);

/** Upward flick that counts as a tip-off (px of travel, or px/ms of release speed). */
const TIP_DISTANCE = 64;
const TIP_SPEED = 0.55;
const TAP_SLOP = 8;

/** Lines across the bar, one above each $250M reward. */
const RAIL_TICKS = [25, 50, 75] as const;

const PRESENT_TIERS: Record<1 | 2 | 3, PresentTier> = {
  1: 'sapphire',
  2: 'epic',
  3: 'legendary',
};

/**
 * The balance last left showing on Home. Outlives Home itself, which unmounts for every run, so
 * whatever was earned in between can be shown going in.
 */
let lastShown: { owner: string; value: number } | null = null;
let gainPreviewUsed = false;

/** Home's entrance has to land before money is added to it. */
const ENTRANCE_MS = 1900;
const FIRST_SWEEP_MS = 3500;

/** The $1B moment (s): the climb to exactly $1B, then the held breath before it breaks. */
const CLIMB = 1.45;
const HOLD = 0.36;
const BURST_COINS = 16;
const BURST_SPARKS = 20;

/**
 * Coins and sparks thrown up out of the goal plate. Built for the moment and removed after it.
 * Returns the timeline to place on the beat.
 */
function goldBurst(host: HTMLElement): gsap.core.Timeline {
  const tl = gsap.timeline({ onComplete: () => host.replaceChildren() });
  host.replaceChildren();
  const rand = gsap.utils.random;
  /* The plate sits at the right edge, so the throw leans back across the readout. */
  const reach = host.closest<HTMLElement>('.rh9-vault__readout')?.offsetWidth || 340;
  for (let i = 0; i < BURST_COINS + BURST_SPARKS; i += 1) {
    const coin = i < BURST_COINS;
    const el = document.createElement(coin ? 'img' : 'i');
    if (el instanceof HTMLImageElement) {
      el.src = i % 2 ? '/images/coins/coin-tilt.webp' : '/images/coins/coin.webp';
      el.alt = '';
    }
    el.className = coin ? 'rh9-vault__coin' : 'rh9-vault__spark';
    host.append(el);
    const at = coin ? rand(0, 0.16) : rand(0, 0.06);
    const up = coin ? rand(90, 230) : rand(40, 170);
    const rise = coin ? rand(0.42, 0.58) : rand(0.3, 0.46);
    const fall = coin ? rand(0.62, 0.85) : rand(0.45, 0.7);
    gsap.set(el, { xPercent: -50, yPercent: -50, scale: coin ? rand(0.6, 1.1) : rand(0.6, 1.5), autoAlpha: 0 });
    tl.set(el, { autoAlpha: 1 }, at)
      .to(el, { x: rand(-reach * 0.92, reach * 0.12), duration: rise + fall, ease: 'power1.out' }, at)
      .to(el, { y: -up, duration: rise, ease: 'power2.out' }, at)
      .to(el, { y: coin ? rand(30, 90) : rand(-20, 40), duration: fall, ease: 'power2.in' }, at + rise)
      .to(el, { autoAlpha: 0, duration: 0.26, ease: 'power1.in' }, at + rise + fall - 0.26);
    if (coin) tl.to(el, { rotation: rand(-420, 420), duration: rise + fall, ease: 'none' }, at);
  }
  return tl;
}

/** Room kept between the % and either end of the fill (px). */
const PCT_INSET = 5;

/** The bar as laid out: its width, and the % width at 1–3 digits. */
interface RailLayout {
  width: number;
  pct: number[];
}

/** Layout widths, not on-screen boxes, so Home's entrance animation can't skew them. */
function measureRail(root: HTMLElement | null): RailLayout | null {
  const width = root?.querySelector<HTMLElement>('.rh9-vault__rail')?.offsetWidth ?? 0;
  const pctEl = root?.querySelector<HTMLElement>('.rh9-vault__pct');
  if (!pctEl || !width) return null;
  const shown = pctEl.textContent;
  const pct = ['0%', '00%', '100%'].map((text) => {
    pctEl.textContent = text;
    return pctEl.offsetWidth;
  });
  pctEl.textContent = shown;
  return { width, pct };
}

/** Left edge for the %: at the end of the fill, or just past it while the fill is too short to hold it. */
function pctLeft({ width, pct }: RailLayout, part: number, digits: number): number {
  const end = part * width;
  const inside = end - PCT_INSET - (pct[digits - 1] ?? pct[pct.length - 1]);
  return Math.round(inside >= PCT_INSET ? inside : end + PCT_INSET);
}

/** Nothing is covering Home: the dock hides for every sheet, guide and full-screen page. */
function homeInView(): boolean {
  return document.visibilityState === 'visible' && document.documentElement.dataset.hubDock === 'visible';
}

function bankMilestoneDone(index: number, claimed: Set<string>, baseline: number): boolean {
  return claimed.has(`bank:${index}`) || index <= baseline;
}

function bankMilestoneState(
  def: RewardDef,
  claimed: Set<string>,
  claimable: RewardDef[],
  baseline: number,
  nextIndex: number | null,
): RewardRowState {
  if (bankMilestoneDone(def.index, claimed, baseline)) return 'claimed';
  if (claimable.some((row) => row.key === def.key)) return 'ready';
  if (nextIndex === def.index) return 'next';
  return 'locked';
}

interface HomeVaultProps {
  /** Splash is gone — counter + rail run once the hero has landed. */
  revealed?: boolean;
  /** Home is the hub tab on screen. Earned money waits for it. */
  active?: boolean;
  /** Blocks the ball while Home is already launching a run. */
  locked?: boolean;
  onOpenWall?: MouseEventHandler<HTMLButtonElement>;
  /** Opens the Bank Money explanation. */
  onOpenBank?: MouseEventHandler<HTMLButtonElement>;
  /** Ball was flicked upward — start a Classic run. */
  onTipOff?: () => void;
  /** Ball hit the floor during a dribble — `gain` is 1 for the hard bounce, lower for the rebound. */
  onDribble?: (gain: number) => void;
  onPressIn?: PointerEventHandler<HTMLButtonElement>;
  onPressOut?: PointerEventHandler<HTMLButtonElement>;
}

/**
 * Home hero — the game ball on the centre circle. Tap to dribble, flick up to tip off a run.
 * Bank readout (amount + rail toward $1B) and the Wall mark at its end both open the Wall of Fame.
 */
export function HomeVault({
  revealed = true,
  active = true,
  locked = false,
  onOpenWall,
  onOpenBank,
  onTipOff,
  onDribble,
  onPressIn,
  onPressOut,
}: HomeVaultProps) {
  const { t } = useLocale();
  const { state } = useAccountAuth();
  const progression = useProgression();
  const realBalance = useBankBalance(state.status);
  const balance = realBalance == null ? null : (readBankShowPreview() ?? realBalance);
  const pending = balance == null;
  const fill = pending ? 0 : Math.min(1, Math.max(0, balance / ROLLOVER_GOAL));
  const hasFill = !pending && fill > 0.004;
  const pct = pending ? null : balance <= 0 ? 0 : Math.min(100, Math.max(1, Math.round(fill * 100)));

  const milestones = [1, 2, 3, 4]
    .map((index) => bankMilestoneDef(index))
    .filter((def): def is RewardDef => def != null);
  const nextUnearned = milestones.find(
    (def) => !bankMilestoneDone(def.index, progression.claimed, progression.bankBaseline),
  )?.index ?? null;

  const rootRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<RewardDef | null>(null);
  const [pulseKey, setPulseKey] = useState<string | null>(null);
  const reachedRef = useRef<number | null>(null);
  const countRef = useRef({ v: 0 });
  const owner = state.status === 'permanent' ? state.profile.user_id : 'guest';
  const live = useRef({ owner, balance, active });
  live.current = { owner, balance, active };
  /** Money on its way in: the wait for a clear screen, then the animation. */
  const gain = useRef<{
    wait: gsap.core.Tween | null;
    play: gsap.core.Timeline | null;
    release: (() => void) | null;
    /** On the way up to $1B: the goal stays on the bar until the moment it breaks. */
    crossing: boolean;
  }>({
    wait: null,
    play: null,
    release: null,
    crossing: false,
  });
  const calmAt = useRef(0);
  const hadBalance = useRef(false);
  const rail = useRef<RailLayout | null>(null);
  /** Re-places the % after the bar changes size. */
  const redraw = useRef<(() => void) | null>(null);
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
      const plus = root?.querySelector<HTMLElement>('.rh9-vault__gain');
      const flash = root?.querySelector<HTMLElement>('.rh9-vault__rail-flash');
      const ticks = [...(root?.querySelectorAll<HTMLElement>('.rh9-vault__tick') ?? [])];
      const count = countRef.current;
      const g = gain.current;
      const part = (v: number) => Math.min(1, Math.max(0, v / ROLLOVER_GOAL));
      /* One driver for fill width, the % tag, and the count-up so they never drift. */
      const write = () => {
        /* Past $1B there is no goal left: the bar is solid gold for as long as the balance stays there. */
        root?.toggleAttribute('data-met', !g.crossing && (lastShown?.value ?? 0) >= ROLLOVER_GOAL);
        const p = part(count.v);
        const filled = p > 0.004 ? Math.max(p, 0.02) : 0;
        meter?.style.setProperty('--p', String(filled));
        ticks.forEach((tick, i) => tick.classList.toggle('is-passed', filled * 100 >= RAIL_TICKS[i]));
        if (pctEl) {
          const text = `${count.v <= 0 ? 0 : Math.min(100, Math.max(1, Math.round(p * 100)))}%`;
          pctEl.textContent = text;
          if (rail.current) {
            const left = pctLeft(rail.current, filled, text.length - 1);
            const right = left + (rail.current.pct[text.length - 2] ?? 0);
            pctEl.style.transform = `translateX(${left}px)`;
            const { width } = rail.current;
            ticks.forEach((tick, i) => {
              const x = (width * RAIL_TICKS[i]) / 100;
              tick.classList.toggle('is-under', x > left - 3 && x < right + 3);
            });
          }
        }
        if (value) value.textContent = live.current.balance == null ? '—' : formatCash(Math.round(count.v));
      };
      redraw.current = write;
      const letGo = () => {
        g.release?.();
        g.release = null;
      };
      const show = (v: number) => {
        gsap.killTweensOf(count);
        count.v = v;
        write();
      };

      if (!revealed || pending) {
        g.wait?.kill();
        if (g.play) {
          g.play.kill();
          /* Cut off part-way: nothing from the animation stays behind. */
          root?.querySelector('.rh9-vault__burst')?.replaceChildren();
          gsap.set(
            root?.querySelectorAll(
              '.rh9-vault__value, .rh9-vault__goal, .rh9-vault__rail-flash, .rh9-vault__halo, .rh9-vault__beam, .rh9-vault__flare, .rh9-vault__crown-gold, .rh9-vault__crown-flash, .rh9-vault__crown-label i',
            ) ?? [],
            { clearProps: 'all' },
          );
        }
        g.wait = null;
        g.play = null;
        g.crossing = false;
        letGo();
        if (plus) gsap.set(plus, { autoAlpha: 0 });
        /* A balance that goes away means the account changed: the next one is not a gain. */
        if (pending && hadBalance.current) lastShown = null;
        hadBalance.current = false;
        show(0);
        return;
      }

      const still = getPrefersReducedMotion();
      const now = performance.now();
      if (!hadBalance.current) {
        hadBalance.current = true;
        const preview = gainPreviewUsed ? 0 : readBankGainPreview();
        if (preview > 0) {
          gainPreviewUsed = true;
          lastShown = { owner, value: Math.max(0, balance - preview) };
        }
        if (lastShown?.owner === owner) {
          /* Back on Home: pick up from the balance that was here before. */
          show(Math.min(lastShown.value, balance));
          calmAt.current = now + (still ? 300 : ENTRANCE_MS);
        } else {
          lastShown = { owner, value: balance };
          if (still) show(balance);
          else {
            calmAt.current = now + FIRST_SWEEP_MS;
            gsap.to(count, { v: balance, duration: 2.1, delay: 1.3, ease: 'power3.inOut', onUpdate: write });
          }
          return;
        }
      }

      const pour = (from: number, to: number) => {
        lastShown = { owner: live.current.owner, value: to };
        const crosses = from < ROLLOVER_GOAL && to >= ROLLOVER_GOAL;
        g.crossing = crosses;
        if (plus) plus.textContent = `+${formatCash(to - from)}`;
        const tl = gsap.timeline({
          onComplete: () => {
            g.play = null;
            if (plus) plus.textContent = '';
            letGo();
            next();
          },
        });
        g.play = tl;
        const land = still ? 1.4 : 1.6;
        tl.fromTo(plus ?? [], { autoAlpha: 0, y: still ? 0 : -8 }, { autoAlpha: 1, y: 0, duration: 0.45, ease: 'power3.out' }, 0);
        /* The slot ends at the top of the balance, so the amount drops into the digits and out of sight. */
        if (still) tl.to(plus ?? [], { autoAlpha: 0, duration: 0.2, ease: 'none' }, land - 0.2);
        else tl.to(plus ?? [], { y: plus?.parentElement?.offsetHeight ?? 0, duration: 0.46, ease: 'power2.in' }, land - 0.46).set(plus ?? [], { autoAlpha: 0 }, land);
        /* The bills slide while it falls; the soft landing is on the touch. */
        tl.add(() => playBankCollectSound(), land - 0.06 - BANK_COLLECT_LAND).add(() => hapticLight(), land - 0.06);
        if (crosses) {
          breakGoal(tl, land - 0.08, to);
          return;
        }
        tl.to(count, { v: to, duration: still ? 0.01 : 1.35, ease: 'power3.out', onUpdate: write }, land - 0.08);
        if (!still) {
          tl.fromTo(value ?? [], { filter: 'brightness(1)' }, { filter: 'brightness(1.28)', duration: 0.22, ease: 'power2.out' }, land - 0.08)
            .to(value ?? [], { filter: 'brightness(1)', duration: 1, ease: 'sine.inOut', clearProps: 'filter' }, land + 0.3)
            .fromTo(value ?? [], { scale: 1 }, { scale: 1.035, duration: 0.14, ease: 'power2.out' }, land - 0.08)
            .to(value ?? [], { scale: 1, duration: 0.5, ease: 'power2.out', clearProps: 'transform' }, land + 0.06)
            .fromTo(flash ?? [], { opacity: 0 }, { opacity: 0.4, duration: 0.25, ease: 'power2.out' }, land - 0.08)
            .to(flash ?? [], { opacity: 0, duration: 1, ease: 'sine.inOut' }, land + 0.3);
        }
      };

      /* The first dollar past $1B: climb to it, hold, then the goal plate bursts and its gold floods the bar. */
      function breakGoal(tl: gsap.core.Timeline, at: number, to: number) {
        const el = (name: string) => root?.querySelector<HTMLElement>(`.rh9-vault__${name}`) ?? [];
        const met = () => {
          g.crossing = false;
          write();
        };
        if (still) {
          tl.add(() => {
            playLevelUpSound(true);
            hapticSuccess();
            met();
          }, at).to(count, { v: to, duration: 0.01, onUpdate: write }, at);
          return;
        }
        const goal = el('goal');
        const letters = [...(root?.querySelectorAll<HTMLElement>('.rh9-vault__crown-label i') ?? [])];
        const hit = at + CLIMB + HOLD;

        tl.add(() => playLevelChargeSound(), at)
          .to(count, { v: ROLLOVER_GOAL, duration: CLIMB, ease: 'power2.inOut', onUpdate: write }, at)
          .to(goal, { scale: 0.9, duration: HOLD, ease: 'power2.in' }, hit - HOLD)
          .to(value ?? [], { scale: 0.97, duration: HOLD, ease: 'power2.in' }, hit - HOLD);

        tl.add(() => {
          playLevelUpSound(true);
          hapticSlam();
          met();
        }, hit)
          .set(goal, { clearProps: 'transform' }, hit)
          .set(letters, { autoAlpha: 0 }, hit)
          .fromTo(el('crown-gold'), { xPercent: 101 }, { xPercent: 0, duration: 0.62, ease: 'power3.inOut', immediateRender: false }, hit)
          .fromTo(el('crown-flash'), { opacity: 1 }, { opacity: 0, duration: 0.9, ease: 'power2.out', immediateRender: false }, hit)
          .fromTo(el('flare'), { autoAlpha: 1, scale: 0.2 }, { autoAlpha: 0, scale: 1.5, duration: 0.7, ease: 'power3.out', immediateRender: false }, hit)
          .fromTo(el('halo'), { autoAlpha: 1, scale: 1 }, { autoAlpha: 0, scale: 1.09, duration: 0.95, ease: 'power2.out', immediateRender: false }, hit)
          .fromTo(el('beam'), { xPercent: 200, skewX: -16, autoAlpha: 1 }, { xPercent: -130, duration: 1, ease: 'power2.inOut', immediateRender: false }, hit + 0.04)
          .set(el('beam'), { autoAlpha: 0 }, hit + 1.06)
          .fromTo(letters, { autoAlpha: 0, scale: 2 }, { autoAlpha: 1, scale: 1, duration: 0.26, stagger: 0.032, ease: 'power3.in', immediateRender: false }, hit + 0.42);
        const burst = root?.querySelector<HTMLElement>('.rh9-vault__burst');
        if (burst) tl.add(goldBurst(burst), hit);

        tl.fromTo(value ?? [], { scale: 1.06 }, { scale: 1, duration: 0.8, ease: 'power3.out', clearProps: 'transform', immediateRender: false }, hit)
          .fromTo(value ?? [], { color: '#ffe9a0' }, { color: '#35e95a', duration: 1.1, ease: 'power1.in', clearProps: 'color', immediateRender: false }, hit)
          .to(count, { v: to, duration: 1.1, ease: 'power3.out', onUpdate: write }, hit + 0.34)
          .add(() => hapticSuccess(), hit + 0.42 + letters.length * 0.032 + 0.2)
          /* Left on screen for a beat before the Wall of Fame reward is allowed to open. */
          .to({}, { duration: 0.9 }, hit + 1.45);
      }

      /* Settles Home on the latest balance: earned money is poured in, spent money just comes off. */
      function next() {
        g.wait?.kill();
        g.wait = null;
        const { balance: to, owner: who, active: onHome } = live.current;
        if (g.play || to == null) return;
        const from = lastShown?.owner === who ? lastShown.value : to;
        if (to <= from) {
          letGo();
          lastShown = { owner: who, value: to };
          if (still || Math.round(count.v) === to) show(to);
          else gsap.to(count, { v: to, duration: 0.8, ease: 'power3.inOut', onUpdate: write, overwrite: true });
          return;
        }
        /* Level-ups and other popups hold until the money is in, and the money waits for any already open. */
        const clear = onHome && homeInView() && (g.release != null || !interruptionsHeld());
        if (clear) g.release ??= holdInterruptions();
        else letGo();
        if (clear && performance.now() >= calmAt.current) pour(from, to);
        else g.wait = gsap.delayedCall(0.15, next);
      }
      next();
    },
    { scope: rootRef, dependencies: [revealed, pending, balance, owner] },
  );

  useLayoutEffect(() => {
    const bar = rootRef.current?.querySelector('.rh9-vault__rail');
    if (!bar) return;
    const measure = () => {
      rail.current = measureRail(rootRef.current) ?? rail.current;
      redraw.current?.();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const g = gain.current;
    return () => {
      g.wait?.kill();
      g.play?.kill();
      g.wait = null;
      g.play = null;
      g.crossing = false;
      g.release?.();
      g.release = null;
      hadBalance.current = false;
    };
  }, []);

  useEffect(() => {
    const peak = progression.bankPeak;
    const previous = reachedRef.current;
    reachedRef.current = peak;
    if (previous == null || peak <= previous) return;
    const crossed = milestones.find((def) => previous < (def.threshold ?? 0) && peak >= (def.threshold ?? 0));
    if (!crossed) return;
    setPulseKey(crossed.key);
    const id = window.setTimeout(() => setPulseKey(null), 900);
    return () => window.clearTimeout(id);
  }, [milestones, progression.bankPeak]);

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
    <div ref={rootRef} className={`rh9-vault${hasFill ? ' has-fill' : ''}${pending ? ' is-pending' : ''}${revealed && active ? ' is-live' : ''}`}>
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
              src="/images/home-v11/ball.webp"
              alt=""
              width={720}
              height={720}
              draggable={false}
            />
          </span>
        </button>
      </div>

      <div
        className="rh9-vault__readout"
        style={
          {
            '--chars': pending ? 1 : formatCash(balance).length,
            '--label': t('home.bankMoneyTitle').length,
          } as CSSProperties
        }
        onClick={(event: MouseEvent<HTMLDivElement>) => {
          (onOpenBank ?? onOpenWall)?.(event as unknown as MouseEvent<HTMLButtonElement>);
        }}
      >
        <span className="rh9-vault__glass" aria-hidden>
          <span className="rh9-vault__glow rh9-vault__glow--rim" />
          <span className="rh9-vault__plate">
            <span className="rh9-vault__glow rh9-vault__glow--blue" />
            <span className="rh9-vault__glow rh9-vault__glow--teal" />
            <span className="rh9-vault__glow rh9-vault__glow--emerald" />
            <span className="rh9-vault__beam" />
          </span>
        </span>
        <span className="rh9-vault__halo" aria-hidden />
        <span className="rh9-vault__gain-slot">
          <span className="rh9-vault__gain" role="status" />
        </span>
        <button
          type="button"
          className="rh9-vault__bank rh9-press"
          aria-label={
            balance != null && balance >= ROLLOVER_GOAL
              ? t('home.bankMetLabel')
              : `${t('home.bankProgressLabel')}${pct != null ? ` · ${pct}%` : ''}`
          }
          onClick={(event) => {
            event.stopPropagation();
            (onOpenBank ?? onOpenWall)?.(event);
          }}
        >
          <span className="rh9-vault__sum">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="rh9-vault__cash" src="/images/home-v2/money.png" alt="" width={160} height={160} draggable={false} />
            <span className="rh9-vault__label">{t('home.bankMoneyTitle')}</span>
            <span className="rh9-vault__value">{pending ? '—' : formatCash(0)}</span>
          </span>
          <span className="rh9-vault__meter" aria-hidden>
            <span className="rh9-vault__rail">
              <span className="rh9-vault__rail-fill">
                <span className="rh9-vault__rail-flash" />
              </span>
              {RAIL_TICKS.map((at) => (
                <span key={at} className="rh9-vault__tick" style={{ left: `${at}%` }} />
              ))}
            </span>
            <span className="rh9-vault__pct">0%</span>
            <span className="rh9-vault__goal">
              {t('home.bankGoalLabel')}
              <span className="rh9-vault__goal-amt">$1B</span>
            </span>
            {/* Past $1B: one solid gold bar over the rail and the goal plate together. */}
            <span className="rh9-vault__crown">
              <span className="rh9-vault__crown-gold" />
              <span className="rh9-vault__crown-label">
                {[...t('home.bankBillionaire')].map((letter, i) => (
                  <i key={i}>{letter}</i>
                ))}
              </span>
              <span className="rh9-vault__crown-flash" />
            </span>
          </span>
        </button>
        <span className="rh9-vault__blast" aria-hidden>
          <span className="rh9-vault__flare" />
          <span className="rh9-vault__burst" />
        </span>
        {/* Rewards under the bar, at 25 / 50 / 75% and the $1B end. */}
        <div className="rh9-vault__prizes">
            {milestones.slice(0, 3).map((def) => {
              const state = bankMilestoneState(
                def,
                progression.claimed,
                progression.claimable,
                progression.bankBaseline,
                nextUnearned,
              );
              const step = (def.step ?? 1) as 1 | 2 | 3;
              return (
                <button
                  key={def.key}
                  type="button"
                  className={`rh9-vault__prize${state === 'claimed' ? ' is-claimed' : ''}${
                    nextUnearned === def.index ? ' is-next' : ''
                  }${pulseKey === def.key ? ' is-pulse' : ''}`}
                  style={{ left: `${(def.step ?? 1) * 25}%` }}
                  aria-label={`${def.step === 1 ? '$250M' : def.step === 2 ? '$500M' : '$750M'} Bank milestone reward${
                    state === 'claimed' ? ', claimed' : ''
                  }`}
                  onClick={(event) => {
                    event.stopPropagation();
                    playUiConfirmSound();
                    setPreview(def);
                  }}
                  onPointerDown={onPressIn}
                  onPointerUp={onPressOut}
                  onPointerLeave={onPressOut}
                  onPointerCancel={onPressOut}
                >
                  <span className="rh9-vault__medal">
                    <PresentIcon tier={PRESENT_TIERS[step]} className="rh9-vault__present" />
                    {state === 'claimed' ? (
                      <span className="rh9-vault__check" aria-hidden>
                        <svg viewBox="0 0 12 12" width="10" height="10">
                          <path d="M2.4 6.2 4.8 8.6 9.6 3.4" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          <button
            type="button"
            className={`rh9-vault__prize rh9-vault__prize--wall${
              bankMilestoneDone(4, progression.claimed, progression.bankBaseline) ? ' is-claimed' : ''
            }${nextUnearned === 4 ? ' is-next' : ''}${pulseKey === 'bank:4' ? ' is-pulse' : ''}`}
            aria-label={t('home.wallOfFame')}
            onClick={(event) => {
              event.stopPropagation();
              onOpenWall?.(event);
            }}
            onPointerDown={onPressIn}
            onPointerUp={onPressOut}
            onPointerLeave={onPressOut}
            onPointerCancel={onPressOut}
          >
            <span className="rh9-vault__medal">
              <WallOfFameGlyph className="rh9-vault__wall" />
              {bankMilestoneDone(4, progression.claimed, progression.bankBaseline) ? (
                <span className="rh9-vault__check" aria-hidden>
                  <svg viewBox="0 0 12 12" width="10" height="10">
                    <path d="M2.4 6.2 4.8 8.6 9.6 3.4" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              ) : null}
            </span>
          </button>
        </div>
      </div>
      {preview && typeof document !== 'undefined'
        ? createPortal(
            <RewardInspect
              className="rwi--gift"
              def={preview}
              state={bankMilestoneState(
                preview,
                progression.claimed,
                progression.claimable,
                progression.bankBaseline,
                nextUnearned,
              )}
              onClose={() => setPreview(null)}
              onClaim={() => {
                setPreview(null);
                window.dispatchEvent(new Event(PROGRESSION_PRESENT_EVENT));
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}
