'use client';

import type { MouseEventHandler, PointerEventHandler } from 'react';
import { useProgression } from '@/hooks/useProgression';
import { useXpProfile } from '@/hooks/useXpProfile';
import { DEFAULT_PROFILE_ICON } from '@/lib/tradeup/progression/config';
import { SoundSettings, type SettingsLink } from '../SoundSettings';
import { HomeCoinChip } from './HomeCoinChip';
import { HomeProfileMark } from './HomeProfileMark';
import { HomeProfileXp } from './HomeProfileXp';

interface HomeHubTopChromeProps {
  profileLabel: string;
  username: string;
  coinsLabel: string;
  coinPlusLabel: string;
  menuLinks: SettingsLink[];
  menuLinksLabel: string;
  onProfile: MouseEventHandler<HTMLButtonElement>;
  onProfilePointerDown?: PointerEventHandler<HTMLButtonElement>;
  onCoinPlus?: MouseEventHandler<HTMLButtonElement>;
  onCoinPlusPointerDown?: PointerEventHandler<HTMLButtonElement>;
  /** Player card open — the profile block reads as pressed. */
  profileOpen?: boolean;
  /** Franchise: keep identity, hide coins and the main menu. */
  hideToolbar?: boolean;
}

/**
 * Shared hub top chrome — identical markup/spacing on Home · Leaderboard · Shop.
 */
export function HomeHubTopChrome({
  profileLabel,
  username,
  coinsLabel,
  coinPlusLabel,
  menuLinks,
  menuLinksLabel,
  onProfile,
  onProfilePointerDown,
  onCoinPlus,
  onCoinPlusPointerDown,
  profileOpen = false,
  hideToolbar = false,
}: HomeHubTopChromeProps) {
  const { coins, progress } = useXpProfile();
  const progression = useProgression();
  const ready = progression.claimable.length;

  return (
    <header className="home-hub-top home-hub-top--live rh5-top" aria-label="Player status">
      <div className={`rh5-player${profileOpen ? ' is-open' : ''}`}>
        <HomeProfileMark
          label={profileLabel}
          icon={DEFAULT_PROFILE_ICON}
          badge={ready}
          onClick={onProfile}
          onPointerDown={onProfilePointerDown}
        />
        <button
          type="button"
          className="rh5-player__meta rh5-player__meta--btn"
          aria-label={`${username} · Level ${progress.level} · Open profile`}
          aria-expanded={profileOpen}
          onClick={onProfile}
          onPointerDown={onProfilePointerDown}
        >
          <span className="rh5-player__name" title={username}>
            {username}
          </span>
          <HomeProfileXp progress={progress} ready={ready} />
        </button>
      </div>
      {hideToolbar ? null : (
        <div className="rh5-toolbar">
          <HomeCoinChip
            value={coins}
            label={coinsLabel}
            plusLabel={coinPlusLabel}
            onPlus={onCoinPlus}
            onPlusPointerDown={onCoinPlusPointerDown}
          />
          <SoundSettings variant="gear" links={menuLinks} linksLabel={menuLinksLabel} />
        </div>
      )}
    </header>
  );
}
