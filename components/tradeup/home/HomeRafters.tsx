'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEventHandler,
  type PointerEventHandler,
} from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import { fetchWallPage, type WallEntry } from '@/lib/account/wallOfFameCloud';
import { formatCash } from '@/lib/tradeup/bank';
import { playBannerSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { previewWall, WALL_OF_FAME_GOAL } from '@/lib/tradeup/wallOfFame';

gsap.registerPlugin(useGSAP);

const SEEN_KEY = 'oneb_home_banner_seen_v1';
const LEGEND_SLOTS = 4;
/** Slot centres across the rafters (fraction of hoist width), outermost first per side. */
const LEGEND_X = [0.09, 0.25, 0.75, 0.91];
const MILESTONES = [250_000_000, 500_000_000, 750_000_000];
const YOU_RATIO = 360 / 757;
const LEGEND_RATIO = 260 / 486;

type Geom = { w: number; h: number; band: number; mineW: number; mineH: number; legW: number; legH: number; travel: number };

function readSeen(): number | null {
  try {
    const v = Number(localStorage.getItem(SEEN_KEY));
    return Number.isFinite(v) && v >= 0 && localStorage.getItem(SEEN_KEY) != null ? v : null;
  } catch {
    return null;
  }
}

function writeSeen(v: number) {
  try {
    localStorage.setItem(SEEN_KEY, String(Math.round(v)));
  } catch {
    /* private mode */
  }
}

/** Banner-face money: $0 · $48K · $9.5M · $145M · $1B. */
function compactCash(n: number): string {
  const v = Math.max(0, n);
  if (v >= 1e9) return `$${Number((v / 1e9).toFixed(v >= 1e10 ? 0 : 2))}B`;
  if (v >= 1e8) return `$${Math.floor(v / 1e6)}M`;
  if (v >= 1e6) return `$${Number((Math.floor(v / 1e5) / 10).toFixed(1))}M`;
  if (v >= 1e3) return `$${Math.floor(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}

/** Banner height (0 floor → 1 rafters) for a Bank value. Eased so early Bank visibly moves it. */
function lift(v: number): number {
  return Math.pow(Math.min(1, Math.max(0, v / WALL_OF_FAME_GOAL)), 0.6);
}

/** Em size that keeps the longest word of `name` on one line of a banner face. */
function fitName(name: string, fits: number, max: number): string {
  const longest = Math.max(1, ...name.split(/\s+/).map((w) => w.length));
  return `${Math.max(0.6, Math.min(max, fits / longest)).toFixed(2)}em`;
}

function measure(el: HTMLElement): Geom | null {
  const w = el.clientWidth;
  const h = el.clientHeight;
  if (!w || !h) return null;
  const band = Math.round(Math.min(46, Math.max(36, h * 0.13)));
  const free = h - band;
  const mineH = Math.round(Math.min(free * 0.52, (w * 0.25) / YOU_RATIO));
  const legH = Math.round(Math.min(free * 0.42, (w * 0.15) / LEGEND_RATIO, mineH * 0.82));
  return {
    w,
    h,
    band,
    mineH,
    mineW: Math.round(mineH * YOU_RATIO),
    legH,
    legW: Math.round(legH * LEGEND_RATIO),
    travel: Math.max(0, free - mineH - 4),
  };
}

interface HomeRaftersProps {
  /** Splash is gone — the hoist runs once the hero has landed. */
  revealed?: boolean;
  /** Home is the visible hub tab — the banner only climbs where the player can see it. */
  active?: boolean;
  onOpenBoard?: MouseEventHandler<HTMLButtonElement>;
  onOpenWall?: MouseEventHandler<HTMLButtonElement>;
  onPressIn?: PointerEventHandler<HTMLButtonElement>;
  onPressOut?: PointerEventHandler<HTMLButtonElement>;
}

/**
 * Home hero — "Raise Your Banner". Wall of Fame legends hang in the rafters; the player's own
 * banner hangs on a cable below them, as high as their Bank is toward $1B. A Bank gain winches
 * it up (with the count-up) the next time Home is on screen. Tap your banner to tug it.
 */
export function HomeRafters({
  revealed = true,
  active = true,
  onOpenBoard,
  onOpenWall,
  onPressIn,
  onPressOut,
}: HomeRaftersProps) {
  const { t } = useLocale();
  const { state } = useAccountAuth();
  const balance = useBankBalance(state.status);
  const pending = balance == null;
  const bank = pending ? 0 : balance;
  const made = !pending && bank >= WALL_OF_FAME_GOAL;
  const name = state.status === 'permanent' ? state.profile.username : t('home.hoistYou');

  const rootRef = useRef<HTMLDivElement>(null);
  const hoistRef = useRef<HTMLDivElement>(null);
  const [geom, setGeom] = useState<Geom | null>(null);
  const geomRef = useRef<Geom | null>(null);
  geomRef.current = geom;
  const [legends, setLegends] = useState<WallEntry[]>([]);
  const [delta, setDelta] = useState(0);
  /** The value the banner currently shows (tween proxy). */
  const shown = useRef<{ v: number } | null>(null);
  const hoistTween = useRef<gsap.core.Tween | null>(null);
  const hoisted = useRef(false);

  useLayoutEffect(() => {
    const el = hoistRef.current;
    if (!el) return;
    const apply = () => {
      const next = measure(el);
      if (!next) return;
      setGeom((cur) =>
        cur && cur.w === next.w && cur.h === next.h ? cur : next,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchWallPage(0, LEGEND_SLOTS).then((res) => {
      if (cancelled) return;
      const real = res.ok ? res.page.entries : [];
      setLegends(real.length ? real : previewWall(LEGEND_SLOTS));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Writes the banner height + readout for value `v`. */
  const paint = (v: number) => {
    const root = rootRef.current;
    const g = geomRef.current;
    if (!root || !g) return;
    const mine = root.querySelector<HTMLElement>('.rh11-mine');
    if (mine) gsap.set(mine, { y: (1 - lift(v)) * g.travel });
    const value = root.querySelector<HTMLElement>('.rh11-readout__value');
    if (value) value.textContent = pending ? '—' : formatCash(v);
    const face = root.querySelector<HTMLElement>('.rh11-mine__amt');
    if (face) face.textContent = compactCash(v);
    const toGo = root.querySelector<HTMLElement>('.rh11-readout__togo-amt');
    if (toGo) toGo.textContent = formatCash(Math.max(0, WALL_OF_FAME_GOAL - v));
  };

  const { contextSafe } = useGSAP(
    () => {
      if (!geom) return;
      if (!shown.current) shown.current = { v: Math.min(readSeen() ?? 0, bank) };
      const proxy = shown.current;
      if (pending) {
        paint(proxy.v);
        return;
      }
      if (!revealed) {
        paint(proxy.v);
        return;
      }
      if (!active && proxy.v !== bank) {
        // Hold the old height until Home is on screen so the climb is seen, not missed.
        paint(proxy.v);
        return;
      }
      if (proxy.v > bank) proxy.v = bank;
      const from = proxy.v;
      if (getPrefersReducedMotion() || from === bank) {
        proxy.v = bank;
        paint(bank);
        writeSeen(bank);
        return;
      }
      const gain = bank - from;
      const climb = (lift(bank) - lift(from)) * geom.travel;
      const duration = Math.min(2.4, 1.2 + climb / 160);
      hoistTween.current?.kill();
      const delay = hoisted.current ? 0.45 : 1.2;
      hoisted.current = true;
      hoistTween.current = gsap.to(proxy, {
        v: bank,
        duration,
        delay,
        ease: 'power3.inOut',
        onStart: () => {
          if (from > 0) setDelta(gain);
          playBannerSound('ratchet', 4 + climb / 14);
        },
        onUpdate: () => paint(proxy.v),
        onComplete: () => {
          writeSeen(bank);
          const mine = rootRef.current?.querySelector('.rh11-mine__sway');
          if (mine && !getPrefersReducedMotion()) {
            gsap.fromTo(mine, { rotation: 2.4 }, { rotation: 0, duration: 1.4, ease: 'elastic.out(1, 0.3)' });
          }
        },
      });
    },
    { scope: rootRef, dependencies: [geom, revealed, active, pending, bank] },
  );

  /* Legends breathe in the arena air; paused off-tab. */
  const idle = useRef<gsap.core.Timeline | null>(null);
  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      const cloths = gsap.utils.toArray<HTMLElement>('.rh11-legend__cloth', rootRef.current);
      if (!cloths.length) return;
      const tl = gsap.timeline({ paused: true });
      cloths.forEach((el, i) => {
        tl.to(
          el,
          { rotation: i % 2 ? 1.1 : -1.1, duration: 2.6 + i * 0.35, ease: 'sine.inOut', yoyo: true, repeat: -1 },
          i * 0.4,
        );
      });
      idle.current = tl;
      if (active) tl.play();
      return () => {
        idle.current = null;
      };
    },
    { scope: rootRef, dependencies: [legends.length] },
  );
  useEffect(() => {
    if (active) idle.current?.play();
    else idle.current?.pause();
  }, [active]);

  useEffect(() => {
    if (!delta) return;
    const id = window.setTimeout(() => setDelta(0), 4200);
    return () => window.clearTimeout(id);
  }, [delta]);

  const tug = contextSafe(() => {
    hapticLight();
    playBannerSound('tug');
    if (made) return;
    const root = rootRef.current;
    const sway = root?.querySelector<HTMLElement>('.rh11-mine__sway');
    if (!sway || getPrefersReducedMotion()) return;
    gsap
      .timeline({ overwrite: 'auto' })
      .to(sway, { y: 10, scaleY: 1.025, duration: 0.12, ease: 'power2.out' })
      .to(sway, { y: 0, scaleY: 1, duration: 0.9, ease: 'elastic.out(1.1, 0.32)' })
      .fromTo(sway, { rotation: -3.2 }, { rotation: 0, duration: 1.6, ease: 'elastic.out(1, 0.25)' }, 0.06);
  });

  const [toGoPre = '', toGoPost = ''] = t('home.hoistToGo', { amount: '\u0000' }).split('\u0000');
  const pct = Math.floor(Math.min(1, bank / WALL_OF_FAME_GOAL) * 100);
  const vars = geom
    ? ({
        '--band': `${geom.band}px`,
        '--mine-w': `${geom.mineW}px`,
        '--mine-h': `${geom.mineH}px`,
        '--leg-w': `${geom.legW}px`,
        '--leg-h': `${geom.legH}px`,
      } as CSSProperties)
    : undefined;

  const slots = Array.from({ length: LEGEND_SLOTS }, (_, i) => legends[i] ?? null);

  return (
    <div
      ref={rootRef}
      className={`rh11${pending ? ' is-pending' : ''}${made ? ' is-made' : ''}${geom ? ' is-measured' : ''}`}
      style={vars}
    >
      <div ref={hoistRef} className="rh11-hoist">
        <button
          type="button"
          className="rh11-plate rh9-press"
          onClick={onOpenWall}
          onPointerDown={onPressIn}
          onPointerUp={onPressOut}
          onPointerLeave={onPressOut}
          onPointerCancel={onPressOut}
        >
          <span className="rh11-plate__face" aria-hidden />
          <span className="rh11-plate__title">{t('home.wallOfFame')}</span>
          <span className="rh11-plate__sub">{t('home.hoistClub')}</span>
        </button>

        <ul className="rh11-legends">
          {slots.map((entry, i) => (
            <li
              key={i}
              className={`rh11-legend${entry ? '' : ' is-open'}`}
              style={{ '--x': LEGEND_X[i] } as CSSProperties}
            >
              <button
                type="button"
                className="rh11-legend__btn"
                aria-label={entry ? `${t('home.wallOfFame')}: ${entry.signature}` : t('home.wallOfFame')}
                onClick={onOpenWall}
              >
                <span className="rh11-legend__wire" aria-hidden />
                <span className="rh11-legend__cloth">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/images/home-v11/banner-legend.webp" alt="" width={260} height={486} draggable={false} />
                  <span className="rh11-legend__face" aria-hidden>
                    <span className="rh11-legend__no">No. {entry ? entry.number : i + 1}</span>
                    <span
                      className="rh11-legend__name"
                      style={{ '--name-size': fitName(entry?.signature ?? t('home.hoistOpen'), 8, 1.15) } as CSSProperties}
                    >
                      {entry ? entry.signature : t('home.hoistOpen')}
                    </span>
                    <span className="rh11-legend__amt">$1B</span>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="rh11-track" aria-hidden>
          {geom
            ? MILESTONES.map((m) => (
                <span
                  key={m}
                  className={`rh11-track__mark${bank >= m ? ' is-passed' : ''}`}
                  style={{ top: geom.band + (1 - lift(m)) * geom.travel - 12 }}
                >
                  {compactCash(m)}
                </span>
              ))
            : null}
        </div>

        <div className="rh11-mine">
          <span className="rh11-mine__cable" aria-hidden />
          <button
            type="button"
            className="rh11-mine__btn"
            aria-label={t('home.hoistBannerLabel', { pct })}
            onClick={made ? onOpenWall : tug}
          >
            <span className="rh11-mine__sway">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/home-v11/banner-you.webp" alt="" width={360} height={757} draggable={false} />
              <span className="rh11-mine__face" aria-hidden>
                <span className="rh11-mine__kicker">1B RUN</span>
                <span className="rh11-mine__name" style={{ fontSize: fitName(name, 10.5, 1.7) }}>
                  {name}
                </span>
                <span className="rh11-mine__rule" />
                <span className="rh11-mine__amt">{pending ? '—' : compactCash(0)}</span>
              </span>
            </span>
          </button>
        </div>
      </div>

      <button
        type="button"
        className="rh11-readout rh9-press"
        aria-label={t('home.bankProgressLabel')}
        onClick={made ? onOpenWall : onOpenBoard}
        onPointerDown={onPressIn}
        onPointerUp={onPressOut}
        onPointerLeave={onPressOut}
        onPointerCancel={onPressOut}
      >
        <span className="rh11-readout__label">{t('home.hoistBank')}</span>
        <span className="rh11-readout__value">{pending ? '—' : formatCash(0)}</span>
        <span className="rh11-readout__togo">
          {made ? (
            t('home.hoistMade')
          ) : (
            <>
              {toGoPre}
              <span className="rh11-readout__togo-amt">{formatCash(WALL_OF_FAME_GOAL)}</span>
              {toGoPost}
            </>
          )}
        </span>
        {delta > 0 ? (
          <span key={delta} className="rh11-readout__delta">
            +{formatCash(delta)}
          </span>
        ) : null}
      </button>
    </div>
  );
}
