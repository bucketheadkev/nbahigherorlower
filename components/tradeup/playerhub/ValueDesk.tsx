'use client';

import { useDeferredValue, useMemo, useState, type ChangeEvent } from 'react';
import { requestOpenPro } from '@/lib/pro/open';
import { formatCash } from '@/lib/tradeup/bank';
import { DECADE_ERAS, type DecadeEra } from '@/lib/tradeup/decadeRosters';
import { eraShortLabel } from '@/lib/tradeup/billionDollar';
import { playMenuOpenSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { searchPlayerValues } from '@/lib/tradeup/playerValueIndex';
import { ProWord } from '../pro/ProWord';

const PAGE = 40;

/** Members search any Classic card and read its current value. */
export function ValueDesk({
  member,
  checking,
}: {
  member: boolean;
  checking: boolean;
}) {
  if (checking) {
    return (
      <p className="ph-empty" role="status">
        Checking membership…
      </p>
    );
  }
  if (!member) return <ValueLock />;
  return <ValueSearch />;
}

function ValueLock() {
  return (
    <div className="pv-lock">
      <ProWord id="pro-hub-values-" className="pv-lock__pro" />
      <h2>Members only</h2>
      <p>Search any player in any era and see their current value.</p>
      <button
        type="button"
        className="pm-btn pm-btn--blue"
        onClick={() => {
          hapticTap();
          playMenuOpenSound();
          requestOpenPro();
        }}
      >
        Become a member
      </button>
    </div>
  );
}

function ValueSearch() {
  const [query, setQuery] = useState('');
  const [era, setEra] = useState<DecadeEra | 'all'>('all');
  const [limit, setLimit] = useState(PAGE);
  const deferred = useDeferredValue(query);
  const matches = useMemo(() => searchPlayerValues(deferred, era), [deferred, era]);
  const shown = matches.slice(0, limit);
  const ready = deferred.trim().length >= 2;

  const pickEra = (next: DecadeEra | 'all') => {
    if (next === era) return;
    hapticLight();
    playWallTapSound();
    setEra(next);
    setLimit(PAGE);
  };

  return (
    <>
      <div className="pv-tools">
        <label className="pv-search">
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="10.5" cy="10.5" r="6.2" />
            <path d="m15.2 15.2 4.6 4.6" />
          </svg>
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Player or team"
            value={query}
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
          />
          {query ? (
            <button
              type="button"
              className="pv-search__clear"
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                setLimit(PAGE);
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M7 7l10 10M17 7 7 17" />
              </svg>
            </button>
          ) : null}
        </label>
        <div className="rq-filters pv-eras" role="tablist" aria-label="Era">
          <button type="button" role="tab" aria-selected={era === 'all'} onClick={() => pickEra('all')}>
            All eras
          </button>
          {DECADE_ERAS.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={era === id} onClick={() => pickEra(id)}>
              {eraShortLabel(id)}
            </button>
          ))}
        </div>
      </div>

      <div className="rq-scroll pv-scroll">
        {!ready ? (
          <p className="ph-empty">Search a player to see their current value.</p>
        ) : shown.length === 0 ? (
          <p className="ph-empty" role="status">
            No players match that search.
          </p>
        ) : (
          <>
            <p className="pv-count" aria-live="polite">
              {matches.length} {matches.length === 1 ? 'card' : 'cards'}
            </p>
            <ul className="rq-list pv-list">
              {shown.map((card) => (
                <li key={card.id}>
                  <span className="rq-list__pos">{card.position}</span>
                  <span className="rq-list__who">
                    <strong>{card.name}</strong>
                    <em>
                      {card.teamName}, {card.era}
                    </em>
                  </span>
                  <span className="rq-list__end">
                    <b>{formatCash(card.value)}</b>
                  </span>
                </li>
              ))}
            </ul>
            {matches.length > shown.length ? (
              <button type="button" className="pm-text rq-more" onClick={() => setLimit((n) => n + PAGE)}>
                Show more
              </button>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
