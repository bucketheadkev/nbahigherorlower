'use client';

import { LeaderboardBackdrop } from './LeaderboardBackdrop';
import { motion, AnimatePresence } from 'framer-motion';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useLocale } from '@/hooks/useLocale';
import {
  fetchMyBankRank,
  fetchBankLeaderboardTop,
  type BankStanding,
} from '@/lib/account/bankLeaderboardCloud';
import {
  fetchMyWinsRank,
  fetchWinsLeaderboardTop,
  settleDailyWinsPayouts,
  type WinsBoardPeriod,
  type WinsStanding,
} from '@/lib/account/winsLeaderboardCloud';
import { subscribeLeaderboardRealtime } from '@/lib/account/leaderboardRealtime';
import { flushPendingTriviaBonuses } from '@/lib/tradeup/trivia/bankTrivia';
import { formatCash } from '@/lib/tradeup/bank';
import { playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { useProfileIcons } from '@/hooks/useProfileIcons';
import { useProgression } from '@/hooks/useProgression';
import { highestBankAvatar, type ProfileIconId } from '@/lib/tradeup/progression/config';
import { AccountAuthSheet, type AccountSheetView } from './AccountAuthSheet';
import { HomeProfileMark } from './home/HomeProfileMark';
import { PodiumCrown } from './PodiumCrown';

type LoadState = 'loading' | 'ready' | 'empty' | 'unavailable' | 'error';
type BoardMetric = 'wins' | 'bank';

type BoardSnapshot = {
  rows: BoardEntry[];
  mine: BoardEntry | null;
  state: LoadState;
};

type BoardEntry = {
  rank: number;
  username: string;
  value: number;
  unit: string;
};

const EMPTY_ROWS: BoardEntry[] = [];
const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

function isBoardPreview(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('boardPreview') === '1';
  } catch {
    return false;
  }
}

const PREVIEW_DAILY: WinsStanding[] = [
  ['Vaultline', 12],
  ['NorthStar', 9],
  ['Kairo', 8],
  ['Meridian', 6],
  ['Atlas', 5],
  ['Sable', 4],
  ['Onyx', 3],
  ['Halcyon', 2],
  ['Riven', 2],
  ['Solace', 1],
].map(([username, wins], i) => ({
  rank: i + 1,
  username: username as string,
  wins: wins as number,
}));

const PREVIEW_ALL_TIME: WinsStanding[] = Array.from({ length: 24 }, (_, i) => ({
  rank: i + 1,
  username:
    [
      'Vaultline',
      'NorthStar',
      'Kairo',
      'Meridian',
      'Atlas',
      'Sable',
      'Onyx',
      'Halcyon',
      'Riven',
      'Solace',
      'Drift',
      'Nova',
    ][i % 12] + (i >= 12 ? String(i) : ''),
  wins: Math.max(1, 148 - i * 5),
}));

const PREVIEW_BANK: BankStanding[] = [
  ['Vaultline', 428_500_000],
  ['NorthStar', 312_000_000],
  ['Kairo', 275_250_000],
  ['Meridian', 198_400_000],
  ['Atlas', 156_000_000],
  ['Sable', 121_750_000],
  ['Onyx', 98_200_000],
  ['Halcyon', 74_500_000],
  ['Riven', 52_000_000],
  ['Solace', 38_250_000],
  ['Drift', 24_100_000],
  ['Nova', 12_500_000],
].map(([username, bankTotal], i) => ({
  rank: i + 1,
  username: username as string,
  bankTotal: bankTotal as number,
}));

function formatWins(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('en-US');
}

function mapWinsEntry(row: WinsStanding, unit: string): BoardEntry {
  return { rank: row.rank, username: row.username, value: row.wins, unit };
}

