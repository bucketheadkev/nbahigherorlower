'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useLocale } from '@/hooks/useLocale';
import type { MessageKey } from '@/lib/i18n/messages';
import { isNativeApp } from '@/lib/platform/isNativeApp';
import { useRivalsWaiting } from '@/lib/rivals/store';
import { playNavTickSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';

/** Official hub nav: Franchise · Leaderboard · Home · Rivals · Shop. `players` (Player Hub) and `cups` (Bounty) open from Home, `runs` from Profile. */
export type HubTab = 'players' | 'board' | 'home' | 'rivals' | 'shop' | 'cups' | 'rank' | 'runs' | 'franchise' | 'challenges';

interface MobileBottomNavProps {
  active: HubTab;
  onChange: (tab: HubTab) => void;
  /** When false, tabs stay mounted for measure but cannot take taps or keyboard focus. */
  interactive?: boolean;
}

const TABS: { id: HubTab; label: MessageKey; icon: ReactNode }[] = [
    {
      id: 'franchise',
      label: 'nav.franchise',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden>
          <path d="M12 3.600c4.900 0 8.900 1.500 9.700 3.700.2.500-.2.900-.7.800C18.600 7.400 15.500 7 12 7s-6.600.4-9 1.100c-.5.100-.9-.3-.7-.8C3.100 5.100 7.100 3.600 12 3.600Z" />
          <path d="M3.400 10.100c.6-.2 1.300-.3 2-.5v10.800H4.600a1.200 1.200 0 0 1-1.200-1.200ZM7.300 9.300c.8-.1 1.600-.2 2.400-.2v5.400a1.100 1.100 0 0 0-1.100 1.100v4.800H7.300ZM11.600 9h.8c.6 0 1.300 0 1.900.1v5.400H9.700V9.100c.6-.1 1.300-.1 1.900-.1ZM14.300 9.100c.8 0 1.600.1 2.400.2v11.100h-1.300v-4.800a1.100 1.100 0 0 0-1.100-1.100ZM18.600 9.600c.7.100 1.400.3 2 .5v9.100a1.200 1.200 0 0 1-1.200 1.200h-.8ZM10.500 16.400h3v4h-3Z" />
        </svg>
      ),
    },
    {
      id: 'board',
      label: 'nav.leaderboard',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden>
          <rect x="4" y="13.5" width="4" height="6.5" rx="1" />
          <rect x="10" y="9.5" width="4" height="10.5" rx="1" />
          <rect x="16" y="5" width="4" height="15" rx="1" />
        </svg>
      ),
    },
    {
      id: 'home',
      label: 'nav.home',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden>
          <path d="M4.2 11.2 12 4.6l7.8 6.6v8.2a1.2 1.2 0 0 1-1.2 1.2h-4.1v-5.1h-5v5.1H5.4a1.2 1.2 0 0 1-1.2-1.2v-8.2Z" />
        </svg>
      ),
    },
    {
      id: 'rivals',
      label: 'nav.rivals',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden>
          <path d="M3 2.600 7.300 3.500 16.200 12.900 18 11.200 19.700 12.900 17.500 15.100 21.300 19.100 19.100 21.300 15.100 17.500 12.900 19.700 11.200 18 12.900 16.200 3.700 7.200Z" />
          <path d="M21 2.600 16.700 3.500 13 7.400 16.500 10.900 20.300 7.200ZM10.300 13.800 7.800 11.200 7.700 12.900 6 11.200 4.300 12.900 6.500 15.100 2.700 19.100 4.900 21.300 8.900 17.500 11.100 19.700 12.800 18 11.100 16.300Z" />
        </svg>
      ),
    },
    {
      id: 'shop',
      label: 'nav.shop',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
          <path
            d="M3.2 5.2h2.1l.55 2.2h13.4l-1.55 7.4H7.35L5.9 7.4"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="9.1" cy="17.8" r="1.45" fill="currentColor" />
          <circle cx="16.2" cy="17.8" r="1.45" fill="currentColor" />
        </svg>
      ),
    },
];
const TAB_IDS = new Set(TABS.map((tab) => tab.id));
const TAB_INDEX: Partial<Record<HubTab, number>> = Object.fromEntries(TABS.map((tab, i) => [tab.id, i]));

