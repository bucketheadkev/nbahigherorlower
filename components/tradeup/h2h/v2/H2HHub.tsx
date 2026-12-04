'use client';

import { useState, type FormEvent } from 'react';
import {
  H2H_AI_OPPONENTS_ENABLED,
  H2H_COIN_WAGERS_ENABLED,
  H2H_PUBLIC_MATCHMAKING_ENABLED,
} from '@/lib/multiplayer/h2hRelease';
import { H2H_ENTRY_FEES, entryFeeLabel, type H2HEntryFee } from '@/lib/multiplayer/h2hV2';
import { isValidH2HUsername, sanitizeH2HUsername } from '@/lib/tradeup/h2hUsername';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { playUiTapSound } from '@/lib/tradeup/gameAudio';
import { GameBackground } from '../../game/GameBackground';

interface H2HHubProps {
  fee: H2HEntryFee;
  onFeeChange: (fee: H2HEntryFee) => void;
  playerName: string;
  onNameChange: (name: string) => void;
  coins: number;
  canUseCoins: boolean;
  notice?: string | null;
  onFindMatch: () => void;
  onChallengeFriend: () => void;
  onJoinCode: () => void;
  /** Native only: the Bounty rules hub. */
  onMoreModes?: () => void;
  onBack: () => void;
}

