'use client';

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { formatDollars } from '@/lib/tradeup/billionDollar';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import {
  playFinalTotalSettleSound,
  playH2HTotalLockSound,
  playResultsDefeatSound,
  playResultsRowSound,
  playResultsVictorySound,
} from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import { H2H_COIN_WAGERS_ENABLED } from '@/lib/multiplayer/h2hRelease';
import { entryFeeLabel } from '@/lib/multiplayer/h2hV2';
import { MoneyRain } from '../../MoneyRain';
import { GameBackground } from '../../game/GameBackground';

const ORDER: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const ROW_MS = 720;
const COUNT_MS = 1300;

export interface H2HResultSide {
  name: string;
  isAI?: boolean;
  picks: Array<{ position: H2HPosition; selection: H2HPickSelection; value: number }>;
}

interface H2HV2ResultsProps {
  me: H2HResultSide;
  opponent: H2HResultSide;
  outcome: 'win' | 'loss' | 'tie';
  forfeit: 'me' | 'opponent' | null;
  entryFee: number;
  /** Coins actually moved by the server (paid / refunded). */
  potSettled: boolean;
  /** XP credited for this finish (0 if duplicate / none). */
  xpAwarded?: number;
  actions: ReactNode;
  footnote?: ReactNode;
}

function useCountUp(target: number, run: boolean, ms: number): number {
  const [value, setValue] = useState(run ? 0 : target);
  useEffect(() => {
    if (!run) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setValue(Math.round(target * eased));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [ms, run, target]);
  return value;
}

type Stage = 'rows' | 'count' | 'verdict';

/** Cinematic end screen: both fives position by position, totals race, then the verdict. */
export function H2HV2Results({
  me,
  opponent,
  outcome,
  forfeit,
  entryFee,
  potSettled,
  xpAwarded = 0,
  actions,
  footnote,
}: H2HV2ResultsProps) {
  const reduceMotion = getPrefersReducedMotion();
  const [shown, setShown] = useState(reduceMotion ? ORDER.length : 0);
  const [stage, setStage] = useState<Stage>(reduceMotion ? 'verdict' : 'rows');
  const settled = useRef(false);

  const myBy = new Map(me.picks.map((p) => [p.position, p]));
  const oppBy = new Map(opponent.picks.map((p) => [p.position, p]));
  const myTotal = me.picks.reduce((s, p) => s + p.value, 0);
  const oppTotal = opponent.picks.reduce((s, p) => s + p.value, 0);

  useEffect(() => {
    if (stage !== 'rows') return;
    if (shown >= ORDER.length) {
      const t = window.setTimeout(() => setStage('count'), 380);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => {
      playResultsRowSound(shown);
      hapticLight();
      setShown((n) => n + 1);
    }, shown === 0 ? 650 : ROW_MS);
    return () => window.clearTimeout(t);
  }, [shown, stage]);

  useEffect(() => {
    if (stage !== 'count') return;
    const t = window.setTimeout(() => setStage('verdict'), COUNT_MS + 120);
    return () => window.clearTimeout(t);
  }, [stage]);

  useEffect(() => {
    if (stage !== 'verdict' || settled.current) return;
    settled.current = true;
    playH2HTotalLockSound(outcome === 'win');
    hapticSlam();
    const t = window.setTimeout(() => {
      if (outcome === 'win') {
        playResultsVictorySound();
        if (H2H_COIN_WAGERS_ENABLED && entryFee > 0 && potSettled) {
          playFinalTotalSettleSound();
        }
        hapticMedium();
      } else if (outcome === 'loss') {
        playResultsDefeatSound();
      }
    }, 260);
    return () => window.clearTimeout(t);
  }, [entryFee, outcome, potSettled, stage]);

  const counting = stage === 'count';
  const myShown = useCountUp(myTotal, counting, COUNT_MS);
  const oppShown = useCountUp(oppTotal, counting, COUNT_MS);
  const showTotals = stage !== 'rows';
  const verdict = stage === 'verdict';

  const skip = () => {
    if (stage === 'verdict') return;
    setShown(ORDER.length);
    setStage('verdict');
  };

  const title = outcome === 'win' ? 'You win' : outcome === 'loss' ? `${opponent.name} wins` : 'Dead heat';
  const sub =
    forfeit === 'opponent'
      ? `${opponent.name} forfeited`
      : forfeit === 'me'
        ? 'You forfeited'
        : outcome === 'tie'
          ? 'Identical lineup values'
          : `by ${formatDollars(Math.abs(myTotal - oppTotal))}`;
  const coinLine =
    H2H_COIN_WAGERS_ENABLED && entryFee > 0
      ? outcome === 'win'
        ? `+${entryFeeLabel(entryFee * 2)} coins`
        : outcome === 'tie'
          ? `${entryFeeLabel(entryFee)} coins refunded`
          : `−${entryFeeLabel(entryFee)} coins`
      : null;
  const xpLine = !coinLine && xpAwarded > 0 ? `+${xpAwarded.toLocaleString('en-US')} XP` : null;

  return (
    <div
      className={`h2h-results is-${outcome}${verdict ? ' is-verdict' : ''}${reduceMotion ? ' is-still' : ''}`}
      aria-label="Match results"
      onClick={skip}
    >
      <GameBackground />
      <span className="h2h-results__spot" aria-hidden />
      {verdict && outcome === 'win' ? (
        <div className="h2h-results__rain" aria-hidden>
          <MoneyRain intense mega durationMs={4200} />
        </div>
      ) : null}

      <header className="h2h-results__head">
        <p className="h2h-results__kicker">FINAL</p>
        <div className="h2h-results__names">
          <span className={`h2h-results__who is-me${verdict && outcome === 'win' ? ' is-winner' : ''}`}>
            {me.name}
          </span>
          <em>VS</em>
          <span className={`h2h-results__who is-opp${verdict && outcome === 'loss' ? ' is-winner' : ''}`}>
            {opponent.isAI ? <i className="h2h-ai-badge">AI</i> : null}
            {opponent.name}
          </span>
        </div>
      </header>

      <ol className="h2h-results__rows">
        {ORDER.map((pos, i) => {
          const a = myBy.get(pos);
          const b = oppBy.get(pos);
          const on = i < shown;
          const aWins = a && b ? a.value > b.value : Boolean(a && !b);
          const bWins = a && b ? b.value > a.value : Boolean(b && !a);
          return (
            <li
              key={pos}
              className={`h2h-results__row${on ? ' is-on' : ''}`}
              style={{ '--row-i': i } as CSSProperties}
            >
              <ResultCell pick={a} align="me" edge={on && aWins} />
              <span className="h2h-results__pos">{pos}</span>
              <ResultCell pick={b} align="opp" edge={on && bWins} />
            </li>
          );
        })}
      </ol>

      <div className={`h2h-results__totals${showTotals ? ' is-on' : ''}`}>
        <div className={`h2h-results__total is-me${verdict && outcome === 'win' ? ' is-winner' : ''}`}>
          <span>Your five</span>
          <strong>{formatDollars(myShown)}</strong>
        </div>
        <div className={`h2h-results__total is-opp${verdict && outcome === 'loss' ? ' is-winner' : ''}`}>
          <span>{opponent.isAI ? 'AI five' : 'Their five'}</span>
          <strong>{formatDollars(oppShown)}</strong>
        </div>
      </div>

      <section className={`h2h-results__verdict${verdict ? ' is-on' : ''}`} aria-live="polite">
        <h1 className="h2h-results__title">{title}</h1>
        <p className="h2h-results__sub">{sub}</p>
        {coinLine ? (
          <p className={`h2h-results__coins is-${outcome}`}>
            <i className="h2h-coin" aria-hidden />
            {coinLine}
          </p>
        ) : null}
        {xpLine ? (
          <p className={`h2h-results__coins is-${outcome}`}>
            {xpLine}
          </p>
        ) : null}
      </section>

      <div
        className={`h2h-results__actions${verdict ? ' is-on' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {actions}
        {footnote ? <p className="h2h-results__foot">{footnote}</p> : null}
      </div>
    </div>
  );
}

function ResultCell({
  pick,
  align,
  edge,
}: {
  pick?: { selection: H2HPickSelection; value: number };
  align: 'me' | 'opp';
  edge: boolean;
}) {
  if (!pick) {
    return <span className={`h2h-results__cell is-${align} is-empty`}>—</span>;
  }
  const colors = getTeamColors(pick.selection.teamId);
  const ink = contrastOnPrimary(colors.primary);
  return (
    <span
      className={`h2h-results__cell is-${align}${edge ? ' is-edge' : ''}`}
      style={{ '--cell-team': colors.primary, '--cell-ink': ink } as CSSProperties}
    >
      <b>{pick.selection.name}</b>
      <small>
        {pick.selection.teamName} · {pick.selection.era}
      </small>
      <em>{formatDollars(pick.value)}</em>
    </span>
  );
}
