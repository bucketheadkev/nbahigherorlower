'use client';

import { useXpProfile } from '@/hooks/useXpProfile';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import {
  H2H_QUICK_ENTRY_FEE,
  H2H_QUICK_WIN_PAYOUT,
} from '@/lib/multiplayer/h2hQuickMatch';
import { JerseyShape } from '../../draft/CourtJersey';

interface H2HModeGateProps {
  onQuickMatch: () => void;
  onPlayFriend: () => void;
  onBack: () => void;
}

/** Unified 1V1 landing — Find Opponent or Play with Friends. */
export function H2HModeGate({ onQuickMatch, onPlayFriend, onBack }: H2HModeGateProps) {
  const { coins } = useXpProfile();

  return (
    <div className="h2h-land" aria-label="1V1">
      <header className="h2h-land__top">
        <button
          type="button"
          className="h2h-land__back ui-tap"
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
        <h1 className="h2h-land__title">1V1</h1>
        <span className="h2h-land__top-spacer" aria-hidden />
      </header>

      <div className="h2h-land__stage">
        <div className="h2h-land__matchup" aria-hidden>
          <span className="h2h-land__light" />
          <figure className="h2h-land__side h2h-land__side--you">
            <span className="jersey h2h-land__jersey">
              <JerseyShape />
              <span className="h2h-land__mark">1</span>
            </span>
            <figcaption>YOU</figcaption>
          </figure>
          <span className="h2h-land__vs">VS</span>
          <figure className="h2h-land__side h2h-land__side--opp">
            <span className="jersey h2h-land__jersey h2h-land__jersey--unknown">
              <JerseyShape />
              <span className="h2h-land__mark">?</span>
            </span>
            <figcaption>OPPONENT</figcaption>
          </figure>
        </div>
      </div>

      <div className="h2h-land__actions">
        <dl className="h2h-land__stakes">
          <div>
            <dt>To enter</dt>
            <dd>
              <i className="h2h-coin" aria-hidden />
              {H2H_QUICK_ENTRY_FEE}
            </dd>
          </div>
          <div>
            <dt>To win</dt>
            <dd>
              <i className="h2h-coin" aria-hidden />
              {H2H_QUICK_WIN_PAYOUT}
            </dd>
          </div>
          <div>
            <dt>Your coins</dt>
            <dd>
              <i className="h2h-coin" aria-hidden />
              {coins.toLocaleString('en-US')}
            </dd>
          </div>
        </dl>
        <button
          type="button"
          className="h2h-land__find ui-tap"
          onClick={() => {
            hapticMedium();
            playUiConfirmSound();
            onQuickMatch();
          }}
        >
          FIND OPPONENT
        </button>
        <button
          type="button"
          className="h2h-land__friends ui-tap"
          onClick={() => {
            hapticMedium();
            playUiConfirmSound();
            onPlayFriend();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3ZM8 12a2.6 2.6 0 1 0-2.6-2.6A2.6 2.6 0 0 0 8 12Zm8.2 1.6c-2.3 0-6.8 1.1-6.8 3.4V19h13.6v-2c0-2.3-4.5-3.4-6.8-3.4ZM8 13.8c-.4 0-.8 0-1.3.1C4.6 14.3 2 15.3 2 17.2V19h4.2v-1.8c0-1.2.6-2.2 1.8-3Z" />
          </svg>
          PLAY WITH FRIENDS
        </button>
      </div>
    </div>
  );
}
