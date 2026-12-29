'use client';

import { AnimatePresence, motion } from 'framer-motion';
import localFont from 'next/font/local';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import {
  fetchMyWallStatus,
  fetchWallPage,
  searchWallOfFame,
  signWallOfFame,
  type MyWallStatus,
  type SignFailure,
  type WallEntry,
} from '@/lib/account/wallOfFameCloud';
import {
  playFinalTotalSettleSound,
  playUiBackSound,
  playUiConfirmSound,
  playWallEnterSound,
  playWallTapSound,
} from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import {
  formatWallBank,
  getLocalInduction,
  normalizeSignature,
  previewWall,
  qualifiesForWall,
  readWallPreviewCount,
  readWallProgressPreview,
  recordLocalInduction,
  SIGNATURE_MAX,
  WALL_OF_FAME_GOAL,
  wallBankProgress,
} from '@/lib/tradeup/wallOfFame';
import { AccountAuthSheet } from './AccountAuthSheet';
import { BillionCelebration } from './BillionCelebration';

const signatureFont = localFont({
  src: '../../node_modules/@fontsource/mr-dafoe/files/mr-dafoe-latin-400-normal.woff2',
  display: 'swap',
  variable: '--font-signature',
});

type Copy = { en: string; es: string };

const COPY = {
  back: { en: 'Back', es: 'Atrás' },
  title: { en: 'Wall of Fame', es: 'Muro de la Fama' },
  subtitle: { en: 'Build a $1B Bank to earn your place.', es: 'Construye un Banco de $1B para ganar tu lugar.' },
  rank: { en: 'Rank', es: 'Rango' },
  player: { en: 'Player', es: 'Jugador' },
  inducted: { en: 'Inducted', es: 'Inducido' },
  first: { en: 'Be the first.', es: 'Sé el primero.' },
  loading: { en: 'Opening the wall…', es: 'Abriendo el muro…' },
  offline: { en: 'The Wall of Fame is coming online.', es: 'El Muro de la Fama está por abrir.' },
  error: { en: 'Couldn’t load the Wall of Fame.', es: 'No se pudo cargar el Muro de la Fama.' },
  retry: { en: 'Try again', es: 'Reintentar' },
  previous: { en: 'Previous', es: 'Anterior' },
  next: { en: 'Next', es: 'Siguiente' },
  close: { en: 'Close', es: 'Cerrar' },
  signatureLabel: { en: 'Signature', es: 'Firma' },
  you: { en: 'You', es: 'Tú' },
  eligibleTitle: { en: 'Your place is waiting', es: 'Tu lugar te espera' },
  signCta: { en: 'Sign the wall', es: 'Firma el muro' },
  findMe: { en: 'Find Me', es: 'Ver mi lugar' },
  search: { en: 'Search', es: 'Buscar' },
  searchPlaceholder: { en: 'Search username', es: 'Buscar usuario' },
  searchEmpty: { en: 'No inducted players match that name.', es: 'Ningún inducido coincide.' },
  searchHint: { en: 'Type at least 1 letter.', es: 'Escribe al menos 1 letra.' },
  notInducted: {
    en: 'Reach a $1,000,000,000 Bank to earn your place on the Wall of Fame.',
    es: 'Alcanza un Banco de $1,000,000,000 para ganar tu lugar en el Muro de la Fama.',
  },
  guestFind: {
    en: 'Create an account and reach $1B Bank to appear on the Wall of Fame.',
    es: 'Crea una cuenta y llega a $1B de Banco para aparecer en el Muro de la Fama.',
  },
  guestCta: { en: 'Create account', es: 'Crear cuenta' },
  signKicker: { en: 'A $1,000,000,000 Bank', es: 'Un Banco de $1,000,000,000' },
  signTitle: { en: 'Sign the Wall of Fame', es: 'Firma el Muro de la Fama' },
  signLead: {
    en: 'Write the name the game will remember. Every player will see it.',
    es: 'Escribe el nombre que el juego recordará. Lo verán todos los jugadores.',
  },
  placeholder: { en: 'Your signature', es: 'Tu firma' },
  inputLabel: { en: 'Your signature for the Wall of Fame', es: 'Tu firma para el Muro de la Fama' },
  shownWith: { en: 'Shown with your username @{user}', es: 'Se muestra con tu usuario @{user}' },
  permanent: { en: 'Permanent — a signature can’t be changed.', es: 'Permanente: la firma no se puede cambiar.' },
  engrave: { en: 'Engrave my name', es: 'Grabar mi nombre' },
  engraving: { en: 'Engraving…', es: 'Grabando…' },
  cancel: { en: 'Not yet', es: 'Todavía no' },
  invalid: {
    en: 'Use 2–24 letters, numbers, spaces, periods, apostrophes or hyphens.',
    es: 'Usa de 2 a 24 letras, números, espacios, puntos, apóstrofos o guiones.',
  },
  taken: { en: 'That signature is already on the wall. Try another.', es: 'Esa firma ya está en el muro. Prueba otra.' },
  failed: { en: 'Couldn’t sign the wall. Try again.', es: 'No se pudo firmar el muro. Intenta de nuevo.' },
  welcome: { en: 'Welcome to the wall', es: 'Bienvenido al muro' },
  welcomeSub: { en: 'No. {n} · forever on the 1B Run Wall of Fame', es: 'N.º {n} · para siempre en el Muro de la Fama de 1B Run' },
  seeWall: { en: 'See my name', es: 'Ver mi nombre' },
} satisfies Record<string, Copy>;

