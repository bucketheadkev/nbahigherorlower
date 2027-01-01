'use client';

import { useEffect, useState } from 'react';
import { ClientErrorBoundary } from '@/components/tradeup/ClientErrorBoundary';
import { TradeUpApp } from '@/components/tradeup/TradeUpApp';
import {
  persistPendingH2HJoinCode,
  readInvalidInviteReason,
  readJoinCodeFromLocation,
} from '@/lib/multiplayer/h2hInvite';

/**
 * What the invited player sees after opening a 1v1 link.
 * The room code stays in the address so the game can join after they tap in.
 */
export function JoinInviteScreen() {
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    document.documentElement.classList.remove('oneb-booting');
    setCode(readJoinCodeFromLocation());
    setInvalid(readInvalidInviteReason());
    setReady(true);
  }, []);

  if (entered) {
    return (
      <ClientErrorBoundary label="join">
        <TradeUpApp />
      </ClientErrorBoundary>
    );
  }

  const canJoin = Boolean(code) && !invalid;

  return (
    <main className="join-invite" aria-label="1v1 invite">
      <div className="join-invite__brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="join-invite__logo"
          src="/images/1b-run-app-icon-squircle.png?v=1"
          width={112}
          height={112}
          alt="1B Run"
        />
        <p className="join-invite__wordmark">1B Run</p>
        <p className="join-invite__kicker">1v1 invite</p>
      </div>

      <section className="join-invite__card">
        <h1 className="join-invite__title">
          {invalid ? 'Invite unavailable' : 'You’ve been challenged'}
        </h1>
        <p className="join-invite__lead">
          {invalid
            ? invalid
            : 'A friend sent you a 1v1. Join the room and play the match.'}
        </p>
        {canJoin ? (
          <>
            <p className="join-invite__code-label">Room code</p>
            <p className="join-invite__code" aria-label={`Room code ${code}`}>
              {code}
            </p>
          </>
        ) : null}
        {ready && canJoin ? (
          <button
            type="button"
            className="join-invite__go"
            onClick={() => {
              if (!code) return;
              persistPendingH2HJoinCode(code);
              setEntered(true);
            }}
          >
            Join the 1v1
          </button>
        ) : null}
        {ready && !canJoin ? (
          <a className="join-invite__go" href="/">
            Back to 1B Run
          </a>
        ) : null}
      </section>
    </main>
  );
}
