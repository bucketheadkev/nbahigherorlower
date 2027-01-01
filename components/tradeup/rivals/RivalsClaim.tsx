'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { applyAuthoritativeServerBankBalance } from '@/hooks/useBankBalance';
import { cash, isTestDay, ordinal, tierFor, type RivalsClaimed, type RivalsTier, type RivalsWaiting } from '@/lib/rivals/store';
import { formatCash } from '@/lib/tradeup/bank';
import {
  playEvalBillionSound,
  BANK_COLLECT_LAND,
  playBankCollectSound,
  playH2HClashSound,
  playLevelChargeSound,
  playLevelUpSound,
  playRewardAppearSound,
  playRewardClaimSound,
  playRewardTickSound,
  playUiBackSound,
  playUiConfirmSound,
  playXpFillTick,
  playXpLevelPing,
  playXpSettle,
} from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticMedium, hapticSlam, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { collectProgressionRewards } from '@/lib/tradeup/progression/state';
import { deferCoinSync, raiseXpTotal, setXpCoins } from '@/lib/tradeup/xp/storage';
import { progressFromTotalXp } from '@/lib/tradeup/xp/config';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { LevelBadge } from '../progression/stage/LevelBadge';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { rivalsDate } from './RivalsSheet';

gsap.registerPlugin(useGSAP);

type Phase = 'intro' | 'ready' | 'opening' | 'failed' | 'reveal' | 'done';
type Kind = 'bank' | 'xp' | 'coins';

const GOLD = ['#ffd76a', '#ffb93a', '#fff3c4'];
const GREEN = ['#7dffc0', '#29e490', '#ffffff'];
const COBALT = ['#8fb6ff', '#4d86ff', '#ffffff'];
const SPARKS: Record<RivalsTier, string[]> = {
  gold: GOLD,
  silver: ['#eef4ff', '#a9c1ee', '#ffffff'],
  bronze: ['#ffb888', '#d9783c', '#ffe3cf'],
  steel: COBALT,
};
const COLORS: Record<Kind, string[]> = { bank: GREEN, xp: COBALT, coins: GOLD };
const whole = (n: number) => Math.round(n).toLocaleString('en-US');
const WRITE: Record<Kind, (n: number) => string> = { bank: formatCash, xp: whole, coins: whole };
const GAIN: Record<Kind, (n: number) => string> = { bank: (n) => `+${cash(n)}`, xp: (n) => `+${whole(n)} XP`, coins: (n) => `+${whole(n)}` };

/** Counts up in the unit the prize ends in, so the figure keeps one shape all the way. */
function counter(kind: Kind, total: number): (n: number) => string {
  if (kind !== 'bank') return GAIN[kind];
  const [unit, name] = total >= 1e9 ? [1e9, 'B'] : total >= 1e6 ? [1e6, 'M'] : total >= 1e3 ? [1e3, 'K'] : [1, ''];
  const digits = cash(total).split('.')[1]?.replace(/D/g, '').length ?? 0;
  const scale = 10 ** digits;
  return (n) => (n >= total ? GAIN.bank(total) : `+$${(Math.floor((n / unit) * scale) / scale).toFixed(digits)}${name}`);
}

/** Holds a counting figure at its widest, so nothing beside it shifts. */
function hold(el: HTMLElement | null | undefined, widest: string): void {
  if (!el) return;
  const was = el.textContent;
  el.style.minWidth = '';
  el.textContent = widest;
  el.style.minWidth = `${el.offsetWidth}px`;
  el.textContent = was;
}

interface RivalsClaimProps {
  race: RivalsWaiting;
  /** Races still waiting after this one. */
  more: number;
  /** Pays the prize and says what it was, or null when the connection failed. */
  claim: () => Promise<RivalsClaimed | null>;
  /** A preview shows the sequence without touching any balance. */
  preview?: boolean;
  onNext: () => void;
  onLater: () => void;
}

/**
 * Opening a Rivals reward: the placement lands, a case for that placement drops onto centre court,
 * and a tap opens it. The prize was rolled and stored when the race ended; the tap is what pays it,
 * and nothing is shown until the server has answered.
 */
