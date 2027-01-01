'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAnonymousAuth } from '@/hooks/useAnonymousAuth';
import {
  clearActiveRoom,
  readActiveRoom,
  writeActiveRoom,
} from '@/lib/multiplayer/activeRoom';
import {
  clearPendingH2HJoinCode,
  consumePendingH2HJoinCode,
} from '@/lib/multiplayer/h2hInvite';
import { isValidH2HRoomCode, sanitizeH2HRoomCode } from '@/lib/multiplayer/roomCode';
import { joinRoom, fetchRoomLobby, leaveRoom } from '@/lib/multiplayer/rooms';
import { ensureInviteDisplayName, setH2HUsername } from '@/lib/tradeup/h2hUsername';
import type { H2HGameMode } from '@/lib/multiplayer/gameModes';
import { isEntryFee, reclaimStaleEscrow, type H2HEntryFee } from '@/lib/multiplayer/h2hV2';
import {
  H2H_AI_OPPONENTS_ENABLED,
  H2H_COIN_WAGERS_ENABLED,
  H2H_PUBLIC_MATCHMAKING_ENABLED,
  H2H_QUICK_MATCH_ENABLED,
} from '@/lib/multiplayer/h2hRelease';
import { consumeQuickPrematchResume, markQuickPrematchResume } from '@/lib/multiplayer/h2hQuickResume';
import { isNativeApp } from '@/lib/platform/isNativeApp';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useXpProfile } from '@/hooks/useXpProfile';
import { syncCloudCoinsIntoLocal } from '@/lib/tradeup/xp/cloudCoins';
import { requestOpenShop } from '@/lib/tradeup/openShop';
import { H2HCreateLobby } from './h2h/H2HCreateLobby';
import { H2HJoinLobby } from './h2h/H2HJoinLobby';
import { H2HLoadingScreen, H2HLobbyShell } from './h2h/H2HLobbyChrome';
import { H2HModeSelectScreen } from './h2h/H2HModeSelectScreen';
import { H2HWaitingLobby } from './h2h/H2HWaitingLobby';
import { H2HAIMatch } from './h2h/v2/H2HAIMatch';
import { H2HHub } from './h2h/v2/H2HHub';
import { H2HMatchmaking } from './h2h/v2/H2HMatchmaking';
import { H2HMatchRouter } from './h2h/v2/H2HMatchRouter';
import { H2HModeGate } from './h2h/v2/H2HModeGate';
import { H2HQuickPrematch } from './h2h/v2/H2HQuickPrematch';
import { H2HQuickMatch } from './h2h/v2/H2HQuickMatch';
import type { H2HQuickOpponent } from '@/lib/multiplayer/h2hQuickAi';

type LobbyScreen =
  | 'gate'
  | 'hub'
  | 'modes'
  | 'create'
  | 'join'
  | 'waiting'
  | 'match'
  | 'matchmaking'
  | 'ai'
  | 'quick_prematch'
  | 'quick';

const FEE_KEY = 'h2h:entry-fee';

function readSavedFee(): H2HEntryFee {
  try {
    const n = Number(window.localStorage.getItem(FEE_KEY));
    return isEntryFee(n) ? n : 0;
  } catch {
    return 0;
  }
}

function initialLobbyScreen(hasInvite: boolean): LobbyScreen {
  if (hasInvite) return 'join';
  if (typeof window !== 'undefined' && consumeQuickPrematchResume()) return 'gate';
  return H2H_QUICK_MATCH_ENABLED ? 'gate' : 'hub';
}

interface HeadToHeadFlowProps {
  onExit: () => void;
  pendingJoinCode?: string | null;
  onJoinCodeConsumed?: () => void;
}

function readInitialInviteCode(pendingJoinCode: string | null | undefined): string | null {
  if (pendingJoinCode) {
    const code = sanitizeH2HRoomCode(pendingJoinCode);
    if (isValidH2HRoomCode(code)) return code;
  }
  const stored = consumePendingH2HJoinCode();
  return stored && isValidH2HRoomCode(stored) ? stored : null;
}

/**
 * 1V1 shell — native: Choose Game → create/join → lobby → match.
 * Web: entry → Standard create/join (no Bounty hub).
 * Always clears sticky invite/active-room state so abandoned lobbies never block re-entry.
 */
