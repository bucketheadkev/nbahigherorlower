'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { bankRange, cash, lastPaidPlace, odds, ordinal, tierFor, type RivalsPlayer, type RivalsResult, type RivalsReward, type RivalsRules } from '@/lib/rivals/store';
import { playUiBackSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { RivalsTopPrizes } from './RivalsTopPrizes';

export type RivalsTab = 'rewards' | 'rules' | 'results';
const TABS: { id: RivalsTab; label: string }[] = [
  { id: 'rewards', label: 'Rewards' },
  { id: 'rules', label: 'Rules' },
  { id: 'results', label: 'Results' },
];

export function rivalsDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const places = (r: { from: number; to: number }) => (r.from === r.to ? ordinal(r.from) : `${ordinal(r.from)}–${ordinal(r.to)}`);

function Prize({ r, here }: { r: RivalsReward; here: boolean }) {
  return (
    <li className={`rvs-prize is-${tierFor(r.from)}${here ? ' is-here' : ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/images/rivals/case-${tierFor(r.from)}-sm.webp`} alt="" draggable={false} />
      <h3>{places(r)}</h3>
      <p>
        <b>{bankRange(r)}</b>
        <span>+{r.xp.toLocaleString('en-US')} XP</span>
      </p>
    </li>
  );
}

/** Every chance the server rolls with. Kept one tap away from the prizes themselves. */
function Odds({ rewards }: { rewards: RivalsReward[] }) {
  return (
    <details className="rvs-odds">
      <summary>
        Reward odds
        <svg viewBox="0 0 8 12" aria-hidden>
          <path d="M2 1.75 6.25 6 2 10.25" />
        </svg>
      </summary>
      <dl>
        {rewards.flatMap((r) => [
          ...r.bank.map((b) => (
            <div key={`${r.from}-${b.min}`}>
              <dt>
                {places(r)}: {cash(b.min)} to {cash(b.max)}
              </dt>
              <dd>{odds(b.bps)}</dd>
            </div>
          )),
          ...(r.coins
            ? [
                <div key={`${r.from}-coins`}>
                  <dt>
                    {places(r)}: {r.coins.amount.toLocaleString('en-US')} bonus coins
                  </dt>
                  <dd>{odds(r.coins.bps)}</dd>
                </div>,
              ]
            : []),
          ...(r.avatar && r.avatar.bps > 0
            ? [
                <div key={`${r.from}-avatar`}>
                  <dt>
                    {places(r)}: Black & Gold avatar
                  </dt>
                  <dd>{odds(r.avatar.bps)}</dd>
                </div>,
              ]
            : []),
        ])}
      </dl>
      <p>Every amount inside a range is equally likely. Bonus coins and the Black & Gold avatar are separate chances, on top of the Bank Money and XP. Rewards are decided on the server when the race ends.</p>
    </details>
  );
}

/** Every placement, prize and chance, straight from the numbers the server will roll with. */
export function RivalsSheet({
  tab,
  onTab,
  rules,
  me,
  results,
  onClose,
}: {
  tab: RivalsTab;
  onTab: (tab: RivalsTab) => void;
  rules: RivalsRules;
  me: RivalsPlayer | null;
  results: RivalsResult[];
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const paid = lastPaidPlace(rules.rewards);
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

  return createPortal(
    <div ref={root} className="rvs" role="dialog" aria-modal="true" aria-label="Rivals rewards and rules" tabIndex={-1}>
      <header className="rvs-top">
        <h2>Rivals</h2>
        <button type="button" onClick={close} aria-label="Close">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>
      <div className="rvs-tabs" role="tablist" aria-label="Rivals details" style={{ ['--i' as string]: TABS.findIndex((t) => t.id === tab) }}>
        <span aria-hidden />
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              if (tab === t.id) return;
              hapticLight();
              playWallTapSound();
              body.current?.scrollTo(0, 0);
              onTab(t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="rvs-body" ref={body} role="tabpanel" key={tab}>
        {tab === 'rewards' ? (
          <>
            <section className="rvs-top3" aria-label="Top 3 prizes">
              <h3>Finish Top 3 for a chance to win</h3>
              <RivalsTopPrizes rewards={rules.rewards} large />
            </section>
            <ul className="rvs-prizes">
              {rules.rewards.map((r) => (
                <Prize key={r.from} r={r} here={Boolean(me && me.earned > 0 && me.rank >= r.from && me.rank <= r.to)} />
              ))}
            </ul>
            <p className="rvs-note">
              {paid < rules.group_size ? `${places({ from: paid + 1, to: rules.group_size })} win no reward. ` : ''}
              Earn Bank Money that day to qualify. Your reward waits here until you claim it.
            </p>
            <Odds rewards={rules.rewards} />
          </>
        ) : tab === 'rules' ? (
          <div className="rvs-rules">
            <section>
              <h3>The race</h3>
              <p>Each day you’re placed in a group of {rules.group_size}. Everyone starts at $0, and the most eligible Bank Money earned wins. Rivals is free and you’re entered automatically.</p>
              <p>A new race starts every day at 2 AM Pacific. Spending never lowers your total, and your Bank balance isn’t touched.</p>
            </section>
            <section>
              <h3>What counts</h3>
              <ul className="is-yes">
                {rules.counts.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <h4>Doesn’t count</h4>
              <ul className="is-no">
                {rules.not_counted.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </section>
            <section>
              <h3>Ties</h3>
              <p>If two players finish on the same total, the one who reached it first places higher.</p>
            </section>
            <section>
              <h3>Your group</h3>
              <p>Open spots are filled by other competitors. Each follows its own earning schedule for the day, and your score never affects it. More real players will join groups over time.</p>
            </section>
          </div>
        ) : results.length === 0 ? (
          <p className="rvs-empty">Your finishes will show up here after your first full day.</p>
        ) : (
          <ul className="rvs-results">
            {results.map((r) => (
              <li key={r.day} className={r.bank > 0 ? 'is-paid' : ''}>
                <b>{ordinal(r.rank)}</b>
                <span>
                  {rivalsDate(r.day)}
                  <small>{cash(r.earned)} earned</small>
                </span>
                <span>
                  {r.bank > 0 ? `+${cash(r.bank)}` : 'No reward'}
                  {r.xp > 0 ? <small>+{r.xp.toLocaleString('en-US')} XP</small> : null}
                  {r.coins > 0 ? <small>+{r.coins.toLocaleString('en-US')} coins</small> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}
