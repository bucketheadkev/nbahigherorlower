'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import { useLocale } from '@/hooks/useLocale';
import { GUIDE_COPY, GUIDE_ORDER, type GuideId } from '@/lib/i18n/guides';
import { playSettingsCloseSound, playSettingsTapSound } from '@/lib/tradeup/gameAudio';
import { hapticTap } from '@/lib/tradeup/haptics';
import { BankMoneyPage } from './BankMoneyPage';
import { HowToPlayPage } from './HowToPlayPage';
import { PlayerValuesPage } from './PlayerValuesPage';

const SWIPE_PX = 56;

interface GameGuideProps {
  /** Tab to open on. */
  initial: GuideId;
  onBack: () => void;
}

/** Game Guide: How to Play, Bank Money and Player Values under one set of text tabs. */
export function GameGuide({ initial, onBack }: GameGuideProps) {
  const { locale } = useLocale();
  const copy = GUIDE_COPY[locale] ?? GUIDE_COPY.en;
  const [tab, setTab] = useState<GuideId>(initial);
  const index = GUIDE_ORDER.indexOf(tab);

  const tabsRef = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<{ x: number; w: number } | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const host = tabsRef.current;
    if (!host) return;
    const measure = () => {
      const label = host.querySelector<HTMLElement>('[aria-selected="true"] > span');
      if (!label) return;
      const box = label.getBoundingClientRect();
      setMark({ x: box.left - host.getBoundingClientRect().left, w: box.width });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [tab, locale]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const go = useCallback(
    (next: GuideId) => {
      if (next === tab) return;
      hapticTap();
      playSettingsTapSound();
      setTab(next);
    },
    [tab],
  );

  const step = (by: number) => {
    const next = GUIDE_ORDER[index + by];
    if (next) go(next);
    return next;
  };

  const onTabKey = (event: ReactKeyboardEvent) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = step(by);
    if (next) document.getElementById(`gg-tab-${next}`)?.focus();
  };

  const onTouchStart = (event: ReactTouchEvent) => {
    const t = event.touches[0];
    touch.current = event.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
  };

  const onTouchEnd = (event: ReactTouchEvent) => {
    const from = touch.current;
    const t = event.changedTouches[0];
    touch.current = null;
    if (!from || !t) return;
    const dx = t.clientX - from.x;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(t.clientY - from.y) * 1.8) return;
    step(dx < 0 ? 1 : -1);
  };

  const page = (id: GuideId) => {
    const active = id === tab;
    if (id === 'how-to-play') return <HowToPlayPage copy={copy.play} active={active} onOpenBank={() => go('bank-money')} />;
    if (id === 'bank-money') return <BankMoneyPage copy={copy.bank} active={active} />;
    return <PlayerValuesPage copy={copy.values} />;
  };

  return (
    <div className="gg" role="dialog" aria-modal="true" aria-label={copy.title}>
      <header className="gg-head">
        <button
          type="button"
          className="gg-back"
          aria-label={copy.back}
          onClick={(event) => {
            event.stopPropagation();
            hapticTap();
            playSettingsCloseSound();
            onBack();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M14.5 5.5 8 12l6.5 6.5" />
          </svg>
        </button>
        <h1 className="gg-title">{copy.title}</h1>
      </header>

      <div ref={tabsRef} className="gg-tabs" role="tablist" aria-label={copy.title} onKeyDown={onTabKey}>
        {GUIDE_ORDER.map((id) => (
          <button
            key={id}
            id={`gg-tab-${id}`}
            type="button"
            role="tab"
            className="gg-tab"
            aria-selected={id === tab}
            aria-controls={`gg-panel-${id}`}
            tabIndex={id === tab ? 0 : -1}
            onClick={() => go(id)}
          >
            <span>{copy.tabs[id]}</span>
          </button>
        ))}
        {mark ? (
          <i className="gg-tabs__mark" aria-hidden style={{ width: mark.w, transform: `translate3d(${mark.x}px, 0, 0)` }} />
        ) : null}
      </div>

      <div className="gg-body" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {GUIDE_ORDER.map((id, i) => (
          <div
            key={id}
            id={`gg-panel-${id}`}
            role="tabpanel"
            aria-labelledby={`gg-tab-${id}`}
            className={`gg-pane${id === tab ? ' is-active' : i < index ? ' is-before' : ' is-after'}`}
            inert={id !== tab}
          >
            <div className="gg-page">{page(id)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Text link with a small chevron: the guide's only button style. */
export function GuideLink({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <button type="button" className="gg-link" onClick={onClick}>
      {children}
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d="M3 8h9.5M8.8 4.2 12.6 8l-3.8 3.8" />
      </svg>
    </button>
  );
}
