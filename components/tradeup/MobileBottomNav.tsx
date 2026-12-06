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
import { useLocale } from '@/hooks/useLocale';
import type { MessageKey } from '@/lib/i18n/messages';
import { isNativeApp } from '@/lib/platform/isNativeApp';
import { playUiTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';

/** Official hub nav: My Runs · Leaderboard · Home · Wall of Fame · Shop. */
export type HubTab = 'home' | 'board' | 'shop' | 'rank' | 'runs' | 'wall' | 'challenges';

interface MobileBottomNavProps {
  active: HubTab;
  onChange: (tab: HubTab) => void;
}

const TABS: { id: HubTab; label: MessageKey; icon: ReactNode }[] = [
  {
    id: 'runs',
    label: 'nav.myRuns',
    icon: (
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
        <path
          d="M7.2 4.4h9.6v3.4a4.8 4.8 0 0 1-9.6 0V4.4Z"
          fill="currentColor"
        />
        <path
          d="M7.2 5.6H4.6v1.1a3 3 0 0 0 3 3M16.8 5.6h2.6v1.1a3 3 0 0 1-3 3"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path d="M12 12.6v3.2M8.4 19.6h7.2M9.4 19.6l.6-3.8h4l.6 3.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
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
    id: 'wall',
    label: 'nav.wall',
    icon: (
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
        <path
          d="M12 3.6l1.55 3.15 3.47.5-2.51 2.45.59 3.46L12 11.53l-3.1 1.63.59-3.46-2.51-2.45 3.47-.5L12 3.6Z"
          fill="currentColor"
        />
        <path
          d="M5.2 10.8c-.4 4.3 2 7.9 6.8 9.6 4.8-1.7 7.2-5.3 6.8-9.6"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <path d="M5.6 14.4l-1.6.6M18.4 14.4l1.6.6M7.6 17.6l-1.2 1.2M16.4 17.6l1.2 1.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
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

const TAB_INDEX: Partial<Record<HubTab, number>> = {
  runs: 0,
  board: 1,
  home: 2,
  wall: 3,
  shop: 4,
};

/**
 * Hub bottom nav.
 * - Web: floating midnight pill
 * - iOS: flush bar + sliding orange glider
 * Glider is CSS-only (transform + --tab-index) so it stays smooth when Shop paints.
 */
export function MobileBottomNav({ active, onChange }: MobileBottomNavProps) {
  const { t } = useLocale();
  const native = isNativeApp();
  /** Ignore the synthetic click that follows an already-handled pointerdown. */
  const handledAt = useRef(0);
  /** Instant highlight / glider — updates before hub content catches up. */
  const [visual, setVisual] = useState(active);

  useEffect(() => {
    setVisual(active);
  }, [active]);

  const activate = useCallback(
    (tab: HubTab) => {
      if (tab === visual) return;
      playUiTapSound();
      hapticLight();
      setVisual(tab);
      // Defer the pane swap one frame so the glider CSS transition starts first.
      requestAnimationFrame(() => onChange(tab));
    },
    [visual, onChange],
  );

  const onPointerDown = useCallback(
    (tab: HubTab) => (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      if (!native && e.pointerType === 'mouse') return;
      handledAt.current = performance.now();
      activate(tab);
    },
    [activate, native],
  );

  const onClick = useCallback(
    (tab: HubTab) => () => {
      if (performance.now() - handledAt.current < 450) return;
      activate(tab);
    },
    [activate],
  );

  const tabIndex = TAB_INDEX[visual] ?? 2;

  return (
    <nav
      className={`oneb-tabbar oneb-tabbar--tri oneb-tabbar--penta ${native ? 'oneb-tabbar--ios' : 'oneb-tabbar--pill'}`}
      aria-label={t('nav.main')}
      style={{ ['--tab-index' as string]: tabIndex } as CSSProperties}
    >
      <span className="oneb-tabbar__glider" aria-hidden />
      {TABS.map((tab) => {
        const on = tab.id === visual;
        return (
          <button
            key={tab.id}
            type="button"
            className={`oneb-tabbar__item oneb-tabbar__item--${tab.id}${on ? ' is-active' : ''}`}
            aria-current={on ? 'page' : undefined}
            aria-label={t(tab.label)}
            onPointerDown={onPointerDown(tab.id)}
            onClick={onClick(tab.id)}
          >
            <span className="oneb-tabbar__icon" aria-hidden>
              {tab.icon}
            </span>
            <span className="oneb-tabbar__label">{t(tab.label)}</span>
          </button>
        );
      })}
    </nav>
  );
}
