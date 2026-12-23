'use client';

import type { ReactNode } from 'react';
import { CoinBalance } from '../xp/CoinBalance';

interface H2HLobbyShellProps {
  children: ReactNode;
  className?: string;
  ariaLabel: string;
  onBack?: () => void;
  backDisabled?: boolean;
  backLabel?: string;
}

/** Full-screen 1v1 surface: the hub's lit arena (cobalt spill, orange floor glow, beams). */
export function H2HLobbyShell({
  children,
  className = '',
  ariaLabel,
  onBack,
  backDisabled = false,
  backLabel = 'Back',
}: H2HLobbyShellProps) {
  return (
    <div
      className={`h2h-lobby h2h-lobby--guide h2h-lobby--v2${className ? ` ${className}` : ''}`}
      aria-label={ariaLabel}
    >
      <span className="h2h-hub__beam h2h-hub__beam--l" aria-hidden />
      <span className="h2h-hub__beam h2h-hub__beam--r" aria-hidden />
      <span className="h2h-hub__floor" aria-hidden />
      <CoinBalance className="coin-bal--corner" />
      {onBack ? (
        <button
          type="button"
          className="h2h-hub__back h2h-lobby__back ui-tap"
          disabled={backDisabled}
          onClick={onBack}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M20 12H5.5M11.5 5 4.5 12l7 7" />
          </svg>
          {backLabel.toUpperCase()}
        </button>
      ) : null}
      {children}
    </div>
  );
}

interface H2HLoadingScreenProps {
  status: string;
  onBack?: () => void;
}

/** Connecting state: the 1V1 mark breathing over the arena. */
export function H2HLoadingScreen({ status, onBack }: H2HLoadingScreenProps) {
  return (
    <H2HLobbyShell className="h2h-lobby--loading" ariaLabel="1v1" onBack={onBack}>
      <div className="h2h-lobby__loading-center">
        <p className="h2h-hub__kicker">HEAD TO HEAD</p>
        <h1 className="h2h-hub__mark h2h-lobby__pulse-mark" aria-label="1V1">
          1<span>V</span>1
        </h1>
        <p className="h2h-lobby__status" role="status">
          <i className="h2h-lobby__spinner" aria-hidden />
          {status}
        </p>
      </div>
    </H2HLobbyShell>
  );
}

interface H2HDisconnectNoticeProps {
  onContinue: () => void;
}

/** Full-screen notice when the other player leaves mid-session. */
export function H2HDisconnectNotice({ onContinue }: H2HDisconnectNoticeProps) {
  return (
    <div className="h2h-disconnect" role="alertdialog" aria-labelledby="h2h-disconnect-title" aria-describedby="h2h-disconnect-body">
      <div className="h2h-disconnect__card">
        <p className="h2h-disconnect__kicker">1V1</p>
        <h1 id="h2h-disconnect-title" className="h2h-disconnect__title">
          Opponent left
        </h1>
        <p id="h2h-disconnect-body" className="h2h-disconnect__body">
          Your friend left the room. Start a new room or join another code.
        </p>
        <button type="button" className="h2h-cta h2h-cta--primary ui-tap" onClick={onContinue}>
          Back to 1V1
        </button>
      </div>
    </div>
  );
}
