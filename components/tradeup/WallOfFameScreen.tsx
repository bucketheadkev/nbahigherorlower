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
  type CSSProperties,
  type UIEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import { useProfileIcons } from '@/hooks/useProfileIcons';
import { useProgression } from '@/hooks/useProgression';
import {
  fetchMyWallStatus,
  fetchWallPage,
  signWallOfFame,
  type MyWallStatus,
  type SignFailure,
  type WallEntry,
} from '@/lib/account/wallOfFameCloud';
import { formatCash, readBankPreview } from '@/lib/tradeup/bank';
import {
  playFinalTotalSettleSound,
  playUiBackSound,
  playUiConfirmSound,
  playWallEnterSound,
  playWallTapSound,
} from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { DEFAULT_PROFILE_ICON, type ProfileIconId } from '@/lib/tradeup/progression/config';
import {
  isWallPreview,
  normalizeSignature,
  previewWall,
  qualifiesForWall,
  SIGNATURE_MAX,
  WALL_OF_FAME_GOAL,
} from '@/lib/tradeup/wallOfFame';
import { AccountAuthSheet } from './AccountAuthSheet';
import { BillionCelebration } from './BillionCelebration';
import { LeaderboardBackdrop } from './LeaderboardBackdrop';
import { ProfileEmblem } from './progression/ProfileEmblem';

const signatureFont = localFont({
  src: '../../node_modules/@fontsource/mr-dafoe/files/mr-dafoe-latin-400-normal.woff2',
  display: 'swap',
  variable: '--font-signature',
});

type Copy = { en: string; es: string };

const COPY = {
  back: { en: 'Back', es: 'Atrás' },
  kicker: { en: 'Immortalized at $1B', es: 'Inmortalizados en $1B' },
  title: { en: 'Wall of Fame', es: 'Muro de la Fama' },
  lede: {
    en: 'Reach $1,000,000,000 in Bank Money and your name goes up here — permanently.',
    es: 'Llega a $1,000,000,000 de Dinero del Banco y tu nombre quedará aquí para siempre.',
  },
  inducted: { en: 'Inducted', es: 'Inducidos' },
  goal: { en: 'Goal', es: 'Meta' },
  section: { en: 'No. {a} – {b}', es: 'N.º {a} – {b}' },
  firstNo: { en: 'No. 001', es: 'N.º 001' },
  firstTitle: { en: 'Unclaimed', es: 'Sin reclamar' },
  firstCopy: {
    en: 'No player has reached $1B Bank Money yet. The first name on this wall stays first forever.',
    es: 'Nadie ha llegado a $1B de Dinero del Banco. El primer nombre en este muro será el primero para siempre.',
  },
  firstCta: { en: 'Be the first', es: 'Sé el primero' },
  loading: { en: 'Opening the wall…', es: 'Abriendo el muro…' },
  offline: { en: 'The Wall of Fame is coming online.', es: 'El Muro de la Fama está por abrir.' },
  inductedOn: { en: 'Inducted', es: 'Inducido' },
  achievement: { en: 'Achievement', es: 'Logro' },
  achievementValue: { en: '$1,000,000,000 Bank', es: 'Banco de $1,000,000,000' },
  signatureLabel: { en: 'Signature', es: 'Firma' },
  you: { en: 'You', es: 'Tú' },
  founder: { en: 'Founder', es: 'Fundador' },
  toTop: { en: 'Back to top', es: 'Volver arriba' },
  progressLabel: { en: 'Your Bank', es: 'Tu Banco' },
  toGo: { en: '{amount} to go', es: 'Faltan {amount}' },
  eligibleTitle: { en: 'Your place is waiting', es: 'Tu lugar te espera' },
  eligibleSub: { en: 'You built a $1,000,000,000 Bank.', es: 'Construiste un Banco de $1,000,000,000.' },
  signCta: { en: 'Sign the wall', es: 'Firma el muro' },
  signedTitle: { en: 'You’re No. {n} on the wall', es: 'Eres el N.º {n} del muro' },
  signedTitleNoNum: { en: 'You’re on the wall', es: 'Estás en el muro' },
  findMe: { en: 'Find me', es: 'Ver mi lugar' },
  guestTitle: { en: 'You reached $1,000,000,000', es: 'Llegaste a $1,000,000,000' },
  guestSub: { en: 'Create an account to sign the public wall.', es: 'Crea una cuenta para firmar el muro público.' },
  guestCta: { en: 'Create account', es: 'Crear cuenta' },
  // Signing experience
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

const PAGE = 120;
/** Inductees are grouped into numbered sections so a wall of thousands stays easy to scan. */
const SECTION = 100;
const FOUNDERS = 3;

function pick(copy: Copy, locale: string): string {
  return locale === 'es' ? copy.es : copy.en;
}

function fill(text: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), text);
}