/** 1V1 front door — private friend matches (public queue / AI / coin stakes gated). */
export function H2HHub({
  fee,
  onFeeChange,
  playerName,
  onNameChange,
  coins,
  canUseCoins,
  notice = null,
  onFindMatch,
  onChallengeFriend,
  onJoinCode,
  onMoreModes,
  onBack,
}: H2HHubProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(playerName);
  const [nameError, setNameError] = useState<string | null>(null);
  const showMatchmaking = H2H_PUBLIC_MATCHMAKING_ENABLED || H2H_AI_OPPONENTS_ENABLED;
  const showWagers = H2H_COIN_WAGERS_ENABLED;

  const tap = (fn: () => void) => () => {
    hapticLight();
    playUiTapSound();
    fn();
  };

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    const clean = sanitizeH2HUsername(draft);
    if (!isValidH2HUsername(clean)) {
      setNameError('2–16 letters, numbers, spaces or . _ -');
      return;
    }
    setNameError(null);
    onNameChange(clean);
    setEditing(false);
  };

  const feeBlocked = (f: number) => f > 0 && (!canUseCoins || coins < f);

  return (
    <div className="h2h-hub" aria-label="1V1">
      <GameBackground />
      <span className="h2h-hub__floor" aria-hidden />
      <span className="h2h-hub__beam h2h-hub__beam--l" aria-hidden />
      <span className="h2h-hub__beam h2h-hub__beam--r" aria-hidden />

      <button type="button" className="h2h-hub__back ui-tap" onClick={tap(onBack)}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M20 12H5.5M11.5 5 4.5 12l7 7" />
        </svg>
        BACK
      </button>

      <header className="h2h-hub__head">
        <p className="h2h-hub__kicker">HEAD TO HEAD</p>
        <h1 className="h2h-hub__mark">
          1<span>V</span>1
        </h1>
        {editing ? (
          <form className="h2h-hub__name-form" onSubmit={saveName}>
            <input
              className="h2h-hub__name-input"
              value={draft}
              maxLength={16}
              autoFocus
              autoCapitalize="words"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Display name"
            />
            <button type="submit" className="h2h-hub__name-save ui-tap">
              Save
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="h2h-hub__name ui-tap"
            onClick={() => {
              setDraft(playerName);
              setEditing(true);
            }}
          >
            Playing as <strong>{playerName}</strong>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M4 20h4L19 9l-4-4L4 16v4Z" />
            </svg>
          </button>
        )}
        {nameError ? <p className="h2h-hub__error">{nameError}</p> : null}
      </header>

      <div className="h2h-hub__modes">
        {showMatchmaking ? (
          <button type="button" className="h2h-hub-card h2h-hub-card--match ui-tap" onClick={tap(onFindMatch)}>
            <span className="h2h-hub-card__glow" aria-hidden />
            <span className="h2h-hub-card__icon" aria-hidden>
              <svg viewBox="0 0 48 48">
                <circle cx="24" cy="24" r="6" />
                <circle cx="24" cy="24" r="13" />
                <circle cx="24" cy="24" r="20" />
                <path d="M24 24 38 10" />
              </svg>
            </span>
            <span className="h2h-hub-card__copy">
              <strong>Find a Match</strong>
              <em>Live opponent · full court</em>
            </span>
            <span className="h2h-hub-card__go" aria-hidden>
              <svg viewBox="0 0 24 24">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </button>
        ) : null}

        <button type="button" className="h2h-hub-card h2h-hub-card--friend ui-tap" onClick={tap(onChallengeFriend)}>
          <span className="h2h-hub-card__glow" aria-hidden />
          <span className="h2h-hub-card__icon" aria-hidden>
            <svg viewBox="0 0 48 48">
              <circle cx="17" cy="17" r="7" />
              <circle cx="33" cy="20" r="6" />
              <path d="M5 40c1.5-8 6.5-12 12-12s10.5 4 12 12M27 31c1.5-2 3.5-3 6-3 4.8 0 8.4 3.4 9.5 10" />
            </svg>
          </span>
          <span className="h2h-hub-card__copy">
            <strong>Challenge a Friend</strong>
            <em>Private room · invite link</em>
          </span>
          <span className="h2h-hub-card__go" aria-hidden>
            <svg viewBox="0 0 24 24">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </span>
        </button>

        {!showMatchmaking ? (
          <button type="button" className="h2h-hub-card h2h-hub-card--match ui-tap" onClick={tap(onJoinCode)}>
            <span className="h2h-hub-card__glow" aria-hidden />
            <span className="h2h-hub-card__icon" aria-hidden>
              <svg viewBox="0 0 48 48">
                <rect x="8" y="12" width="32" height="24" rx="4" />
                <path d="M14 20h20M14 26h12" />
              </svg>
            </span>
            <span className="h2h-hub-card__copy">
              <strong>Join with Code</strong>
              <em>Enter a friend’s lobby code</em>
            </span>
            <span className="h2h-hub-card__go" aria-hidden>
              <svg viewBox="0 0 24 24">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </button>
        ) : null}
      </div>

      {showWagers ? (
        <section className="h2h-hub__entry" aria-label="Entry">
          <div className="h2h-hub__entry-head">
            <p className="h2h-hub__label">ENTRY</p>
            {canUseCoins ? (
              <p className="h2h-hub__balance">
                <i className="h2h-coin" aria-hidden />
                {coins.toLocaleString('en-US')}
              </p>
            ) : null}
          </div>
          <div className="h2h-fees" role="radiogroup" aria-label="Entry fee">
            {H2H_ENTRY_FEES.map((f) => {
              const blocked = feeBlocked(f);
              return (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={fee === f}
                  aria-disabled={blocked}
                  className={`h2h-fee ui-tap${fee === f ? ' is-on' : ''}${blocked ? ' is-blocked' : ''}${
                    f === 0 ? ' is-free' : ''
                  }`}
                  onClick={() => {
                    if (blocked) return;
                    hapticTap();
                    playUiTapSound();
                    onFeeChange(f);
                  }}
                >
                  {f > 0 ? <i className="h2h-coin" aria-hidden /> : null}
                  {entryFeeLabel(f)}
                </button>
              );
            })}
          </div>
          <p className="h2h-hub__stakes">
            {fee > 0
              ? `Winner takes ${entryFeeLabel(fee * 2)} coins · draws refund`
              : canUseCoins
                ? 'Free play · add coins to raise the stakes'
                : 'Free play · sign in to play for coins'}
          </p>
        </section>
      ) : (
        <section className="h2h-hub__entry" aria-label="Rewards">
          <p className="h2h-hub__stakes">
            Private match · winner earns 3× Classic Run XP · loser earns Classic Run XP
          </p>
        </section>
      )}

      {notice ? (
        <p className="h2h-hub__notice" role="status">
          {notice}
        </p>
      ) : null}

      <footer className="h2h-hub__foot">
        {showMatchmaking ? (
          <button type="button" className="h2h-hub__link ui-tap" onClick={tap(onJoinCode)}>
            Have a code? <strong>Join a friend</strong>
          </button>
        ) : null}
        {onMoreModes ? (
          <button type="button" className="h2h-hub__link ui-tap" onClick={tap(onMoreModes)}>
            Bounty mode
          </button>
        ) : null}
        {showWagers ? (
          <p className="h2h-hub__legal">Coins are virtual. No cash value, no cash-out.</p>
        ) : (
          <p className="h2h-hub__legal">Invite a friend with a link or lobby code. No coin wagers.</p>
        )}
      </footer>
    </div>
  );
}
