'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import localFont from 'next/font/local';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import {
  fetchMyWallStatus,
  fetchWallPage,
  type MyWallStatus,
  type WallEntry,
} from '@/lib/account/wallOfFameCloud';
import { formatCash } from '@/lib/tradeup/bank';
import { hapticLight } from '@/lib/tradeup/haptics';
import { qualifiesForWall, WALL_OF_FAME_GOAL } from '@/lib/tradeup/wallOfFame';
import { LeaderboardBackdrop } from './LeaderboardBackdrop';
import { WallOfFameScreen } from './WallOfFameScreen';

const signatureFont = localFont({
  src: '../../node_modules/@fontsource/mr-dafoe/files/mr-dafoe-latin-400-normal.woff2',
  display: 'swap',
  variable: '--font-signature',
});

const PAGE = 48;

function tilt(name: string): number {
  let h = 7;
  for (let i = 0; i < name.length; i += 1) h = (h * 33 + name.charCodeAt(i)) % 997;
  return ((h % 7) - 3) * 0.55;
}

function monthYear(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale === 'es' ? 'es-US' : 'en-US', { month: 'short', year: 'numeric' });
}

/** Hub tab Wall of Fame — same cobalt arena as Home / Leaderboard; CSS-only motion. */
export const WallOfFameHub = memo(function WallOfFameHub() {
  const { locale, t } = useLocale();
  const { state: account } = useAccountAuth();
  const permanent = account.status === 'permanent';
  const username = permanent ? account.profile.username : null;
  const bankRaw = useBankBalance(account.status === 'loading' ? 'loading' : permanent ? 'permanent' : 'guest');
  const bankBalance = bankRaw ?? 0;
  const [entries, setEntries] = useState<WallEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<MyWallStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  const [signOpen, setSignOpen] = useState(false);
  const loadingRef = useRef(false);
  const entriesRef = useRef<WallEntry[]>([]);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  entriesRef.current = entries;

  const loadMore = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const offset = entriesRef.current.length;
      const result = await fetchWallPage(offset, PAGE);
      if (result.ok === false) {
        if (result.reason === 'unavailable') setOffline(true);
        return;
      }
      setTotal(result.page.total);
      const seen = new Set(entriesRef.current.map((e) => e.number));
      const merged = [...entriesRef.current, ...result.page.entries.filter((e) => !seen.has(e.number))];
      entriesRef.current = merged;
      setEntries(merged);
    } finally {
      loadingRef.current = false;
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadMore();
  }, [loadMore]);

  useEffect(() => {
    if (!permanent) {
      setStatus(null);
      return;
    }
    let cancelled = false;
    void fetchMyWallStatus().then((result) => {
      if (!cancelled && result.ok) setStatus(result.status);
    });
    return () => {
      cancelled = true;
    };
  }, [permanent]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !loaded) return;
    const io = new IntersectionObserver(
      (hits) => {
        if (hits.some((h) => h.isIntersecting) && entriesRef.current.length < total) {
          void loadMore();
        }
      },
      { rootMargin: '240px' },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [loaded, total, loadMore]);

  const eligible = qualifiesForWall(bankBalance) || Boolean(status?.number);
  const signed = Boolean(status?.number && status.signature);

  return (
    <div className={`tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub wfh wb-screen ${signatureFont.variable}`}>
      <LeaderboardBackdrop />

      <header className="oneb-hub__header wfh-head">
        <p className="wfh-head__eyebrow">1B RUN</p>
        <h1 className="wfh-head__title">{t('home.wallOfFame')}</h1>
        <p className="wfh-head__sub">
          {locale === 'es'
            ? 'Cada nombre construyó un Banco de $1,000,000,000.'
            : 'Every name built a $1,000,000,000 Bank.'}
        </p>
        <p className="wfh-head__count">
          {offline
            ? locale === 'es'
              ? 'El muro está por abrir.'
              : 'The wall is coming online.'
            : total === 1
              ? locale === 'es'
                ? '1 leyenda ha firmado'
                : '1 legend has signed'
              : locale === 'es'
                ? `${total} leyendas han firmado`
                : `${total} legends have signed`}
        </p>
      </header>

      <div className="wfh-cta">
        {signed ? (
          <p className="wfh-cta__signed">
            {locale === 'es'
              ? `Eres el N.º ${status?.number} · ${status?.signature}`
              : `You’re No. ${status?.number} · ${status?.signature}`}
          </p>
        ) : eligible && permanent ? (
          <button
            type="button"
            className="wfh-cta__btn"
            onClick={() => {
              hapticLight();
              setSignOpen(true);
            }}
          >
            {locale === 'es' ? 'Firmar el muro' : 'Sign the wall'}
          </button>
        ) : (
          <p className="wfh-cta__progress">
            <span>{locale === 'es' ? 'Mi Banco' : 'My Bank'}</span>
            <strong>{formatCash(bankBalance)}</strong>
            <em>
              {eligible
                ? locale === 'es'
                  ? 'Crea una cuenta para firmar.'
                  : 'Create an account to sign.'
                : `${formatCash(Math.max(0, WALL_OF_FAME_GOAL - bankBalance))} ${
                    locale === 'es' ? 'para firmar' : 'to sign'
                  }`}
            </em>
          </p>
        )}
      </div>

      <main className="oneb-hub__scroll wfh-scroll">
        {!loaded ? (
          <ul className="wfh-skeleton" aria-hidden>
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i} />
            ))}
          </ul>
        ) : entries.length === 0 ? (
          <p className="wfh-empty">
            {locale === 'es' ? 'El muro espera su primera leyenda.' : 'The wall awaits its first legend.'}
          </p>
        ) : (
          <ol className="wfh-grid">
            {entries.map((entry) => (
              <li key={entry.number} className="wfh-card">
                <span className="wfh-card__no">No. {entry.number}</span>
                <span
                  className="wfh-card__sig"
                  style={{ transform: `rotate(${tilt(entry.signature)}deg)` }}
                >
                  {entry.signature}
                </span>
                <span className="wfh-card__meta">
                  @{entry.username}
                  {entry.signedAt ? ` · ${monthYear(entry.signedAt, locale)}` : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
        <div ref={sentinelRef} className="wfh-sentinel" aria-hidden />
      </main>

      <WallOfFameScreen
        open={signOpen}
        preview={false}
        username={username}
        permanent={permanent}
        bankBalance={bankBalance}
        onClose={() => {
          setSignOpen(false);
          if (permanent) {
            void fetchMyWallStatus().then((result) => {
              if (result.ok) setStatus(result.status);
            });
            void loadMore();
          }
        }}
      />
    </div>
  );
});