function plateNo(n: number): string {
  return n < 1000 ? String(n).padStart(3, '0') : n.toLocaleString('en-US');
}

function formatDate(iso: string, locale: string, long: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale === 'es' ? 'es-US' : 'en-US', long
    ? { month: 'long', day: 'numeric', year: 'numeric' }
    : { month: 'short', year: 'numeric' });
}

interface WallOfFameScreenProps {
  open: boolean;
  /** Signed-in 1B Run username, or null for guests. */
  username: string | null;
  permanent: boolean;
  bankBalance: number;
  onClose: () => void;
  onSignIn?: () => void;
  /** Force sample-wall preview (home CTA) without ?wallPreview=1. */
  preview?: boolean;
}

/** Full-screen overlay version (legacy Home entry point). */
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

/** Bottom-nav Wall of Fame tab — the live public wall inline in the hub (never demo data). */
export const WallOfFamePage = memo(function WallOfFamePage({ active = true }: { active?: boolean }) {
  const { state, setState } = useAccountAuth();
  const bank = useBankBalance(state.status) ?? 0;
  const [sheetOpen, setSheetOpen] = useState(false);
  const permanent = state.status === 'permanent';
  const username = permanent ? state.profile.username : null;
  return (
    <div className={`tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub wb-screen wfp ${signatureFont.variable}`}>
      <LeaderboardBackdrop />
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

function HallOfFame({ active, username, permanent, bank, onSignIn, onBack, preview = false }: HallOfFameProps) {
  const { locale } = useLocale();
  const reduceMotion = getPrefersReducedMotion();
  const progression = useProgression();
  // Defer URL preview flags so SSR and first client paint match (no window reads in render).
  const [queryWallPreview, setQueryWallPreview] = useState(false);
  const [bankPreview, setBankPreview] = useState(false);
  const [flagsReady, setFlagsReady] = useState(false);
  useEffect(() => {
    setQueryWallPreview(isWallPreview());
    setBankPreview(readBankPreview() != null);
    setFlagsReady(true);
  }, []);
  const wallPreview = preview || queryWallPreview;
  const demo = wallPreview || bankPreview;
  const demoEntries = useMemo(() => (wallPreview ? previewWall(1500) : []), [wallPreview]);

  const [entries, setEntries] = useState<WallEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  const [status, setStatus] = useState<MyWallStatus | null>(null);
  const [signing, setSigning] = useState(false);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [openNo, setOpenNo] = useState<number | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [enterKey, setEnterKey] = useState(0);
  const loadingRef = useRef(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const entriesRef = useRef<WallEntry[]>([]);
  entriesRef.current = entries;
  const demoSigned = useRef(false);
  const wasActive = useRef(false);
  const scrollTick = useRef(0);
  /** Explicit QA override only (?wallPreview=1) — the home CTA's `preview` never forces eligibility. */
  const forceEligible = queryWallPreview;

  const iconFor = useProfileIcons(useMemo(() => entries.map((e) => e.username), [entries]));

  // Replay the entrance (and its chime) every time the tab comes into view.
  useEffect(() => {
    if (active && !wasActive.current) {
      setEnterKey((k) => k + 1);
      playWallEnterSound();
    }
    wasActive.current = active;
  }, [active]);

  const loadMore = useCallback(async (): Promise<WallEntry[]> => {
    if (loadingRef.current) return [];
    loadingRef.current = true;
    // The ref is updated synchronously so back-to-back calls page forward instead of repeating.
    const append = (next: WallEntry[]) => {
      const seen = new Set(entriesRef.current.map((e) => e.number));
      const merged = [...entriesRef.current, ...next.filter((e) => !seen.has(e.number))].sort((a, b) => a.number - b.number);
      entriesRef.current = merged;
      setEntries(merged);
    };
    try {
      const offset = entriesRef.current.length;
      if (demo) {
        const next = demoEntries.slice(offset, offset + PAGE);
        append(next);
        setTotal(demoEntries.length + (demoSigned.current ? 1 : 0));
        return next;
      }
      const result = await fetchWallPage(offset, PAGE);
      if (result.ok === false) {
        if (result.reason === 'unavailable') setOffline(true);
        return [];
      }
      setTotal(result.page.total);
      append(result.page.entries);
      return result.page.entries;
    } finally {
      loadingRef.current = false;
      setLoaded(true);
    }
  }, [demo, demoEntries]);

  useEffect(() => {
    if (!flagsReady) return;
    void loadMore();
    if (demo) {
      // Demo induction is derived live from `bank` below (never stamped from a stale balance).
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
    // Loads once per mount, after the URL preview flags are known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flagsReady]);

  // Infinite wall: fetch the next page well before the bottom comes into view.
  const hasMore = entries.length < total;
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((i) => i.isIntersecting)) void loadMore();
      },
      { root: frameRef.current, rootMargin: '900px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadMore, enterKey]);

  useEffect(() => {
    if (!onBack) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !signing) onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, signing]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const top = event.currentTarget.scrollTop;
    if (scrollTick.current) return;
    scrollTick.current = requestAnimationFrame(() => {
      scrollTick.current = 0;
      setScrolled(top > 900);
    });
  };

  const scrollToTop = () => {
    hapticLight();
    playUiBackSound();
    frameRef.current?.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  const findMine = useCallback(
    async (number: number) => {
      let guard = 0;
      while (entriesRef.current.length < number && guard < 60) {
        const next = await loadMore();
        if (next.length === 0) break;
        guard += 1;
      }
      setHighlight(number);
      setOpenNo(number);
      window.setTimeout(() => {
        frameRef.current
          ?.querySelector(`[data-number="${number}"]`)
          ?.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
      }, 60);
    },
    [loadMore, reduceMotion],
  );

  const togglePlate = (number: number) => {
    hapticLight();
    playWallTapSound();
    setOpenNo((cur) => (cur === number ? null : number));
  };

  const signed = Boolean(status?.signature);
  // Eligible copy only when the backend says inducted (permanent) — or, in demo/preview,
  // when the visible bank actually reached $1B. Never when bank < 1B without induction.
  const inducted = demo
    ? forceEligible || (permanent && qualifiesForWall(bank)) || signed
    : Boolean(status?.inductedAt);
  const eligible = inducted && !signed;
  const guestQualified = !permanent && !forceEligible && qualifiesForWall(bank);
  const pct = Math.min(1, Math.max(0, bank / WALL_OF_FAME_GOAL));
  const toGo = formatCash(Math.max(0, WALL_OF_FAME_GOAL - bank));

  const onSigned = (signature: string, number: number | null) => {
    setStatus((cur) => ({
      inductedAt: cur?.inductedAt ?? new Date().toISOString(),
      signature,
      signedAt: new Date().toISOString(),
      number,
    }));
    if (number != null) {
      const mine: WallEntry = { number, signature, username: username ?? signature, signedAt: new Date().toISOString() };
      setTotal((t) => Math.max(t + 1, number));
      if (demo) demoSigned.current = true;
      // The page already holding your number shows you right away; otherwise Find loads it.
      const cur = entriesRef.current;
      if (cur.length >= number - 1) {
        const merged = [...cur.filter((e) => e.number !== number), mine].sort((a, b) => a.number - b.number);
        entriesRef.current = merged;
        setEntries(merged);
      }
    }
  };

  const sections = useMemo(() => {
    const out: { start: number; end: number; items: WallEntry[] }[] = [];
    for (const entry of entries) {
      const start = Math.floor((entry.number - 1) / SECTION) * SECTION + 1;
      let sec = out[out.length - 1];
      if (!sec || sec.start !== start) {
        sec = { start, end: start + SECTION - 1, items: [] };
        out.push(sec);
      }
      sec.items.push(entry);
    }
    return out;
  }, [entries]);

  const meter = (
    <div className="hof-meter" style={{ '--p': pct } as CSSProperties} aria-hidden>
      <span className="hof-meter__fill" />
    </div>
  );

  let dock = null;
  if (offline && !demo) {
    dock = <p className="hof-dock__note">{pick(COPY.offline, locale)}</p>;
  } else if (signed && status) {
    dock = (
      <div className="hof-dock__row">
        <div className="hof-dock__copy">
          <strong>
            {status.number != null
              ? fill(pick(COPY.signedTitle, locale), { n: status.number.toLocaleString('en-US') })
              : pick(COPY.signedTitleNoNum, locale)}
          </strong>
          <span className="hof-dock__sig">{status.signature}</span>
        </div>
        {status.number != null ? (
          <button
            type="button"
            className="hof-btn hof-btn--ghost"
            onClick={() => {
              hapticLight();
              playUiConfirmSound();
              void findMine(status.number!);
            }}
          >
            {pick(COPY.findMe, locale)}
          </button>
        ) : null}
      </div>
    );
  } else if (eligible) {
    dock = (
      <div className="hof-dock__row">
        <div className="hof-dock__copy">
          <strong>{pick(COPY.eligibleTitle, locale)}</strong>
          <span>{pick(COPY.eligibleSub, locale)}</span>
        </div>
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
      </div>
    );
  } else if (guestQualified) {
    dock = (
      <div className="hof-dock__row">
        <div className="hof-dock__copy">
          <strong>{pick(COPY.guestTitle, locale)}</strong>
          <span>{pick(COPY.guestSub, locale)}</span>
        </div>
        {onSignIn ? (
          <button type="button" className="hof-btn hof-btn--primary" onClick={onSignIn}>
            {pick(COPY.guestCta, locale)}
          </button>
        ) : null}
      </div>
    );
  } else {
    dock = (
      <div className="hof-dock__progress">
        <div className="hof-dock__progress-row">
          <span>{pick(COPY.progressLabel, locale)}</span>
          <strong>{formatCash(bank)}</strong>
        </div>
        {meter}
        <div className="hof-dock__progress-row hof-dock__progress-row--meta">
          <span>{fill(pick(COPY.toGo, locale), { amount: toGo })}</span>
          <span className="hof-dock__pct">{Math.floor(pct * 100)}%</span>
        </div>
      </div>
    );
  }

  const empty = loaded && entries.length === 0;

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

      <div ref={frameRef} className="hof__scroll" onScroll={onScroll}>
        <div key={enterKey} className={`hof__stage${reduceMotion ? '' : ' is-entering'}`}>
          <header className="hof-head">
            <span className="hof-head__spot" aria-hidden />
            <p className="hof-head__kicker">{pick(COPY.kicker, locale)}</p>
            <h1 className="hof-head__title">{pick(COPY.title, locale)}</h1>
            <p className="hof-head__lede">{pick(COPY.lede, locale)}</p>
            <div className="hof-head__meta">
              <span className="hof-stat">
                <span className="hof-stat__label">{pick(COPY.inducted, locale)}</span>
                <strong className="hof-stat__value">{loaded ? total.toLocaleString('en-US') : '—'}</strong>
              </span>
              <span className="hof-stat hof-stat--goal">
                <span className="hof-stat__label">{pick(COPY.goal, locale)}</span>
                <strong className="hof-stat__value">$1B</strong>
              </span>
            </div>
          </header>

          {!loaded ? (
            <p className="hof-note">{pick(COPY.loading, locale)}</p>
          ) : empty ? (
            offline && !demo ? (
              <p className="hof-note">{pick(COPY.offline, locale)}</p>
            ) : (
              <div className="hof-empty">
                <div className="hof-first">
                  <span className="hof-first__rim" aria-hidden />
                  <div className="hof-first__inner">
                    <span className="hof-first__no" aria-hidden>001</span>
                    <p className="hof-first__label">{pick(COPY.firstNo, locale)}</p>
                    <p className="hof-first__title">{pick(COPY.firstTitle, locale)}</p>
                    <p className="hof-first__copy">{pick(COPY.firstCopy, locale)}</p>
                    <span className="hof-first__cta">{pick(COPY.firstCta, locale)}</span>
                  </div>
                </div>
                <ol className="hof-ghosts" aria-hidden>
                  {[2, 3, 4].map((n) => (
                    <li key={n} className="hof-ghost" style={{ '--i': n } as CSSProperties}>
                      <span className="hof-plate__no">{plateNo(n)}</span>
                      <span className="hof-ghost__dot" />
                      <span className="hof-ghost__line" />
                    </li>
                  ))}
                </ol>
              </div>
            )
          ) : (
            <section className="hof-wall" aria-label={pick(COPY.title, locale)}>
              {sections.map((sec, si) => (
                <div key={sec.start} className="hof-sec">
                  <h2 className="hof-sec__head">
                    <span>{fill(pick(COPY.section, locale), { a: sec.start.toLocaleString('en-US'), b: sec.end.toLocaleString('en-US') })}</span>
                    <span className="hof-sec__rule" aria-hidden />
                  </h2>
                  <ol className="hof-list">
                    {sec.items.map((entry, i) => {
                      const mine = signed && status?.number === entry.number;
                      const open = openNo === entry.number;
                      const founder = entry.number <= FOUNDERS;
                      const icon: ProfileIconId =
                        (mine ? progression.icon : iconFor(entry.username)) ?? DEFAULT_PROFILE_ICON;
                      return (
                        <li
                          key={entry.number}
                          data-number={entry.number}
                          className={`hof-plate${mine ? ' is-you' : ''}${founder ? ' is-founder' : ''}${open ? ' is-open' : ''}${
                            highlight === entry.number ? ' is-found' : ''
                          }`}
                          style={{ '--i': si === 0 ? Math.min(i, 12) : 0 } as CSSProperties}
                        >
                          <button
                            type="button"
                            className="hof-plate__btn"
                            aria-expanded={open}
                            onClick={() => togglePlate(entry.number)}
                          >
                            <span className="hof-plate__no">{plateNo(entry.number)}</span>
                            <ProfileEmblem icon={icon} className="hof-plate__icon" />
                            <span className="hof-plate__who">
                              <strong className="hof-plate__name">
                                {entry.username}
                                {mine ? <em className="hof-tag hof-tag--you">{pick(COPY.you, locale)}</em> : null}
                                {founder && !mine ? <em className="hof-tag">{pick(COPY.founder, locale)}</em> : null}
                              </strong>
                              <span className="hof-plate__sig">{entry.signature}</span>
                            </span>
                            <span className="hof-plate__when">{formatDate(entry.signedAt, locale, false)}</span>
                          </button>
                          {open ? (
                            <dl className="hof-plate__detail">
                              <div>
                                <dt>{pick(COPY.inductedOn, locale)}</dt>
                                <dd>{formatDate(entry.signedAt, locale, true) || '—'}</dd>
                              </div>
                              <div>
                                <dt>{pick(COPY.achievement, locale)}</dt>
                                <dd className="is-money">{pick(COPY.achievementValue, locale)}</dd>
                              </div>
                            </dl>
                          ) : null}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ))}
              {hasMore ? <div ref={sentinelRef} className="hof-more" aria-hidden /> : null}
            </section>
          )}
        </div>

        <div className="hof-dock">{dock}</div>
      </div>

      <button
        type="button"
        className={`hof-top${scrolled ? ' is-on' : ''}`}
        aria-label={pick(COPY.toTop, locale)}
        tabIndex={scrolled ? 0 : -1}
        onClick={scrollToTop}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d="M2 7.5 6 3.5l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {createPortal(
        <div className={`hof-sign-host ${signatureFont.variable}`}>
          <AnimatePresence>
            {signing ? (
              <SignTheWall
                key="sign"
                username={username}
                icon={progression.icon}
                demo={demo}
                demoNumber={total + 1}
                onCancel={() => setSigning(false)}
                onSigned={onSigned}
                onDone={(number) => {
                  setSigning(false);
                  if (number != null) void findMine(number);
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

/* ── The signing experience ── */

function SignTheWall({
  username,
  icon,
  demo,
  demoNumber,
  onCancel,
  onSigned,
  onDone,
}: {
  username: string | null;
  icon: ProfileIconId;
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
            <ProfileEmblem icon={icon} large className="hof-sign__emblem" />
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
