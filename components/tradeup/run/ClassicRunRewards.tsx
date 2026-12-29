'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { formatCash } from '@/lib/tradeup/bank';
import {
  playFinalTotalSettleSound,
  playRewardClaimSound,
  playRewardTickSound,
  playUiConfirmSound,
  stopFinalTotalSettleSound,
  warmProgressionSounds,
} from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { requestProgressionPresent } from '@/lib/tradeup/progression/state';
import { requestOpenSubmitRun } from '@/lib/pro/open';
import { BILLION_GOAL } from '@/lib/tradeup/billionDollar';
import { ROLLOVER_GOAL } from '@/lib/tradeup/rollover';
import { isFranchiseTycoonUiEnabled } from '@/lib/tradeup/tycoon/featureFlag';
import { progressFromTotalXp } from '@/lib/tradeup/xp/config';
import { HomeRisingBubbles } from '../home/HomeRisingBubbles';
import { fitText } from '../progression/stage/fitText';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { HomeField } from '../progression/stage/HomeField';
import { CashPile, type RewardTier } from '../progression/stage/RewardArt';
import { StageCta } from '../progression/stage/StageCta';
import { CoinBalance } from '../xp/CoinBalance';
import { RunCoinIcon } from '../xp/RunCoinIcon';

gsap.registerPlugin(useGSAP);

export type BonusShotOutcome = 'made' | 'missed' | 'skipped';

/**
 * Where this run's money is.
 * pending: the run is still being verified. posted: verified, ledger entry not seen yet.
 * confirmed: the money is in the ledger. failed: the run did not verify, so nothing was paid.
 */
export type RunDepositState = 'pending' | 'posted' | 'confirmed' | 'failed';

export type ClassicRunRewardsModel = {
  coins: number;
  xpGained: number;
  fromTotalXp: number;
  toTotalXp: number;
  fromLevel: number;
  toLevel: number;
  /** Rollover from the Classic finish (above $1B). */
  bankRollover: number;
  /** Franchise Tycoon Classic completion bonus (0 when not earned). */
  franchiseBonus: number;
  /** Bonus Bank money from the bonus shot this run (0 if skipped/missed). */
  triviaBonus: number;
  /** Confirmed Run Bonus payout for this Classic run. 0 until it is settled. */
  runBonus?: number;
  /** Server is still judging the Run Bonus. The deposit waits for that result. */
  runBonusPending?: boolean;
  /** How the bonus shot ended. */
  shot: BonusShotOutcome;
  /** Only `confirmed` may be shown as deposited. */
  deposit: RunDepositState;
  /** Final team valuation, when the caller has it. */
  teamValue?: number;
  /** XP meter play-once key (the evaluation screen already played it). */
  xpKey?: string;
  /** Coin balance from before this run was credited. The pill holds here until the coins fly in. */
  coinsBefore?: number;
};

const COIN_FLIGHT_KEY = 'oneb:coin-flight:v1:';

/** True once this run's coins have flown into the balance, on evaluation or on this screen. */
export function coinFlightSeen(key: string | null | undefined): boolean {
  if (!key || typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(COIN_FLIGHT_KEY + key) === '1';
  } catch {
    return false;
  }
}

export function markCoinFlightSeen(key: string | null | undefined) {
  if (!key || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(COIN_FLIGHT_KEY + key, '1');
  } catch {
    /* private mode */
  }
}

type Props = {
  model: ClassicRunRewardsModel;
  reduceMotion?: boolean;
  onBuildAnother: () => void;
  onHome?: () => void;
  /** Server session of a verified $1B+ run that can be put up for Beat the Pro. */
  submitRunId?: string | null;
};

const MONEY_LIGHT = ['#7dffc0', '#29e490', '#ffffff', '#ffe08a'] as const;

function pileTier(money: number): RewardTier {
  if (money >= 100_000_000) return 5;
  if (money >= 60_000_000) return 4;
  if (money >= 25_000_000) return 3;
  return money >= 8_000_000 ? 2 : 1;
}