export function HeadToHeadFlow({
  onExit,
  pendingJoinCode = null,
  onJoinCodeConsumed,
}: HeadToHeadFlowProps) {
  const auth = useAnonymousAuth();
  const initialInvite = useRef(readInitialInviteCode(pendingJoinCode));
  const nativeApp = isNativeApp();
  const [screen, setScreen] = useState<LobbyScreen>(() =>
    initialLobbyScreen(Boolean(initialInvite.current)),
  );
  const [roomId, setRoomId] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<H2HGameMode>('classic');
  const [restoring, setRestoring] = useState(true);
  const [inviteJoinCode, setInviteJoinCode] = useState<string | null>(
    () => initialInvite.current,
  );
  const [inviteJoinBusy, setInviteJoinBusy] = useState(false);
  const [inviteJoinError, setInviteJoinError] = useState<string | null>(null);
  const restoreAttempted = useRef(false);
  const inviteJoinAttempted = useRef(false);
  const onJoinCodeConsumedRef = useRef(onJoinCodeConsumed);
  onJoinCodeConsumedRef.current = onJoinCodeConsumed;

  const { state: account } = useAccountAuth();
  const { coins } = useXpProfile();
  const canUseCoins = account.status === 'permanent' && H2H_COIN_WAGERS_ENABLED;
  const [fee, setFee] = useState<H2HEntryFee>(() =>
    H2H_COIN_WAGERS_ENABLED ? readSavedFee() : 0,
  );
  /** Undefined = legacy create (Bounty); a number = turn-based friend room at that entry. */
  const [createFee, setCreateFee] = useState<H2HEntryFee | undefined>(undefined);
  const [playerName, setPlayerName] = useState(() => ensureInviteDisplayName());
  const [hubNotice, setHubNotice] = useState<string | null>(null);
  const [aiRound, setAiRound] = useState(0);
  const [quickRound, setQuickRound] = useState(0);
  const [quickSeed, setQuickSeed] = useState<H2HQuickOpponent | null>(null);
  const [quickPrematchError, setQuickPrematchError] = useState<string | null>(null);
  const effectiveFee: H2HEntryFee = H2H_COIN_WAGERS_ENABLED
    ? fee > 0 && (!canUseCoins || coins < fee)
      ? 0
      : fee
    : 0;

  const changeFee = useCallback((next: H2HEntryFee) => {
    setFee(next);
    try {
      window.localStorage.setItem(FEE_KEY, String(next));
    } catch {
      /* private mode */
    }
  }, []);

  const changeName = useCallback((next: string) => {
    setPlayerName(setH2HUsername(next) ?? next);
  }, []);

  // Signed-in players start with their account name instead of a random guest tag.
  const accountUsername = account.status === 'permanent' ? account.profile.username : null;
  useEffect(() => {
    if (!accountUsername || !/^Guest [A-Z0-9]{4}$/.test(playerName)) return;
    const seeded = setH2HUsername(accountUsername);
    if (seeded) setPlayerName(seeded);
  }, [accountUsername, playerName]);

  // Refund leftover escrow from older wager builds, then pull the true balance.
  useEffect(() => {
    if (auth.status !== 'ready') return;
    void reclaimStaleEscrow().finally(() => {
      if (account.status === 'permanent') void syncCloudCoinsIntoLocal().catch(() => undefined);
    });
  }, [account.status, auth.status]);

  const resetInviteState = useCallback(() => {
    clearPendingH2HJoinCode();
    setInviteJoinCode(null);
    setInviteJoinError(null);
    setInviteJoinBusy(false);
    inviteJoinAttempted.current = false;
  }, []);

  const enterRoom = useCallback((nextRoomId: string, nextCode: string) => {
    clearPendingH2HJoinCode();
    writeActiveRoom(nextRoomId, nextCode);
    setRoomId(nextRoomId);
    setInviteJoinCode(null);
    setInviteJoinError(null);
    setScreen('waiting');
  }, []);

  const exitToHome = useCallback(() => {
    const leavingId = roomId;
    clearActiveRoom();
    clearPendingH2HJoinCode();
    resetInviteState();
    setRoomId(null);
    if (leavingId) {
      void leaveRoom(leavingId).catch(() => undefined);
    }
    onExit();
  }, [onExit, resetInviteState, roomId]);

  useEffect(() => {
    if (!pendingJoinCode) return;
    const code = sanitizeH2HRoomCode(pendingJoinCode);
    if (!isValidH2HRoomCode(code)) return;
    setInviteJoinCode(code);
    setInviteJoinError(null);
    inviteJoinAttempted.current = false;
    setScreen('join');
    onJoinCodeConsumedRef.current?.();
  }, [pendingJoinCode]);

  useEffect(() => {
    if (auth.status === 'loading') return;
    if (restoreAttempted.current) return;
    restoreAttempted.current = true;

    if (auth.status !== 'ready') {
      setRestoring(false);
      return;
    }

    if (inviteJoinCode) {
      setRestoring(false);
      return;
    }

    const saved = readActiveRoom();
    if (!saved) {
      setRestoring(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const snap = await fetchRoomLobby(saved.roomId);
        if (cancelled) return;

        const member = snap.players.some((p) => p.user_id === auth.user.id);
        const expired = new Date(snap.room.expires_at).getTime() <= Date.now();
        const status = snap.room.status;
        const usable = member && !expired && (status === 'waiting' || status === 'playing');

        if (!usable) {
          // Drop any dead/stale membership so create/join is never blocked.
          if (member) {
            try {
              await leaveRoom(saved.roomId);
            } catch {
              /* already gone */
            }
          }
          clearActiveRoom();
          clearPendingH2HJoinCode();
          setRestoring(false);
          return;
        }

        writeActiveRoom(snap.room.id, snap.room.room_code);
        setRoomId(snap.room.id);
        setSelectedMode(snap.room.game_mode ?? 'classic');
        setScreen(status === 'playing' ? 'match' : 'waiting');
      } catch {
        if (!cancelled) {
          clearActiveRoom();
          clearPendingH2HJoinCode();
        }
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [auth, inviteJoinCode]);

  useEffect(() => {
    if (!inviteJoinCode || inviteJoinAttempted.current) return;
    if (auth.status !== 'ready' || restoring) return;

    const savedName = ensureInviteDisplayName();
    inviteJoinAttempted.current = true;
    setInviteJoinBusy(true);
    setInviteJoinError(null);

    void (async () => {
      try {
        setH2HUsername(savedName);
        const result = await joinRoom(inviteJoinCode, savedName);
        enterRoom(result.room_id, result.room_code);
      } catch (err) {
        clearPendingH2HJoinCode();
        inviteJoinAttempted.current = false;
        const message =
          err instanceof Error ? err.message : 'Could not join from invite link.';
        setInviteJoinError(message);
        setInviteJoinCode(null);
      } finally {
        setInviteJoinBusy(false);
      }
    })();
  }, [auth.status, enterRoom, inviteJoinCode, restoring]);

  const handleHostMode = useCallback((mode: H2HGameMode) => {
    clearPendingH2HJoinCode();
    setInviteJoinCode(null);
    setInviteJoinError(null);
    setSelectedMode(mode);
    setCreateFee(mode === 'classic' ? 0 : undefined);
    setScreen('create');
  }, []);

  const enterMatch = useCallback((nextRoomId: string, nextCode: string) => {
    clearPendingH2HJoinCode();
    writeActiveRoom(nextRoomId, nextCode);
    setRoomId(nextRoomId);
    setSelectedMode('classic');
    setScreen('match');
  }, []);

  const startAI = useCallback(() => {
    if (!H2H_AI_OPPONENTS_ENABLED) {
      setScreen('hub');
      return;
    }
    setAiRound((n) => n + 1);
    setScreen('ai');
  }, []);

  const findAnother = useCallback(
    (entryFee: number) => {
      if (!H2H_PUBLIC_MATCHMAKING_ENABLED) {
        clearActiveRoom();
        setRoomId(null);
        setScreen('hub');
        return;
      }
      clearActiveRoom();
      setRoomId(null);
      if (H2H_COIN_WAGERS_ENABLED && isEntryFee(entryFee)) changeFee(entryFee);
      setScreen('matchmaking');
    },
    [changeFee],
  );

  const handleCreated = useCallback(
    (nextRoomId: string, nextCode: string, mode: H2HGameMode) => {
      setSelectedMode(mode);
      enterRoom(nextRoomId, nextCode);
    },
    [enterRoom],
  );

  const handleJoined = useCallback(
    (nextRoomId: string, nextCode: string) => {
      enterRoom(nextRoomId, nextCode);
    },
    [enterRoom],
  );

  const goHomeOrModes = useCallback(() => {
    setScreen(H2H_QUICK_MATCH_ENABLED ? 'gate' : 'hub');
  }, []);

  const openShopFromQuick = useCallback(() => {
    markQuickPrematchResume();
    // Opening Shop already leaves the 1v1 screen.
    requestOpenShop();
  }, []);

  const startQuickMatch = useCallback((seed: H2HQuickOpponent | null = null) => {
    setQuickPrematchError(null);
    setQuickSeed(seed);
    setQuickRound((n) => n + 1);
    setScreen('quick');
  }, []);

  const handleLeftLobby = useCallback(() => {
    clearActiveRoom();
    clearPendingH2HJoinCode();
    resetInviteState();
    setRoomId(null);
    goHomeOrModes();
  }, [goHomeOrModes, resetInviteState]);

  const handlePlaying = useCallback(() => {
    setScreen('match');
  }, []);

  const dismissInviteError = useCallback(() => {
    resetInviteState();
    goHomeOrModes();
  }, [goHomeOrModes, resetInviteState]);

  // Dead/abandoned invites must never trap on a sticky abandoned screen.
  useEffect(() => {
    if (!inviteJoinError) return;
    const deadLobby =
      /abandon/i.test(inviteJoinError) ||
      /no longer available/i.test(inviteJoinError) ||
      inviteJoinError.toUpperCase().includes('ROOM_ABANDONED');
    if (!deadLobby) return;
    clearActiveRoom();
    clearPendingH2HJoinCode();
    resetInviteState();
    goHomeOrModes();
  }, [goHomeOrModes, inviteJoinError, resetInviteState]);

  const hub = (
    <H2HHub
      playerName={playerName}
      onNameChange={changeName}
      notice={hubNotice ?? (auth.status === 'error' ? auth.message : null)}
      onCreateLobby={(mode) => {
        resetInviteState();
        setHubNotice(null);
        setSelectedMode(mode);
        // Classic friend rooms keep the free v2 path; Trivia uses mode-aware create_room.
        setCreateFee(mode === 'classic' ? 0 : undefined);
        setScreen('create');
      }}
      onJoinCode={() => {
        resetInviteState();
        setScreen('join');
      }}
      onMoreModes={nativeApp ? () => setScreen('modes') : undefined}
      onBack={H2H_QUICK_MATCH_ENABLED ? () => setScreen('gate') : exitToHome}
    />
  );

  if (inviteJoinCode && auth.status === 'error') {
    return (
      <InviteJoinNotice message={auth.message} onBack={exitToHome} onDismiss={dismissInviteError} />
    );
  }

  if (inviteJoinError) {
    const deadLobby =
      /abandon/i.test(inviteJoinError) ||
      /no longer available/i.test(inviteJoinError) ||
      inviteJoinError.toUpperCase().includes('ROOM_ABANDONED');
    // Effect clears state; keep the hub usable while that runs.
    if (deadLobby) return hub;
    return (
      <InviteJoinNotice
        message={inviteJoinError}
        onBack={exitToHome}
        onDismiss={dismissInviteError}
      />
    );
  }

  if (restoring || auth.status === 'loading' || inviteJoinBusy) {
    return (
      <H2HLoadingScreen
        status={
          inviteJoinBusy
            ? 'Joining your invite…'
            : restoring
              ? 'Restoring your lobby…'
              : 'Connecting…'
        }
        onBack={exitToHome}
      />
    );
  }

  if (screen === 'gate' && H2H_QUICK_MATCH_ENABLED) {
    return (
      <H2HModeGate
        myName={playerName}
        onQuickMatch={() => {
          setQuickPrematchError(null);
          startQuickMatch();
        }}
        onPlayFriend={() => setScreen('hub')}
        onGetCoins={openShopFromQuick}
        onBack={exitToHome}
      />
    );
  }

  if (screen === 'quick_prematch' && H2H_QUICK_MATCH_ENABLED) {
    return (
      <H2HQuickPrematch
        error={quickPrematchError}
        onFindMatch={() => startQuickMatch()}
        onGetPerks={openShopFromQuick}
        onGetCoins={openShopFromQuick}
        onBack={() => setScreen('gate')}
      />
    );
  }

  if (screen === 'quick' && H2H_QUICK_MATCH_ENABLED) {
    return (
      <H2HQuickMatch
        key={quickRound}
        myName={playerName}
        seedOpponent={quickSeed}
        onExit={exitToHome}
        onReturnLobby={() => setScreen('gate')}
        onPlayFriend={() => setScreen('hub')}
        onGetCoins={openShopFromQuick}
        onPlayAgain={(nextOpponent) => {
          setQuickPrematchError(null);
          startQuickMatch(nextOpponent);
        }}
      />
    );
  }

  if (screen === 'create') {
    return (
      <H2HCreateLobby
        gameMode={selectedMode}
        entryFee={createFee}
        onCreated={handleCreated}
        onBack={() => {
          resetInviteState();
          setScreen(createFee == null && nativeApp ? 'modes' : 'hub');
        }}
      />
    );
  }

  if (screen === 'join') {
    return (
      <H2HJoinLobby
        initialRoomCode={inviteJoinCode ?? undefined}
        inviteFromLink={Boolean(inviteJoinCode)}
        initialError={null}
        onJoined={handleJoined}
        onBack={() => {
          resetInviteState();
          setScreen(inviteJoinCode && H2H_QUICK_MATCH_ENABLED ? 'gate' : 'hub');
        }}
      />
    );
  }

  if (screen === 'modes') {
    return (
      <H2HModeSelectScreen
        onHostMode={handleHostMode}
        onJoin={() => {
          resetInviteState();
          setScreen('join');
        }}
        onBack={() => setScreen('hub')}
        authLoading={false}
        authError={auth.status === 'error' ? auth.message : null}
      />
    );
  }

  if (screen === 'matchmaking' && auth.status === 'ready' && H2H_PUBLIC_MATCHMAKING_ENABLED) {
    return (
      <H2HMatchmaking
        fee={effectiveFee}
        playerName={playerName}
        onMatched={enterMatch}
        onPlayAI={H2H_AI_OPPONENTS_ENABLED ? startAI : () => setScreen('hub')}
        onCancel={() => setScreen('hub')}
      />
    );
  }

  if (screen === 'ai' && H2H_AI_OPPONENTS_ENABLED) {
    return (
      <H2HAIMatch
        key={aiRound}
        myName={playerName}
        onExit={() => setScreen('hub')}
        onFindRealMatch={() =>
          setScreen(
            H2H_PUBLIC_MATCHMAKING_ENABLED && auth.status === 'ready' ? 'matchmaking' : 'hub',
          )
        }
      />
    );
  }

  if (screen === 'match' && roomId && auth.status === 'ready') {
    return (
      <H2HMatchRouter
        roomId={roomId}
        userId={auth.user.id}
        preferredMode={selectedMode}
        onLeft={handleLeftLobby}
        onFindAnother={H2H_PUBLIC_MATCHMAKING_ENABLED ? findAnother : undefined}
      />
    );
  }

  if (screen === 'waiting' && roomId) {
    if (auth.status === 'ready') {
      return (
        <H2HWaitingLobby
          roomId={roomId}
          userId={auth.user.id}
          preferredMode={selectedMode}
          onLeft={handleLeftLobby}
          onPlaying={handlePlaying}
        />
      );
    }

    return (
      <H2HLoadingScreen
        status={auth.status === 'error' ? auth.message : 'Connecting to lobby…'}
        onBack={auth.status === 'error' ? handleLeftLobby : undefined}
      />
    );
  }

  return hub;
}

function InviteJoinNotice({
  message,
  onBack,
  onDismiss,
}: {
  message: string;
  onBack: () => void;
  onDismiss: () => void;
}) {
  return (
    <H2HLobbyShell className="h2h-lobby--form" ariaLabel="Invite unavailable" onBack={onDismiss}>
      <header className="h2h-lobby__titles">
        <p className="h2h-lobby__kicker">1V1</p>
        <h1 className="h2h-lobby__title">Can’t join</h1>
        <p className="h2h-lobby__tagline">{message}</p>
      </header>
      <button type="button" className="h2h-lobby__primary ui-tap" onClick={onDismiss}>
        Back to 1v1
      </button>
      <button type="button" className="h2h-lobby__leave ui-tap" onClick={onBack}>
        Home
      </button>
    </H2HLobbyShell>
  );
}
