'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useLocale } from '@/hooks/useLocale';
import { useProgression } from '@/hooks/useProgression';
import {
  isSuccessfulRun,
  loadAccountProfileStats,
  type AccountProfileStats,
} from '@/lib/account/profileHistory';
import { updateOwnUsername } from '@/lib/account/profiles';
import { isValidUsername, usernameValidationMessage } from '@/lib/account/username';
import { USER_DATA_CLEARED_EVENT } from '@/lib/account/clearLocalUserData';
import { formatCash } from '@/lib/tradeup/bank';
import { formatDollars } from '@/lib/tradeup/billionDollar';
import type { BillionRun } from '@/lib/tradeup/billionRuns';
import {
  playAccountSuccessSound,
  playUiBackSound,
  playUiConfirmSound,
  playUiTapSound,
} from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { refreshProgression } from '@/lib/tradeup/progression/state';
import { CLASSIC_PROGRESS_EVENT } from '@/lib/tradeup/storage';
import { teamRowStyle } from '@/lib/tradeup/teamColors';
import { DEFAULT_PROFILE_ICON } from '@/lib/tradeup/progression/config';
import { HomeProfileMark } from './HomeProfileMark';

interface AccountProfileScreenProps {
  open: boolean;
  username: string;
  permanent: boolean;
  onClose: () => void;
  onAccount: () => void;
  onOpenRewards: () => void;
  /** When Franchise replaces the My Runs tab, keep full history reachable from Home. */
  onOpenMyRuns?: () => void;
}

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

function solidTeamStyle(teamId: string | undefined): CSSProperties {
  const base = teamRowStyle(teamId);
  return {
    ...base,
    background: base.backgroundColor ?? base['--row-accent'],
    backgroundImage: 'none',
  } as CSSProperties;
}

const EMPTY_STATS: AccountProfileStats = {
  gamesPlayed: 0,
  wins: 0,
  winPct: 0,
  bestTeamValue: 0,
  recentRuns: [],
};

