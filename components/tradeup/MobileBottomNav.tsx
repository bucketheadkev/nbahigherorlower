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

/** Hub nav: Wall · Runs · Leaderboard · Home · Shop (app-first). */
export type HubTab = 'wall' | 'runs' | 'home' | 'board' | 'shop' | 'rank' | 'challenges';

interface MobileBottomNavProps {
  active: HubTab;
  onChange: (tab: HubTab) => void;
}

const TABS: { id: HubTab; label: MessageKey; icon: ReactNode }[] = [
  {
    id: 'wall',
    label: 'nav.wall',
    icon: (
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
        <path
          d="M4.5 19.2V6.4c0-.5.4-.9.9-.9h3.2c.5 0 .9.4.9.9v12.8M10 19.2V9.2c0-.5.4-.9.9-.9h2.2c.5 0 .9.4.9.9v10M15.5 19.2V7.6c0-.5.4-.9.9-.9h2.2c.5 0 .9.4.9.9v12.6"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <path d="M3.5 19.5h17" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'runs',
    label: 'nav.myRuns',
    icon: (
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
        <rect x="4.2" y="4.2" width="15.6" height="15.6" rx="2.2" stroke="currentColor" strokeWidth="1.7" />
        <path d="M7.5 9h9M7.5 12.5h9M7.5 16h6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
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
  wall: 0,
  runs: 1,
  board: 2,
  home: 3,
  shop: 4,
};

/**
 * Hub bottom nav (5 tabs).
 * - Web: floating midnight pill
 * - iOS: flush bar + sliding orange glider (prioritized)
 */
export function MobileBottomNav({ active, onChange }: MobileBottomNavProps) {
  const { t } = useLocale();
  const native = isNativeApp();
  const handledAt = useRef(0);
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

  const tabIndex = TAB_INDEX[visual] ?? 3;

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
