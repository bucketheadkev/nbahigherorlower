'use client';

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useLocale } from '@/hooks/useLocale';
import { USER_DATA_CLEARED_EVENT } from '@/lib/account/clearLocalUserData';
import {
  isSuccessfulRun,
  loadAccountRunHistory,
  type AccountRunHistory,
} from '@/lib/account/profileHistory';
import { BILLION_GOAL, formatDollars } from '@/lib/tradeup/billionDollar';
import type { BillionRun } from '@/lib/tradeup/billionRuns';
import { formatCash } from '@/lib/tradeup/bank';
import { CLASSIC_PROGRESS_EVENT } from '@/lib/tradeup/storage';
import { teamRowStyle } from '@/lib/tradeup/teamColors';
import { hapticLight } from '@/lib/tradeup/haptics';
import { LeaderboardBackdrop } from './LeaderboardBackdrop';

function formatRunDate(ts: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleDateString();
  }
}

function teamStyle(teamId: string | undefined): CSSProperties {
  return teamRowStyle(teamId) as CSSProperties;
}

const EMPTY: AccountRunHistory = {
  gamesPlayed: 0,
  wins: 0,
  bestTeamValue: 0,
  runs: [],
};

/** Hub tab — full Classic run history for the active account (guest local / permanent cloud). */
export const MyRunsScreen = memo(function MyRunsScreen() {
  const { locale, t } = useLocale();
  const [history, setHistory] = useState<AccountRunHistory>(EMPTY);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const next = await loadAccountRunHistory();
    setHistory(next);
    setOpenId((id) => (id && next.runs.some((run) => run.id === id) ? id : next.runs[0]?.id ?? null));
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const onRefresh = () => {
      void refresh();
    };
    window.addEventListener(CLASSIC_PROGRESS_EVENT, onRefresh);
    window.addEventListener(USER_DATA_CLEARED_EVENT, onRefresh);
    return () => {
      window.removeEventListener(CLASSIC_PROGRESS_EVENT, onRefresh);
      window.removeEventListener(USER_DATA_CLEARED_EVENT, onRefresh);
    };
  }, [refresh]);

  const toggle = (run: BillionRun) => {
    hapticLight();
    setOpenId((id) => (id === run.id ? null : run.id));
  };

  const bestId =
    history.runs.length > 0
      ? history.runs.reduce((a, b) => (b.teamValue > a.teamValue ? b : a)).id
      : null;

  return (
    <div className="tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub myruns wb-screen">
      <LeaderboardBackdrop />

      <header className="oneb-hub__header myruns-head">
        <p className="myruns-head__eyebrow">{t('runs.eyebrow')}</p>
        <h1 className="myruns-head__title">{t('runs.title')}</h1>
        <div className="myruns-stats">
          <div className="myruns-stat myruns-stat--best">
            <span className="myruns-stat__label">{t('runs.statBest')}</span>
            <strong className="myruns-stat__value">
              {history.bestTeamValue > 0 ? formatCash(history.bestTeamValue) : '—'}
            </strong>
          </div>
          <div className="myruns-stat">
            <span className="myruns-stat__label">{t('runs.statCount')}</span>
            <strong className="myruns-stat__value">{history.gamesPlayed}</strong>
          </div>
          <div className="myruns-stat">
            <span className="myruns-stat__label">{t('runs.statWins')}</span>
            <strong className="myruns-stat__value">{history.wins}</strong>
          </div>
        </div>
      </header>

      <main className="oneb-hub__scroll myruns-scroll">
        {loading ? (
          <ul className="myruns-skeleton" aria-label={t('runs.waiting')}>
            {Array.from({ length: 5 }, (_, i) => (
              <li key={i} />
            ))}
          </ul>
        ) : history.runs.length === 0 ? (
          <div className="myruns-empty">
            <span className="myruns-empty__ring" aria-hidden>
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none">
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
                <path
                  d="M3 12h18M12 3c-2.6 2.4-2.6 15.6 0 18M12 3c2.6 2.4 2.6 15.6 0 18"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <p className="myruns-empty__title">{t('runs.emptyTitle')}</p>
            <p className="myruns-empty__copy">{t('runs.emptyCopy')}</p>
          </div>
        ) : (
          <ul className="myruns-list">
            {history.runs.map((run) => {
              const open = openId === run.id;
              const isBest = run.id === bestId;
              const win = isSuccessfulRun(run);
              const above = Math.max(0, run.teamValue - BILLION_GOAL);
              return (
                <li
                  key={run.id}
                  className={`myrun${open ? ' is-open' : ''}${isBest ? ' is-best' : ''}${
                    win ? ' is-win' : ''
                  }`}
                >
                  <button
                    type="button"
                    className="myrun__summary"
                    aria-expanded={open}
                    onClick={() => toggle(run)}
                  >
                    <span className="myrun__copy">
                      <span className="myrun__kicker">
                        {t('runs.valueLabel')}
                        {isBest ? <span className="myrun__badge">{t('runs.bestBadge')}</span> : null}
                        {win ? <span className="myrun__badge myrun__badge--win">$1B</span> : null}
                      </span>
                      <strong className="myrun__value">{formatCash(run.teamValue)}</strong>
                      <span className="myrun__sub">
                        <span>{formatRunDate(run.completedAt, locale)}</span>
                        {above > 0 ? (
                          <span className="myrun__above">
                            {t('runs.aboveGoal', { amount: `+${formatCash(above)}` })}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="myrun__chevron" aria-hidden>
                      <svg viewBox="0 0 12 8" width="12" height="8" fill="none">
                        <path
                          d="M1.5 1.75 6 6.25l4.5-4.5"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                  </button>

                  {open ? (
                    <ul className="run-ledger__players myrun__players">
                      {run.players.map((player) => (
                        <li
                          key={`${run.id}-${player.position}`}
                          className="run-ledger__player-row"
                          style={teamStyle(player.teamId)}
                        >
                          <span className="run-ledger__pos">{player.position}</span>
                          <span className="run-ledger__meta">
                            <strong>{player.name}</strong>
                            <em>
                              {player.teamName}
                              {player.era !== '—' ? ` · ${player.era}` : ''}
                            </em>
                          </span>
                          <span className="run-ledger__val">{formatDollars(player.dollarValue)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="myrun__roster" aria-hidden>
                      {run.players.map((player) => (
                        <span key={player.position} className="myrun__chip" style={teamStyle(player.teamId)}>
                          {player.position}
                        </span>
                      ))}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
});
