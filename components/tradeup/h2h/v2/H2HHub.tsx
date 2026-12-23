'use client';

import { useState, type FormEvent } from 'react';
import { useProgression } from '@/hooks/useProgression';
import { hubH2HModes, type H2HGameMode } from '@/lib/multiplayer/gameModes';
import { isValidH2HUsername, sanitizeH2HUsername } from '@/lib/tradeup/h2hUsername';
import { hapticLight, hapticMedium, hapticTap } from '@/lib/tradeup/haptics';
import {
  playUiBackSound,
  playUiConfirmSound,
  playUiTapSound,
} from '@/lib/tradeup/gameAudio';
import { DEFAULT_PROFILE_ICON } from '@/lib/tradeup/progression/config';
import { ProfileEmblem } from '../../progression/ProfileEmblem';
import { CoinBalance } from '../../xp/CoinBalance';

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

/** Thumbnail per mode. New modes only need an entry here (falls back to a cobalt plate). */
const MODE_ART: Partial<Record<H2HGameMode, { src: string; fit: 'contain' | 'cover' }>> = {
  classic: { src: '/images/h2h/mode-classic.jpg', fit: 'cover' },
  trivia: { src: '/images/h2h/mode-trivia.jpg', fit: 'cover' },
};

const MODE_BLURB: Partial<Record<H2HGameMode, string>> = {
  classic: 'Draft five jerseys. Higher team value wins.',
  trivia: 'Same 10 questions. More right answers wins.',
};

/** 1V1 party screen — your seat, an invite seat, and a mode picker that grows with new modes. */
export function H2HHub({
  playerName,
  onNameChange,
  notice = null,
  onCreateLobby,
  onJoinCode,
  onMoreModes,
  onBack,
}: H2HHubProps) {
  const progression = useProgression();
  const modes = hubH2HModes();
  const [selected, setSelected] = useState<H2HGameMode>(modes[0]?.id ?? 'classic');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(playerName);
  const [nameError, setNameError] = useState<string | null>(null);

  const selectedDef = modes.find((m) => m.id === selected) ?? modes[0];

  const pickMode = (id: H2HGameMode) => {
    if (id === selected) {
      hapticLight();
      playUiTapSound();
      return;
    }
    hapticMedium();
    playUiConfirmSound();
    setSelected(id);
  };

  const create = () => {
    hapticMedium();
    playUiConfirmSound();
    onCreateLobby(selected);
  };

  const join = () => {
    hapticLight();
    playUiTapSound();
    onJoinCode();
  };

  const back = () => {
    hapticLight();
    playUiBackSound();
    onBack();
  };

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    const clean = sanitizeH2HUsername(draft);
    if (!isValidH2HUsername(clean)) {
      setNameError('2–24 letters, numbers, spaces or . _ -');
      return;
    }
    playUiConfirmSound();
    setNameError(null);
    onNameChange(clean);
    setEditing(false);
  };

  return (
    <div className="h2h-hub h2h-hub--lobby h2h-hub--v3" aria-label="1V1">
      <header className="h2x-top">
        <button type="button" className="h2x-back ui-tap" onClick={back} aria-label="Back">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 5 8 12l7 7" />
          </svg>
        </button>
        <h1 className="h2x-title">
          1<span>V</span>1
        </h1>
        <CoinBalance />
      </header>

      <section className="h2x-party" aria-label="Players">
        <div className="h2x-seat h2x-seat--you">
          <span className="h2x-seat__icon">
            <ProfileEmblem icon={DEFAULT_PROFILE_ICON} />
            <span className="h2x-seat__lv">LV {progression.level}</span>
          </span>
          {editing ? (
            <form className="h2x-seat__form" onSubmit={saveName}>
              <input
                className="h2x-seat__input"
                value={draft}
                maxLength={24}
                autoFocus
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setNameError(null);
                }}
                aria-label="1V1 display name"
              />
              <button type="submit" className="h2x-seat__save ui-tap">
                Save
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="h2x-seat__name ui-tap"
              onClick={() => {
                hapticTap();
                playUiTapSound();
                setDraft(playerName);
                setEditing(true);
              }}
              aria-label={`${playerName}. Edit 1V1 name`}
            >
              <strong>{playerName}</strong>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M4 16.8V20h3.2L18.6 8.6l-3.2-3.2L4 16.8z" />
              </svg>
            </button>
          )}
        </div>

        <span className="h2x-vs" aria-hidden>
          VS
        </span>

        <button type="button" className="h2x-seat h2x-seat--open ui-tap" onClick={create}>
          <span className="h2x-seat__icon h2x-seat__icon--open" aria-hidden>
            <svg viewBox="0 0 24 24">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span className="h2x-seat__name h2x-seat__name--static">
            <strong>Invite friend</strong>
          </span>
        </button>
      </section>

      {nameError ? <p className="h2x-error">{nameError}</p> : null}

      <section className="h2x-modes" aria-label="Game mode">
        <div className="h2x-modes__head">
          <h2>Game mode</h2>
          <span className="h2x-xp" aria-label="Winner earns 3 times base XP">
            <b>3×</b> XP to the winner
          </span>
        </div>

        <div className="h2x-modes__grid" role="radiogroup" aria-label="Game mode">
          {modes.map((mode) => {
            const on = selected === mode.id;
            const art = MODE_ART[mode.id];
            return (
              <button
                key={mode.id}
                type="button"
                role="radio"
                aria-checked={on}
                className={`h2x-mode h2x-mode--${mode.id} ui-tap${on ? ' is-on' : ''}`}
                onClick={() => pickMode(mode.id)}
              >
                <span className="h2x-mode__art" aria-hidden>
                  {art ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={art.src}
                      alt=""
                      decoding="async"
                      draggable={false}
                      className={`h2x-mode__img h2x-mode__img--${art.fit}`}
                    />
                  ) : null}
                </span>
                <span className="h2x-mode__copy">
                  <strong>{mode.title}</strong>
                  <span>{MODE_BLURB[mode.id] ?? mode.tagline}</span>
                </span>
                <span className="h2x-mode__check" aria-hidden>
                  <svg viewBox="0 0 16 16">
                    <path d="M3.5 8.4l3 3 6-6.6" />
                  </svg>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="h2x-actions">
        <button type="button" className="h2x-create ui-tap" onClick={create}>
          <span>Create lobby</span>
          {selectedDef ? <em>{selectedDef.title}</em> : null}
        </button>
        <button type="button" className="h2x-join ui-tap" onClick={join}>
          Join with code
        </button>
      </div>

      {notice ? (
        <p className="h2x-notice" role="status">
          {notice}
        </p>
      ) : null}

      {onMoreModes ? (
        <footer className="h2x-foot">
          <button
            type="button"
            className="h2x-link ui-tap"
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
