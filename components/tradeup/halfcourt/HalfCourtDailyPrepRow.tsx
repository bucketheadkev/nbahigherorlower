'use client';

/* eslint-disable @next/next/no-img-element -- static-export art */

import { useState, type ReactNode } from 'react';
import {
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

interface ShotCardProps {
  streak?: number;
  prize: string;
  /** The button face. Without one the day is over and `note` stands in its place. */
  cta?: ReactNode;
  note?: string;
  disabled?: boolean;
  onPress?: () => void;
  children?: ReactNode;
}

/** The whole picture is the button. */
function DailyShotCard({ streak = 0, prize, cta, note, disabled, onPress, children }: ShotCardProps) {
  return (
    <section className="cc-shot" aria-label="Daily Shot">
      <button type="button" className={`cc-shot__card ui-tap${cta ? '' : ' is-over'}${disabled ? ' is-loading' : ''}`} disabled={disabled || !onPress} onClick={onPress}>
        <img className="cc-shot__art" src="/images/clipboard/shot.webp" alt="" draggable={false} />
        <span className="cc-shot__top">
          <span className="cc-shot__title">Daily Shot</span>
          {streak > 0 ? (
            <span className="cc-shot__streak" aria-label={`${streak} day streak`}>
              <Flame lit />
              {streak}
            </span>
          ) : null}
        </span>
        <strong className="cc-shot__prize">{prize}</strong>
        <span className="cc-shot__foot">
          {cta ? <span className="cc-shot__cta">{cta}</span> : null}
          {note ? <span className="cc-shot__note">{note}</span> : null}
        </span>
      </button>
      {children}
    </section>
  );
}

/** Guests see the same card; it leads to an account first. */
export function GuestDailyShot({ onSignIn }: { onSignIn?: () => void }) {
  return <DailyShotCard prize={formatPrize(halfCourtPrizeForStreak(1))} cta="Sign in to shoot" onPress={onSignIn} />;
}

/** Daily Shot entry for Coach's Clipboard — opens the immersive shooter. */
export function HalfCourtDailyPrepRow() {
  const hc = useHalfCourtShot({ autoRefresh: true, liveMeter: false });
  const [open, setOpen] = useState(false);
  const [practice, setPractice] = useState(false);

  if (!hc.enabled) return null;

  const shotToday = hc.lastResult != null;
  const prize = shotToday ? halfCourtPrizeForStreak(hc.displayStreak) : hc.todaysPrize;
  const day = shotToday ? Math.max(1, hc.displayStreak) : Math.max(1, hc.streak + 1);
  const tomorrow = halfCourtPrizeForStreak(day + 1);
  const canShoot = !hc.madeToday && (hc.freeAttemptsRemaining > 0 || Boolean(hc.openSession));
  const canSecond = !hc.madeToday && hc.lastResult === 'miss' && hc.secondChanceRemaining > 0 && !hc.openSession;
  const loading = hc.phase === 'loading' || !hc.state?.ok;

  const face: Pick<ShotCardProps, 'prize' | 'cta' | 'note'> = hc.madeToday
    ? { prize: `+${formatPrize(hc.lastPrizeAwarded || prize)}`, note: `Banked. ${formatPrize(tomorrow)} tomorrow` }
    : canSecond
      ? {
          prize: formatPrize(prize),
          cta: (
            <>
              Retry
              <RunCoinIcon size={20} glint={false} />
              {hc.secondChanceCoins || HALFCOURT_SECOND_CHANCE_COINS_DEFAULT}
            </>
          ),
          note: `${hc.secondChanceRemaining} left`,
        }
      : canShoot || loading
        ? { prize: formatPrize(prize), cta: 'Shoot free' }
        : { prize: formatPrize(tomorrow), note: 'Your next shot, tomorrow' };

  const start = (asPractice: boolean) => {
    unlockGameAudio();
    hapticTap();
    setPractice(asPractice);
    setOpen(true);
  };

  return (
    <>
      <DailyShotCard {...face} streak={hc.displayStreak} disabled={loading} onPress={() => start(false)}>
        {/* Staging builds only. */}
        {isHalfCourtPracticeEnabled() ? (
          <button type="button" className="cc-shot__practice ui-tap" onClick={() => start(true)}>
            Practice
          </button>
        ) : null}
      </DailyShotCard>
      <HalfCourtShotScreen
        open={open}
        practice={practice}
        onClose={() => {
          setOpen(false);
          setPractice(false);
          void hc.refresh();
        }}
      />
    </>
  );
}
