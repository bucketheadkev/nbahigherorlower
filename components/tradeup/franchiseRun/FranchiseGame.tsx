'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { mySeries } from '@/lib/franchise/bracket';
import { ROUNDS } from '@/lib/franchise/format';
import { advanceSeason, lastStage, markStageSeen, stageSeen, startFranchise, type Failure, type FranState, type Run } from '@/lib/franchise/store';
import { playUiBackSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { requestOpenShop } from '@/lib/tradeup/openShop';
import { FranchiseDraft } from './FranchiseDraft';
import { Finish, Title } from './FranchiseFinish';
import { Bracket, Matchup, PlayIn, SeriesView } from './FranchisePlayoffs';
import { SeasonRecap, Standings } from './FranchiseSeason';
import { FranchiseSetup } from './FranchiseSetup';
import { Problem } from './parts';

type View = 'season' | 'recap' | 'playin' | 'bracket' | 'matchup' | 'series' | 'title' | 'finish' | 'review';
/** The trophy is its own stage, one past the Finals. */
const TITLE = 7;

const stageOf = (run: Run) => (run.status === 'complete' && run.result ? lastStage(run.result) : run.revealed);
const plays = (run: Run) => {
  const seed = run.sim!.teams[run.sim!.me]!.seed;
  return seed >= 7 && seed <= 10;
};

/** Where a run picks up: the first stage this phone hasn't shown, or the step after the last one. */
function entry(run: Run): { view: View; seen: number } {
  const ready = stageOf(run);
  let seen = Math.max(stageSeen(run.id), ready - 1);
  if (seen < 1) return { view: 'season', seen: 0 };
  if (ready > seen) {
    if (ready > 2) return { view: 'series', seen };
    if (plays(run)) return { view: 'playin', seen };
    seen = ready;
  }
  if (run.status === 'complete') return { view: run.result === 'champion' && seen < TITLE && !run.paid ? 'title' : 'finish', seen };
  return { view: seen === 1 ? 'recap' : 'bracket', seen };
}

/**
 * The season from the first tip to the last. The server opens one stage at a time and this only decides
 * which one is on screen, so closing the app anywhere comes back to the same place with the same result.
 */
function Season({ state, run, busy, onClose, onAgain }: { state: FranState; run: Run; busy: boolean; onClose: () => void; onAgain: () => void }) {
  const sim = run.sim!;
  const [{ view, seen }, go] = useState(() => entry(run));
  const watched = (stage: number, next: View) => {
    markStageSeen(run.id, stage);
    go({ view: next, seen: stage });
  };
  const advance = async () => {
    const next = (await advanceSeason())?.run;
    if (!next?.sim) return;
    const ready = stageOf(next);
    if (ready <= seen) watched(seen, 'finish');
    else if (ready > 2) go({ view: 'series', seen });
    else if (plays(next)) go({ view: 'playin', seen });
    else watched(2, 'bracket');
  };
  const done = run.status === 'complete';
  const round = seen - 2;

  switch (view) {
    case 'season':
      return <Standings run={run} sim={sim} onDone={() => watched(1, 'recap')} onClose={onClose} />;
    case 'recap':
      return <SeasonRecap run={run} sim={sim} busy={busy} onNext={() => (done ? go({ view: 'finish', seen }) : void advance())} onClose={onClose} />;
    case 'playin':
      return <PlayIn sim={sim} onDone={() => watched(2, done ? 'finish' : 'bracket')} onClose={onClose} />;
    case 'bracket':
      return <Bracket sim={sim} watched={round} title={ROUNDS[round]!} cta="Next series" onNext={() => go({ view: 'matchup', seen })} onClose={onClose} />;
    case 'matchup':
      return <Matchup run={run} sim={sim} round={round} busy={busy} onPlay={() => void advance()} onClose={onClose} />;
    case 'series':
      return (
        <SeriesView
          sim={sim}
          round={round}
          onDone={() => {
            const won = mySeries(sim, round)?.w === sim.me;
            watched(seen + 1, won ? (round === 3 ? 'title' : 'bracket') : 'finish');
          }}
          onClose={onClose}
        />
      );
    case 'title':
      return <Title run={run} sim={sim} onDone={() => watched(TITLE, 'finish')} />;
    case 'review':
      return <Bracket sim={sim} watched={4} title="Final bracket" cta="Back to results" onNext={() => go({ view: 'finish', seen })} onClose={() => go({ view: 'finish', seen })} />;
    default:
      return <Finish state={state} run={run} sim={sim} busy={busy} onBracket={() => go({ view: 'review', seen })} onAgain={onAgain} onClose={onClose} />;
  }
}

/** The full-screen game. Everything is saved as it happens, so leaving is always safe. */
export function FranchiseGame({ run, state, busy, error, onClose }: { run: Run; state: FranState; busy: boolean; error: Failure | null; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
  useEffect(() => holdInterruptions(), []);
  useLayoutEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  const close = () => {
    hapticLight();
    playUiBackSound();
    onClose();
  };
  const again = async () => {
    if (state.coins < state.config.entry_coins) {
      onClose();
      requestOpenShop();
      return;
    }
    if (await startFranchise()) setRound((n) => n + 1);
  };
  const playing = (run.status === 'playing' || run.status === 'complete') && run.sim;
  return createPortal(
    <div ref={root} className="fg rv" role="dialog" aria-modal="true" aria-label="Franchise" tabIndex={-1}>
      <div className="fg-bg" aria-hidden />
      <div className="fg-in" key={`${run.id}-${round}`}>
        {playing ? (
          <Season state={state} run={run} busy={busy} onClose={close} onAgain={() => void again()} />
        ) : run.status === 'draft' ? (
          <FranchiseDraft run={run} busy={busy} onClose={close} />
        ) : (
          <FranchiseSetup run={run} busy={busy} onClose={close} />
        )}
      </div>
      <Problem error={error} />
    </div>,
    document.body,
  );
}
