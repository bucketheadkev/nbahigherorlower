'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { RESULT_ORDER, short } from '@/lib/franchise/format';
import type { FranConfig, Result } from '@/lib/franchise/store';
import { playUiBackSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { RunCoinIcon } from '../xp/RunCoinIcon';

export type FranTab = 'how' | 'rewards';
const TABS: { id: FranTab; label: string }[] = [
  { id: 'how', label: 'How to play' },
  { id: 'rewards', label: 'Rewards' },
];
const FINISH: Record<Result, string> = {
  champion: 'Win the title',
  finals: 'Lose the Finals',
  cf: 'Conference Finals',
  r2: 'Second round',
  r1: 'First round',
  playin: 'Play-in',
  miss: 'Miss the playoffs',
};

/** How a season works and what each finish pays, straight from the numbers the server uses. */
export function FranchiseSheet({ tab, onTab, config, pro, onClose }: { tab: FranTab; onTab: (t: FranTab) => void; config: FranConfig; pro: boolean; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = () => {
    hapticLight();
    playUiBackSound();
    closeRef.current();
  };

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      back?.focus?.({ preventScroll: true });
    };
  }, []);

  const steps = [
    ['Buy a team', `All 30 cost ${short(config.team_price)}. Your conference comes with it.`],
    ['Build an arena', 'A better building makes your home games easier.'],
    ['Hire a coach', 'The coach is your game plan. It works best with players who fit it.'],
    ['Draft five starters', `Spin a team, then sign anyone from its history. ${config.rerolls} free rerolls. You start a point guard, shooting guard, small forward, power forward and center.`],
    ['Chase the title', '82 games, the play-in if you need it, then four best-of-seven rounds.'],
  ] as const;

  return createPortal(
    <div ref={root} className="rvs fgs" role="dialog" aria-modal="true" aria-label="About Franchise" tabIndex={-1}>
      <header className="rvs-top">
        <h2>Franchise</h2>
        <button type="button" onClick={close} aria-label="Close">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M5.500 5.500 18.500 18.500M18.500 5.500 5.500 18.500" />
          </svg>
        </button>
      </header>
      <div className="rvs-tabs" role="tablist" style={{ '--i': TABS.findIndex((t) => t.id === tab) } as CSSProperties}>
        <span aria-hidden />
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === tab}
            onClick={() => {
              if (t.id === tab) return;
              hapticLight();
              playWallTapSound();
              onTab(t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="rvs-body" key={tab}>
        {tab === 'how' ? (
          <>
            <ol className="fgs-steps">
              {steps.map(([title, text]) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
            <p className="rvs-note">
              The {short(config.budget)} budget is only for building your team. It isn’t Bank Money and can’t be kept. Player prices guide how good they are, but a balanced five can beat a more expensive one.
            </p>
          </>
        ) : (
          <>
            <ul className="fgs-pay">
              {RESULT_ORDER.map((r) => {
                const w = config.rewards[r];
                return (
                  <li key={r} className={`is-${r}`}>
                    <h3>{FINISH[r]}</h3>
                    <p>
                      {w.bank ? <b className="is-bank">{short(w.bank)}</b> : null}
                      {w.coins ? (
                        <b className="is-coins">
                          <RunCoinIcon size={18} glint={false} />
                          {w.coins}
                        </b>
                      ) : null}
                      <b className="is-xp">{w.xp * (pro ? 2 : 1)} XP</b>
                    </p>
                  </li>
                );
              })}
            </ul>
            <p className="rvs-note">
              You’re paid once, for your best finish that season. Each franchise costs {config.entry_coins} coins, and you can play as many as you like.
              {pro ? ' Your Pro double XP is included.' : ' Pro members earn double XP.'} Money from Franchise adds to your Bank but doesn’t count in Rivals.
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