/**
 * Hub bottom nav.
 * - Web: floating midnight pill
 * - iOS: flush bar + sliding orange glider
 * Destinations come from each button's data-tab id (never from visual index / closure order).
 */
export function MobileBottomNav({ active, onChange, interactive = true }: MobileBottomNavProps) {
  const { t } = useLocale();
  const native = isNativeApp();
  const { state: account } = useAccountAuth();
  const reward = useRivalsWaiting(account.status === 'permanent' ? account.user.id : null);

  /** Ignore the synthetic click that follows an already-handled pointerdown. */
  const handledAt = useRef(0);
  /** Pending destination — wins over a stale `active` prop sync mid-gesture. */
  const pendingRef = useRef<HubTab | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  /** Instant highlight / glider — updates before hub content catches up. */
  const [visual, setVisual] = useState(active);

  useEffect(() => {
    if (pendingRef.current) {
      if (active === pendingRef.current) pendingRef.current = null;
      else return;
    }
    setVisual(active);
  }, [active]);

  const parseTabId = useCallback(
    (raw: string | null | undefined): HubTab | null => (raw && TAB_IDS.has(raw as HubTab) ? (raw as HubTab) : null),
    [],
  );

  const activate = useCallback(
    (tab: HubTab) => {
      if (!interactive) return;
      if (tab === visual && tab === (pendingRef.current ?? active)) return;
      playNavTickSound();
      hapticLight();
      pendingRef.current = tab;
      setVisual(tab);
      // Apply the named destination immediately — deferred rAF let a later tap's
      // visual state and an earlier onChange race on iPhone (Shop ↔ Leaderboard).
      onChangeRef.current(tab);
    },
    [active, interactive, visual],
  );

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (!interactive) return;
      if (e.button !== 0) return;
      if (!native && e.pointerType === 'mouse') return;
      const tab = parseTabId(e.currentTarget.dataset.tab);
      if (!tab) return;
      handledAt.current = performance.now();
      activate(tab);
    },
    [activate, interactive, native, parseTabId],
  );

  const onClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!interactive) return;
      if (performance.now() - handledAt.current < 450) return;
      const tab = parseTabId(e.currentTarget.dataset.tab);
      if (!tab) return;
      activate(tab);
    },
    [activate, interactive, parseTabId],
  );

  const tabIndex = TAB_INDEX[visual] ?? TAB_INDEX.home ?? 2;

  return (
    <nav
      className={`oneb-tabbar oneb-tabbar--tri oneb-tabbar--penta ${native ? 'oneb-tabbar--ios' : 'oneb-tabbar--pill'}${TAB_INDEX[visual] == null ? ' is-detached' : ''}`}
      aria-label={t('nav.main')}
      data-tab-count={TABS.length}
      style={{ ['--tab-index' as string]: tabIndex, ['--tab-count' as string]: TABS.length } as CSSProperties}
    >
      <span className="oneb-tabbar__glider" aria-hidden />
      {TABS.map((tab) => {
        const on = tab.id === visual;
        return (
          <button
            key={tab.id}
            type="button"
            data-tab={tab.id}
            className={`oneb-tabbar__item oneb-tabbar__item--${tab.id}${on ? ' is-active' : ''}`}
            aria-current={on ? 'page' : undefined}
            aria-label={tab.id === 'rivals' && reward ? `${t(tab.label)}, reward ready` : t(tab.label)}
            tabIndex={interactive ? undefined : -1}
            onPointerDown={onPointerDown}
            onClick={onClick}
          >
            <span className="oneb-tabbar__icon" aria-hidden>
              {tab.icon}
            </span>
            {tab.id === 'rivals' && reward ? <span className="oneb-tabbar__dot" aria-hidden /> : null}
            <span className="oneb-tabbar__label">{t(tab.label)}</span>
          </button>
        );
      })}
    </nav>
  );
}
