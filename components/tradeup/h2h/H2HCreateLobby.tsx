'use client';

import { type FormEvent, useState } from 'react';
import { createRoom } from '@/lib/multiplayer/rooms';
import { H2H_COIN_WAGERS_ENABLED } from '@/lib/multiplayer/h2hRelease';
import {
  H2HV2UnavailableError,
  createFriendRoom,
  entryFeeLabel,
  type H2HEntryFee,
} from '@/lib/multiplayer/h2hV2';
import { MultiplayerApiError } from '@/lib/multiplayer/types';
import { modeDef, type H2HGameMode } from '@/lib/multiplayer/gameModes';
import {
  getH2HUsername,
  isValidH2HUsername,
  sanitizeH2HUsername,
  setH2HUsername,
} from '@/lib/tradeup/h2hUsername';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { H2HLobbyShell } from './H2HLobbyChrome';

interface H2HCreateLobbyProps {
  gameMode: H2HGameMode;
  onCreated: (roomId: string, roomCode: string, gameMode: H2HGameMode) => void;
  onBack: () => void;
  /** Set for turn-based friend rooms; omitted for legacy modes (Bounty). */
  entryFee?: H2HEntryFee;
}

export function H2HCreateLobby({ gameMode, onCreated, onBack, entryFee }: H2HCreateLobbyProps) {
  const [displayName, setDisplayName] = useState(() => getH2HUsername() ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleBack = () => {
    if (busy) return;
    hapticLight();
    onBack();
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const name = sanitizeH2HUsername(displayName);
    if (!isValidH2HUsername(name)) {
      setError('Use 2–16 letters, numbers, spaces, or . _ -');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      setH2HUsername(name);
      // Classic free friend rooms use the v2 create path. Trivia (and other modes)
      // must go through create_room so game_mode sticks on the invite code.
      if (entryFee != null && gameMode === 'classic') {
        const fee = H2H_COIN_WAGERS_ENABLED ? entryFee : 0;
        try {
          const room = await createFriendRoom(name, fee);
          hapticMedium();
          onCreated(room.room_id, room.room_code, gameMode);
          return;
        } catch (err) {
          if (!(err instanceof H2HV2UnavailableError) || fee > 0) throw err;
        }
      }
      const result = await createRoom(name, gameMode);
      hapticMedium();
      onCreated(result.room_id, result.room_code, result.game_mode ?? gameMode);
    } catch (err) {
      const message =
        err instanceof MultiplayerApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not create lobby.';
      setError(message);
      setBusy(false);
    }
  };

  const nameOk = sanitizeH2HUsername(displayName).length >= 2;

  return (
    <H2HLobbyShell
      className="h2h-lobby--form"
      ariaLabel="Create lobby"
      onBack={handleBack}
      backDisabled={busy}
    >
      <header className="h2h-lobby__titles">
        <p className="h2h-lobby__kicker">
          {gameMode === 'trivia'
            ? '1V1 TRIVIA'
            : entryFee != null
              ? 'CHALLENGE A FRIEND'
              : 'CREATE LOBBY'}
        </p>
        <h1 className="h2h-lobby__title">Open a room</h1>
        <p className="h2h-lobby__tagline">
          {gameMode === 'trivia'
            ? modeDef('trivia').tagline
            : entryFee != null && H2H_COIN_WAGERS_ENABLED && entryFee > 0
              ? `${entryFeeLabel(entryFee)} coin entry · winner takes ${entryFeeLabel(entryFee * 2)}`
              : entryFee != null
                ? 'Private Classic Run. Only friends with your link or code can join.'
                : 'What your opponent will see.'}
        </p>
      </header>

      <ol className="h2h-lobby__steps" aria-label="How it works">
        <li className="is-on">
          <b>1</b>Name
        </li>
        <li>
          <b>2</b>Invite
        </li>
        <li>
          <b>3</b>Ready up
        </li>
      </ol>

      <form className="h2h-lobby__form" onSubmit={onSubmit}>
        <label className="h2h-lobby__field">
          <span>Your name in the match</span>
          <input
            className="h2h-lobby__input"
            type="text"
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            maxLength={16}
            value={displayName}
            disabled={busy}
            autoFocus
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Enter a name"
          />
        </label>

        {error ? (
          <p className="h2h-lobby__error" role="alert">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          className="h2h-cta h2h-cta--primary h2h-lobby__cta ui-tap"
          disabled={busy || !nameOk}
        >
          {busy ? 'Creating…' : entryFee != null ? 'Create room' : 'Create lobby'}
        </button>
      </form>
    </H2HLobbyShell>
  );
}