/** Full-screen account profile — arena lighting, cobalt chrome, expandable recent runs. */
export function AccountProfileScreen({
  open,
  username,
  permanent,
  onClose,
  onAccount,
  onOpenRewards,
  onOpenMyRuns,
}: AccountProfileScreenProps) {
  const { locale, t } = useLocale();
  const { setState: setAccountState } = useAccountAuth();
  const progression = useProgression();
  const [mounted, setMounted] = useState(false);
  const [stats, setStats] = useState<AccountProfileStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameBusy, setNameBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => (open ? holdInterruptions() : undefined), [open]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await loadAccountProfileStats();
      setStats(next);
      setOpenId((id) => (id && next.recentRuns.some((r) => r.id === id) ? id : null));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setEditingName(false);
      setNameError(null);
      setNameBusy(false);
      setStats(EMPTY_STATS);
      setOpenId(null);
      return;
    }
    // Clear immediately so a prior session never flashes on another account.
    setStats(EMPTY_STATS);
    setOpenId(null);
    void refreshProgression();
    void reload();
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingName) {
        setEditingName(false);
        setNameError(null);
        return;
      }
      onClose();
    };
    const onRefresh = () => {
      void reload();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(CLASSIC_PROGRESS_EVENT, onRefresh);
    window.addEventListener(USER_DATA_CLEARED_EVENT, onRefresh);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(CLASSIC_PROGRESS_EVENT, onRefresh);
      window.removeEventListener(USER_DATA_CLEARED_EVENT, onRefresh);
    };
  }, [open, onClose, reload, editingName]);

  if (!mounted || !open) return null;

  const { progress, level } = progression;
  const fill = Math.max(0.04, Math.min(1, progress.fill));
  const ready = progression.claimable.length;

  const toggleRun = (run: BillionRun) => {
    hapticLight();
    playUiTapSound();
    setOpenId((id) => (id === run.id ? null : run.id));
  };

  const openNameEdit = () => {
    if (!permanent) {
      onAccount();
      return;
    }
    playUiTapSound();
    hapticTap();
    setDraftName(username);
    setNameError(null);
    setEditingName(true);
  };

  const closeNameEdit = () => {
    playUiBackSound();
    setEditingName(false);
    setNameError(null);
  };

  const saveName = (e?: FormEvent) => {
    e?.preventDefault();
    if (nameBusy) return;
    playUiConfirmSound();
    const msg = usernameValidationMessage(draftName);
    if (msg || !isValidUsername(draftName)) {
      setNameError(msg ?? 'Letters, numbers, and underscores only (3–20).');
      return;
    }
    setNameBusy(true);
    void (async () => {
      const result = await updateOwnUsername(draftName);
      setNameBusy(false);
      if (result.ok === false) {
        setNameError(result.message);
        return;
      }
      const { resolveAccountAuthState } = await import('@/lib/account/accountAuth');
      const next = await resolveAccountAuthState();
      if (next.status !== 'unavailable') setAccountState(next);
      setEditingName(false);
      setNameError(null);
      hapticTap();
      playAccountSuccessSound();
    })();
  };

  const openRewards = () => {
    playUiTapSound();
    hapticLight();
    onOpenRewards();
  };

  return createPortal(
    <div className="ap" role="dialog" aria-modal="true" aria-label="Account profile">
      <div className="ap__bg" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="ap__arena"
          src="/images/classic/arena-eval-v7.webp"
          alt=""
          decoding="async"
        />
        <span className="ap__shade" />
        <span className="ap__glow" />
      </div>

      <header className="ap__head">
        <button
          ref={closeRef}
          type="button"
          className="ap__back ui-tap"
          aria-label="Close profile"
          onClick={() => {
            playUiBackSound();
            onClose();
          }}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path
              d="M10 3.5 5.5 8 10 12.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Back
        </button>
      </header>

      <main className="ap__scroll">
        <div className="ap__hero">
          <span className={`ap__mark${ready > 0 ? ' is-ready' : ''}`}>
            <HomeProfileMark label="" icon={DEFAULT_PROFILE_ICON} badge={ready} />
          </span>
          <div className="ap__name-row">
            <h1 className="ap__name">{username}</h1>
            {permanent ? (
              <button
                type="button"
                className="ap__edit ui-tap"
                aria-label="Edit username"
                onClick={openNameEdit}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                  <path
                    fill="currentColor"
                    d="M4 16.8V20h3.2L18.6 8.6l-3.2-3.2L4 16.8zM13.9 6.1l3.2 3.2"
                  />
                </svg>
              </button>
            ) : null}
          </div>
          {!permanent ? (
            <button type="button" className="ap__signin ui-tap" onClick={onAccount}>
              Create account to sync
            </button>
          ) : null}

          <div className="ap__level">
            <div className="ap__level-top">
              <span className="ap__level-chip">LV {level}</span>
              <span className="ap__level-pts">
                {progress.xpIntoLevel.toLocaleString('en-US')} /{' '}
                {progress.xpForNext.toLocaleString('en-US')} XP
              </span>
            </div>
            <div
              className="ap__xp-track"
              role="meter"
              aria-valuemin={0}
              aria-valuemax={progress.xpForNext}
              aria-valuenow={progress.xpIntoLevel}
              aria-label={`Level ${level}`}
            >
              <span className="ap__xp-fill" style={{ transform: `scaleX(${fill})` }} />
            </div>
            <p className="ap__xp-total">{progress.totalXp.toLocaleString('en-US')} total XP</p>
          </div>

          <button
            type="button"
            className={`ap__rewards ui-tap${ready > 0 ? ' is-claim' : ''}`}
            onClick={openRewards}
          >
            <span className="ap__rewards-glow" aria-hidden />
            <span className="ap__rewards-copy">
              <strong>{ready > 0 ? `Claim ${ready} reward${ready === 1 ? '' : 's'}` : 'View rewards'}</strong>
              <em>{ready > 0 ? 'Ready to collect' : 'Levels · Bank milestones'}</em>
            </span>
            <span className="ap__rewards-chevron" aria-hidden>
              ›
            </span>
          </button>
        </div>

        <section className="ap__stats" aria-label="Account stats">
          <div className="ap__stat">
            <span className="ap__stat-label">Games played</span>
            <strong className="ap__stat-value">
              {loading && stats.gamesPlayed === 0 ? '…' : stats.gamesPlayed.toLocaleString('en-US')}
            </strong>
          </div>
          <div className="ap__stat">
            <span className="ap__stat-label">Wins</span>
            <strong className="ap__stat-value">{stats.wins.toLocaleString('en-US')}</strong>
          </div>
          <div className="ap__stat">
            <span className="ap__stat-label">Win %</span>
            <strong className="ap__stat-value">{`${stats.winPct}%`}</strong>
          </div>
          <div className="ap__stat ap__stat--best">
            <span className="ap__stat-label">Personal best</span>
            <strong className="ap__stat-value">
              {stats.bestTeamValue > 0 ? formatCash(stats.bestTeamValue) : '—'}
            </strong>
          </div>
        </section>

        <section className="ap__recent" aria-label="Recent games">
          <div className="ap__section-head">
            <h2 className="ap__section-title">Recent games</h2>
            <span className="ap__section-note">Last 10 · least → most value</span>
          </div>

          {onOpenMyRuns ? (
            <button
              type="button"
              className="ap__link ui-tap"
              style={{
                margin: '0 0 10px',
                padding: 0,
                border: 0,
                background: 'none',
                color: 'inherit',
                font: 'inherit',
                textDecoration: 'underline',
                cursor: 'pointer',
              }}
              onClick={() => {
                playUiTapSound();
                hapticLight();
                onClose();
                onOpenMyRuns();
              }}
            >
              {t('profile.viewAllRuns')}
            </button>
          ) : null}

          {stats.recentRuns.length === 0 ? (
            <p className="ap__empty">
              {loading ? 'Loading runs…' : 'Finish a Classic run to see it here.'}
            </p>
          ) : (
            <ul className="ap-runs">
              {stats.recentRuns.map((run) => {
                const expanded = openId === run.id;
                const won = isSuccessfulRun(run);
                return (
                  <li
                    key={run.id}
                    className={`ap-run${expanded ? ' is-open' : ''}${won ? ' is-win' : ' is-miss'}`}
                  >
                    <button
                      type="button"
                      className="ap-run__summary ui-tap"
                      aria-expanded={expanded}
                      onClick={() => toggleRun(run)}
                    >
                      <span className="ap-run__copy">
                        <span className="ap-run__status">{won ? 'Win · $1B+' : 'Run'}</span>
                        <strong className="ap-run__value">{formatCash(run.teamValue)}</strong>
                        <span className="ap-run__date">{formatRunDate(run.completedAt, locale)}</span>
                      </span>
                      <span className="ap-run__chevron" aria-hidden>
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

                    {expanded ? (
                      <ul className="ap-run__players">
                        {run.players.map((player) => (
                          <li
                            key={`${run.id}-${player.position}`}
                            className="ap-run__player"
                            style={solidTeamStyle(player.teamId)}
                          >
                            <span className="ap-run__pos">{player.position}</span>
                            <span className="ap-run__meta">
                              <strong>{player.name}</strong>
                              <em>
                                {player.teamName}
                                {player.era !== '—' ? ` · ${player.era}` : ''}
                              </em>
                            </span>
                            <span className="ap-run__val">{formatDollars(player.dollarValue)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="ap-run__chips" aria-hidden>
                        {run.players.map((player) => (
                          <span
                            key={player.position}
                            className="ap-run__chip"
                            style={solidTeamStyle(player.teamId)}
                          >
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
        </section>
      </main>

      {editingName ? (
        <div className="ap-name" role="dialog" aria-modal="true" aria-label="Edit username">
          <button
            type="button"
            className="ap-name__scrim"
            aria-label="Cancel"
            disabled={nameBusy}
            onClick={closeNameEdit}
          />
          <form className="ap-name__card" onSubmit={saveName}>
            <p className="ap-name__kicker">Account</p>
            <h3 className="ap-name__title">Change username</h3>
            <p className="ap-name__copy">Letters, numbers, and underscores · 3–20 characters.</p>
            <label className="ap-name__field">
              <span>Username</span>
              <input
                value={draftName}
                maxLength={20}
                autoFocus
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={nameBusy}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  setNameError(null);
                }}
              />
            </label>
            {nameError ? <p className="ap-name__error">{nameError}</p> : null}
            <div className="ap-name__actions">
              <button
                type="button"
                className="ap-name__cancel"
                disabled={nameBusy}
                onClick={closeNameEdit}
              >
                Cancel
              </button>
              <button type="submit" className="ap-name__save" disabled={nameBusy}>
                {nameBusy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