export function RivalsClaim({ race, more, claim, preview = false, onNext, onLater }: RivalsClaimProps) {
  const root = useRef<HTMLDivElement>(null);
  const rankEl = useRef<HTMLElement>(null);
  const fx = useRef<FxHandle>(null);
  const run = useRef<gsap.core.Timeline | null>(null);
  const idle = useRef<gsap.core.Timeline | null>(null);
  const alive = useRef(true);
  const reduce = getPrefersReducedMotion();
  const tier = tierFor(race.rank);
  const top3 = race.rank <= 3;
  const [phase, setPhaseState] = useState<Phase>(reduce ? 'ready' : 'intro');
  const phaseRef = useRef<Phase>(phase);
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    if (alive.current) setPhaseState(p);
  };
  const [paid, setPaid] = useState<RivalsClaimed | null>(null);
  /** The Rivals prize itself had the rare coin bonus. Level-up coins arrive without that reveal. */
  const bonus = useRef(false);

  useEffect(() => {
    alive.current = true;
    root.current?.focus({ preventScroll: true });
    // The open case has to be ready before the tap that shows it.
    const art = new Image();
    art.src = `/images/rivals/case-${tier}-open.webp`;
    void art.decode?.().catch(() => undefined);
    return () => {
      alive.current = false;
    };
  }, [tier]);

  const spark = (el: Element | null | undefined, count: number, colors: string[], speed: readonly [number, number] = [180, 560], y = 0.5) => {
    const at = fx.current?.point(el, 0.5, y);
    if (at) fx.current?.burst({ at, count, colors, speed, gravity: 480 });
  };

  /* ---------- Placement, then the case ---------- */

  const { contextSafe } = useGSAP(
    () => {
      playRewardAppearSound();
      if (reduce) return;
      const q = gsap.utils.selector(root);
      const v = { n: race.group_size };
      let last = race.group_size;
      const t = gsap.timeline({ defaults: { ease: 'power3.out' } });
      run.current = t;
      t.from(q('.rc-dim'), { opacity: 0, duration: 0.45, ease: 'power2.out' }, 0)
        .from(q('.rc-arena'), { opacity: 0, scale: 1.12, duration: 1.1, ease: 'power2.out' }, 0.05)
        .from(q('.rc-kicker'), { y: -14, opacity: 0, duration: 0.35 }, 0.25)
        .from(q('.rc-rank'), { scale: 0.55, opacity: 0, duration: 0.35 }, 0.3)
        // Climbs the board from last place and slows into the finish.
        .to(
          v,
          {
            n: race.rank,
            duration: 1.35,
            ease: 'power3.out',
            onUpdate: () => {
              const n = Math.round(v.n);
              if (n === last) return;
              last = n;
              if (rankEl.current) rankEl.current.textContent = String(n);
              playRewardTickSound(Math.round((1 - n / race.group_size) * 10));
            },
          },
          0.35,
        )
        .add(() => {
          if (rankEl.current) rankEl.current.textContent = String(race.rank);
          hapticHeavy();
          if (top3) playLevelUpSound(race.rank === 1);
          else playUiConfirmSound();
          spark(rankEl.current, top3 ? 54 : 28, SPARKS[tier], [180, top3 ? 640 : 420]);
        })
        .fromTo(q('.rc-rank'), { scale: 1.38 }, { scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)', immediateRender: false }, '>')
        .fromTo(q('.rc-wave--rank'), { scale: 0.3, opacity: 0.85 }, { scale: 1.8, opacity: 0, duration: 0.9, ease: 'power2.out', immediateRender: false }, '<')
        .fromTo(q('.rc-suffix'), { x: -18, opacity: 0 }, { x: 0, opacity: 1, duration: 0.3 }, '<0.04')
        .from(q('.rc-of'), { y: 12, opacity: 0, duration: 0.3 }, '<0.05')
        .fromTo(q('.rc-rays:not(.rc-rays--gold)'), { opacity: 0 }, { opacity: top3 ? 1 : 0.6, duration: 0.8, ease: 'power1.inOut' }, '<')
        // The case falls out of the lights and lands with weight.
        .fromTo(q('.rc-case'), { y: () => -0.78 * window.innerHeight, rotation: -7 }, { y: 0, rotation: 0, duration: 0.5, ease: 'power3.in' }, '>-0.35')
        .fromTo(q('.rc-shadow'), { scale: 0.2, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'power3.in' }, '<')
        .add(() => {
          playH2HClashSound();
          hapticSlam();
          const el = root.current?.querySelector('.rc-case');
          const l = fx.current?.point(el, 0.16, 0.96);
          const r = fx.current?.point(el, 0.84, 0.96);
          if (l) fx.current?.burst({ at: l, count: 16, colors: SPARKS[tier], angle: [165, 235], speed: [160, 460], gravity: 620 });
          if (r) fx.current?.burst({ at: r, count: 16, colors: SPARKS[tier], angle: [-55, 15], speed: [160, 460], gravity: 620 });
        })
        .fromTo(q('.rc-case__body'), { scaleY: 0.82, scaleX: 1.09 }, { scaleY: 1, scaleX: 1, duration: 0.7, ease: 'elastic.out(1, 0.42)', immediateRender: false }, '>')
        .fromTo(q('.rc-stage'), { y: 9 }, { y: 0, duration: 0.5, ease: 'elastic.out(1.4, 0.3)', immediateRender: false }, '<')
        .fromTo(q('.rc-wave--floor'), { scale: 0.25, opacity: 0.9 }, { scale: 1.7, opacity: 0, duration: 0.8, ease: 'power2.out', immediateRender: false }, '<')
        .fromTo(q('.rc-glow'), { opacity: 0 }, { opacity: 0.75, duration: 0.5 }, '<')
        .add(() => setPhase('ready'), '<0.25')
        .add(() => breathe(), '>0.5');
    },
    { scope: root },
  );

  /** The case waits with a slow breath and a small shiver now and then. */
  const breathe = contextSafe(() => {
    idle.current?.kill();
    const q = gsap.utils.selector(root);
    const t = gsap.timeline({ repeat: -1 });
    idle.current = t;
    t.to(q('.rc-case__body'), { scaleY: 1.022, scaleX: 0.992, duration: 0.9, ease: 'sine.inOut', yoyo: true, repeat: 1 }, 0)
      .to(q('.rc-glow'), { opacity: 1, duration: 0.9, ease: 'sine.inOut', yoyo: true, repeat: 1 }, 0)
      .to(q('.rc-case__body'), { keyframes: { rotation: [0, -1.6, 1.8, -1.2, 0.8, 0] }, duration: 0.42, ease: 'none' }, 1.9)
      .to({}, { duration: 0.5 });
  });

  /* ---------- The tap ---------- */

  const open = contextSafe(() => {
    if (phaseRef.current !== 'ready' && phaseRef.current !== 'failed') return;
    setPhase('opening');
    run.current?.progress(1);
    idle.current?.kill();
    hapticMedium();
    playLevelChargeSound();
    const q = gsap.utils.selector(root);
    const body = q('.rc-case__body');
    let charge: gsap.core.Timeline | null = null;
    if (!reduce) {
      const at = fx.current?.point(q('.rc-case')[0], 0.5, 0.72);
      if (at) fx.current?.gather({ at, radius: 210, count: 40, duration: 0.6, colors: SPARKS[tier] });
      charge = gsap.timeline();
      charge
        .to(body, { scaleX: 1.05, scaleY: 0.93, duration: 0.5, ease: 'power2.in' }, 0)
        .to(q('.rc-glow'), { opacity: 1, scale: 1.25, duration: 0.5, ease: 'power2.in' }, 0)
        // Holds the shake for as long as the server takes.
        .to(body, { keyframes: { x: [0, -3, 3, -2, 2, 0] }, duration: 0.16, ease: 'none', repeat: -1 }, 0.1);
    }
    const collect = async () => {
      const res = await claim();
      if (!res) return null;
      bonus.current = res.coins > 0;
      if (preview) return res;
      // Already paid: the rest of the app may show it as soon as this closes, however it closes.
      applyAuthoritativeServerBankBalance(Number(res.bank_balance));
      setXpCoins(Number(res.coin_balance));
      if (res.coins > 0) deferCoinSync(true);
      raiseXpTotal(Number(res.xp_total));
      // Level-up and milestone rewards come out of the same case, on this same screen.
      const extra = await collectProgressionRewards().catch(() => null);
      if (!extra || extra.bankBalance == null || extra.coinBalance == null) return res;
      applyAuthoritativeServerBankBalance(extra.bankBalance);
      return {
        ...res,
        bank: Number(res.bank) + extra.bank,
        coins: Number(res.coins) + extra.coins,
        bank_balance: extra.bankBalance,
        coin_balance: extra.coinBalance,
      };
    };
    void Promise.all([collect(), new Promise((r) => window.setTimeout(r, reduce ? 0 : 600))]).then(([res]) => {
      charge?.kill();
      if (!alive.current) return;
      if (!res) {
        setPhase('failed');
        playUiBackSound();
        if (!reduce) {
          gsap.to(body, { x: 0, scaleX: 1, scaleY: 1, duration: 0.3, ease: 'power2.out' });
          gsap.to(q('.rc-glow'), { opacity: 0.6, scale: 1, duration: 0.3 });
        }
        return;
      }
      setPaid(res);
      setPhase('reveal');
    });
  });

  /* ---------- What was inside ---------- */

  useGSAP(
    () => {
      if (!paid) return;
      const q = gsap.utils.selector(root);
      const kinds = (['bank', 'xp', 'coins'] as const).filter((k) => paid[k] > 0);
      if (reduce) {
        playRewardClaimSound('bank');
        hapticSuccess();
        setPhase('done');
        return;
      }
      const box = q('.rc-case')[0];
      // Measured before anything moves: where each prize rests, and where the case's mouth is.
      const mouth = fx.current?.point(box, 0.5, 0.62).y ?? 0;
      const rest = new Map(kinds.map((k) => [k, fx.current?.point(q(`.rc-loot.is-${k}`)[0]).y ?? 0]));
      const t = gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: () => setPhase('done') });
      run.current = t;

      t.add(() => {
        hapticSlam();
        playLevelUpSound(top3);
        spark(box, top3 ? 80 : 50, SPARKS[tier], [260, 820], 0.62);
      }, 0)
        .fromTo(q('.rc-flash'), { opacity: 0.9 }, { opacity: 0, duration: 0.5, ease: 'power2.out' }, 0)
        .set(q('.rc-case__shut'), { opacity: 0 }, 0)
        .set(q('.rc-case__open'), { opacity: 1 }, 0)
        .fromTo(q('.rc-case__body'), { x: 0, scaleX: 0.9, scaleY: 1.16 }, { scaleX: 1, scaleY: 1, duration: 0.7, ease: 'elastic.out(1, 0.45)' }, 0)
        .fromTo(q('.rc-beam'), { opacity: 0, scaleY: 0.3 }, { opacity: 1, scaleY: 1, duration: 0.4 }, 0)
        .to(q('.rc-glow'), { opacity: 0.8, scale: 1.1, duration: 0.5 }, 0)
        .to(q('.rc-place'), { y: -34, scale: 0.7, opacity: 0, duration: 0.3, ease: 'power2.in' }, 0)
        .to(q('.rc-case'), { y: () => 0.125 * window.innerHeight, scale: 0.84, duration: 0.55, ease: 'power2.inOut' }, 0.18)
        .to(q('.rc-floor'), { y: () => 0.125 * window.innerHeight, duration: 0.55, ease: 'power2.inOut' }, 0.18)
        .from(q('.rc-pill'), { y: -28, opacity: 0, duration: 0.4, stagger: 0.06 }, 0.35);

      kinds.forEach((kind) => {
        const row = q(`.rc-loot.is-${kind}`)[0] as HTMLElement | undefined;
        if (!row) return;
        const text = row.querySelector<HTMLElement>('strong');
        const icon = row.querySelector('.rc-loot__icon');
        const rare = kind === 'coins' && bonus.current;
        // From the mouth of the case, up to centre stage, then into its own line.
        const from = mouth - (rest.get(kind) ?? 0);
        // As large as the screen allows, so a long amount never touches the edges.
        const grow = Math.min(rare ? 1.5 : 1.24, (window.innerWidth - 32) / row.offsetWidth);
        const count = counter(kind, paid[kind]);
        hold(text, GAIN[kind](paid[kind]));
        if (text) text.textContent = count(0);
        const stage = window.innerHeight * (rare ? 0.35 : 0.31) - (rest.get(kind) ?? 0);
        if (rare) {
          // The room goes dark, the case stirs again, and then everything turns gold.
          t.add(() => {
            playLevelChargeSound();
            hapticLight();
            const at = fx.current?.point(box, 0.5, 0.5);
            if (at) fx.current?.gather({ at, radius: 300, count: 70, duration: 1.05, colors: GOLD });
          }, '>0.25')
            .to(q('.rc-dark'), { opacity: 0.78, duration: 0.45, ease: 'power2.inOut' }, '<')
            .to(q('.rc-loot:not(.is-coins), .rc-pills'), { opacity: 0.16, duration: 0.4 }, '<')
            .to(q('.rc-case__body'), { keyframes: { rotation: [0, -2.4, 2.6, -3, 3.2, -3.4, 3.4, -2, 0] }, duration: 0.95, ease: 'power1.in' }, '<0.15')
            .add(() => {
              playEvalBillionSound();
              hapticSlam();
              spark(box, 90, GOLD, [320, 1000], 0.5);
              const at = fx.current?.point(box, 0.5, 0.5);
              if (at) fx.current?.burst({ at, count: 34, sprite: 'coin', angle: [-140, -40], speed: [520, 1080], gravity: 1150, drag: 0.7, size: [20, 34], life: [1.2, 1.9] });
            })
            .addLabel('gold')
            .fromTo(q('.rc-flash'), { opacity: 1 }, { opacity: 0, duration: 0.7, ease: 'power2.out', immediateRender: false }, 'gold')
            .fromTo(q('.rc-rays--gold'), { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.7 }, 'gold')
            .fromTo(q('.rc-stage'), { y: 14 }, { y: 0, duration: 0.7, ease: 'elastic.out(1.6, 0.28)', immediateRender: false }, 'gold')
            .fromTo(q('.rc-bonus'), { scale: 2.1, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: 'back.out(1.6)' }, 'gold+=0.2')
            .fromTo(row, { y: from, scale: 0.2, opacity: 0 }, { y: stage, scale: grow, opacity: 1, duration: 0.7, ease: 'back.out(1.5)' }, 'gold');
        } else {
          t.fromTo(row, { y: from, scale: 0.2, opacity: 0 }, { y: stage, scale: grow, opacity: 1, duration: 0.5, ease: 'back.out(1.7)' }, kind === kinds[0] ? 0.5 : '>0.12').add(() => {
            if (kind === 'xp') playXpLevelPing();
            else playRewardClaimSound(kind);
            hapticMedium();
            spark(icon, 26, COLORS[kind], [160, 480]);
          }, '<0.12');
        }
        t.fromTo(icon, { rotation: rare ? -24 : -14 }, { rotation: 0, duration: 0.6, ease: 'elastic.out(1, 0.5)' }, '<');

        const v = { n: 0 };
        let step = -1;
        t.to(
          v,
          {
            n: paid[kind],
            duration: rare ? 1.1 : kind === 'bank' ? 0.95 : 0.65,
            ease: 'power2.out',
            onUpdate: () => {
              if (text) text.textContent = count(v.n);
              const s = Math.floor((v.n / paid[kind]) * 10);
              if (s === step) return;
              step = s;
              if (kind === 'xp') playXpFillTick(s + 2);
              else playRewardTickSound(s + (rare ? 4 : 1));
            },
            onComplete: () => {
              if (text) text.textContent = GAIN[kind](paid[kind]);
              hapticHeavy();
              spark(text, rare ? 60 : 22, COLORS[kind], [160, rare ? 720 : 460]);
              if (rare) playRewardClaimSound('coins');
            },
          },
          '<0.15',
        )
          .fromTo(text, { scale: 1.18 }, { scale: 1, duration: 0.4, ease: 'back.out(2)', immediateRender: false }, '>')
          .to(row, { y: 0, scale: 1, duration: 0.4, ease: 'power3.inOut' }, rare ? '>0.9' : '>-0.12');
        if (rare) {
          t.to(q('.rc-dark, .rc-rays--gold, .rc-bonus'), { opacity: 0, duration: 0.4 }, '<').to(q('.rc-loot:not(.is-coins), .rc-pills'), { opacity: 1, duration: 0.35 }, '<');
        }
      });

      // Everything flies home.
      t.addLabel('home', '>0.3');
      kinds.forEach((kind, i) => {
        const at = `home+=${i * 0.42}`;
        const pill = q(`.rc-pill.is-${kind}`)[0];
        const label = pill?.querySelector<HTMLElement>('b');
        const level = pill?.querySelector<HTMLElement>('em');
        const icon = q(`.rc-loot.is-${kind} .rc-loot__icon`)[0];
        const after = Number(kind === 'bank' ? paid.bank_balance : kind === 'xp' ? paid.xp_total : paid.coin_balance);
        const v = { n: after - paid[kind] };
        hold(label, WRITE[kind](after));
        if (level) {
          const was = level.textContent;
          level.textContent = `LV ${progressFromTotalXp(after).level}`;
          level.style.minWidth = `${level.offsetWidth}px`;
          level.textContent = was;
        }
        let step = -1;
        t.add(() => {
          const from = fx.current?.point(icon);
          const to = fx.current?.point(pill?.querySelector('.rc-pill__icon'));
          // Coins and cash are heard as they land in the pill.
          if (kind === 'xp') playRewardClaimSound('icon');
          hapticLight();
          if (!from || !to) return;
          if (kind === 'xp') fx.current?.stream({ from, to, count: 22, sprite: 'spark', size: 3.4, duration: 0.55, stagger: 0.022, arc: 90, spread: 30, colors: COBALT });
          else fx.current?.stream({ from, to, count: kind === 'coins' ? 22 : 16, sprite: kind === 'bank' ? 'cash' : 'coin', size: kind === 'bank' ? 38 : 28, duration: 0.55, stagger: 0.035, arc: 110, spread: 40 });
        }, at)
          .add(() => {
            if (kind === 'bank') playBankCollectSound();
          }, `home+=${i * 0.42 + 0.55 - BANK_COLLECT_LAND}`)
          .fromTo(icon ?? {}, { scale: 1 }, { scale: 0.86, duration: 0.18, yoyo: true, repeat: 1, ease: 'power1.inOut', immediateRender: false }, at)
          .to(
            v,
            {
              n: after,
              duration: 0.75,
              ease: 'power1.inOut',
              onUpdate: () => {
                if (label) label.textContent = WRITE[kind](v.n);
                if (level) level.textContent = `LV ${progressFromTotalXp(v.n).level}`;
                const s = Math.floor(((v.n - after + paid[kind]) / paid[kind]) * 8);
                if (s === step) return;
                step = s;
                if (kind === 'xp') playXpFillTick(s + 3);
                else if (kind !== 'coins') playRewardTickSound(s + 3);
              },
              onComplete: () => {
                if (label) label.textContent = WRITE[kind](after);
                if (level) level.textContent = `LV ${progressFromTotalXp(after).level}`;
                pill?.classList.add('is-in');
                hapticSuccess();
                if (kind === 'xp') playXpSettle();
                const to = fx.current?.point(pill?.querySelector('.rc-pill__icon'));
                if (to) fx.current?.burst({ at: to, count: 14, colors: COLORS[kind], speed: [90, 260], gravity: 300, life: [0.3, 0.6] });
              },
            },
            `${at}+0.42`,
          )
          .fromTo(pill ?? {}, { scale: 1.12 }, { scale: 1, duration: 0.45, ease: 'elastic.out(1, 0.5)', immediateRender: false }, '>');
      });
    },
    { scope: root, dependencies: [paid] },
  );

  /** A tap anywhere moves things along, and opens the case once it has landed. */
  const tap = () => {
    if (phaseRef.current === 'intro') run.current?.timeScale(3.2);
    else if (phaseRef.current === 'ready') open();
    else if (phaseRef.current === 'reveal') run.current?.timeScale(2.4);
  };

  const kinds = paid ? (['bank', 'xp', 'coins'] as const).filter((k) => paid[k] > 0) : [];
  const before = (k: Kind) => Number(paid ? (k === 'bank' ? paid.bank_balance : k === 'xp' ? paid.xp_total : paid.coin_balance) : 0) - (paid && !reduce ? paid[k] : 0);
  const place = ordinal(race.rank);
  const waiting = phase === 'ready' || phase === 'failed';

  return (
    <div
      ref={root}
      className={`stg rc is-${tier} is-${phase}${reduce ? ' is-still' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={paid ? `Rivals reward: ${kinds.map((k) => (k === 'coins' ? `${paid.coins} ${bonus.current ? 'bonus ' : ''}coins` : GAIN[k](paid[k]))).join(', ')}` : `You finished ${place} of ${race.group_size}. Tap to claim your reward`}
      tabIndex={-1}
      onClick={tap}
    >
      <span className="rc-dim" aria-hidden />
      <div className="rc-stage">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="rc-arena" src="/images/noads/arena.webp" alt="" draggable={false} />
        <span className="rc-rays" aria-hidden>
          <i />
        </span>
        <div className="rc-floor" aria-hidden>
          <span className="rc-wave rc-wave--floor" />
          <span className="rc-shadow" />
        </div>
        <span className="rc-dark" aria-hidden />
        <span className="rc-rays rc-rays--gold" aria-hidden>
          <i />
        </span>
        <div className="rc-case" aria-hidden>
          <span className="rc-glow" />
          <span className="rc-beam" />
          <span className="rc-case__body">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="rc-case__shut" src={`/images/rivals/case-${tier}.webp`} alt="" draggable={false} style={reduce && paid ? { opacity: 0 } : undefined} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="rc-case__open" src={`/images/rivals/case-${tier}-open.webp`} alt="" draggable={false} style={reduce && paid ? { opacity: 1 } : undefined} />
          </span>
        </div>
      </div>

      <div className="rc-pills">
        {kinds.map((k) => (
          <p key={k} className={`rc-pill is-${k}`}>
            <span className="rc-pill__icon">
              {k === 'bank' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src="/images/home-v2/money.png" alt="" draggable={false} />
              ) : k === 'coins' ? (
                <RunCoinIcon size={24} glint={false} />
              ) : (
                <em>LV {progressFromTotalXp(before('xp')).level}</em>
              )}
            </span>
            <b>{WRITE[k](before(k))}</b>
            {k === 'xp' ? <small>XP</small> : null}
          </p>
        ))}
      </div>

      <div className="rc-upper">
        {reduce && paid ? null : (
          <div className="rc-place">
            <p className="rc-kicker">
              Rivals<span>{isTestDay(race.day) ? 'Test reward' : rivalsDate(race.day)}</span>
            </p>
            <p className="rc-rank" aria-hidden>
              <span className="rc-wave rc-wave--rank" />
              <strong ref={rankEl}>{reduce ? race.rank : race.group_size}</strong>
              <sup className="rc-suffix">{place.replace(/\d+/, '')}</sup>
            </p>
            <p className="rc-of">
              {race.earned > 0 ? `${cash(race.earned)} earned` : `of ${race.group_size}`}
            </p>
          </div>
        )}
        {paid ? (
          <div className="rc-loots">
            {kinds.map((k) => (
              <p key={k} className={`rc-loot is-${k}`}>
                <span className="rc-loot__icon">
                  {k === 'bank' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src="/images/home-v2/money.png" alt="" draggable={false} />
                  ) : k === 'coins' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src="/images/coins/coin@2x.webp" alt="" draggable={false} />
                  ) : (
                    <LevelBadge tone="cobalt">XP</LevelBadge>
                  )}
                </span>
                <strong>{GAIN[k](paid[k])}</strong>
              </p>
            ))}
          </div>
        ) : null}
        {paid && bonus.current ? (
          <p className="rc-bonus" aria-hidden>
            Bonus coins
          </p>
        ) : null}
      </div>

      <div className="rc-foot">
        {waiting ? (
          <>
            <button
              type="button"
              className="rc-hint"
              onClick={(e) => {
                e.stopPropagation();
                open();
              }}
            >
              {phase === 'failed' ? 'No connection. Retry' : 'Tap to claim'}
            </button>
            <button
              type="button"
              className="rc-later"
              onClick={(e) => {
                e.stopPropagation();
                playUiBackSound();
                onLater();
              }}
            >
              Later
            </button>
          </>
        ) : phase === 'done' ? (
          <button
            type="button"
            className="rv-btn rc-go"
            onClick={(e) => {
              e.stopPropagation();
              hapticLight();
              playUiConfirmSound();
              onNext();
            }}
          >
            {more > 0 ? 'Next reward' : 'Continue'}
          </button>
        ) : null}
      </div>
      <span className="rc-flash" aria-hidden />
      <FxCanvas ref={fx} />
    </div>
  );
}
