'use client';

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { formatDollars, listValidSpinPairs } from '@/lib/tradeup/billionDollar';
import { formatCash } from '@/lib/tradeup/bank';
import { uniqueTeams } from '@/lib/tradeup/rerollPair';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import {
  playFinalTotalSettleSound,
  playH2HClashSound,
  playH2HCountTick,
  playH2HRowWinSound,
  playH2HTotalLockSound,
  playResultsDefeatSound,
  playResultsSuspenseSound,
  playResultsVictorySound,
} from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium, hapticSlam } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import type { XpGain } from '@/lib/tradeup/xp/gain';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import { H2H_COIN_WAGERS_ENABLED } from '@/lib/multiplayer/h2hRelease';
import { entryFeeLabel } from '@/lib/multiplayer/h2hV2';
import type { TeamInfo } from '@/lib/tradeup/types';
import { MoneyRain } from '../../MoneyRain';
import { XpGainMeter } from '../../xp/XpGainMeter';

const ORDER: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
/** One matchup: cards slide in and clash, values land, then the edge is called. */
const ROW_MS = 1050;
const CLASH_AT = 240;
const CALL_AT = 640;
const COUNT_MS = 2200;
const TICK_MS = 110;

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
  /** Before/after totals for the XP meter (null hides it). */
  xpGain?: XpGain | null;
  xpKey?: string | null;
  /** Server-confirmed private 1v1 Bank reward line (e.g. +$5M BANK · 1/3). */
  bankRewardLine?: string | null;
  bankRewardAwarded?: boolean;
  /** Quick Match / custom coin line — bypasses H2H_COIN_WAGERS gate. */
  rewardOverride?: string | null;
  /** Public 1v1 payout board. Null amounts stay hidden until settle lands. */
  payoutBank?: number | null;
  payoutCoins?: number | null;
  payoutPending?: boolean;
  actions: ReactNode;
  footnote?: ReactNode;
}