const PAGE = 100;

function pick(copy: Copy, locale: string): string {
  return locale === 'es' ? copy.es : copy.en;
}

function fill(text: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), text);
}

function formatInducted(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(locale === 'es' ? 'es-US' : 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function TrophyMark() {
  return (
    <svg className="hof-trophy" viewBox="0 0 120 120" aria-hidden>
      <path d="M38 22h44v18c0 16-9.5 28-22 28S38 56 38 40V22Z" fill="rgba(255,176,102,0.18)" stroke="#ffb066" strokeWidth="3" />
      <path d="M38 30H26c0 12 6 20 14 22M82 30h12c0 12-6 20-14 22" fill="none" stroke="#ff8a2a" strokeWidth="3" strokeLinecap="round" />
      <path d="M60 68v14" stroke="#ffb066" strokeWidth="3" strokeLinecap="round" />
      <path d="M42 96h36" stroke="#ff8a2a" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M48 82h24l4 14H44Z" fill="rgba(255,138,42,0.22)" stroke="#ffb066" strokeWidth="2.4" strokeLinejoin="round" />
    </svg>
  );
}

interface WallOfFameScreenProps {
  open: boolean;
  username: string | null;
  permanent: boolean;
  bankBalance: number;
  onClose: () => void;
  onSignIn?: () => void;
  preview?: boolean;
}

export function WallOfFameScreen({ open, onClose, ...rest }: WallOfFameScreenProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="wall"
          className={`hof-overlay ${signatureFont.variable}`}
          role="dialog"
          aria-modal="true"
          aria-label={COPY.title.en}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.22 } }}
          transition={{ duration: 0.3 }}
        >
          <HallOfFame {...rest} bank={rest.bankBalance} active onBack={onClose} />
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

export const WallOfFamePage = memo(function WallOfFamePage({ active = true, tabs }: { active?: boolean; tabs?: ReactNode }) {
  const { state, setState } = useAccountAuth();
  const bank = useBankBalance(state.status) ?? 0;
  const [sheetOpen, setSheetOpen] = useState(false);
  const permanent = state.status === 'permanent';
  const username = permanent ? state.profile.username : null;
  return (
    <div className={`tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub wb-screen wfp ${signatureFont.variable}`}>
      {tabs ? <div className="wfp__tabs">{tabs}</div> : null}
      {state.status === 'loading' ? null : (
        <HallOfFame
          key={`${state.status}:${username ?? ''}`}
          active={active}
          username={username}
          permanent={permanent}
          bank={bank}
          onSignIn={() => setSheetOpen(true)}
        />
      )}
      <AccountAuthSheet
        open={sheetOpen}
        initialView="signup"
        state={state}
        onStateChange={setState}
        onClose={() => setSheetOpen(false)}
      />
    </div>
  );
});

interface HallOfFameProps {
  active: boolean;
  username: string | null;
  permanent: boolean;
  bank: number;
  onSignIn?: () => void;
  onBack?: () => void;
  preview?: boolean;
}

