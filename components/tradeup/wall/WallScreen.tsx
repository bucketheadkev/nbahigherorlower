'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import {
  getMyJersey,
  getNoJersey,
  jerseyOf,
  openJerseyMaker,
  refreshMyJersey,
  subscribeMyJersey,
  takeWallSeek,
  WALL_SEEK_EVENT,
  type WallMember,
  type WallSort,
} from '@/lib/account/wallJerseys';
import { playUiBackSound, playUiConfirmSound, playWallEnterSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { JERSEY_ASPECT, JERSEY_CLOTH } from '@/lib/tradeup/jersey/render';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { formatWallBank, qualifiesForWall, recordLocalInduction, wallBankProgress } from '@/lib/tradeup/wallOfFame';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { wallText, type WallCopy } from './copy';
import { JerseyCanvas, useJerseyKit } from './JerseyCanvas';
import { JerseyDetail } from './JerseyDetail';
import { useWallPages, wallKey } from './useWallPages';

gsap.registerPlugin(useGSAP);

const PER_ROW = 5;
/** Rows kept ready above and below the screen. */
const SPARE = 2;
const TOP = 10;
const LIT_MS = 3200;

interface Box {
  /** Jersey drawing width, column step, row step and left edge, in CSS pixels. */
  cell: number;
  stepX: number;
  stepY: number;
  left: number;
  height: number;
}

/** Five across at any width, with the same small gap between every jersey. */
function measure(el: HTMLElement): Box | null {
  const width = el.clientWidth;
  if (!width) return null;
  const side = Math.round(width * 0.042);
  const gap = Math.max(7, Math.round(width * 0.026));
  const cloth = (width - side * 2 - gap * (PER_ROW - 1)) / PER_ROW;
  const cell = cloth / JERSEY_CLOTH.w;
  return {
    cell,
    stepX: cloth + gap,
    stepY: Math.round((cell / JERSEY_ASPECT) * JERSEY_CLOTH.h + gap * 0.8),
    left: side - (cell - cloth) / 2,
    height: el.clientHeight,
  };
}

export const WallOfFamePage = memo(function WallOfFamePage({ active = true, tabs }: { active?: boolean; tabs?: ReactNode }) {
  const { state, setState } = useAccountAuth();
  const { locale } = useLocale();
  const t = useCallback((key: WallCopy, vars?: Record<string, string>) => wallText(locale, key, vars), [locale]);
  const bank = useBankBalance(state.status) ?? 0;
  const permanent = state.status === 'permanent';
  const username = permanent ? state.profile.username : null;
  const mine = useSyncExternalStore(subscribeMyJersey, getMyJersey, getNoJersey);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sort, setSort] = useState<WallSort>('newest');
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [box, setBox] = useState<Box | null>(null);
  const [firstRow, setFirstRow] = useState(0);
  const [seek, setSeek] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState<{ member: WallMember; from: DOMRect } | null>(null);

  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const entered = useRef(false);

  const { at, need, reload, shownKey, total, members, failed } = useWallPages(active, sort, query);
  const kit = useJerseyKit('sm', active);
  const rows = total == null ? 0 : Math.ceil(total / PER_ROW);

  useEffect(() => {
    if (!active) return;
    playWallEnterSound();
    void refreshMyJersey(username);
  }, [active, username]);

  // Guests keep their on-device record of reaching $1B, as before.
  const guestMadeIt = state.status === 'guest' && qualifiesForWall(bank);
  useEffect(() => {
    if (guestMadeIt) recordLocalInduction(bank);
  }, [bank, guestMadeIt]);

  useEffect(() => {
    const id = window.setTimeout(() => setQuery(typed.trim()), typed ? 240 : 0);
    return () => window.clearTimeout(id);
  }, [typed]);

  // ---------- Which rows are mounted ----------

  const place = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setBox((was) => {
      const next = measure(el);
      return next && was && next.cell === was.cell && next.height === was.height ? was : (next ?? was);
    });
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [place]);

  /** A fixed set of rows, recycled as the wall moves. */
  const slots = box ? Math.ceil(box.height / box.stepY) + 1 + SPARE * 2 : 0;
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el || !box) return;
    const past = el.scrollTop - (grid.current?.offsetTop ?? 0) - TOP;
    bar.current?.toggleAttribute('data-stuck', past > -TOP - bar.current.offsetHeight + 2);
    setFirstRow(Math.max(0, Math.floor(past / box.stepY) - SPARE));
  }, [box]);
  useLayoutEffect(onScroll, [onScroll, rows]);

  const from = Math.max(0, Math.min(firstRow, rows - slots));
  const visible = useMemo(() => Array.from({ length: Math.min(slots, rows) }, (_, i) => from + i), [from, rows, slots]);

  // Pages passed at speed are skipped; the ones the wall stops on are fetched.
  useEffect(() => {
    const id = window.setTimeout(() => need(from * PER_ROW, (from + slots) * PER_ROW + 20), 70);
    return () => window.clearTimeout(id);
  }, [from, need, shownKey, slots, total]);

  // A new sort or search starts at the top.
  const lastKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!shownKey || shownKey === lastKey.current) return;
    if (lastKey.current && !seek) scroller.current?.scrollTo({ top: 0 });
    lastKey.current = shownKey;
    if (entered.current && grid.current && !getPrefersReducedMotion()) {
      gsap.fromTo(grid.current, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.28, ease: 'power1.out', clearProps: 'opacity,visibility' });
    }
  }, [seek, shownKey]);

  // The first time the wall opens, the rows are hung top to bottom.
  const hung = kit && rows > 0 && active;
  useGSAP(
    () => {
      if (!hung || entered.current || !grid.current) return;
      entered.current = true;
      if (getPrefersReducedMotion()) return;
      const list = gsap.utils.toArray<HTMLElement>('.wf-row', grid.current).sort((a, b) => Number(a.dataset.row) - Number(b.dataset.row));
      gsap.fromTo(
        list,
        { autoAlpha: 0, y: 22 },
        { autoAlpha: 1, y: 0, duration: 0.55, ease: 'power3.out', stagger: 0.055, clearProps: 'opacity,visibility,transform' },
      );
    },
    { dependencies: [hung], scope: root },
  );

  // ---------- Find me ----------

  const say = useCallback((text: string) => setNote(text), []);
  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), 3600);
    return () => window.clearTimeout(id);
  }, [note]);

  const startSeek = useCallback(() => {
    setTyped('');
    setQuery('');
    setSeek(true);
  }, []);

  useEffect(() => {
    if (!active) return;
    const go = () => {
      if (!takeWallSeek()) return;
      reload();
      startSeek();
    };
    go();
    window.addEventListener(WALL_SEEK_EVENT, go);
    return () => window.removeEventListener(WALL_SEEK_EVENT, go);
  }, [active, reload, startSeek]);

  useEffect(() => {
    const el = scroller.current;
    if (!seek || !el || !box || !mine.member || total == null || shownKey !== wallKey(sort, '')) return;
    const index = sort === 'oldest' ? mine.member.n - 1 : total - mine.member.n;
    const top = Math.max(0, (grid.current?.offsetTop ?? 0) + TOP + (Math.floor(index / PER_ROW) + 0.5) * box.stepY - box.height * 0.45);
    // Long walls jump most of the way, so the last stretch is always the same short glide.
    const reach = box.height * 1.4;
    if (Math.abs(el.scrollTop - top) > reach) el.scrollTop = top + (el.scrollTop > top ? reach : -reach);
    el.scrollTo({ top, behavior: getPrefersReducedMotion() ? 'auto' : 'smooth' });
    setSeek(false);
    setLit(mine.member.user);
  }, [box, mine.member, seek, shownKey, sort, total]);

  useEffect(() => {
    if (!lit) return;
    const id = window.setTimeout(() => setLit(null), LIT_MS);
    return () => window.clearTimeout(id);
  }, [lit]);

  const findMe = () => {
    hapticLight();
    playUiConfirmSound();
    if (mine.member) {
      setLit(null);
      startSeek();
    } else say(t(permanent ? 'findNotYet' : 'findGuest'));
  };

  // ---------- Render ----------

  const lookAt = (i: number) => {
    const m = at(i);
    return m && mine.member && m.user === mine.member.user ? { ...m, look: mine.member.look } : m;
  };

  const counted = query && shownKey === wallKey(sort, query) ? total : members;
  const progress = wallBankProgress(bank, false);
  const showMake = Boolean(mine.open && mine.member && !mine.member.look);
  const showProgress = state.status !== 'loading' && !mine.member && !(permanent && !mine.ready);

  return (
    <div ref={root} className="tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub wb-screen wfp">
      <div className="wf-bg" aria-hidden />
      <div className="wf">
        <div ref={scroller} className="wf-scroll" onScroll={onScroll}>
          <h1 className="wf-sr">{t('title')}</h1>
          {tabs ? <div className="wfp__tabs">{tabs}</div> : null}
          <header className="wf-head">
            <p className="wf-count" aria-live="polite">
              {counted == null ? null : (
                <>
                  <b>{counted.toLocaleString('en-US')}</b> {query ? t('results') : t(counted === 1 ? 'member' : 'members')}
                </>
              )}
            </p>
            <div className="wf-sort" role="group" aria-label={t('sort')}>
              {(['newest', 'oldest'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={sort === s}
                  onClick={() => {
                    if (sort === s) return;
                    hapticLight();
                    playWallTapSound();
                    setSort(s);
                  }}
                >
                  {t(s)}
                </button>
              ))}
            </div>
            {showMake ? (
              <button
                type="button"
                className="wall-btn wf-make"
                onClick={() => {
                  hapticMedium();
                  playUiConfirmSound();
                  openJerseyMaker();
                }}
              >
                {t('makeYours')}
              </button>
            ) : guestMadeIt ? (
              <button type="button" className="wall-btn wf-make" onClick={() => setSheetOpen(true)}>
                {t('createAccount')}
              </button>
            ) : showProgress ? (
              <div
                className="wf-goal"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.pct}
                aria-label={t('progress', { bank: formatWallBank(bank) })}
              >
                <p>
                  <span>{t('progress', { bank: formatWallBank(bank) })}</span>
                  <b>{progress.pct}%</b>
                </p>
                <i style={{ '--p': progress.fill } as CSSProperties} />
              </div>
            ) : null}
          </header>
          <div ref={bar} className="wf-bar">
            <label className="wf-search">
              <svg viewBox="0 0 20 20" aria-hidden>
                <circle cx="8.5" cy="8.5" r="5.75" />
                <path d="m13 13 4.5 4.5" />
              </svg>
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                maxLength={20}
                placeholder={t('search')}
                aria-label={t('search')}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') setTyped('');
                }}
              />
              {typed ? (
                <button
                  type="button"
                  aria-label={t('clear')}
                  onClick={() => {
                    playUiBackSound();
                    setTyped('');
                  }}
                >
                  <svg viewBox="0 0 12 12" aria-hidden>
                    <path d="m2 2 8 8M10 2l-8 8" />
                  </svg>
                </button>
              ) : null}
            </label>
            <button type="button" className="wf-find" onClick={findMe}>
              {t('findMe')}
            </button>
          </div>

          {failed ? (
            <div className="wf-empty">
              <p>{t('error')}</p>
              <button type="button" className="wall-btn" onClick={reload}>
                {t('retry')}
              </button>
            </div>
          ) : total === 0 ? (
            <p className="wf-empty">{query ? t('none', { q: query }) : t('first')}</p>
          ) : null}
          {box && !failed ? (
            <div
              ref={grid}
              className="wf-grid"
              role="list"
              aria-label={t('title')}
              style={{ height: total == null ? box.height : TOP + rows * box.stepY }}
            >
              {(total == null ? Array.from({ length: Math.ceil(box.height / box.stepY) }, (_, i) => i) : visible).map((row) => (
                <div key={total == null ? `w${row}` : row % slots} className="wf-row" role="presentation" data-row={row} style={{ top: TOP + row * box.stepY }}>
                  {Array.from({ length: PER_ROW }, (_, col) => {
                    const i = row * PER_ROW + col;
                    if (total != null && i >= total) return null;
                    const m = lookAt(i);
                    const style = { left: box.left + col * box.stepX, width: box.cell, height: box.cell / JERSEY_ASPECT };
                    if (!m) return <i key={col} className="wf-blank" style={style} />;
                    const look = jerseyOf(m);
                    return (
                      <div key={col} role="listitem" aria-posinset={i + 1} aria-setsize={total ?? -1} className="wf-cell" style={style}>
                        <button
                          type="button"
                          className={`wf-jersey${lit === m.user ? ' is-lit' : ''}${open?.member.user === m.user ? ' is-out' : ''}`}
                          aria-label={`${look.name} ${look.num}, ${m.user}`}
                          data-user={m.user}
                          onClick={(e) => {
                            hapticLight();
                            playWallTapSound();
                            setOpen({ member: m, from: e.currentTarget.getBoundingClientRect() });
                          }}
                        >
                          <JerseyCanvas name={look.name} num={look.num} team={look.team} width={box.cell} size="sm" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : null}
        </div>
        {note ? (
          <p className="wf-note" role="status">
            {note}
          </p>
        ) : null}
      </div>

      {open ? (
        <JerseyDetail
          member={open.member}
          from={open.from}
          canEdit={mine.open && mine.member?.user === open.member.user}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <AccountAuthSheet open={sheetOpen} initialView="signup" state={state} onStateChange={setState} onClose={() => setSheetOpen(false)} />
    </div>
  );
});