let teamCache: TeamInfo[] | null = null;
function teamNickname(teamId: string, fallback: string): string {
  if (!teamCache) teamCache = uniqueTeams(listValidSpinPairs());
  return teamCache.find((t) => t.id === teamId)?.name ?? fallback.split(/\s+/).pop() ?? fallback;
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

type Stage = 'intro' | 'rows' | 'count' | 'verdict';
type Edge = 'me' | 'opp' | 'even';

/**
 * Showdown finale: a scoreboard, then each position meets in the middle and is called,
 * then both fives race up on the board before the winner is announced.
 */
export function H2HV2Results({
  me,
  opponent,
  outcome,
  forfeit,
  entryFee,
  potSettled,
  xpAwarded = 0,
  xpGain = null,
  xpKey = null,
  bankRewardLine = null,
  bankRewardAwarded = false,
  rewardOverride = null,
  payoutBank = null,
  payoutCoins = null,
  payoutPending = false,
  actions,
  footnote,
}: H2HV2ResultsProps) {
  const reduceMotion = getPrefersReducedMotion();
  const [shown, setShown] = useState(reduceMotion ? ORDER.length : 0);
  const [called, setCalled] = useState(reduceMotion ? ORDER.length : 0);
  const [stage, setStage] = useState<Stage>(reduceMotion ? 'verdict' : 'intro');
  const settled = useRef(false);

  // Keep hub popups away while the showdown plays; the XP meter hands level-ups over itself.
  useEffect(() => holdInterruptions(), []);

  const myBy = new Map(me.picks.map((p) => [p.position, p]));
  const oppBy = new Map(opponent.picks.map((p) => [p.position, p]));
  const myTotal = me.picks.reduce((s, p) => s + p.value, 0);
  const oppTotal = opponent.picks.reduce((s, p) => s + p.value, 0);
  const edges: Edge[] = ORDER.map((pos) => {
    const a = myBy.get(pos)?.value ?? -1;
    const b = oppBy.get(pos)?.value ?? -1;
    return a > b ? 'me' : b > a ? 'opp' : 'even';
  });
  const myRows = edges.slice(0, called).filter((e) => e === 'me').length;
  const oppRows = edges.slice(0, called).filter((e) => e === 'opp').length;

  useEffect(() => {
    if (stage !== 'intro') return;
    const t = window.setTimeout(() => setStage('rows'), 650);
    return () => window.clearTimeout(t);
  }, [stage]);

  useEffect(() => {
    if (stage !== 'rows') return;
    if (shown >= ORDER.length) {
      const t = window.setTimeout(() => setStage('count'), ROW_MS - CALL_AT + 260);
      return () => window.clearTimeout(t);
    }
    const i = shown;
    const timers = [
      window.setTimeout(() => {
        playH2HClashSound();
        hapticLight();
      }, CLASH_AT),
      window.setTimeout(() => {
        setCalled(i + 1);
        if (edges[i] !== 'even') playH2HRowWinSound(edges[i] === 'me');
      }, CALL_AT),
      window.setTimeout(() => setShown(i + 1), ROW_MS),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, stage]);

  useEffect(() => {
    if (stage !== 'count') return;
    const stopSuspense = playResultsSuspenseSound(COUNT_MS);
    let step = 0;
    const tick = window.setInterval(() => {
      playH2HCountTick(step);
      step += 1;
    }, TICK_MS);
    const t = window.setTimeout(() => setStage('verdict'), COUNT_MS + 280);
    return () => {
      stopSuspense();
      window.clearInterval(tick);
      window.clearTimeout(t);
    };
  }, [stage]);

  useEffect(() => {
    if (stage !== 'verdict' || settled.current) return;
    settled.current = true;
    playH2HTotalLockSound(outcome === 'win');
    hapticSlam();
    const t = window.setTimeout(() => {
      if (outcome === 'win') {
        playResultsVictorySound();
        if (H2H_COIN_WAGERS_ENABLED && entryFee > 0 && potSettled) playFinalTotalSettleSound();
        hapticMedium();
      } else if (outcome === 'loss') {
        playResultsDefeatSound();
      }
    }, 320);
    return () => window.clearTimeout(t);
  }, [entryFee, outcome, potSettled, stage]);

  const counting = stage === 'count';
  const myShown = useCountUp(myTotal, counting, COUNT_MS);
  const oppShown = useCountUp(oppTotal, counting, COUNT_MS);
  const boardLive = stage === 'count' || stage === 'verdict';
  const verdict = stage === 'verdict';
  // The row currently on stage (still sliding in / being called).
  const active = stage === 'rows' && shown < ORDER.length ? shown : -1;

  const skip = () => {
    if (stage === 'verdict') return;
    setShown(ORDER.length);
    setCalled(ORDER.length);
    setStage('verdict');
  };

  const margin = Math.abs(myTotal - oppTotal);
  const title = outcome === 'win' ? 'Victory' : outcome === 'loss' ? `${opponent.name} wins` : 'Dead heat';
  const sub =
    forfeit === 'opponent'
      ? `${opponent.name} forfeited`
      : forfeit === 'me'
        ? 'You forfeited'
        : outcome === 'tie'
          ? 'Identical lineup values'
          : null;
  const coinLine =
    rewardOverride ??
    (H2H_COIN_WAGERS_ENABLED && entryFee > 0
      ? outcome === 'win'
        ? `+${entryFeeLabel(entryFee * 2)} coins`
        : outcome === 'tie'
          ? `${entryFeeLabel(entryFee)} coins refunded`
          : `−${entryFeeLabel(entryFee)} coins`
      : null);
  const myWinner = verdict && outcome === 'win';
  const oppWinner = verdict && outcome === 'loss';
  const showMeter = Boolean(xpGain && xpKey && xpGain.gained > 0);

  return (
    <div
      className={`h2h-results h2h-sd is-${outcome} is-${stage}${reduceMotion ? ' is-still' : ''}${
        payoutBank != null || payoutCoins != null || payoutPending ? ' is-public' : ''
      }`}
      aria-label="Match results"
      onClick={skip}
    >
      <span className="h2h-sd__plate" aria-hidden />
      <span className="h2h-sd__spot" aria-hidden />
      {myWinner && !reduceMotion ? (
        <div className="h2h-results__rain" aria-hidden>
          <MoneyRain intense />
        </div>
      ) : null}

      <header className="h2h-sd__board">
        <span className="h2h-sd__board-face" aria-hidden />
        <div className={`h2h-sd__team is-me${myWinner ? ' is-winner' : ''}`}>
          <em>YOU</em>
          <strong>{me.name}</strong>
        </div>
        <div className="h2h-sd__tally" aria-label={`Matchups ${myRows} to ${oppRows}`}>
          <span className="h2h-sd__tally-label">FINAL</span>
          <span className="h2h-sd__tally-score">
            <b key={`m${myRows}`} className={myRows > 0 ? 'is-bump' : ''}>
              {myRows}
            </b>
            <i aria-hidden>–</i>
            <b key={`o${oppRows}`} className={oppRows > 0 ? 'is-bump' : ''}>
              {oppRows}
            </b>
          </span>
          <span className="h2h-sd__tally-label">MATCHUPS</span>
        </div>
        <div className={`h2h-sd__team is-opp${oppWinner ? ' is-winner' : ''}`}>
          <em>OPPONENT</em>
          <strong>{opponent.name}</strong>
        </div>
      </header>

      <ol className="h2h-sd__rows">
        {ORDER.map((pos, i) => {
          const on = i < shown || i === active;
          const isCalled = i < called;
          const edge = edges[i];
          return (
            <li
              key={pos}
              className={`h2h-sd__row${on ? ' is-on' : ''}${i === active ? ' is-active' : ''}${
                isCalled ? ` is-called is-${edge}` : ''
              }`}
            >
              <ShowdownCard pick={myBy.get(pos)} align="me" pos={pos} won={isCalled && edge === 'me'} lost={isCalled && edge === 'opp'} />
              <span className="h2h-sd__pos">{pos}</span>
              <ShowdownCard pick={oppBy.get(pos)} align="opp" pos={pos} won={isCalled && edge === 'opp'} lost={isCalled && edge === 'me'} />
            </li>
          );
        })}
      </ol>

      <section className={`h2h-sd__final${boardLive ? ' is-on' : ''}${counting ? ' is-counting' : ''}`} aria-live="polite">
        <span className="h2h-sd__final-face" aria-hidden />
        <div className={`h2h-sd__sum is-me${myWinner ? ' is-winner' : ''}${oppWinner ? ' is-loser' : ''}`}>
          <span>Your five</span>
          <strong>{formatDollars(myShown)}</strong>
        </div>
        <span className="h2h-sd__final-rule" aria-hidden>
          <i>TOTAL</i>
        </span>
        <div className={`h2h-sd__sum is-opp${oppWinner ? ' is-winner' : ''}${myWinner ? ' is-loser' : ''}`}>
          <span>Their five</span>
          <strong>{formatDollars(oppShown)}</strong>
        </div>
      </section>

      <section className={`h2h-sd__verdict${verdict ? ' is-on' : ''}`} aria-live="polite">
        <span className="h2h-sd__ring" aria-hidden />
        <p className="h2h-sd__kicker">{outcome === 'win' ? 'YOU WIN THE SHOWDOWN' : outcome === 'loss' ? 'FINAL WHISTLE' : 'ALL SQUARE'}</p>
        <h1 className="h2h-sd__title">
          <span>{title}</span>
        </h1>
        <div className="h2h-sd__rewards">
          {sub ? <span className="h2h-sd__chip h2h-sd__chip--note">{sub}</span> : null}
          {!sub && margin > 0 ? (
            <span className="h2h-sd__chip h2h-sd__chip--margin">
              <small>BY</small>
              {formatDollars(margin)}
            </span>
          ) : null}
          {bankRewardLine ? (
            <span
              className={`h2h-sd__chip h2h-sd__chip--bank${bankRewardAwarded ? ' is-paid' : ' is-capped'}`}
            >
              {bankRewardLine}
            </span>
          ) : null}
          {payoutBank != null || payoutCoins != null || payoutPending ? (
            <div className="h2h-sd__payout" aria-live="polite">
              {payoutPending && payoutBank == null && payoutCoins == null ? (
                <p className="h2h-sd__payout-wait">Depositing rewards</p>
              ) : (
                <>
                  {payoutBank != null && payoutBank > 0 ? (
                    <p className="h2h-sd__payout-row is-bank">
                      <small>Bank Money</small>
                      <strong>+{formatCash(payoutBank)}</strong>
                    </p>
                  ) : null}
                  {payoutCoins != null ? (
                    <p className="h2h-sd__payout-row is-coins">
                      <small>Coins</small>
                      <strong>
                        <i className="h2h-coin" aria-hidden />
                        {payoutCoins > 0 ? `+${payoutCoins.toLocaleString('en-US')}` : '0'}
                      </strong>
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : coinLine ? (
            <span className="h2h-sd__chip h2h-sd__chip--note">
              <i className="h2h-coin" aria-hidden />
              {coinLine}
            </span>
          ) : xpAwarded > 0 && !showMeter ? (
            <span className="h2h-sd__chip h2h-sd__chip--xp">
              +{xpAwarded.toLocaleString('en-US')}
              <small>XP</small>
            </span>
          ) : null}
        </div>
        {showMeter ? (
          <XpGainMeter
            gain={xpGain!}
            playKey={xpKey!}
            active={verdict}
            delayMs={reduceMotion ? 0 : 760}
            className="h2h-sd__xgm"
          />
        ) : null}
      </section>

      <div className={`h2h-sd__actions${verdict ? ' is-on' : ''}`} onClick={(e) => e.stopPropagation()}>
        {actions}
        {footnote ? <p className="h2h-results__foot">{footnote}</p> : null}
      </div>
    </div>
  );
}

/** One drafted player as a collectible: the full card in their team's primary. */
function ShowdownCard({
  pick,
  align,
  pos,
  won,
  lost,
}: {
  pick?: { selection: H2HPickSelection; value: number };
  align: 'me' | 'opp';
  pos: H2HPosition;
  won: boolean;
  lost: boolean;
}) {
  if (!pick) {
    return (
      <span className={`h2h-sd__card is-${align} is-empty`}>
        <b>Open seat</b>
        <em>$0</em>
      </span>
    );
  }
  const colors = getTeamColors(pick.selection.teamId);
  const ink = contrastOnPrimary(colors.primary);
  const name = pick.selection.name;
  return (
    <span
      className={`h2h-sd__card is-${align}${won ? ' is-won' : ''}${lost ? ' is-lost' : ''}${
        name.length > 16 ? ' is-long' : ''
      }`}
      style={
        {
          '--card-team': colors.primary,
          '--card-accent': colors.accent,
          '--card-ink': ink,
        } as CSSProperties
      }
    >
      <span className="h2h-sd__card-mark" aria-hidden>
        {pos}
      </span>
      <span className="h2h-sd__card-shine" aria-hidden />
      <b>{name}</b>
      <small>
        {teamNickname(pick.selection.teamId, pick.selection.teamName)} · <span>{pick.selection.era}</span>
      </small>
      <em>{formatDollars(pick.value)}</em>
      {won ? (
        <i className="h2h-sd__won" aria-label="Won matchup">
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M3.5 8.4l3 3 6-6.6" />
          </svg>
        </i>
      ) : null}
    </span>
  );
}
