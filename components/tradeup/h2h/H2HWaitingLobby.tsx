'use client';

import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { slotFor, useRoomLobby } from '@/hooks/useRoomLobby';
import { clearActiveRoom, writeActiveRoom } from '@/lib/multiplayer/activeRoom';
import {
  buildH2HInviteWebLink,
  clearPendingH2HJoinCode,
  shareH2HInvite,
} from '@/lib/multiplayer/h2hInvite';
import { leaveRoom } from '@/lib/multiplayer/rooms';
import { playH2HJoinSound, playH2HReadySound, unlockGameAudio } from '@/lib/tradeup/gameAudio';
import { unlockH2HReactionAudio } from '@/lib/tradeup/h2hEmojiSound';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import type { H2HGameMode } from '@/lib/multiplayer/gameModes';
import { h2hDebug } from '@/lib/multiplayer/h2hDebug';
import { H2H_COIN_WAGERS_ENABLED } from '@/lib/multiplayer/h2hRelease';
import { useProgression } from '@/hooks/useProgression';
import { useProfileIconsByUser } from '@/hooks/useProfileIcons';
import type { ProfileIconId } from '@/lib/tradeup/progression/config';
import { ProfileEmblem } from '../progression/ProfileEmblem';
import { H2HLobbyShell, H2HLoadingScreen, H2HDisconnectNotice } from './H2HLobbyChrome';

