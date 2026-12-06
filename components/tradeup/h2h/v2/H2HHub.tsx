'use client';

import { useState, type FormEvent } from 'react';
import { hubH2HModes, type H2HGameMode } from '@/lib/multiplayer/gameModes';
import { isValidH2HUsername, sanitizeH2HUsername } from '@/lib/tradeup/h2hUsername';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { playUiTapSound } from '@/lib/tradeup/gameAudio';

interface H2HHubProps {
  playerName: string;
  onNameChange: (name: string) => void;
  notice?: string | null;
  /** Create a private lobby for the currently selected mode. */
  onCreateLobby: (mode: H2HGameMode) => void;
  onJoinCode: () => void;
  /** Native only: the Bounty rules hub. */
  onMoreModes?: () => void;
  onBack: () => void;
}

const MODE_ART: Partial<Record<H2HGameMode, string>> = {
  classic: '/images/home-v2/classic.jpg',
  trivia: '/images/trivia/mode.webp',
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

/** Compact 1V1 lobby — mode select + create / join. */
export function H2HHub({
  playerName,
  onNameChange,
  notice = null,
  onCreateLobby,
  onJoinCode,
  onMoreModes,
  onBack,
}: H2HHubProps) {
  const modes = hubH2HModes();
  const [selected, setSelected] = useState<H2HGameMode>(modes[0]?.id ?? 'classic');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(playerName);
  const [nameError, setNameError] = useState<string | null>(null);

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
    <div className="h2h-hub h2h-hub--lobby" aria-label="1V1">
      <span className="h2h-hub__beam h2h-hub__beam--l" aria-hidden />
      <span className="h2h-hub__beam h2h-hub__beam--r" aria-hidden />

      <button type="button" className="h2h-hub__back ui-tap" onClick={tap(onBack)}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M20 12H5.5M11.5 5 4.5 12l7 7" />
        </svg>
        BACK
      </button>

      <header className="h2h-hub__head">
        <p className="h2h-hub__kicker">PRIVATE MATCH</p>
        <h1 className="h2h-hub__mark">
          1<span>V</span>1
        </h1>
      </header>

      <section className="h2h-hub__faceoff" aria-label="Lobby preview">
        <div className="h2h-hub__seat h2h-hub__seat--you">
          <span className="h2h-hub__avatar" aria-hidden>
            {initials(playerName)}
          </span>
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
              className="h2h-hub__seat-name ui-tap"
              onClick={() => {
                setDraft(playerName);
                setEditing(true);
              }}
            >
              <strong>{playerName}</strong>
              <em>You</em>
            </button>
          )}
        </div>

        <span className="h2h-hub__vs" aria-hidden>
          VS
        </span>

        <div className="h2h-hub__seat h2h-hub__seat--open">
          <span className="h2h-hub__avatar h2h-hub__avatar--empty" aria-hidden>
            +
          </span>
          <div className="h2h-hub__seat-name">
            <strong>Friend</strong>
            <em>Waiting</em>
          </div>
        </div>
      </section>

      {nameError ? <p className="h2h-hub__error">{nameError}</p> : null}

      <div className="h2h-hub__modes" role="radiogroup" aria-label="Game mode">
        {modes.map((mode) => {
          const on = selected === mode.id;
          const art = MODE_ART[mode.id];
          return (
            <button
              key={mode.id}
              type="button"
              role="radio"
              aria-checked={on}
              className={`h2h-hub-mode ui-tap${on ? ' is-on' : ''}`}
              onClick={tap(() => setSelected(mode.id))}
            >
              <span className="h2h-hub-mode__art" aria-hidden>
                {art ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={art} alt="" decoding="async" draggable={false} />
                ) : null}
                <span className="h2h-hub-mode__shade" />
              </span>
              <span className="h2h-hub-mode__copy">
                <strong>{mode.title}</strong>
                <em>{mode.tagline}</em>
              </span>
            </button>
          );
        })}
      </div>

      <div className="h2h-hub__actions">
        <button
          type="button"
          className="h2h-hub__create ui-tap"
          onClick={tap(() => onCreateLobby(selected))}
        >
          CREATE LOBBY
        </button>
        <button type="button" className="h2h-hub__join ui-tap" onClick={tap(onJoinCode)}>
          JOIN WITH CODE
        </button>
        <p className="h2h-hub__xp">Winner earns 3× XP</p>
      </div>

      {notice ? (
        <p className="h2h-hub__notice" role="status">
          {notice}
        </p>
      ) : null}

      {onMoreModes ? (
        <footer className="h2h-hub__foot">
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
        </footer>
      ) : null}
    </div>
  );
}
