'use client';

import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useLocale } from '@/hooks/useLocale';
import { playMenuOpenSound, playNavTickSound, playUiBackSound, warmUiTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { AccountAuthSheet, type AccountSheetView } from '../AccountAuthSheet';
import { ProgressionPanel } from '../progression/ProgressionPanel';
import type { SettingsLink } from '../SoundSettings';
import { AccountProfileScreen } from './AccountProfileScreen';
import { HomeHubTopChrome } from './HomeHubTopChrome';

interface HomeHubChromeHostProps {
  onOpenShop?: () => void;
  /** Opens full My Runs (used when Franchise replaces that hub tab). */
  onOpenMyRuns?: () => void;
  hideToolbar?: boolean;
}

/** Sticky top chrome for Leaderboard / Shop — matches Play exactly. */
export function HomeHubChromeHost({ onOpenShop, onOpenMyRuns, hideToolbar = false }: HomeHubChromeHostProps) {
  const { t } = useLocale();
  const { state: accountState, setState: setAccountState } = useAccountAuth();
  const permanent = accountState.status === 'permanent';
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetView, setSheetView] = useState<AccountSheetView>('menu');
  const [cardOpen, setCardOpen] = useState(false);
  const [rewardsOpen, setRewardsOpen] = useState(false);
  const lockRef = useRef(false);
  const handledAt = useRef(0);

  useEffect(() => {
    warmUiTapSound();
  }, []);

  const username = permanent
    ? accountState.profile.username
    : accountState.status === 'loading'
      ? '…'
      : 'Guest';

  const fire = (fn: () => void, sound: () => void) => {
    if (lockRef.current) return;
    lockRef.current = true;
    try {
      sound();
      hapticLight();
      // Defer navigation paint so the tap sound always starts in-gesture.
      requestAnimationFrame(() => fn());
    } finally {
      window.setTimeout(() => {
        lockRef.current = false;
      }, 220);
    }
  };

  const go = (fn: () => void, sound: () => void) => (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    if (performance.now() - handledAt.current < 450) return;
    fire(fn, sound);
  };

  const goPointer = (fn: () => void, sound: () => void) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    handledAt.current = performance.now();
    fire(fn, sound);
  };

  const profileSound = () => (cardOpen ? playUiBackSound() : playMenuOpenSound());

  const openSheet = (view: AccountSheetView) => {
    setSheetView(view);
    setSheetOpen(true);
  };

  const toggleCard = () => {
    setRewardsOpen(false);
    setCardOpen((v) => !v);
  };
  const closeCard = useCallback(() => setCardOpen(false), []);
  const closeRewards = useCallback(() => setRewardsOpen(false), []);
  const openRewards = useCallback(() => {
    setCardOpen(false);
    setRewardsOpen(true);
  }, []);

  const menuLinks: SettingsLink[] = [
    {
      id: 'account',
      label: t('home.menuAccount'),
      value: username,
      onSelect: () => openSheet('menu'),
    },
  ];

  return (
    <>
      <HomeHubTopChrome
        profileLabel={t('home.profileLabel')}
        username={username}
        coinsLabel={t('home.coinsLabel')}
        coinPlusLabel={t('home.coinPlus')}
        menuLinks={menuLinks}
        menuLinksLabel={t('home.menuPlayer')}
        onProfile={go(toggleCard, profileSound)}
        onProfilePointerDown={goPointer(toggleCard, profileSound)}
        onCoinPlus={onOpenShop ? go(onOpenShop, playNavTickSound) : undefined}
        onCoinPlusPointerDown={onOpenShop ? goPointer(onOpenShop, playNavTickSound) : undefined}
        profileOpen={cardOpen}
        hideToolbar={hideToolbar}
      />
      <AccountProfileScreen
        open={cardOpen}
        username={username}
        permanent={permanent}
        onClose={closeCard}
        onAccount={() => openSheet(permanent ? 'menu' : 'signup')}
        onOpenRewards={openRewards}
        onOpenMyRuns={onOpenMyRuns}
      />
      <ProgressionPanel
        open={rewardsOpen}
        username={username}
        permanent={permanent}
        onClose={closeRewards}
        onAccount={() => openSheet(permanent ? 'menu' : 'signup')}
      />
      <AccountAuthSheet
        open={sheetOpen}
        initialView={sheetView}
        state={accountState}
        onStateChange={setAccountState}
        onClose={() => setSheetOpen(false)}
      />
    </>
  );
}