/**
 * Last step of a Classic $1B run: what it earned, and that money going into the Bank.
 * Presentation only. Everything here was already credited (or refused) before it opened.
 */
export function ClassicRunRewards({ model, reduceMotion: reduceMotionProp, onBuildAnother, onHome, submitRunId = null }: Props) {
  const reduce = reduceMotionProp ?? getPrefersReducedMotion();
  const { state: account } = useAccountAuth();
  const bank = useBankBalance(account.status);

  const root = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const bankRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLSpanElement>(null);
  const goalRef = useRef<HTMLSpanElement>(null);
  const fx = useRef<FxHandle>(null);
  const intro = useRef<gsap.core.Timeline | null>(null);
  const leaving = useRef(false);
  const presented = useRef(false);
  const depositStarted = useRef(false);
  const shownBank = useRef<number | null>(null);
  const [introDone, setIntroDone] = useState(false);
  const [banked, setBanked] = useState(false);
  const coinFlight = useRef(false);
  const [coinsHeld, setCoinsHeld] = useState<number | null>(() =>
    model.coins > 0 && model.coinsBefore != null && !coinFlightSeen(model.xpKey) ? model.coinsBefore : null,
  );
  const [coinsLeaving, setCoinsLeaving] = useState(false);

  const rollover = Math.max(0, Math.round(model.bankRollover));
  const franchise = isFranchiseTycoonUiEnabled() ? Math.max(0, Math.round(model.franchiseBonus || 0)) : 0;
  const shot = Math.max(0, Math.round(model.triviaBonus));
  const bonusPending = Boolean(model.runBonusPending);
  const bonus = bonusPending ? 0 : Math.max(0, Math.round(model.runBonus || 0));
  const total = rollover + franchise + shot + bonus;
  const made = shot > 0;
  const teamValue = model.teamValue && model.teamValue > 0 ? model.teamValue : null;
  const underBillion = teamValue != null && teamValue < BILLION_GOAL;
  const showSurplus = !underBillion;
  const showShot = !underBillion;
  const level = progressFromTotalXp(model.toTotalXp).level;

  const credited =
    !bonusPending && (model.deposit === 'posted' || model.deposit === 'confirmed') && bank != null && bank >= total;
  // The shot and a settled Run Bonus can be in the balance before the rollover is.
  let alreadyIn = 0;
  if (credited) alreadyIn = total;
  else if (bank != null) {
    if (model.deposit === 'pending' && shot > 0 && bank >= shot) alreadyIn += shot;
    if (bonus > 0 && bank >= alreadyIn + bonus) alreadyIn += bonus;
  }
  const bankBefore = bank == null ? null : Math.max(0, bank - alreadyIn);
  const confirmed = !bonusPending && model.deposit === 'confirmed' && bank != null && bank >= total;

  useEffect(() => holdInterruptions(), []);

  const writeBank = useCallback((value: number | null) => {
    shownBank.current = value;
    if (bankRef.current) bankRef.current.textContent = value == null ? '—' : formatCash(value);
    const fill = value == null ? 0 : Math.min(1, value / ROLLOVER_GOAL);
    railRef.current?.style.setProperty('--p', fill.toFixed(4));
    root.current?.classList.toggle('is-goal', fill >= 1);
    if (goalRef.current) {
      goalRef.current.textContent =
        value == null
          ? ''
          : fill >= 1
            ? '$1 billion reached'
            : `${formatCash(ROLLOVER_GOAL - value)} to $1 billion`;
    }
  }, []);

  const writeHero = useCallback((value: number) => {
    if (heroRef.current) heroRef.current.textContent = formatCash(value);
  }, []);

  useLayoutEffect(() => {
    const fit = () => {
      fitText(heroRef.current, formatCash(total), window.innerHeight < 700 ? 62 : 84);
      fitText(bankRef.current, formatCash(Math.max(bank ?? 0, total)), 36);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [bank, total]);

  // Until the deposit plays, the balance never includes money from this run.
  useLayoutEffect(() => {
    if (!depositStarted.current) writeBank(bankBefore);
  }, [bankBefore, writeBank]);

  const { contextSafe } = useGSAP(
    () => {
      warmProgressionSounds();
      const q = gsap.utils.selector(root);
      if (reduce) {
        writeHero(total);
        setIntroDone(true);
        return;
      }
      const count = { v: 0 };
      writeHero(0);
      let lastTick = -1;
      const surge = (to: number, duration: number) =>
        gsap.to(count, {
          v: to,
          duration,
          ease: 'power2.out',
          onUpdate: () => {
            writeHero(count.v);
            const step = total > 0 ? Math.floor((count.v / total) * 12) : 0;
            if (step !== lastTick) {
              lastTick = step;
              playRewardTickSound(step);
            }
          },
          onComplete: () => writeHero(to),
        });
      const land = (strength: number) => {
        gsap.fromTo(
          q('.rcp__hero-in'),
          { scale: 1 + 0.07 * strength },
          { scale: 1, duration: 0.62, ease: 'elastic.out(1, 0.55)', overwrite: 'auto' },
        );
        gsap.fromTo(
          q('.rcp__glow'),
          { opacity: Math.min(1, 0.5 + 0.35 * strength) },
          { opacity: 0.32, duration: 1.1, ease: 'power2.out', overwrite: 'auto' },
        );
      };

      const t = gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: () => setIntroDone(true) });
      intro.current = t;
      t.from(q('.rcp__main'), { opacity: 0, duration: 0.22, ease: 'none' }, 0)
        .from(q('.rcp__pile .cash-pile__b'), {
          y: -64,
          opacity: 0,
          duration: 0.46,
          stagger: 0.04,
          ease: 'back.out(1.5)',
        }, 0.12)
        .from(q('.rcp__kicker, .rcp__label'), { y: 10, opacity: 0, duration: 0.36, stagger: 0.07 }, 0.16)
        .from(q('.rcp__hero-in'), { opacity: 0, y: 14, duration: 0.36 }, 0.26)
        .from(q('.rcp__bank'), { opacity: 0, y: 16, duration: 0.44 }, 0.5);

      let at = 0.42;
      if (showSurplus && (rollover > 0 || total === 0)) {
        t.from(q('.rcp__row.is-surplus'), { x: -16, opacity: 0, duration: 0.34 }, at);
        if (rollover > 0) {
          t.add(() => void surge(rollover, 1.1), at);
          at += 1.1;
          t.add(() => {
            land(made ? 0.5 : 1);
            hapticLight();
            fx.current?.burst({
              at: fx.current.point(heroRef.current),
              count: made ? 14 : 34,
              colors: MONEY_LIGHT,
              speed: made ? [160, 380] : [240, 620],
              angle: [-172, -8],
              gravity: 560,
            });
          }, at);
        } else {
          at += 0.2;
        }
      }
      if (franchise > 0) {
        t.from(q('.rcp__row.is-franchise'), { x: -16, opacity: 0, duration: 0.34 }, at);
        t.add(() => void surge(rollover + franchise, 0.5), at);
        at += 0.5;
      }
      if (bonus > 0) {
        t.from(q('.rcp__row.is-bonus'), { x: -16, opacity: 0, duration: 0.34 }, at);
        t.add(() => void surge(rollover + franchise + bonus, 0.5), at);
        at += 0.5;
      }
      if (made) {
        // The shot pays into the pile, and the total jumps with it.
        t.add(() => {
          playRewardClaimSound('icon');
          hapticHeavy();
          const p = fx.current?.point(artRef.current, 0.5, 0.42);
          if (p) {
            fx.current?.burst({ at: p, count: 46, colors: MONEY_LIGHT, speed: [260, 760], gravity: 620 });
            fx.current?.burst({
              at: p,
              count: 9,
              sprite: 'cash',
              speed: [280, 540],
              angle: [-160, -20],
              gravity: 1150,
              drag: 0.9,
              size: [22, 32],
              life: [0.9, 1.25],
            });
          }
          land(1.5);
          surge(total, 0.75);
        }, at);
        t.fromTo(
          q('.rcp__pile .cash-pile'),
          { scaleY: 0.9, scaleX: 1.05 },
          { scaleY: 1, scaleX: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)', immediateRender: false },
          at,
        ).fromTo(
          q('.rcp__ring'),
          { scale: 0.3, opacity: 0.9 },
          { scale: 1.5, opacity: 0, duration: 0.9, ease: 'power2.out', immediateRender: false },
          at,
        ).from(q('.rcp__row.is-shot'), { x: -16, opacity: 0, duration: 0.34 }, at + 0.04);
        at += 0.78;
      } else if (showShot) {
        t.from(q('.rcp__row.is-shot'), { x: -16, opacity: 0, duration: 0.34 }, at + 0.06);
        at += 0.3;
      }
      t.from(q('.rcp__sum-line'), { scaleX: 0, duration: 0.4, ease: 'power2.inOut' }, at)
        .from(q('.rcp__row.is-total'), { opacity: 0, y: 8, duration: 0.32 }, at + 0.12)
        .from(q('.rcp__foot'), { opacity: 0, duration: 0.32 }, at + 0.16)
        .from(q('.rcp__actions > *'), { opacity: 0, y: 22, duration: 0.42, stagger: 0.06 }, at + 0.1);
    },
    { scope: root },
  );

  const playDeposit = contextSafe((from: number, to: number) => {
    const settle = () => {
      writeBank(to);
      setBanked(true);
    };
    if (reduce || total <= 0) {
      settle();
      return;
    }
    const q = gsap.utils.selector(root);
    const v = { n: from };
    const lead = 0.42;
    const start = fx.current?.point(heroRef.current, 0.5, 0.7);
    const end = fx.current?.point(railRef.current, Math.min(0.96, Math.max(0.05, to / ROLLOVER_GOAL)), 0.5);
    if (start && end) {
      fx.current?.stream({
        from: start,
        to: end,
        count: made ? 15 : 11,
        sprite: 'cash',
        size: 32,
        duration: 0.58,
        stagger: 0.052,
        arc: 70,
        spread: 70,
      });
    }
    gsap
      .timeline()
      .add(() => {
        playFinalTotalSettleSound();
        hapticLight();
      }, lead)
      .to(v, { n: to, duration: 0.92, ease: 'power2.inOut', onUpdate: () => writeBank(Math.round(v.n)) }, lead)
      .fromTo(q('.rcp__rail-hit'), { opacity: 0 }, { opacity: 0.9, duration: 0.3, ease: 'power2.out' }, lead)
      .to(q('.rcp__rail-hit'), { opacity: 0, duration: 0.7, ease: 'power2.out' }, lead + 0.8)
      .add(() => {
        settle();
        hapticSuccess();
        if (end) {
          fx.current?.burst({ at: end, count: 20, colors: MONEY_LIGHT, speed: [120, 340], gravity: 420, life: [0.4, 0.75] });
        }
      }, lead + 0.92);
  });

  // The server's figure can replace the estimate once the run is verified.
  useEffect(() => {
    if (introDone) writeHero(total);
  }, [introDone, total, writeHero]);

  // The deposit plays once, and only after the ledger has it.
  useEffect(() => {
    if (!introDone || !confirmed || depositStarted.current || bank == null) return;
    depositStarted.current = true;
    playDeposit(bank - total, bank);
  }, [bank, confirmed, introDone, playDeposit, total]);

  // Later corrections from the server still reach the screen.
  useEffect(() => {
    if (!banked || bank == null || shownBank.current === bank) return;
    writeBank(bank);
  }, [bank, banked, writeBank]);

  useEffect(() => () => stopFinalTotalSettleSound(), []);

  // Coins this screen has not already shown flying in: same stream as the evaluation and 1v1 results.
  useEffect(() => {
    if (!introDone || coinFlight.current) return undefined;
    if (model.coins <= 0 || coinFlightSeen(model.xpKey)) {
      setCoinsHeld(null);
      return undefined;
    }
    coinFlight.current = true;
    const finish = () => {
      markCoinFlightSeen(model.xpKey);
      setCoinsLeaving(false);
      setCoinsHeld(null);
    };
    if (reduce) {
      finish();
      return undefined;
    }
    const fly = window.setTimeout(() => {
      setCoinsLeaving(true);
      const from = root.current?.querySelector('.rcp__foot .is-coins .gcoin, .rcp__foot .is-coins');
      const to = root.current?.querySelector('.coin-bal');
      if (from && to && fx.current) {
        fx.current.stream({
          from: fx.current.point(from),
          to: fx.current.point(to, 0.14, 0.5),
          target: to,
          count: 12,
          sprite: 'coin',
          size: 26,
          duration: 0.62,
          stagger: 0.05,
          arc: 60,
          spread: 22,
        });
      }
    }, 280);
    const land = window.setTimeout(() => {
      finish();
      playFinalTotalSettleSound();
      hapticSuccess();
    }, 980);
    return () => {
      window.clearTimeout(fly);
      window.clearTimeout(land);
      coinFlight.current = false;
    };
  }, [introDone, model.coins, model.xpKey, reduce]);

  // Level-ups and rewards follow the deposit. A slow confirmation doesn't hold them back forever.
  useEffect(() => {
    if (!introDone || presented.current) return;
    const wait = banked ? (reduce ? 280 : 900) : 3200;
    const id = window.setTimeout(() => {
      presented.current = true;
      if (!leaving.current && !submitting.current) requestProgressionPresent();
    }, wait);
    return () => window.clearTimeout(id);
  }, [banked, introDone, reduce]);

  /** Went to submit this run: its level-up waits for Home rather than covering the sheet. */
  const submitting = useRef(false);
  const leave = useCallback((go: () => void) => {
    if (leaving.current) return;
    leaving.current = true;
    hapticTap();
    go();
  }, []);

  if (typeof document === 'undefined') return null;

  const status =
    total <= 0
      ? null
      : model.deposit === 'failed'
        ? { tone: 'failed', text: 'Not deposited' }
        : banked
          ? { tone: 'done', text: 'Deposited' }
          : confirmed
            ? null
            : { tone: 'wait', text: 'Confirming deposit' };

  return createPortal(
    <div
      ref={root}
      className={`stg rcp${made ? ' is-made' : ' is-miss'}${total <= 0 ? ' is-even' : ''}${banked ? ' is-banked' : ''}${introDone ? ' is-live' : ''}`}
      aria-label="Run earnings"
      onClick={() => intro.current?.timeScale(4)}
    >
      <HomeField anchor={artRef} />
      {!reduce ? <HomeRisingBubbles /> : null}
      <span className="rcp__glow" aria-hidden />

      <main className="rcp__main">
        <CoinBalance className="coin-bal--recap" hold={coinsHeld} />
        <div className="rcp__art" ref={artRef} aria-hidden>
          <span className="rcp__ring" />
          <span className="rcp__pile">{total > 0 ? <CashPile tier={pileTier(total)} /> : null}</span>
        </div>

        <header className="rcp__head">
          <p className="rcp__kicker">
            {made ? 'Bonus shot made' : underBillion ? (bonus > 0 || bonusPending ? 'Run bonus' : 'Run complete') : 'Cleared $1 billion'}
          </p>
          <p className="rcp__label">Total earnings</p>
          <p className="rcp__hero" aria-label={formatCash(total)}>
            <span className="rcp__hero-in">
              <strong ref={heroRef} aria-hidden />
            </span>
          </p>
        </header>

        <dl className="rcp__rows">
          {showSurplus ? (
            <div className="rcp__row is-surplus">
              <dt>
                Lineup surplus
                {teamValue ? <small>{formatCash(teamValue)} lineup</small> : null}
              </dt>
              <dd>{rollover > 0 ? `+${formatCash(rollover)}` : formatCash(0)}</dd>
            </div>
          ) : null}
          {franchise > 0 ? (
            <div className="rcp__row is-franchise">
              <dt>Franchise bonus</dt>
              <dd>+{formatCash(franchise)}</dd>
            </div>
          ) : null}
          {bonus > 0 ? (
            <div className="rcp__row is-bonus">
              <dt>Run bonus</dt>
              <dd>+{formatCash(bonus)}</dd>
            </div>
          ) : null}
          {showShot ? (
            <div className="rcp__row is-shot">
              <dt>Bonus shot</dt>
              <dd>{made ? `+${formatCash(shot)}` : model.shot === 'skipped' ? 'Skipped' : 'Missed'}</dd>
            </div>
          ) : null}
          <div className="rcp__row is-total">
            <span className="rcp__sum-line" aria-hidden />
            <dt>Total for the Bank</dt>
            <dd>{formatCash(total)}</dd>
          </div>
        </dl>

        <section className="rcp__bank" aria-label="Bank balance">
          <div className="rcp__bank-top">
            <span className="rcp__label">Bank balance</span>
            {status ? (
              <span className={`rcp__status is-${status.tone}`} role="status">
                {status.tone === 'done' ? (
                  <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden>
                    <path d="M2 6.3 4.8 9 10 3.2" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : null}
                {status.text}
              </span>
            ) : null}
          </div>
          <p className="rcp__bank-num">
            <strong ref={bankRef} />
          </p>
          <span className="rcp__rail" ref={railRef} aria-hidden>
            <span className="rcp__rail-fill" />
            <span className="rcp__rail-hit" />
            <i style={{ left: '25%' }} />
            <i style={{ left: '50%' }} />
            <i style={{ left: '75%' }} />
          </span>
          <p className="rcp__goal">
            {model.deposit === 'failed' ? (
              <span className="rcp__fail">This run couldn’t be verified, so nothing was added.</span>
            ) : (
              <span ref={goalRef} />
            )}
          </p>
        </section>

        <p className="rcp__foot">
          {model.coins > 0 ? (
            <span className={`is-coins${coinsLeaving ? ' is-leaving' : ''}`}>
              <RunCoinIcon size={20} glint={false} />+{model.coins.toLocaleString('en-US')}
            </span>
          ) : null}
          {model.xpGained > 0 ? <span className="is-xp">+{model.xpGained.toLocaleString('en-US')} XP</span> : null}
          <span>Level {level}</span>
        </p>

        <div className="rcp__actions">
          {submitRunId ? (
            <button
              type="button"
              className="rcp__submit"
              onClick={() => {
                hapticTap();
                playUiConfirmSound();
                submitting.current = true;
                requestOpenSubmitRun(submitRunId);
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/cups/cup-sm.webp" alt="" draggable={false} />
              <span>
                <strong>Submit Your Run</strong>
                <em>
                  A chance to earn <b>$100,000,000</b>
                </em>
              </span>
              <svg className="pm-chev" viewBox="0 0 8 12" aria-hidden>
                <path d="M2 1.75 6.25 6 2 10.25" />
              </svg>
            </button>
          ) : null}
          {onHome ? (
            <StageCta tone="modes" onClick={() => leave(onHome)}>
              Home
            </StageCta>
          ) : null}
          <StageCta tone="play" onClick={() => leave(onBuildAnother)}>
            Build another
          </StageCta>
        </div>
      </main>
      <FxCanvas ref={fx} />
    </div>,
    document.body,
  );
}
