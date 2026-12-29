'use client';

import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useLocale } from '@/hooks/useLocale';
import { USER_DATA_CLEARED_EVENT } from '@/lib/account/clearLocalUserData';
import { loadBillionRunHistory } from '@/lib/account/profileHistory';
import { BILLION_GOAL, formatDollars } from '@/lib/tradeup/billionDollar';
import type { BillionRun } from '@/lib/tradeup/billionRuns';
import { formatCash } from '@/lib/tradeup/bank';
import { CLASSIC_PROGRESS_EVENT } from '@/lib/tradeup/storage';
import { teamRowStyle } from '@/lib/tradeup/teamColors';
import { playUiBackSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { RunSubmission } from './pro/RunSubmission';

type SortMode = 'newest' | 'highest';

const COPY = {
  newest: { en: 'Newest', es: 'Recientes' },
  highest: { en: 'Highest', es: 'Más altas' },
  sort: { en: 'Sort runs', es: 'Ordenar partidas' },
} as const;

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

/** Compact surplus label, e.g. 6_000_000 → "6M". */
function formatRolloverShort(amount: number): string {
  const n = Math.max(0, Math.round(amount));
  if (n >= 1_000_000_000) {
    const billions = Math.round((n / 1_000_000_000) * 10) / 10;
    return `${Number.isInteger(billions) ? billions.toFixed(0) : billions.toFixed(1)}B`;
  }
  if (n >= 1_000_000) {
    const millions = Math.round((n / 1_000_000) * 10) / 10;
    return `${Number.isInteger(millions) ? millions.toFixed(0) : millions.toFixed(1)}M`;
  }
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return `${n}`;
}

/** Hub tab — only the account's Classic runs that reached $1B or more. */
export const MyRunsScreen = memo(function MyRunsScreen({ onBack }: { onBack: () => void }) {
  const { locale, t } = useLocale();
  const es = locale === 'es';
  const { state: account } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.profile.user_id : null;
  const [runs, setRuns] = useState<BillionRun[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<SortMode>('newest');

  const refresh = useCallback(async () => {
    const next = await loadBillionRunHistory();
    setRuns(next);
    setOpenId((id) => (id && next.some((run) => run.id === id) ? id : null));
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

  const sorted = useMemo(
    () =>
      sort === 'newest'
        ? runs
        : [...runs].sort((a, b) => b.teamValue - a.teamValue || b.completedAt - a.completedAt),
    [runs, sort],
  );

  const best = useMemo(
    () => (runs.length > 0 ? runs.reduce((a, b) => (b.teamValue > a.teamValue ? b : a)) : null),
    [runs],
  );

  const toggle = (run: BillionRun) => {
    hapticLight();
    playWallTapSound();
    setOpenId((id) => (id === run.id ? null : run.id));
  };

  const pickSort = (mode: SortMode) => {
    if (mode === sort) return;
    hapticLight();
    playWallTapSound();
    setSort(mode);
  };

  return (
    <div className="tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub myruns wb-screen">
      <header className="oneb-hub__header myruns-head">
        <button
          type="button"
          className="myruns-head__back"
          onClick={() => {
            playUiBackSound();
            hapticLight();
            onBack();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
          </svg>
          {t('nav.home')}
        </button>
        <p className="myruns-head__eyebrow">{t('runs.eyebrow')}</p>
        <h1 className="myruns-head__title">{t('runs.title')}</h1>
        <div className="myruns-stats">
          <div className="myruns-stat myruns-stat--best">
            <span className="myruns-stat__label">{t('runs.statBest')}</span>
            <strong className="myruns-stat__value">{best ? formatCash(best.teamValue) : '—'}</strong>
          </div>
          <span className="myruns-stats__rule" aria-hidden />
          <div className="myruns-stat">
            <span className="myruns-stat__label">{t('runs.statCount')}</span>
            <strong className="myruns-stat__value">{loading ? '—' : runs.length.toLocaleString('en-US')}</strong>
          </div>
        </div>
        {runs.length > 1 ? (
          <div
            className={`myruns-sort${sort === 'highest' ? ' is-highest' : ''}`}
            role="tablist"
            aria-label={es ? COPY.sort.es : COPY.sort.en}
          >
            <span className="myruns-sort__thumb" aria-hidden />
            {(['newest', 'highest'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={sort === mode}
                className={`myruns-sort__btn${sort === mode ? ' is-on' : ''}`}
                onClick={() => pickSort(mode)}
              >
                {es ? COPY[mode].es : COPY[mode].en}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      <main className="oneb-hub__scroll myruns-scroll">
        {loading ? (
          <ul className="myruns-skeleton" aria-label={t('runs.waiting')}>
            {Array.from({ length: 4 }, (_, i) => (
              <li key={i} />
            ))}
          </ul>
        ) : sorted.length === 0 ? (
          <div className="myruns-empty">
            <span className="myruns-empty__ring" aria-hidden>
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none">
                <path d="M7.2 4.4h9.6v3.4a4.8 4.8 0 0 1-9.6 0V4.4Z" fill="currentColor" />
                <path
                  d="M7.2 5.6H4.6v1.1a3 3 0 0 0 3 3M16.8 5.6h2.6v1.1a3 3 0 0 1-3 3M12 12.6v3.2M8.4 19.6h7.2M9.4 19.6l.6-3.8h4l.6 3.8"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <p className="myruns-empty__title">{t('runs.emptyTitle')}</p>
            <p className="myruns-empty__copy">{t('runs.emptyCopy')}</p>
          </div>
        ) : (
          <ul className="myruns-list">
            {sorted.map((run, i) => {
              const open = openId === run.id;
              const isBest = run.id === best?.id;
              const above = Math.max(0, run.teamValue - BILLION_GOAL);
              return (
                <li
                  key={run.id}
                  className={`myrun${open ? ' is-open' : ''}${isBest ? ' is-best' : ''}`}
                  style={{ '--i': Math.min(i, 8) } as CSSProperties}
                >
                  <button
                    type="button"
                    className="myrun__summary"
                    aria-expanded={open}
                    onClick={() => toggle(run)}
                  >
                    <span className="myrun__copy">
                      <span className="myrun__kicker">
                        <span>{formatRunDate(run.completedAt, locale)}</span>
                        {isBest ? <span className="myrun__badge">{t('runs.bestBadge')}</span> : null}
                      </span>
                      <strong className="myrun__value">{formatCash(run.teamValue)}</strong>
                      {above > 0 ? (
                        <span className="myrun__above">
                          {t('runs.aboveGoal', { amount: formatRolloverShort(above) })}
                        </span>
                      ) : null}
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
                    <>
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
                    {account.status !== 'loading' ? <RunSubmission runId={run.id} accountId={accountId} /> : null}
                    </>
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