function mapBankEntry(row: BankStanding, unit: string): BoardEntry {
  return { rank: row.rank, username: row.username, value: row.bankTotal, unit };
}

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  wide,
}: {
  label: string;
  value: T;
  options: readonly { id: T; text: string }[];
  onChange: (next: T) => void;
  wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((o) => o.id === value)?.text ?? value;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div
      className={`wb-filter${wide ? ' is-wide' : ''}${open ? ' is-open' : ''}`}
      ref={rootRef}
    >
      <button
        type="button"
        className="wb-filter__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="wb-filter__value">{selected}</span>
        <svg className="wb-filter__chev" viewBox="0 0 12 8" width="12" height="8" aria-hidden>
          <path
            d="M1 1.5 L6 6.5 L11 1.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <AnimatePresence>
        {open ? (
          <motion.ul
            className="wb-filter__menu"
            role="listbox"
            aria-label={label}
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: EASE }}
          >
            {options.map((opt) => (
              <li key={opt.id} role="option" aria-selected={value === opt.id}>
                <button
                  type="button"
                  className={`wb-filter__option${value === opt.id ? ' is-selected' : ''}`}
                  onClick={() => {
                    if (opt.id !== value) {
                      hapticLight();
                      playWallTapSound();
                    }
                    onChange(opt.id);
                    setOpen(false);
                  }}
                >
                  {opt.text}
                </button>
              </li>
            ))}
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function PodiumSlot({
  entry,
  place,
  isYou,
  youLabel,
  scoreText,
  isBank,
  reduceMotion,
  icon,
}: {
  entry: BoardEntry;
  place: 1 | 2 | 3;
  isYou: boolean;
  youLabel: string;
  scoreText: string;
  isBank: boolean;
  reduceMotion: boolean;
  icon: ProfileIconId | null;
}) {
  // Third rises first and first place last, as on Rivals.
  const at = 0.08 + (3 - place) * 0.13;
  const moneyRef = useRef<HTMLParagraphElement>(null);

  /* Shrink the total to its column. Container-query sizing painted the cash off the podium until a reflow. */
  useLayoutEffect(() => {
    const el = moneyRef.current;
    const stand = el?.parentElement?.parentElement;
    if (!el || !stand) return;

    const fit = () => {
      el.style.fontSize = '';
      const max = parseFloat(getComputedStyle(el).fontSize);
      if (!Number.isFinite(max) || el.clientWidth < 8) return;
      el.style.fontSize = `${max}px`;
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const fitted = Math.max(9, max * (el.clientWidth / el.scrollWidth));
      el.style.fontSize = `${fitted}px`;
      if (el.scrollWidth > el.clientWidth + 1) {
        el.style.fontSize = `${Math.max(9, fitted * (el.clientWidth / el.scrollWidth))}px`;
      }
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stand);
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [scoreText, place]);

  return (
    <article className={`rv-stand is-p${place}${isYou ? ' is-me' : ''}`} data-place={place}>
      <motion.div
        className="rv-stand__player"
        initial={reduceMotion ? false : { opacity: 0, y: -30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE, delay: at + 0.2 }}
      >
        {place === 1 ? (
          <span className="rv-stand__crown">
            <PodiumCrown />
          </span>
        ) : null}
        <span className="rv-stand__mark">
          <HomeProfileMark label={entry.username} icon={icon} />
        </span>
        <h2 className="rv-stand__name">
          <span>{entry.username}</span>
          {isYou ? <em className="wb-you">{youLabel}</em> : null}
        </h2>
        <p ref={moneyRef} className={`rv-stand__money${isBank ? ' is-bank' : ' is-wins'}`}>
          {scoreText}
        </p>
      </motion.div>
      <motion.div
        className="rv-stand__block"
        aria-hidden
        initial={reduceMotion ? false : { opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, ease: EASE, delay: at }}
      >
        <span className="rv-stand__top" />
        <span className="rv-stand__face">
          <b>{place}</b>
        </span>
      </motion.div>
    </article>
  );
}

function BoardRow({
  entry,
  isYou,
  youLabel,
  scoreText,
  isBank,
  index,
  reduceMotion,
  icon,
}: {
  entry: BoardEntry;
  isYou: boolean;
  youLabel: string;
  scoreText: string;
  isBank: boolean;
  index: number;
  reduceMotion: boolean;
  icon: ProfileIconId | null;
}) {
  return (
    <motion.li
      className={`wb-row${isYou ? ' is-you' : ''}`}
      data-rank={entry.rank}
      data-you={isYou ? '1' : undefined}
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: EASE, delay: Math.min(0.5, 0.12 + index * 0.02) }}
    >
      <span className="wb-row__rank">{entry.rank}</span>
      <span className="wb-row__mark">
        <HomeProfileMark label={entry.username} icon={icon} />
      </span>
      <span className="wb-row__name">
        <strong>{entry.username}</strong>
        {isYou ? <em className="wb-you">{youLabel}</em> : null}
      </span>
      <span className={`wb-row__score${isBank ? ' is-bank' : ''}`}>{scoreText}</span>
    </motion.li>
  );
}

