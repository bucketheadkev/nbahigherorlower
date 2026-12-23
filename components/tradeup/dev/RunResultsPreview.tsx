'use client';

import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { getDollarValueForSlot, type ValuedPlayer } from '@/lib/tradeup/billionDollar';
import { getHistPlayerById } from '@/lib/tradeup/decadeRosters';
import type { Position, TradePlayer } from '@/lib/tradeup/types';
import { ClassicRosterReveal } from '../ClassicRosterReveal';
import { calculateClassicRunRewards } from '@/lib/tradeup/xp/config';
import { DIRK, EWING, KOBE, LEBRON, MAGIC } from '../onboarding/introData';
import { RunEarnings } from '../run/RunEarnings';
import { DynastySignOffer } from '../dynasty/DynastySignOffer';
import { ChestProgressNote } from '../dynasty/ChestProgressNote';
import { ClassicRunResults } from '../run/ClassicRunResults';
import { H2HPreview } from './H2HPreview';
import { NoAdsPreview } from './NoAdsPreview';

/**
 * Dev-only `?runResultsPreview=1`: the real end-of-run screen for a lineup over $1B with its
 * Rollover and a completed sample Run Bonus. `?runResultsPreview=classic` plays the Classic results
 * reveal with the same $1B+ five. `?runResultsPreview=exact` lands on $1,000,000,000.
 * `?runResultsPreview=fail` is under $1B. Nothing here
 * is submitted or credited.
 */
export function RunResultsPreview() {
  const [show, setShow] = useState<'1' | 'dynasty' | 'classic' | 'exact' | 'fail' | 'h2h' | 'noads' | null>(null);
  const [previewKey] = useState(() => `preview:${Date.now()}`);
  useEffect(() => {
    // Local / staging only — never on Vercel production.
    if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return;
    const mode = new URLSearchParams(window.location.search).get('runResultsPreview');
    setShow(
      mode === '1' || mode === 'dynasty' || mode === 'classic' || mode === 'exact' || mode === 'fail' || mode === 'h2h' || mode === 'noads'
        ? mode
        : null,
    );
  }, []);
  if (!show) return null;

  // `h2h`: every 1v1 screen (see H2HPreview for the `h2h=` options).
  if (show === 'h2h') return <H2HPreview />;
  // `noads`: the No Ads purchase screen (see NoAdsPreview for the `result=` options).
  if (show === 'noads') return <NoAdsPreview />;

  // `dynasty`: a $1B+ five with Dynasty Road players (2010s Warriors/Heat/Mavericks, '90s Bulls).
  const seats: Array<[TradePlayer, Position]> =
    show === 'dynasty' || show === 'classic' || show === 'exact' || show === 'fail'
      ? ([
          ['hist_2010s_GSW_stephen_curry', 'PG'],
          ['hist_1990s_CHI_michael_jordan', 'SG'],
          ['hist_2010s_MIA_lebron_james', 'SF'],
          ['hist_2010s_DAL_dirk_nowitzki', 'PF'],
          ['hist_1990s_HOU_hakeem_olajuwon', 'C'],
        ] as const).map(([id, slot]) => [getHistPlayerById(id)!, slot])
      : [
          [MAGIC, 'PG'],
          [KOBE, 'SG'],
          [LEBRON, 'SF'],
          [DIRK, 'PF'],
          [EWING, 'C'],
        ];
  const roster = seats.map(([p, slot]) => {
    const full = getDollarValueForSlot(p, slot);
    return {
      ...p,
      // Fail preview: shrink so the locked total stays under $1B.
      dollarValue: show === 'fail' ? Math.round(full * 0.72) : full,
      seatedSlot: slot,
    };
  }) as Array<ValuedPlayer & { seatedSlot: Position }>;
  if (show === 'exact' && roster.length === 5) {
    const raw = roster.reduce((s, p) => s + p.dollarValue, 0);
    const scale = raw > 0 ? 1_000_000_000 / raw : 1;
    let assigned = 0;
    roster.forEach((player, index) => {
      if (index === roster.length - 1) {
        player.dollarValue = 1_000_000_000 - assigned;
      } else {
        player.dollarValue = Math.round((player.dollarValue * scale) / 1_000_000) * 1_000_000;
        assigned += player.dollarValue;
      }
    });
  }
  const total = roster.reduce((s, p) => s + p.dollarValue, 0);

  if (show === 'classic' || show === 'exact' || show === 'fail') {
    const xp = calculateClassicRunRewards(total).total;
    // ClassicRunResults portals itself to <body> at z-index 215. An opaque wrapper
    // above that would hide the evaluation screen (black frame in screenshots).
    return createPortal(
      <>
        <div
          aria-hidden
          style={{ position: 'fixed', inset: 0, zIndex: 214, background: '#010814', pointerEvents: 'none' }}
        />
        <ClassicRunResults
          roster={roster}
          reduceMotion={getPrefersReducedMotion()}
          onTotalSettled={() => undefined}
          onComplete={() => undefined}
          onContinue={() => setShow(null)}
          onExit={() => setShow(null)}
          bonusTriviaUnlocked={show === 'classic' || show === 'exact'}
          xpGain={{ fromTotalXp: 120, toTotalXp: 120 + xp, gained: xp }}
          xpKey={previewKey}
          coins={show === 'fail' ? 25 : 75}
          bankRollover={Math.max(0, total - 1_000_000_000)}
        />
      </>,
      document.body,
    );
  }

  return createPortal(
    <div
      className="tradeup-shell billion-shell billion-shell--vault"
      style={{ position: 'fixed', inset: 0, zIndex: 150, background: '#03143a' }}
    >
      <ClassicRosterReveal
        roster={roster}
        reduceMotion={getPrefersReducedMotion()}
        onComplete={() => undefined}
        onPlayAgain={() => setShow(null)}
        earnings={
          <>
            <RunEarnings
              data={{
                runRef: 'preview_run_results',
                runValue: total,
                achievementIds: ['hit-1b'],
                submit: 'ok',
                local: false,
                runBonus: { status: 'completed', bonusId: 'triple_threat', payout: 3_000_000 },
              }}
              reduceMotion={getPrefersReducedMotion()}
            />
            <DynastySignOffer
              clientRunId={`preview_run_results_${show}`}
              lineup={roster.map((p) => p.id)}
              runValue={total}
              verify="ok"
              context="results"
            />
            <ChestProgressNote
              clientRunId={`preview_run_results_${show}`}
              lineup={roster.map((p) => p.id)}
              runValue={total}
              verify="ok"
            />
          </>
        }
      />
    </div>,
    document.body,
  );
}
