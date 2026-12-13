'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useLocale } from '@/hooks/useLocale';
import type { MessageKey } from '@/lib/i18n/messages';
import { isNativeApp } from '@/lib/platform/isNativeApp';
import { playNavTickSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { isFranchiseTycoonUiEnabled } from '@/lib/tradeup/tycoon/featureFlag';

/** Official hub nav: Franchise|My Runs · Leaderboard · Home · Wall of Fame · Shop. */
export type HubTab = 'home' | 'board' | 'shop' | 'rank' | 'runs' | 'franchise' | 'wall' | 'challenges';

interface MobileBottomNavProps {
  active: HubTab;
  onChange: (tab: HubTab) => void;
  /** When false, tabs stay mounted for measure but cannot take taps or keyboard focus. */
  interactive?: boolean;
}

const RUNS_ICON = (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
    <path d="M7.2 4.4h9.6v3.4a4.8 4.8 0 0 1-9.6 0V4.4Z" fill="currentColor" />
    <path
      d="M7.2 5.6H4.6v1.1a3 3 0 0 0 3 3M16.8 5.6h2.6v1.1a3 3 0 0 1-3 3"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <path
      d="M12 12.6v3.2M8.4 19.6h7.2M9.4 19.6l.6-3.8h4l.6 3.8"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Stadium / arena glyph — matches existing stroke weight of hub icons. */
const FRANCHISE_ICON = (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
    <path
      d="M4.2 18.6V9.4c0-.7.4-1.3 1-1.6L12 4.6l6.8 3.2c.6.3 1 .9 1 1.6v9.2"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M7.2 18.6V11.2l4.8-2.4 4.8 2.4v7.4"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M4.2 18.6h15.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    <circle cx="12" cy="13.2" r="1.35" fill="currentColor" />
  </svg>
);

function buildTabs(franchiseUi: boolean): { id: HubTab; label: MessageKey; icon: ReactNode }[] {
  return [
    franchiseUi
      ? { id: 'franchise', label: 'nav.franchise', icon: FRANCHISE_ICON }
      : { id: 'runs', label: 'nav.myRuns', icon: RUNS_ICON },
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
          <rect x="4.2" y="3.8" width="15.6" height="16.4" rx="2.6" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M12 6.9l1.2 2.45 2.7.39-1.95 1.9.46 2.69L12 13.06l-2.41 1.27.46-2.69-1.95-1.9 2.7-.39L12 6.9Z"
            fill="currentColor"
          />
          <path d="M8.2 17.2h7.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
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
}

/**
 * Hub bottom nav.
 * - Web: floating midnight pill
 * - iOS: flush bar + sliding orange glider
 * Destinations come from each button's data-tab id (never from visual index / closure order).
 */
export function MobileBottomNav({ active, onChange, interactive = true }: MobileBottomNavProps) {
  const { t } = useLocale();
  const native = isNativeApp();
  const franchiseUi = isFranchiseTycoonUiEnabled();
  const TABS = useMemo(() => buildTabs(franchiseUi), [franchiseUi]);
  const tabIds = useMemo(() => new Set(TABS.map((tab) => tab.id)), [TABS]);
  const tabIndexMap = useMemo(() => {
    const map: Partial<Record<HubTab, number>> = {};
    TABS.forEach((tab, i) => {
      map[tab.id] = i;
    });
    return map;
  }, [TABS]);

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
    (raw: string | null | undefined): HubTab | null => {
      if (!raw || !tabIds.has(raw as HubTab)) return null;
      return raw as HubTab;
    },
    [tabIds],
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

  const tabIndex = tabIndexMap[visual] ?? tabIndexMap.home ?? 2;

  return (
    <nav
      className={`oneb-tabbar oneb-tabbar--tri oneb-tabbar--penta ${native ? 'oneb-tabbar--ios' : 'oneb-tabbar--pill'}`}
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
            aria-label={t(tab.label)}
            tabIndex={interactive ? undefined : -1}
            onPointerDown={onPointerDown}
            onClick={onClick}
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
