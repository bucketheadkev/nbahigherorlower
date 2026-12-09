'use client';

import { useEffect, useRef, useState } from 'react';
import {
  H2HV2UnavailableError,
  cancelMatchmaking,
  entryFeeLabel,
  findMatch,
  type H2HEntryFee,
} from '@/lib/multiplayer/h2hV2';
import { leaveRoom } from '@/lib/multiplayer/rooms';
import { mapRoomRpcError } from '@/lib/multiplayer/types';
import {
  playH2HMatchFoundSound,
  playUiBackSound,
  playUiConfirmSound,
  playUiTapSound,
} from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSuccess } from '@/lib/tradeup/haptics';
import { GameBackground } from '../../game/GameBackground';

/** Free queue hands off to the AI after this long; coin queues only offer it. */
const FREE_FALLBACK_MS = 20_000;
const COIN_FALLBACK_MS = 25_000;
const AI_COUNTDOWN_S = 5;

interface H2HMatchmakingProps {
  fee: H2HEntryFee;
  playerName: string;
  onMatched: (roomId: string, roomCode: string) => void;
  onPlayAI: () => void;
  onCancel: () => void;
}

type Phase = 'searching' | 'fallback' | 'found' | 'error' | 'unavailable';

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function H2HMatchmaking({ fee, playerName, onMatched, onPlayAI, onCancel }: H2HMatchmakingProps) {
  const [phase, setPhase] = useState<Phase>('searching');
  const [elapsed, setElapsed] = useState(0);
  const [inQueue, setInQueue] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const startRef = useRef(Date.now());
  const fallbackAtRef = useRef(Date.now() + (fee > 0 ? COIN_FALLBACK_MS : FREE_FALLBACK_MS));
  const matchedRef = useRef(false);
  const matchedRoomRef = useRef<string | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const cbRef = useRef({ onMatched, onPlayAI });
  cbRef.current = { onMatched, onPlayAI };

  const resolveMatch = (roomId: string, roomCode: string) => {
    if (matchedRef.current) {
      if (matchedRoomRef.current && matchedRoomRef.current !== roomId) {
        void leaveRoom(roomId).catch(() => undefined);
      }
      return;
    }
    matchedRef.current = true;
    matchedRoomRef.current = roomId;
    // An overlapping heartbeat may have re-queued us; clear it so nobody else pairs with a ghost.
    void cancelMatchmaking().then((extra) => {
      if (extra.status === 'matched' && extra.roomId !== roomId) {
        void leaveRoom(extra.roomId).catch(() => undefined);
      }
    });
    setPhase('found');
    playH2HMatchFoundSound();
    hapticSuccess();
    window.setTimeout(() => cbRef.current.onMatched(roomId, roomCode), 1100);
  };

  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** A pairing is never dropped: take it if we're still here, otherwise release the seat at once. */
  const claimMatch = (roomId: string, roomCode: string) => {
    if (mountedRef.current) resolveMatch(roomId, roomCode);
    else void leaveRoom(roomId).catch(() => undefined);
  };

  // Queue heartbeat: every call re-arms our spot and tries to pair.
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      if (!alive || matchedRef.current) return;
      try {
        const res = await findMatch(playerName, fee);
        if (res.status === 'matched') {
          window.setTimeout(() => claimMatch(res.roomId, res.roomCode), 0);
          return;
        }
        if (!alive) return;
        setInQueue(res.inQueue);
      } catch (e) {
        if (!alive) return;
        if (e instanceof H2HV2UnavailableError) {
          setPhase('unavailable');
          return;
        }
        const msg = mapRoomRpcError(e).message;
        if (/coin|sign in|account/i.test(msg)) {
          setError(msg);
          setPhase('error');
          return;
        }
        // Transient network failures just retry on the next beat.
      }
      timer = window.setTimeout(tick, 1800 + Math.random() * 500);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      if (!matchedRef.current) {
        void cancelMatchmaking().then((res) => {
          if (res.status === 'matched') window.setTimeout(() => claimMatch(res.roomId, res.roomCode), 0);
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fee, playerName]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      setElapsed(now - startRef.current);
      if (phaseRef.current === 'searching' && now >= fallbackAtRef.current) {
        setPhase('fallback');
        if (fee === 0) setCountdown(AI_COUNTDOWN_S);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [fee]);

  useEffect(() => {
    if (countdown == null || phase !== 'fallback') return;
    if (countdown <= 0) {
      void playAI();
      return;
    }
    const id = window.setTimeout(() => setCountdown((c) => (c == null ? c : c - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [countdown, phase]);

  const keepSearching = () => {
    hapticLight();
    playUiTapSound();
    fallbackAtRef.current = Date.now() + 30_000;
    setCountdown(null);
    setPhase('searching');
  };

  const playAI = async () => {
    hapticLight();
    playUiConfirmSound();
    if (matchedRef.current) return;
    setCountdown(null);
    const res = phaseRef.current === 'unavailable' ? null : await cancelMatchmaking();
    if (matchedRef.current) return;
    if (res?.status === 'matched') {
      resolveMatch(res.roomId, res.roomCode);
      return;
    }
    matchedRef.current = true;
    cbRef.current.onPlayAI();
  };

  const cancel = async () => {
    hapticLight();
    playUiBackSound();
    if (matchedRef.current) return;
    const res = await cancelMatchmaking();
    if (matchedRef.current) return;
    // A pairing that landed mid-cancel still counts — walking away now would forfeit the entry.
    if (res.status === 'matched') {
      resolveMatch(res.roomId, res.roomCode);
      return;
    }
    matchedRef.current = true;
    onCancel();
  };

  const searching = phase === 'searching' || phase === 'fallback';

  return (
    <div className={`h2h-mm is-${phase}`} aria-live="polite">
      <GameBackground />
      <span className="h2h-hub__floor" aria-hidden />

      <header className="h2h-mm__head">
        <p className="h2h-hub__kicker">{fee > 0 ? `${entryFeeLabel(fee)} ENTRY` : 'FREE MATCH'}</p>
        <h1 className="h2h-mm__title">
          {phase === 'found' ? 'Opponent found' : phase === 'unavailable' ? 'Matchmaking offline' : 'Finding a match'}
        </h1>
        {fee > 0 && phase !== 'unavailable' ? (
          <p className="h2h-mm__stakes">
            <i className="h2h-coin" aria-hidden /> Winner takes {entryFeeLabel(fee * 2)}
          </p>
        ) : null}
      </header>

      <div className="h2h-radar" aria-hidden>
        <span className="h2h-radar__ring" />
        <span className="h2h-radar__ring" />
        <span className="h2h-radar__ring" />
        <span className="h2h-radar__sweep" />
        <span className="h2h-radar__core">
          <strong>{phase === 'found' ? 'VS' : clock(elapsed)}</strong>
        </span>
      </div>

      <div className="h2h-mm__status">
        {phase === 'searching' ? (
          <p>
            Searching for a live opponent…
            {inQueue > 1 ? <em> {inQueue - 1} looking</em> : null}
          </p>
        ) : null}
        {phase === 'found' ? <p className="is-found">Locking the arena…</p> : null}
        {phase === 'error' ? <p className="is-error">{error}</p> : null}
        {phase === 'unavailable' ? <p>Live matchmaking isn’t available right now. Take on the AI instead.</p> : null}
        {phase === 'fallback' ? (
          <p>
            {fee === 0
              ? `Nobody’s on right now. Starting an AI match in ${countdown ?? 0}…`
              : 'Nobody’s on at this entry yet. Keep searching, or play the AI for free.'}
          </p>
        ) : null}
      </div>

      <div className="h2h-mm__actions">
        {phase === 'fallback' || phase === 'unavailable' ? (
          <button type="button" className="h2h-cta h2h-cta--primary ui-tap" onClick={() => void playAI()}>
            Play vs AI <span className="h2h-ai-badge">AI</span>
          </button>
        ) : null}
        {phase === 'fallback' ? (
          <button type="button" className="h2h-cta h2h-cta--ghost ui-tap" onClick={keepSearching}>
            Keep searching
          </button>
        ) : null}
        {searching || phase === 'error' || phase === 'unavailable' ? (
          <button
            type="button"
            className="h2h-cta h2h-cta--quiet ui-tap"
            onClick={phase === 'error' || phase === 'unavailable' ? onCancel : () => void cancel()}
          >
            {phase === 'error' || phase === 'unavailable' ? 'Back' : 'Cancel'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