interface H2HWaitingLobbyProps {
  roomId: string;
  userId: string;
  onLeft: () => void;
  onPlaying: () => void;
  preferredMode?: H2HGameMode;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function H2HWaitingLobby({
  roomId,
  userId,
  onLeft,
  onPlaying,
  preferredMode = 'classic',
}: H2HWaitingLobbyProps) {
  const progression = useProgression();
  const { snapshot, loading, error, setReady, readyBusy, startGame, startBusy } = useRoomLobby({
    roomId,
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [copyFlash, setCopyFlash] = useState(false);
  const [inviteFlash, setInviteFlash] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const leaveLock = useRef(false);
  const transitioned = useRef(false);
  const autoStartAttempted = useRef(false);
  const hadOpponentRef = useRef(false);
  const onPlayingRef = useRef(onPlaying);
  onPlayingRef.current = onPlaying;

  const room = snapshot?.room ?? null;
  const playersEarly = snapshot?.players ?? [];
  const p1Early = slotFor(playersEarly, 1);
  const p2Early = slotFor(playersEarly, 2);
  const meSlotEarly = p2Early && p2Early.user_id === userId ? p2Early : p1Early;
  const themSlotEarly = meSlotEarly === p1Early ? p2Early : p1Early;
  const iconOfUser = useProfileIconsByUser(themSlotEarly?.user_id ? [themSlotEarly.user_id] : []);
  const lobbyMode: H2HGameMode = room?.game_mode ?? preferredMode;
  const inviteMode = lobbyMode === 'trivia' || lobbyMode === 'classic' ? lobbyMode : null;
  const players = snapshot?.players ?? [];
  const p1 = slotFor(players, 1);
  const p2 = slotFor(players, 2);
  const me = players.find((p) => p.user_id === userId) ?? null;
  const distinctPlayers = new Set(players.map((p) => p.user_id).filter(Boolean)).size;
  // Two seats filled means the opponent is present even if local auth id drifted.
  const opponentHere =
    distinctPlayers >= 2 || Boolean(p1 && p2 && p1.user_id && p2.user_id && p1.user_id !== p2.user_id);
  const bothReady = Boolean(
    opponentHere && p1 && p2 && p1.user_id !== p2.user_id && p1.is_ready && p2.is_ready,
  );

  useEffect(() => {
    if (players.some((p) => p.user_id !== userId)) {
      hadOpponentRef.current = true;
    }
  }, [players, userId]);

  // Arrival and ready cues for the other seat (my own ready plays on the tap).
  const opponentRow = players.find((p) => p.user_id && p.user_id !== userId) ?? null;
  const opponentReady = Boolean(opponentRow?.is_ready);
  const cueRef = useRef<{ here: boolean; ready: boolean } | null>(null);
  useEffect(() => {
    const prev = cueRef.current;
    cueRef.current = { here: opponentHere, ready: opponentReady };
    if (!prev) return;
    if (opponentHere && !prev.here) {
      playH2HJoinSound();
      hapticMedium();
    } else if (opponentReady && !prev.ready) {
      playH2HReadySound(false);
      hapticLight();
    }
  }, [opponentHere, opponentReady]);

  // Either player leaving should notify whoever remains (host leave abandons;
  // guest leave removes their row — both paths surface the disconnect notice).
  useEffect(() => {
    if (!room || disconnected || leaving) return;
    const abandoned = room.status === 'abandoned';
    const opponentLeft =
      hadOpponentRef.current &&
      Boolean(me) &&
      !players.some((p) => p.user_id !== userId) &&
      (room.status === 'waiting' || room.status === 'playing');
    if (!abandoned && !opponentLeft) return;
    clearActiveRoom();
    clearPendingH2HJoinCode();
    setDisconnected(true);
  }, [disconnected, leaving, me, players, room, userId]);

  useEffect(() => {
    if (!room?.room_code) return;
    writeActiveRoom(room.id, room.room_code);
  }, [room?.id, room?.room_code]);

  useEffect(() => {
    if (!room || room.status !== 'playing' || transitioned.current) return;
    transitioned.current = true;
    h2hDebug('lobby.enterMatch', { roomId: room.id, status: room.status });
    onPlayingRef.current();
  }, [room]);

  useEffect(() => {
    if (!room || !bothReady || room.status !== 'waiting') {
      autoStartAttempted.current = false;
      return;
    }
    // Prefer host start_room; if set_player_ready already flipped status to playing,
    // the status effect above enters the match. Guests skip start_room (NOT_HOST).
    if (room.host_user_id !== userId || autoStartAttempted.current || startBusy) return;
    autoStartAttempted.current = true;
    h2hDebug('lobby.hostAutoStart', { roomId: room.id });
    void startGame().catch(() => {
      autoStartAttempted.current = false;
    });
  }, [bothReady, room, startBusy, startGame, userId]);

  useEffect(() => {
    if (!copyFlash) return;
    const id = window.setTimeout(() => setCopyFlash(false), 1600);
    return () => window.clearTimeout(id);
  }, [copyFlash]);

  useEffect(() => {
    if (!inviteFlash) return;
    const id = window.setTimeout(() => setInviteFlash(null), 2200);
    return () => window.clearTimeout(id);
  }, [inviteFlash]);

  const press = (fn: () => void, disabled: boolean) => (e: ReactMouseEvent) => {
    e.preventDefault();
    if (disabled) return;
    hapticLight();
    fn();
  };

  const handleCopy = useCallback(async () => {
    if (!room?.room_code || leaving) return;
    const ok = await copyText(buildH2HInviteWebLink(room.room_code));
    if (ok) {
      hapticMedium();
      setCopyFlash(true);
      setActionError(null);
    } else {
      setActionError('Could not copy the invite link.');
    }
  }, [leaving, room?.room_code]);

  const handleInvite = useCallback(async () => {
    if (!room?.room_code || leaving || inviteBusy) return;
    setInviteBusy(true);
    setActionError(null);
    try {
      const result = await shareH2HInvite(room.room_code, inviteMode);
      if (result.ok === false && !result.cancelled) {
        setActionError(result.message);
        return;
      }
      if (result.ok) {
        hapticMedium();
        if (result.method === 'clipboard') {
          setInviteFlash('Copied');
        } else {
          setInviteFlash(null);
        }
      }
    } finally {
      setInviteBusy(false);
    }
  }, [inviteBusy, inviteMode, leaving, room?.room_code]);

  const handleReadyToggle = useCallback(async () => {
    if (!me || readyBusy || leaving || room?.status !== 'waiting') return;
    try {
      setActionError(null);
      // Sync unlock on this Ready gesture — both game wheel + reaction soundboard.
      unlockGameAudio();
      unlockH2HReactionAudio();
      if (!me.is_ready) playH2HReadySound(true);
      const result = await setReady(!me.is_ready);
      hapticMedium();
      h2hDebug('lobby.readyTap', { ready: !me.is_ready, started: result.started });
    } catch {
      /* surfaced via hook error */
    }
  }, [leaving, me, readyBusy, room?.status, setReady]);

  const handleLeave = useCallback(async () => {
    if (leaveLock.current) return;
    leaveLock.current = true;
    setLeaving(true);
    setActionError(null);
    try {
      await leaveRoom(roomId);
    } catch {
      /* still exit locally */
    } finally {
      clearActiveRoom();
      clearPendingH2HJoinCode();
      onLeft();
    }
  }, [onLeft, roomId]);

  if (disconnected) {
    return (
      <H2HDisconnectNotice
        onContinue={() => {
          void leaveRoom(roomId).catch(() => undefined);
          clearActiveRoom();
          clearPendingH2HJoinCode();
          onLeft();
        }}
      />
    );
  }

  if (loading && !room) {
    return <H2HLoadingScreen status="Opening lobby…" />;
  }

  const showError = actionError || error;
  const shareDisabled = !room?.room_code || leaving || inviteBusy;
  const readyDisabled = readyBusy || startBusy || leaving || !opponentHere;

  const code = room?.room_code ?? '';
  const meSlot = p2 && p2.user_id === userId ? p2 : p1;
  const themSlot = meSlot === p1 ? p2 : p1;
  const opponentIcon = themSlot?.user_id ? iconOfUser(themSlot.user_id) : null;
  const hint =
    room?.status !== 'waiting'
      ? null
      : bothReady
        ? 'Both ready. Tipping off…'
        : !opponentHere
          ? 'Send the link or code. The room stays open while you wait.'
          : me?.is_ready
            ? `Waiting for ${themSlot?.display_name ?? 'your friend'} to ready up…`
            : themSlot?.is_ready
              ? `${themSlot.display_name ?? 'Your friend'} is ready. Your move.`
              : 'Your friend is here. Ready up to start.';

  return (
    <H2HLobbyShell className="h2h-lobby--waiting" ariaLabel="Waiting lobby">
      <header className="h2h-lobby__titles h2h-lobby__titles--code">
        <p className="h2h-lobby__kicker">PRIVATE ROOM</p>
        <button
          type="button"
          className={`h2h-lobby__tiles ui-tap${copyFlash ? ' is-copied' : ''}`}
          aria-label={code ? `Room code ${code.split('').join(' ')}. Tap to copy the invite link.` : 'Room code'}
          aria-disabled={shareDisabled}
          onClick={press(() => void handleCopy(), shareDisabled)}
        >
          {(code || '····').split('').map((ch, i) => (
            <span key={i} className="h2h-lobby__tile" style={{ '--i': i } as CSSProperties}>
              {ch}
            </span>
          ))}
        </button>
        <h1 className="h2h-lobby__code h2h-lobby__code-sr">{code}</h1>
        {lobbyMode === 'trivia' ? (
          <p className="h2h-lobby__stakes">10 questions · 15s each · XP on finish</p>
        ) : room?.turn_seconds ? (
          <p
            className={`h2h-lobby__stakes${
              H2H_COIN_WAGERS_ENABLED && room.entry_fee && room.entry_fee > 0 ? ' is-coins' : ''
            }`}
          >
            {H2H_COIN_WAGERS_ENABLED && room.entry_fee && room.entry_fee > 0 ? (
              <>
                <i className="h2h-coin" aria-hidden />
                {room.entry_fee.toLocaleString('en-US')} entry · winner takes{' '}
                {(room.entry_fee * 2).toLocaleString('en-US')}
              </>
            ) : (
              `5 picks each · ${room.turn_seconds}s turns · XP on finish`
            )}
          </p>
        ) : (
          <p className="h2h-lobby__stakes">Private Classic Run · XP on finish</p>
        )}
      </header>

      <div className="h2h-lobby__share-row">
        <button
          type="button"
          className="h2h-cta h2h-cta--ghost h2h-lobby__share ui-tap"
          aria-disabled={shareDisabled}
          onClick={press(() => void handleInvite(), shareDisabled)}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M12 15V3.5M7.5 8 12 3.5 16.5 8M5 12.5v6.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-6.5" />
          </svg>
          {inviteBusy ? '…' : inviteFlash ?? 'Invite'}
        </button>
        <button
          type="button"
          className="h2h-cta h2h-cta--ghost h2h-lobby__share ui-tap"
          aria-disabled={shareDisabled}
          onClick={press(() => void handleCopy(), shareDisabled)}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M9 15 15 9M10.5 6.5l1.8-1.8a4 4 0 0 1 5.7 5.7l-1.8 1.8M13.5 17.5l-1.8 1.8a4 4 0 0 1-5.7-5.7l1.8-1.8" />
          </svg>
          {copyFlash ? 'Copied' : 'Copy link'}
        </button>
      </div>

      <section className="h2h-lobby__faceoff" aria-live="polite" aria-label="Players">
        <PlayerSlot
          side="me"
          name={meSlot?.display_name ?? null}
          ready={Boolean(meSlot?.is_ready)}
          isHost={Boolean(meSlot && room && meSlot.user_id === room.host_user_id)}
          isYou
          icon={progression.icon}
          emptyText="You"
        />
        <span className={`h2h-lobby__vs${opponentHere ? ' is-on' : ''}`} aria-hidden>
          VS
        </span>
        <PlayerSlot
          side="opp"
          name={opponentHere ? themSlot?.display_name ?? 'Friend' : null}
          ready={Boolean(opponentHere && themSlot?.is_ready)}
          isHost={Boolean(themSlot && room && themSlot.user_id === room.host_user_id)}
          isYou={false}
          icon={opponentIcon}
          emptyText="Waiting for friend"
        />
      </section>

      {hint ? (
        <p className={`h2h-lobby__hint${bothReady ? ' is-go' : ''}`} aria-live="polite">
          {hint}
        </p>
      ) : null}

      {me && room?.status === 'waiting' ? (
        <button
          type="button"
          className={`h2h-cta h2h-lobby__cta h2h-lobby__ready ui-tap${
            me.is_ready ? ' is-armed' : ' h2h-cta--primary'
          }${opponentHere && !me.is_ready ? ' is-calling' : ''}`}
          disabled={readyDisabled}
          onClick={press(() => void handleReadyToggle(), readyDisabled)}
        >
          {readyBusy ? '…' : me.is_ready ? (
            <>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
              </svg>
              Ready · tap to cancel
            </>
          ) : opponentHere ? (
            'Ready up'
          ) : (
            'Waiting for friend'
          )}
        </button>
      ) : null}

      {showError ? (
        <p className="h2h-lobby__error" role="alert">
          {showError}
        </p>
      ) : null}

      <button
        type="button"
        className="h2h-lobby__leave ui-tap"
        disabled={leaving}
        onClick={press(() => void handleLeave(), leaving)}
      >
        {leaving ? 'Leaving…' : 'Leave lobby'}
      </button>
    </H2HLobbyShell>
  );
}

function PlayerSlot({
  side,
  name,
  ready,
  isHost,
  isYou,
  icon,
  emptyText,
}: {
  side: 'me' | 'opp';
  name: string | null;
  ready: boolean;
  isHost: boolean;
  isYou: boolean;
  icon: ProfileIconId | null;
  emptyText: string;
}) {
  const progression = useProgression();
  const filled = Boolean(name);
  const showEmblem = filled;
  return (
    <div
      className={`h2h-lobby__seat h2h-lobby__seat--${side}${filled ? ' is-filled' : ' is-open'}${
        ready ? ' is-ready' : filled ? ' is-waiting' : ''
      }`}
    >
      <span className={`h2h-lobby__seat-badge${showEmblem ? ' has-emblem' : ''}`} aria-hidden>
        {showEmblem ? (
          <>
            <ProfileEmblem icon={icon} />
            {isYou ? <span className="h2h-lobby__seat-lv">LV {progression.level}</span> : null}
          </>
        ) : (
          <i className="h2h-lobby__seat-pulse" />
        )}
      </span>
      <div className="h2h-lobby__seat-meta">
        {isYou ? <span className="h2h-lobby__seat-tag">You</span> : null}
        {isHost ? <span className="h2h-lobby__seat-tag">Host</span> : null}
        {!isYou && !isHost && filled ? <span className="h2h-lobby__seat-tag">Guest</span> : null}
      </div>
      <p className="h2h-lobby__seat-name">{name ?? emptyText}</p>
      <span className={`h2h-lobby__seat-state${ready ? ' is-on' : ''}`}>
        {ready ? 'Ready' : filled ? 'Not ready' : 'Open seat'}
      </span>
    </div>
  );
}
