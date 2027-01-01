'use client';

import { useRef, useState, type FormEvent } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useProgression } from '@/hooks/useProgression';
import { hubH2HModes, type H2HGameMode } from '@/lib/multiplayer/gameModes';
import { isValidH2HUsername, sanitizeH2HUsername } from '@/lib/tradeup/h2hUsername';
import { hapticLight, hapticMedium, hapticTap } from '@/lib/tradeup/haptics';
import { playUiBackSound, playUiConfirmSound, playUiTapSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { Word } from '../../home/HomeCtaFace';
import { ProfileEmblem } from '../../progression/ProfileEmblem';
import { CoinBalance } from '../../xp/CoinBalance';
import { FitText } from './H2HFaceOff';
import { H2HField } from './H2HField';
import { H2HModePicker, modeRule } from './H2HModePicker';

gsap.registerPlugin(useGSAP);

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

/** 1v1 with a friend: the 1v1 home's own room, with the other seat yours to fill. */
export function H2HHub({
  playerName,
  onNameChange,
  notice = null,
  onCreateLobby,
  onJoinCode,
  onMoreModes,
  onBack,
}: H2HHubProps) {
  const root = useRef<HTMLDivElement>(null);
  const progression = useProgression();
  const level = progression.level;
  const modes = hubH2HModes();
  const [selected, setSelected] = useState<H2HGameMode>(modes[0]?.id ?? 'classic');
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(playerName);
  const [nameError, setNameError] = useState<string | null>(null);
  const mode = modes.find((m) => m.id === selected) ?? modes[0];

  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      gsap.from('.vx-lob__main', { opacity: 0, duration: 0.2, ease: 'power1.out', clearProps: 'opacity' });
    },
    { scope: root },
  );

  const create = () => {
    hapticMedium();
    playUiConfirmSound();
    onCreateLobby(selected);
  };

  const editName = () => {
    hapticTap();
    playUiTapSound();
    setDraft(playerName);
    setNameError(null);
    setEditing((on) => !on);
  };

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    const clean = sanitizeH2HUsername(draft);
    if (!isValidH2HUsername(clean)) {
      setNameError('2–24 letters, numbers, spaces or . _ -');
      return;
    }
    playUiConfirmSound();
    onNameChange(clean);
    setEditing(false);
  };

  return (
    <div ref={root} className="vx vx-lob vx-pal" aria-label="1v1 with a friend">
      <H2HField />

      <header className="vx-top">
        <button
          type="button"
          className="vx-back"
          onClick={() => {
            hapticLight();
            playUiBackSound();
            onBack();
          }}
          aria-label="Back"
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 5 8 12l7 7" />
          </svg>
        </button>
        <CoinBalance />
      </header>

      <main className="vx-lob__main">
        <h1 className="vx-lob__title">1V1</h1>

        <div className="vx-pal__mid">
          <section className="vx-pal__seats" aria-label="Players">
            <button type="button" className="vx-pal__seat" onClick={editName} aria-label={`${playerName}. Edit name`}>
              <span className="vx-lob__face">
                <ProfileEmblem icon={progression.icon} />
                <b className="vx-lob__lv">LV {level}</b>
              </span>
              <span className="vx-pal__who">
                <span>
                  <FitText text={playerName} />
                </span>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M4 16.800V20h3.200L18.600 8.600l-3.200-3.200L4 16.800z" />
                </svg>
              </span>
            </button>

            <span className="vx-pal__vs" aria-hidden>
              VS
            </span>

            <button type="button" className="vx-pal__seat is-open" onClick={create} aria-label="Invite friend">
              <span className="vx-lob__face">
                <svg className="vx-pal__plus" viewBox="0 0 48 48" aria-hidden>
                  <circle cx="24" cy="24" r="22.500" />
                  <path d="M24 15v18M15 24h18" />
                </svg>
              </span>
              <span className="vx-pal__who">
                <span>
                  <FitText text="Invite friend" />
                </span>
              </span>
            </button>
          </section>

          {editing ? (
            <form className="vx-pal__edit" onSubmit={saveName}>
              <div>
                <input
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
                  aria-label="1v1 name"
                  aria-invalid={Boolean(nameError)}
                />
                <button type="submit">Save</button>
              </div>
              {nameError ? <p role="alert">{nameError}</p> : null}
            </form>
          ) : (
            <section className="vx-pal__mode" aria-live="polite">
              <h2>{mode?.title}</h2>
              <p>{mode ? modeRule(mode.id) || mode.tagline : null}</p>
              <p className="vx-pal__xp">
                <b>2×</b> XP to the winner
              </p>
            </section>
          )}
        </div>

        {notice ? (
          <p className="vx-pal__notice" role="status">
            {notice}
          </p>
        ) : null}

        <div className="vx-lob__go">
          <button type="button" onClick={create} aria-label={`Create lobby. ${mode?.title ?? ''}`}>
            <span className="hcta hcta--play" aria-hidden>
              <span className="hcta__glow" />
              <span className="hcta__side" />
              <span className="hcta__cap">
                <span className="hcta__light" />
                <Word width={206} max={33}>
                  Create lobby
                </Word>
                <small>{mode?.title}</small>
              </span>
            </span>
          </button>
          <button
            type="button"
            aria-label="Modes"
            aria-haspopup="dialog"
            onClick={() => {
              hapticMedium();
              playUiConfirmSound();
              setEditing(false);
              setPicking(true);
            }}
          >
            <span className="hcta hcta--modes" aria-hidden>
              <span className="hcta__glow" />
              <span className="hcta__side" />
              <span className="hcta__cap">
                <Word width={80} max={28}>
                  Modes
                </Word>
              </span>
            </span>
          </button>
        </div>

        <button
          type="button"
          className="vx-pal__join"
          onClick={() => {
            hapticLight();
            playUiTapSound();
            onJoinCode();
          }}
        >
          Join with code
        </button>
      </main>

      {picking ? (
        <H2HModePicker
          selected={selected}
          onSelect={setSelected}
          onBounty={onMoreModes}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </div>
  );
}
