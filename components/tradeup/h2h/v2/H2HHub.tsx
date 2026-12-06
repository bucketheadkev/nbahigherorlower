'use client';

import { useState, type FormEvent } from 'react';
import { hubH2HModes, type H2HGameMode } from '@/lib/multiplayer/gameModes';
import { isValidH2HUsername, sanitizeH2HUsername } from '@/lib/tradeup/h2hUsername';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { playUiTapSound } from '@/lib/tradeup/gameAudio';
import { GameBackground } from '../../game/GameBackground';

interface H2HHubProps {
  playerName: string;
  onNameChange: (name: string) => void;
  notice?: string | null;
  onSelectMode: (mode: H2HGameMode) => void;
  onJoinCode: () => void;
  /** Native only: the Bounty rules hub. */
  onMoreModes?: () => void;
  onBack: () => void;
}

/** 1V1 front door — Classic Run or Trivia private friend matches. */
export function H2HHub({
  playerName,
  onNameChange,
  notice = null,
  onSelectMode,
  onJoinCode,
  onMoreModes,
  onBack,
}: H2HHubProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(playerName);
  const [nameError, setNameError] = useState<string | null>(null);
  const modes = hubH2HModes();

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
        {modes.map((mode) => {
          const classic = mode.id === 'classic';
          return (
            <button
              key={mode.id}
              type="button"
              className={`h2h-hub-card ${classic ? 'h2h-hub-card--match' : 'h2h-hub-card--friend'} ui-tap`}
              onClick={tap(() => onSelectMode(mode.id))}
            >
              <span className="h2h-hub-card__glow" aria-hidden />
              <span className="h2h-hub-card__icon" aria-hidden>
                {classic ? (
                  <svg viewBox="0 0 48 48">
                    <path d="M10 34V14l14-8 14 8v20l-14 8-14-8Z" />
                    <path d="M24 6v36M10 14l14 8 14-8M10 34l14-8 14 8" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 48 48">
                    <circle cx="24" cy="24" r="16" />
                    <path d="M18 24h12M24 18v12" />
                    <path d="M16 20c2 6 6 10 8 10s6-4 8-10" />
                  </svg>
                )}
              </span>
              <span className="h2h-hub-card__copy">
                <strong>{mode.title}</strong>
                <em>{mode.tagline}</em>
              </span>
              <span className="h2h-hub-card__go" aria-hidden>
                <svg viewBox="0 0 24 24">
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </span>
            </button>
          );
        })}

        <button type="button" className="h2h-hub-card h2h-hub-card--join ui-tap" onClick={tap(onJoinCode)}>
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
      </div>

      <section className="h2h-hub__entry" aria-label="Rewards">
        <p className="h2h-hub__stakes">
          Private match · winner earns 3× Classic Run XP · loser earns Classic Run XP
        </p>
      </section>

      {notice ? (
        <p className="h2h-hub__notice" role="status">
          {notice}
        </p>
      ) : null}

      <footer className="h2h-hub__foot">
        {onMoreModes ? (
          <button
            type="button"
            className="h2h-hub__link ui-tap"
            onClick={() => {
              hapticTap();
              playUiTapSound();
              onMoreModes();
            }}
          >
            Bounty mode
          </button>
        ) : null}
        <p className="h2h-hub__legal">Invite a friend with a link or lobby code. No coin wagers.</p>
      </footer>
    </div>
  );
}