/** Memoized — hub Shop/Home taps must not rebuild this board on website. */
export const LeaderboardScreen = memo(function LeaderboardScreen({ tabs }: { tabs?: ReactNode }) {
  const { t } = useLocale();
  const reduceMotion = getPrefersReducedMotion();
  const { state: accountState, setState: setAccountState } = useAccountAuth();
  const [boardMetric, setBoardMetric] = useState<BoardMetric>('bank');
  const [period, setPeriod] = useState<WinsBoardPeriod>('daily');
  const [snapshots, setSnapshots] = useState<Record<string, BoardSnapshot>>({});
  const loadSeq = useRef(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetView, setSheetView] = useState<AccountSheetView>('menu');

  useEffect(() => {
    try {
      const pref = sessionStorage.getItem('oneb_board_metric');
      if (pref === 'bank' || pref === 'wins') {
        sessionStorage.removeItem('oneb_board_metric');
        setBoardMetric(pref);
      }
    } catch {
      /* private mode */
    }
  }, []);

  const isPermanent = accountState.status === 'permanent';
  const isGuestLike =
    accountState.status === 'guest' ||
    accountState.status === 'anonymous' ||
    accountState.status === 'needs_username';
  const myUsername = isPermanent ? accountState.profile.username : null;

  const winsUnit = t('leaderboard.winsUnit');
  const formatScore = useCallback(
    (entry: BoardEntry) => {
      if (boardMetric === 'bank') return formatCash(entry.value);
      return `${formatWins(entry.value)} ${entry.unit || winsUnit}`;
    },
    [boardMetric, winsUnit],
  );

  const boardKey = `${boardMetric}-${boardMetric === 'wins' ? period : 'bank'}`;
  const progression = useProgression();
  const boardNames = useMemo(() => {
    const snap = snapshots[boardKey];
    return [...(snap?.rows ?? []).map((row) => row.username), snap?.mine?.username ?? ''];
  }, [snapshots, boardKey]);
  const iconOf = useProfileIcons(boardNames);
  const markFor = (entry: BoardEntry) => {
    const mine = Boolean(myUsername && entry.username.toLowerCase() === myUsername.toLowerCase());
    const equipped = mine ? progression.icon : iconOf(entry.username);
    if (equipped === 'red-diamond' || equipped === 'bank750') return equipped;
    /* Bank board totals are lifetime peaks. $750M can be Red Diamond or a legacy Black & Gold gift. */
    if (boardMetric === 'bank') {
      const peakMark = highestBankAvatar(entry.value);
      if (peakMark === 'red-diamond') return equipped;
      return peakMark;
    }
    return equipped;
  };

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const key = boardKey;
    const unit = boardMetric === 'wins' ? winsUnit : '';

    const commit = (next: BoardSnapshot) => {
      if (seq !== loadSeq.current) return;
      setSnapshots((prev) => {
        const old = prev[key];
        const failed = next.state === 'error' || next.state === 'unavailable';
        if (failed && old && old.rows.length > 0) {
          return { ...prev, [key]: { ...old, state: 'ready' } };
        }
        return { ...prev, [key]: next };
      });
    };

    if (isBoardPreview()) {
      const rows =
        boardMetric === 'bank'
          ? PREVIEW_BANK.map((row) => mapBankEntry(row, unit))
          : (period === 'daily' ? PREVIEW_DAILY : PREVIEW_ALL_TIME).map((row) =>
              mapWinsEntry(row, unit),
            );
      commit({ rows, mine: null, state: 'ready' });
      return;
    }

    if (boardMetric === 'bank') {
      try {
        await flushPendingTriviaBonuses();
      } catch {
        /* offline */
      }
      if (seq !== loadSeq.current) return;
      const [top, me] = await Promise.all([fetchBankLeaderboardTop(100), fetchMyBankRank()]);
      if (top.ok === false) {
        commit({ rows: [], mine: null, state: top.reason });
        return;
      }
      commit({
        rows: top.rows.map((row) => mapBankEntry(row, unit)),
        mine: me.ok === true && me.standing ? mapBankEntry(me.standing, unit) : null,
        state: top.rows.length === 0 ? 'empty' : 'ready',
      });
      return;
    }

    void settleDailyWinsPayouts();

    const limit = period === 'daily' ? 10 : 100;
    const [top, me] = await Promise.all([
      fetchWinsLeaderboardTop(period, limit),
      fetchMyWinsRank(period),
    ]);
    if (top.ok === false) {
      commit({ rows: [], mine: null, state: top.reason });
      return;
    }
    commit({
      rows: top.rows.map((row) => mapWinsEntry(row, unit)),
      mine: me.ok === true && me.standing ? mapWinsEntry(me.standing, unit) : null,
      state: top.rows.length === 0 ? 'empty' : 'ready',
    });
  }, [boardKey, boardMetric, period, winsUnit]);

  useEffect(() => {
    void load();
  }, [load, accountState.status]);

  useEffect(() => {
    return subscribeLeaderboardRealtime(() => {
      void load();
    });
  }, [load]);

  const snapshot = snapshots[boardKey];
  const rows = snapshot?.rows ?? EMPTY_ROWS;
  const mine = snapshot?.mine ?? null;
  const loadState: LoadState = snapshot?.state ?? 'loading';

  const isYou = (entry: BoardEntry) =>
    myUsername != null && entry.username.toLowerCase() === myUsername.toLowerCase();
  // Bank board is server-only — never overlay local optimistic floors (those
  // made "my" row disagree with what everyone else sees).
  const displayMine = mine;
  const podium = rows.slice(0, 3);
  const rest = rows.slice(3);
  const mineInTop = rows.some(isYou);
  const mainRef = useRef<HTMLElement | null>(null);

  const scrollToMine = useCallback(() => {
    if (!displayMine || !mineInTop) return;
    hapticLight();
    playWallTapSound();
    const row =
      mainRef.current?.querySelector<HTMLElement>('[data-you="1"]') ??
      mainRef.current?.querySelector<HTMLElement>(`[data-rank="${displayMine.rank}"]`);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [displayMine, mineInTop]);

  const boardOptions: { id: BoardMetric; text: string }[] = useMemo(
    () => [
      { id: 'bank', text: t('leaderboard.metricBank') },
      { id: 'wins', text: t('leaderboard.metricWins') },
    ],
    [t],
  );
  const isBank = boardMetric === 'bank';

  return (
    <div className="tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub wb-screen wb-screen--board">
      <LeaderboardBackdrop />

      <header className="wb-filters">
        {tabs}
        <div className="wb-metric">
          <FilterSelect<BoardMetric>
            wide
            label={`${t('leaderboard.metricBank')} / ${t('leaderboard.metricWins')}`}
            value={boardMetric}
            options={boardOptions}
            onChange={(next) => setBoardMetric(next)}
          />
          <button
            type="button"
            className="wb-help"
            aria-expanded={helpOpen}
            aria-label={t('leaderboard.helpLabel')}
            onClick={() => setHelpOpen((open) => !open)}
          >
            ?
          </button>
        </div>

        {boardMetric === 'wins' ? (
          <div className="wb-period" role="tablist" aria-label={t('leaderboard.periods')}>
            <button
              type="button"
              role="tab"
              aria-selected={period === 'daily'}
              className={`wb-period__btn${period === 'daily' ? ' is-on' : ''}`}
              onClick={() => {
                if (period === 'daily') return;
                hapticLight();
                playWallTapSound();
                setPeriod('daily');
              }}
            >
              {t('leaderboard.dailyWins')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={period === 'allTime'}
              className={`wb-period__btn${period === 'allTime' ? ' is-on' : ''}`}
              onClick={() => {
                if (period === 'allTime') return;
                hapticLight();
                playWallTapSound();
                setPeriod('allTime');
              }}
            >
              {t('leaderboard.allTimeWins')}
            </button>
          </div>
        ) : null}

        {helpOpen ? <p className="wb-help__note">{t('leaderboard.helpCopy')}</p> : null}
      </header>

      <main
        ref={mainRef}
        className={`oneb-hub__scroll wb-main${isBank && displayMine ? ' wb-main--has-dock' : ''}`}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={boardKey}
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.28, ease: EASE }}
          >
            {loadState === 'loading' ? (
              <ul className="wb-skeleton" aria-label={t('leaderboard.loading')}>
                {Array.from({ length: 6 }, (_, i) => (
                  <li key={i} />
                ))}
              </ul>
            ) : null}

            {loadState === 'unavailable' ? (
              <div className="wb-state">
                <p className="wb-state__kicker">{t('leaderboard.comingKicker')}</p>
                <p className="wb-state__copy">{t('leaderboard.comingCopy')}</p>
              </div>
            ) : null}

            {loadState === 'error' ? (
              <div className="wb-state">
                <p className="wb-state__copy">{t('leaderboard.error')}</p>
                <button type="button" className="wb-state__btn" onClick={() => void load()}>
                  {t('leaderboard.retry')}
                </button>
              </div>
            ) : null}

            {loadState === 'empty' ? (
              <div className="wb-state">
                <p className="wb-state__kicker">{t('leaderboard.emptyKicker')}</p>
                <p className="wb-state__copy">
                  {boardMetric === 'bank'
                    ? t('leaderboard.emptyCopy')
                    : period === 'daily'
                      ? t('leaderboard.emptyDaily')
                      : t('leaderboard.emptyAllTime')}
                </p>
              </div>
            ) : null}

            {loadState === 'ready' && podium.length > 0 ? (
              <section className="rv-podium wb-stand" aria-label={t('leaderboard.world')}>
                <span className="rv-podium__beam" aria-hidden />
                {([2, 1, 3] as const)
                  .map((place) => {
                    const entry = podium[place - 1];
                    if (!entry) return null;
                    return (
                      <PodiumSlot
                        key={`${boardKey}-${entry.username}`}
                        entry={entry}
                        place={place}
                        isYou={isYou(entry)}
                        youLabel={t('leaderboard.you')}
                        scoreText={formatScore(entry)}
                        isBank={isBank}
                        reduceMotion={reduceMotion}
                        icon={markFor(entry)}
                      />
                    );
                  })
                  .filter(Boolean)}
              </section>
            ) : null}

            {loadState === 'ready' && rest.length > 0 ? (
              <ol className="wb-list" aria-label={t('leaderboard.world')}>
                {rest.map((entry, i) => (
                  <BoardRow
                    key={`${boardKey}-${entry.username}`}
                    entry={entry}
                    isYou={isYou(entry)}
                    youLabel={t('leaderboard.you')}
                    scoreText={formatScore(entry)}
                    isBank={isBank}
                    index={i}
                    reduceMotion={reduceMotion}
                    icon={markFor(entry)}
                  />
                ))}
              </ol>
            ) : null}

          </motion.div>
        </AnimatePresence>

        {isGuestLike && loadState !== 'loading' ? (
          <div className="wb-guest">
            <p>{t('leaderboard.guestHint')}</p>
            <button
              type="button"
              className="wb-guest__btn"
              onClick={() => {
                setSheetView('signup');
                setSheetOpen(true);
              }}
            >
              {t('leaderboard.guestCta')}
            </button>
          </div>
        ) : null}
      </main>

      {isBank && displayMine && loadState === 'ready' ? (
        <button
          type="button"
          className={`wb-rankcard${mineInTop ? ' is-tappable' : ''}`}
          onClick={mineInTop ? scrollToMine : undefined}
          disabled={!mineInTop}
          aria-label={`Your world rank ${displayMine.rank}`}
        >
          <span className="wb-rankcard__kicker">Your World Rank</span>
          <span className="wb-rankcard__row">
            <span className="wb-rankcard__rank">#{displayMine.rank.toLocaleString('en-US')}</span>
            <span className="wb-rankcard__mark">
              <HomeProfileMark label={displayMine.username} icon={progression.icon} />
            </span>
            <span className="wb-rankcard__name">{displayMine.username}</span>
            <span className="wb-rankcard__score">{formatScore(displayMine)}</span>
          </span>
        </button>
      ) : null}

      <AccountAuthSheet
        open={sheetOpen}
        initialView={sheetView}
        state={accountState}
        onStateChange={setAccountState}
        onClose={() => setSheetOpen(false)}
      />
    </div>
  );
});