function HallOfFame({ active, username, permanent, bank, onSignIn, onBack }: HallOfFameProps) {
  const { locale } = useLocale();
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [progressPreview, setProgressPreview] = useState<ReturnType<typeof readWallProgressPreview>>(null);
  const [flagsReady, setFlagsReady] = useState(false);
  useEffect(() => {
    setPreviewCount(readWallPreviewCount());
    setProgressPreview(readWallProgressPreview());
    setFlagsReady(true);
  }, []);
  const demo = previewCount != null;
  const demoEntries = useMemo(() => (demo ? previewWall(previewCount ?? 0) : []), [demo, previewCount]);

  const [page, setPage] = useState(0);
  const [entries, setEntries] = useState<WallEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<'offline' | 'error' | null>(null);
  const [status, setStatus] = useState<MyWallStatus | null>(null);
  const [localInducted, setLocalInducted] = useState(false);
  const [signing, setSigning] = useState(false);
  const [openEntry, setOpenEntry] = useState<WallEntry | null>(null);
  const [enterKey, setEnterKey] = useState(0);
  const [highlightNumber, setHighlightNumber] = useState<number | null>(null);
  const [findMsg, setFindMsg] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchRows, setSearchRows] = useState<WallEntry[] | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollMemo = useRef(0);
  const pageCache = useRef(new Map<number, WallEntry[]>());
  const wasActive = useRef(false);
  const highlightTimer = useRef<number | null>(null);

  const pageCount = Math.max(1, Math.ceil(total / PAGE));
  const showPager = total > PAGE;

  useEffect(() => {
    if (active && !wasActive.current) {
      setEnterKey((k) => k + 1);
      playWallEnterSound();
    }
    wasActive.current = active;
  }, [active]);

  const loadPage = useCallback(
    async (nextPage: number) => {
      const cached = pageCache.current.get(nextPage);
      if (cached) {
        setEntries(cached);
        setLoaded(true);
        setLoadError(null);
        return;
      }
      const offset = nextPage * PAGE;
      if (demo) {
        const slice = demoEntries.slice(offset, offset + PAGE).map((row) => ({
          number: row.number,
          signature: row.signature,
          username: row.username,
          signedAt: row.signedAt,
          inductedAt: row.inductedAt,
        }));
        pageCache.current.set(nextPage, slice);
        setEntries(slice);
        setTotal(demoEntries.length);
        setLoaded(true);
        setLoadError(null);
        return;
      }
      const result = await fetchWallPage(offset, PAGE);
      if (result.ok === false) {
        setLoadError(result.reason === 'unavailable' ? 'offline' : 'error');
        setLoaded(true);
        return;
      }
      const rows = [...result.page.entries].sort((a, b) => a.number - b.number);
      pageCache.current.set(nextPage, rows);
      setTotal(result.page.total);
      setEntries(rows);
      setLoaded(true);
      setLoadError(null);
    },
    [demo, demoEntries],
  );

  useEffect(() => {
    if (!flagsReady) return;
    pageCache.current.clear();
    setPage(0);
    setLoaded(false);
    void loadPage(0);
    if (demo) {
      setStatus({ inductedAt: null, signature: null, signedAt: null, number: null });
      return;
    }
    if (!permanent) return;
    let cancelled = false;
    void fetchMyWallStatus().then((result) => {
      if (!cancelled && result.ok) setStatus(result.status);
    });
    return () => {
      cancelled = true;
    };
  }, [demo, flagsReady, loadPage, permanent]);

  useEffect(() => {
    if (!onBack) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !signing && !openEntry) onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, openEntry, signing]);

  const goPage = (next: number) => {
    const clamped = Math.max(0, Math.min(pageCount - 1, next));
    if (clamped === page) return;
    hapticLight();
    setPage(clamped);
    setOpenEntry(null);
    void loadPage(clamped).then(() => {
      listRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    });
  };

  const openProfile = (entry: WallEntry) => {
    hapticLight();
    playWallTapSound();
    scrollMemo.current = listRef.current?.scrollTop ?? 0;
    setOpenEntry(entry);
  };

  const closeProfile = () => {
    playUiBackSound();
    setOpenEntry(null);
    window.requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = scrollMemo.current;
    });
  };

  const flashRow = useCallback((number: number) => {
    if (highlightTimer.current != null) window.clearTimeout(highlightTimer.current);
    setHighlightNumber(number);
    highlightTimer.current = window.setTimeout(() => {
      setHighlightNumber(null);
      highlightTimer.current = null;
    }, 2200);
  }, []);

  const jumpToNumber = useCallback(
    async (number: number) => {
      const targetPage = Math.max(0, Math.floor((number - 1) / PAGE));
      if (targetPage !== page) {
        setPage(targetPage);
        await loadPage(targetPage);
      }
      window.setTimeout(() => {
        const row = listRef.current?.querySelector(`[data-number="${number}"]`);
        row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        flashRow(number);
      }, 60);
    },
    [flashRow, loadPage, page],
  );

  const findMine = useCallback(
    async (number: number) => {
      setFindMsg(null);
      await jumpToNumber(number);
    },
    [jumpToNumber],
  );

  const onFindMe = useCallback(() => {
    hapticLight();
    playUiConfirmSound();
    setSearchOpen(false);
    if (!permanent) {
      setFindMsg(pick(COPY.guestFind, locale));
      return;
    }
    if (status?.number != null) {
      void findMine(status.number);
      return;
    }
    setFindMsg(pick(COPY.notInducted, locale));
  }, [findMine, locale, permanent, status?.number]);

  const onSearchSelect = useCallback(
    async (entry: WallEntry) => {
      hapticLight();
      playWallTapSound();
      setSearchOpen(false);
      setSearchQuery('');
      setSearchRows(null);
      await jumpToNumber(entry.number);
    },
    [jumpToNumber],
  );

  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    if (q.length < 1) {
      setSearchRows(null);
      setSearchBusy(false);
      return;
    }
    let cancelled = false;
    setSearchBusy(true);
    const id = window.setTimeout(() => {
      void (async () => {
        if (demo) {
          const needle = q.toLowerCase();
          const hits = demoEntries
            .filter((e) => e.username.toLowerCase().includes(needle))
            .slice(0, 20)
            .map((e) => ({
              number: e.number,
              signature: e.signature,
              username: e.username,
              signedAt: e.signedAt,
              inductedAt: e.inductedAt,
            }));
          if (!cancelled) {
            setSearchRows(hits);
            setSearchBusy(false);
          }
          return;
        }
        const result = await searchWallOfFame(q, 20);
        if (cancelled) return;
        setSearchBusy(false);
        setSearchRows(result.ok ? result.entries : []);
      })();
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [demo, demoEntries, searchOpen, searchQuery]);

  useEffect(() => {
    return () => {
      if (highlightTimer.current != null) window.clearTimeout(highlightTimer.current);
    };
  }, []);

  const signed = Boolean(status?.signature);
  const inducted = demo ? false : Boolean(status?.inductedAt);
  const eligible = inducted && !signed;
  const guestQualified = !permanent && qualifiesForWall(bank);
  const progressInducted = demo ? false : inducted || (!permanent && localInducted);
  const previewBank =
    progressPreview === 'zero' ? 0
      : progressPreview === 'partial' ? 642_000_000
        : progressPreview === 'full' || progressPreview === 'inducted' ? WALL_OF_FAME_GOAL
          : bank;
  const progress = wallBankProgress(previewBank, progressPreview === 'inducted' || (!progressPreview && progressInducted));

  useEffect(() => {
    if (permanent || demo) {
      setLocalInducted(false);
      return;
    }
    const at = qualifiesForWall(bank) ? recordLocalInduction(bank) : getLocalInduction();
    setLocalInducted(Boolean(at));
  }, [bank, demo, permanent]);

  const onSigned = (signature: string, number: number | null) => {
    setStatus((cur) => ({
      inductedAt: cur?.inductedAt ?? new Date().toISOString(),
      signature,
      signedAt: new Date().toISOString(),
      number,
    }));
    pageCache.current.clear();
    if (number != null) {
      const targetPage = Math.max(0, Math.floor((number - 1) / PAGE));
      setPage(targetPage);
      void loadPage(targetPage);
    }
  };

  let action = null;
  if (eligible) {
    action = (
      <button
        type="button"
        className="hof-btn hof-btn--primary"
        onClick={() => {
          hapticTap();
          playUiConfirmSound();
          setSigning(true);
        }}
      >
        {pick(COPY.signCta, locale)}
      </button>
    );
  } else if (guestQualified && onSignIn) {
    action = (
      <button type="button" className="hof-btn hof-btn--primary" onClick={onSignIn}>
        {pick(COPY.guestCta, locale)}
      </button>
    );
  }

  const empty = loaded && !loadError && total === 0;

  return (
    <div className="hof">
      {onBack ? (
        <header className="hof__top">
          <button
            type="button"
            className="hof__back"
            onClick={() => {
              hapticLight();
              playUiBackSound();
              onBack();
            }}
          >
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
              <path d="M7.5 2 3.5 6l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {pick(COPY.back, locale)}
          </button>
        </header>
      ) : null}

      <div key={enterKey} className="hof__stage">
        <header className="hof-head">
          <h1 className="hof-head__title">{pick(COPY.title, locale)}</h1>
          <p className="hof-head__lede">{pick(COPY.subtitle, locale)}</p>
          <div className="hof-tools" role="group" aria-label="Wall tools">
            <button type="button" className="hof-btn hof-btn--tool" onClick={onFindMe}>
              {pick(COPY.findMe, locale)}
            </button>
            <button
              type="button"
              className="hof-btn hof-btn--tool"
              onClick={() => {
                hapticLight();
                playUiConfirmSound();
                setFindMsg(null);
                setSearchOpen((open) => !open);
              }}
            >
              {pick(COPY.search, locale)}
            </button>
          </div>
          {findMsg ? <p className="hof-tools__msg">{findMsg}</p> : null}
          {searchOpen ? (
            <div className="hof-search">
              <input
                className="hof-search__input"
                type="search"
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={pick(COPY.searchPlaceholder, locale)}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label={pick(COPY.searchPlaceholder, locale)}
              />
              {searchQuery.trim().length < 1 ? (
                <p className="hof-search__hint">{pick(COPY.searchHint, locale)}</p>
              ) : searchBusy ? (
                <p className="hof-search__hint">{pick(COPY.loading, locale)}</p>
              ) : searchRows && searchRows.length === 0 ? (
                <p className="hof-search__hint">{pick(COPY.searchEmpty, locale)}</p>
              ) : searchRows ? (
                <ul className="hof-search__list">
                  {searchRows.map((row) => (
                    <li key={`s-${row.number}-${row.username}`}>
                      <button type="button" className="hof-search__row" onClick={() => void onSearchSelect(row)}>
                        <span className="hof-search__rank">#{row.number.toLocaleString('en-US')}</span>
                        <span className="hof-search__name">{row.username}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </header>

        <WallBankProgress
          bank={previewBank}
          fill={progress.fill}
          pct={progress.pct}
          inducted={progress.inducted}
        />

        {!loaded ? (
          <p className="hof-note">{pick(COPY.loading, locale)}</p>
        ) : loadError ? (
          <div className="hof-note hof-note--error">
            <p>{pick(loadError === 'offline' ? COPY.offline : COPY.error, locale)}</p>
            <button
              type="button"
              className="hof-btn hof-btn--ghost"
              onClick={() => {
                setLoaded(false);
                void loadPage(page);
              }}
            >
              {pick(COPY.retry, locale)}
            </button>
          </div>
        ) : empty ? (
          <div className="hof-empty">
            <TrophyMark />
            <p className="hof-empty__first">{pick(COPY.first, locale)}</p>
            {action}
          </div>
        ) : (
          <>
            <div className="hof-cols" aria-hidden>
              <span>{pick(COPY.rank, locale)}</span>
              <span>{pick(COPY.player, locale)}</span>
              <span>{pick(COPY.inducted, locale)}</span>
            </div>
            <div ref={listRef} className="hof__listscroll">
              <ol className="hof-list" aria-label={pick(COPY.title, locale)}>
                {entries.map((entry) => {
                  const mine =
                    (status?.number != null && status.number === entry.number) ||
                    Boolean(username && username === entry.username);
                  const medal = entry.number === 1 ? ' is-gold' : entry.number === 2 ? ' is-silver' : entry.number === 3 ? ' is-bronze' : '';
                  const lit = highlightNumber === entry.number;
                  return (
                    <li key={`${entry.number}-${entry.username}`} data-number={entry.number}>
                      <button
                        type="button"
                        className={`hof-row${mine ? ' is-you' : ''}${medal}${lit ? ' is-flash' : ''}`}
                        onClick={() => openProfile(entry)}
                      >
                        <span className={`hof-row__rank${entry.number >= 1000 ? ' is-long' : ''}`}>
                          {entry.number.toLocaleString('en-US')}
                        </span>
                        <span className="hof-row__player">
                          <span className="hof-row__name">{entry.username}</span>
                        </span>
                        <span className="hof-row__when">{formatInducted(entry.inductedAt, locale)}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
            {showPager ? (
              <nav className="hof-pager" aria-label="Wall of Fame pages">
                <button
                  type="button"
                  className="hof-pager__btn"
                  disabled={page <= 0}
                  onClick={() => goPage(page - 1)}
                >
                  ‹ {pick(COPY.previous, locale)}
                </button>
                <span className="hof-pager__pos">
                  {page + 1} / {pageCount}
                </span>
                <button
                  type="button"
                  className="hof-pager__btn"
                  disabled={page >= pageCount - 1}
                  onClick={() => goPage(page + 1)}
                >
                  {pick(COPY.next, locale)} ›
                </button>
              </nav>
            ) : null}
            {action ? <div className="hof-action">{action}</div> : null}
          </>
        )}
      </div>

      {openEntry ? (
        <div className="hof-profile" role="dialog" aria-modal="true" aria-label={openEntry.username}>
          <button type="button" className="hof-profile__scrim" aria-label={pick(COPY.close, locale)} onClick={closeProfile} />
          <div className="hof-profile__card">
            <p className="hof-profile__rank">#{openEntry.number.toLocaleString('en-US')}</p>
            <h2 className="hof-profile__name">{openEntry.username}</h2>
            <p className="hof-profile__when">
              {pick(COPY.inducted, locale)} {formatInducted(openEntry.inductedAt, locale)}
            </p>
            {openEntry.signature ? (
              <p className="hof-profile__sig">{openEntry.signature}</p>
            ) : null}
            <button type="button" className="hof-btn hof-btn--ghost" onClick={closeProfile}>
              {pick(COPY.close, locale)}
            </button>
          </div>
        </div>
      ) : null}

      {createPortal(
        <div className={`hof-sign-host ${signatureFont.variable}`}>
          <AnimatePresence>
            {signing ? (
              <SignTheWall
                key="sign"
                username={username}
                demo={demo}
                demoNumber={total + 1}
                onCancel={() => setSigning(false)}
                onSigned={onSigned}
                onDone={(number) => {
                  setSigning(false);
                  if (number != null) void jumpToNumber(number);
                }}
              />
            ) : null}
          </AnimatePresence>
        </div>,
        document.body,
      )}
    </div>
  );
}

function SignTheWall({
  username,
  demo,
  demoNumber,
  onCancel,
  onSigned,
  onDone,
}: {
  username: string | null;
  demo: boolean;
  demoNumber: number;
  onCancel: () => void;
  onSigned: (signature: string, number: number | null) => void;
  onDone: (number: number | null) => void;
}) {
  const { locale } = useLocale();
  const reduceMotion = getPrefersReducedMotion();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ signature: string; number: number | null } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const valid = normalizeSignature(draft);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), reduceMotion ? 0 : 450);
    return () => window.clearTimeout(id);
  }, [reduceMotion]);

  const failText = (reason: SignFailure) =>
    pick(reason === 'invalid' ? COPY.invalid : reason === 'taken' ? COPY.taken : COPY.failed, locale);

  const engrave = async () => {
    if (busy || done) return;
    const name = normalizeSignature(draft);
    if (!name) {
      setError(pick(COPY.invalid, locale));
      return;
    }
    hapticTap();
    setBusy(true);
    setError(null);
    inputRef.current?.blur();
    const minDelay = new Promise((resolve) => window.setTimeout(resolve, reduceMotion ? 0 : 800));
    let result: { signature: string; number: number | null } | null = null;
    if (demo) {
      result = { signature: name, number: demoNumber };
    } else {
      const res = await signWallOfFame(name);
      if (res.ok === true) result = { signature: res.signature, number: res.number };
      else setError(failText(res.reason));
    }
    await minDelay;
    setBusy(false);
    if (!result) return;
    hapticHeavy();
    playFinalTotalSettleSound();
    window.setTimeout(hapticSuccess, 400);
    onSigned(result.signature, result.number);
    setDone(result);
  };

  return (
    <motion.div
      className="hof-sign"
      role="dialog"
      aria-modal="true"
      aria-label={pick(COPY.signTitle, locale)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      transition={{ duration: 0.3 }}
    >
      {done && !reduceMotion ? <BillionCelebration durationMs={2400} /> : null}
      <span className="hof-sign__spot" aria-hidden />
      <AnimatePresence mode="wait">
        {done ? (
          <motion.div
            key="done"
            className="hof-sign__card is-done"
            initial={reduceMotion ? false : { opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="hof-sign__kicker">{pick(COPY.welcome, locale)}</p>
            <p className="hof-sign__signed">{done.signature}</p>
            {done.number != null ? (
              <p className="hof-sign__lead">{fill(pick(COPY.welcomeSub, locale), { n: done.number.toLocaleString('en-US') })}</p>
            ) : null}
            <button
              type="button"
              className="hof-btn hof-btn--primary hof-btn--wide"
              onClick={() => {
                hapticLight();
                playUiConfirmSound();
                onDone(done.number);
              }}
            >
              {pick(COPY.seeWall, locale)}
            </button>
          </motion.div>
        ) : (
          <motion.div
            key="form"
            className={`hof-sign__card${busy ? ' is-busy' : ''}`}
            initial={reduceMotion ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.18 } }}
            transition={{ duration: 0.45, ease: [0.25, 1, 0.5, 1] }}
          >
            <p className="hof-sign__kicker">{pick(COPY.signKicker, locale)}</p>
            <h2 className="hof-sign__title">{pick(COPY.signTitle, locale)}</h2>
            <p className="hof-sign__lead">{pick(COPY.signLead, locale)}</p>
            <label className="hof-sign__pad" onClick={() => inputRef.current?.focus()}>
              <span className={`hof-sign__preview${draft ? '' : ' is-empty'}`} aria-hidden>
                {draft || pick(COPY.placeholder, locale)}
              </span>
              <input
                ref={inputRef}
                className="hof-sign__input"
                value={draft}
                maxLength={SIGNATURE_MAX}
                aria-label={pick(COPY.inputLabel, locale)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="words"
                spellCheck={false}
                enterKeyHint="done"
                disabled={busy}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void engrave();
                }}
              />
              <span className="hof-sign__line" aria-hidden />
              <span className="hof-sign__count">
                {draft.length}/{SIGNATURE_MAX}
              </span>
            </label>
            {username ? <p className="hof-sign__fine">{fill(pick(COPY.shownWith, locale), { user: username })}</p> : null}
            <p className={`hof-sign__fine${error ? ' is-error' : ''}`} role={error ? 'alert' : undefined}>
              {error ?? pick(COPY.permanent, locale)}
            </p>
            <button
              type="button"
              className="hof-btn hof-btn--primary hof-btn--wide"
              disabled={!valid || busy}
              onClick={() => void engrave()}
            >
              {busy ? pick(COPY.engraving, locale) : pick(COPY.engrave, locale)}
            </button>
            <button
              type="button"
              className="hof-sign__cancel"
              disabled={busy}
              onClick={() => {
                playUiBackSound();
                onCancel();
              }}
            >
              {pick(COPY.cancel, locale)}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function WallBankProgress({
  bank,
  fill,
  pct,
  inducted,
}: {
  bank: number;
  fill: number;
  pct: number;
  inducted: boolean;
}) {
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    if (getPrefersReducedMotion()) {
      setDrawn(fill);
      return;
    }
    const id = window.requestAnimationFrame(() => setDrawn(fill));
    return () => window.cancelAnimationFrame(id);
  }, [fill]);

  const pctLabel = Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
  const shownBank = inducted ? WALL_OF_FAME_GOAL : Math.max(0, bank);

  return (
    <section className="hof-progress" aria-label={inducted ? 'Wall of Fame inducted' : `Bank progress ${pctLabel}`}>
      <div className="hof-progress__top">
        <span>Your progress</span>
        <strong>{inducted ? 'Inducted' : pctLabel}</strong>
      </div>
      <div className="hof-meter hof-progress__rail" aria-hidden>
        <span className="hof-meter__fill hof-progress__fill" style={{ ['--p' as string]: drawn }} />
      </div>
      <div className="hof-progress__ends">
        <span>{formatWallBank(shownBank)}</span>
        <span>$1B</span>
      </div>
    </section>
  );
}
