'use client';

import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { H2H_QUICK_ENTRY_FEE } from '@/lib/multiplayer/h2hQuickMatch';

interface H2HModeGateProps {
  onQuickMatch: () => void;
  onPlayFriend: () => void;
  onBack: () => void;
}

/** First 1V1 surface — Quick Match (AI, 50 coins) or private Play a Friend. */
export function H2HModeGate({ onQuickMatch, onPlayFriend, onBack }: H2HModeGateProps) {
  const back = () => {
    hapticLight();
    playUiBackSound();
    onBack();
  };

  return (
    <div className="h2h-hub h2h-hub--lobby h2h-gate" aria-label="1V1 mode select">
      <header className="h2x-top">
        <button type="button" className="h2x-back ui-tap" onClick={back} aria-label="Back">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 5 8 12l7 7" />
          </svg>
        </button>
        <h1 className="h2x-title">
          1<span>V</span>1
        </h1>
        <span className="h2x-top__spacer" aria-hidden />
      </header>

      <p className="h2h-gate__lead">Choose how you want to battle.</p>

      <div className="h2h-gate__cards">
        <button
          type="button"
          className="h2h-gate__card h2h-gate__card--quick ui-tap"
          onClick={() => {
            hapticMedium();
            playUiConfirmSound();
            onQuickMatch();
          }}
        >
          <span className="h2h-gate__glow" aria-hidden />
          <span className="h2h-gate__kicker">AI OPPONENT</span>
          <strong className="h2h-gate__name">QUICK MATCH</strong>
          <span className="h2h-gate__meta">
            <i className="h2h-coin" aria-hidden />
            {H2H_QUICK_ENTRY_FEE} coins
          </span>
          <em className="h2h-gate__hint">Win 100 · Net +50</em>
        </button>

        <button
          type="button"
          className="h2h-gate__card h2h-gate__card--friend ui-tap"
          onClick={() => {
            hapticMedium();
            playUiConfirmSound();
            onPlayFriend();
          }}
        >
          <span className="h2h-gate__glow" aria-hidden />
          <span className="h2h-gate__kicker">PRIVATE</span>
          <strong className="h2h-gate__name">PLAY A FRIEND</strong>
          <span className="h2h-gate__meta h2h-gate__meta--free">Free</span>
          <em className="h2h-gate__hint">Invite code · same draft rules</em>
        </button>
      </div>
    </div>
  );
}
