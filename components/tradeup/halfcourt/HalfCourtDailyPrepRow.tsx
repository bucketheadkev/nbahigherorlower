'use client';

/* eslint-disable @next/next/no-img-element -- static-export art */

import { useState, type ReactNode } from 'react';
import {
  HALFCOURT_PAID_RETRIES_MAX,
  HALFCOURT_PRIZE_LADDER_USD,
  HALFCOURT_SECOND_CHANCE_COINS_DEFAULT,
  halfCourtPrizeForStreak,
  isHalfCourtPracticeEnabled,
  useHalfCourtShot,
} from '@/lib/tradeup/halfcourt';
import { hapticTap } from '@/lib/tradeup/haptics';
import { unlockGameAudio } from '@/lib/tradeup/gameAudio';
import { Flame, HalfCourtShotScreen } from './HalfCourtShotScreen';
import { RunCoinIcon } from '@/components/tradeup/xp/RunCoinIcon';

function formatPrize(n: number): string {
  if (n >= 1_000_000) return `$${Math.round(n / 1_000_000)}M`;
  return `$${n.toLocaleString()}`;
}

function formatReset(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** Daily Shot entry for Coach's Clipboard — opens the immersive shooter. */
export function HalfCourtDailyPrepRow() {
  const hc = useHalfCourtShot({ autoRefresh: true, liveMeter: false });
  const [open, setOpen] = useState(false);
  const [practice, setPractice] = useState(false);
  const practiceOk = isHalfCourtPracticeEnabled();

  if (!hc.enabled) return null;

  const shotToday = hc.lastResult != null;
  const prize = shotToday ? halfCourtPrizeForStreak(hc.displayStreak) : hc.todaysPrize;
  const step = Math.max(0, HALFCOURT_PRIZE_LADDER_USD.findIndex((v) => v === prize));
  const tomorrow = HALFCOURT_PRIZE_LADDER_USD[Math.min(HALFCOURT_PRIZE_LADDER_USD.length - 1, step + 1)];
  const canShoot = !hc.madeToday && (hc.freeAttemptsRemaining > 0 || Boolean(hc.openSession));
  const canSecond = !hc.madeToday && hc.lastResult === 'miss' && hc.secondChanceRemaining > 0 && !hc.openSession;
  const retryCost = hc.secondChanceCoins || HALFCOURT_SECOND_CHANCE_COINS_DEFAULT;

  let cta = 'Shoot';
  let meta: ReactNode = (
    <>
      Free shot · Win <strong>{formatPrize(prize)}</strong> Bank
    </>
  );
  if (hc.madeToday) {
    cta = 'Made';
    meta = (
      <>
        Banked <strong>+{formatPrize(hc.lastPrizeAwarded || prize)}</strong> · {formatReset(hc.resetCountdownMs)}
      </>
    );
  } else if (canSecond) {
    cta = 'Retry';
    meta = (
      <>
        Missed · <RunCoinIcon size={14} glint={false} />
        <strong>{retryCost}</strong> · {hc.secondChanceRemaining}/{HALFCOURT_PAID_RETRIES_MAX} left
      </>
    );
  } else if (!canShoot) {
    cta = 'Done';
    meta = (
      <>
        Tomorrow <strong>{formatPrize(tomorrow)}</strong> · {formatReset(hc.resetCountdownMs)}
      </>
    );
  }
  const done = cta === 'Made' || cta === 'Done';

  return (
    <section className="cc-sec" aria-label="Daily Shot">
      <div className="cc-sec__row">
        <h3 className="cc-sec__title">Daily Shot</h3>
        <span className="cc-sec__meta">Hold · release in the green</span>
      </div>
      <p className="cc-shot__blurb">
        One free half-court try each day. Make it to bank the prize. Miss? Pay {retryCost} coins to try
        again — up to {HALFCOURT_PAID_RETRIES_MAX} times today.
      </p>
      <button
        type="button"
        className="hc-entry ui-tap"
        disabled={hc.phase === 'loading' || !hc.state?.ok}
        onClick={() => {
          unlockGameAudio();
          hapticTap();
          setPractice(false);
          setOpen(true);
        }}
      >
        <img className="hc-entry__ball" src="/images/halfcourt/ball.webp" alt="" draggable={false} />
        <span className="hc-entry__copy">
          <span className="hc-entry__title">Daily Shot</span>
          <span className="hc-entry__meta">
            <Flame lit={hc.displayStreak > 0} />
            {hc.displayStreak} · {meta}
          </span>
        </span>
        <span className={`hc-entry__cta${done ? ' is-done' : ''}`}>{cta}</span>
      </button>
      {practiceOk ? (
        <button
          type="button"
          className="hc-entry hc-entry--practice ui-tap"
          onClick={() => {
            unlockGameAudio();
            hapticTap();
            setPractice(true);
            setOpen(true);
          }}
        >
          <img className="hc-entry__ball" src="/images/halfcourt/ball.webp" alt="" draggable={false} />
          <span className="hc-entry__copy">
            <span className="hc-entry__title">Practice shot</span>
            <span className="hc-entry__meta">Unlimited · no Bank · staging</span>
          </span>
          <span className="hc-entry__cta">Practice</span>
        </button>
      ) : null}
      <HalfCourtShotScreen
        open={open}
        practice={practice}
        onClose={() => {
          setOpen(false);
          setPractice(false);
          void hc.refresh();
        }}
      />
    </section>
  );
}
