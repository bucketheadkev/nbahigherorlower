'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { useH2HInviteLink } from '@/hooks/useH2HInviteLink';
import { readInvalidInviteReason, readJoinCodeFromLocation, clearPendingH2HJoinCode } from '@/lib/multiplayer/h2hInvite';
import { clearActiveRoom, readActiveRoom } from '@/lib/multiplayer/activeRoom';
import { leaveRoom } from '@/lib/multiplayer/rooms';
import { warmSpinPairIndex } from '@/lib/tradeup/billionDollar';
import { COMMUNITY_VOTING_ENABLED } from '@/lib/tradeup/communityVoting/config';
import { initAdaptiveQuality } from '@/lib/tradeup/perf/adaptiveQuality';
import { installWebHapticTargets } from '@/lib/tradeup/haptics';
import { retireLocalGambling } from '@/lib/tradeup/rollover';
import { installTapGuard } from '@/lib/tradeup/tapGuard';
import { LocaleProvider } from '@/hooks/useLocale';
import {
  hasSeenHowItWorks,
  markHowItWorksSeen,
  resetHowItWorksSeen,
} from '@/lib/account/howItWorksStorage';
import { clearBootVeil } from './BallionSplash';
import { Onboarding } from './onboarding/Onboarding';
import { EarningsSummaryHost } from './EarningsSummary';
import { RankScreen } from './rank/RankScreen';
import { RankRewardHost } from './rank/RankRewardHost';
import { XpRewardHost } from './xp/XpRewardHost';
import { RunResultsPreview } from './dev/RunResultsPreview';
import type { CircuitRunConfig } from '@/lib/account/circuitCloud';
import { LeaderboardScreen } from './LeaderboardScreen';
import { MobileBottomNav, type HubTab } from './MobileBottomNav';
import { HomeHubChromeHost } from './home/HomeHubChromeHost';
import { ShopScreen } from './ShopScreen';
import { TradeUpHome } from './TradeUpHome';
import { TradeUpLoading } from './TradeUpLoading';

const BillionTradeEngine = dynamic(
  () => import('./BillionTradeEngine').then((mod) => ({ default: mod.BillionTradeEngine })),
  { loading: () => <TradeUpLoading /> },
);

const HeadToHeadFlow = dynamic(
  () => import('./HeadToHeadFlow').then((mod) => ({ default: mod.HeadToHeadFlow })),
  { loading: () => <TradeUpLoading /> },
);

type Screen = 'hub' | 'engine' | 'h2h' | 'trivia' | 'voting';

const TriviaRunScreen = dynamic(
  () => import('./triviaRun/TriviaRunScreen').then((mod) => ({ default: mod.TriviaRunScreen })),
  { loading: () => <TradeUpLoading /> },
);

const CommunityVotingScreen = dynamic(
  () =>
    import('./communityVoting/CommunityVotingScreen').then((mod) => ({
      default: mod.CommunityVotingScreen,
    })),
  { loading: () => <TradeUpLoading /> },
);

/** Home's GSAP reveal (TradeUpHome) runs ~2.4 s; deferred warm-up work waits for it. */
const HOME_REVEAL_SETTLE_MS = 2600;

const HOME_ART = [
  '/images/home-v2/arena-navy@3x.webp',
  '/images/home-v2/classic.jpg',
  '/images/home-v2/1v1.jpg',
  '/images/home-v2/money.png',
  '/images/home-v2/trophy-gold.png',
];

function markSplashDone() {
  clearBootVeil();
}

/** App shell — Classic + Head-to-Head with hub tabs. */
export function TradeUpApp() {
  const [screen, setScreen] = useState<Screen>('hub');
  const [hubTab, setHubTab] = useState<HubTab>('home');
  const [engineKey, setEngineKey] = useState(0);
  const [circuitRun, setCircuitRun] = useState<CircuitRunConfig | null>(null);
  const [h2hKey, setH2hKey] = useState(0);
  /** Launch splash retired — keep false so Home paints immediately. */
  const showSplash = false;
  const [showGuide, setShowGuide] = useState(false);
  const [pendingH2HJoinCode, setPendingH2HJoinCode] = useState<string | null>(null);
  const [invalidInvite, setInvalidInvite] = useState<string | null>(null);

  useH2HInviteLink((code) => {
    setPendingH2HJoinCode(code);
    setH2hKey((k) => k + 1);
    setScreen('h2h');
    markSplashDone();
  });

  useEffect(() => {
    const invalid = readInvalidInviteReason();
    if (invalid) {
      setInvalidInvite(invalid);
      markSplashDone();
      return;
    }
    if (readJoinCodeFromLocation()) {
      markSplashDone();
      setScreen('h2h');
    }
  }, []);

  useEffect(() => {
    initAdaptiveQuality();
    retireLocalGambling();
    // Prefetch Home art so returning to Play never waits on images.
    for (const src of HOME_ART) {
      const img = new Image();
      img.src = src;
      void img.decode?.().catch(() => undefined);
    }

    const idle =
      typeof requestIdleCallback === 'function'
        ? requestIdleCallback(() => warmSpinPairIndex(), { timeout: 1200 })
        : window.setTimeout(() => warmSpinPairIndex(), 200);

    let removeAudioUnlock = () => {};
    const removeTapGuard = installTapGuard();
    const removeWebHaptics = installWebHapticTargets();
    let bootCancelled = false;
    void import('@/lib/tradeup/gameAudio').then((mod) => {
      mod.syncAudioSettings();
      mod.unlockGameAudio();
      if (bootCancelled) return;
      removeAudioUnlock = mod.installPhoneAudioUnlock();
    });

    return () => {
      bootCancelled = true;
      removeTapGuard();
      removeWebHaptics();
      removeAudioUnlock();
      if (typeof cancelIdleCallback === 'function' && typeof idle === 'number') {
        try {
          cancelIdleCallback(idle as number);
        } catch {
          window.clearTimeout(idle as number);
        }
      } else {
        window.clearTimeout(idle as number);
      }
    };
  }, []);

  const handlePlay = useCallback(() => {
    setCircuitRun(null);
    setEngineKey((k) => k + 1);
    setScreen('engine');
  }, []);

  const releaseStickyH2HRoom = useCallback(() => {
    const saved = readActiveRoom();
    clearActiveRoom();
    clearPendingH2HJoinCode();
    if (saved?.roomId) {
      void leaveRoom(saved.roomId).catch(() => undefined);
    }
  }, []);

  const handleHeadToHead = useCallback(() => {
    releaseStickyH2HRoom();
    setH2hKey((k) => k + 1);
    setScreen('h2h');
  }, [releaseStickyH2HRoom]);

  const handleTrivia = useCallback(() => {
    setScreen('trivia');
  }, []);

  const handleVoting = useCallback(() => {
    setScreen('voting');
  }, []);

  const handleExit = useCallback(() => {
    setCircuitRun(null);
    releaseStickyH2HRoom();
    setHubTab('home');
    setScreen('hub');
  }, [releaseStickyH2HRoom]);

  // Skip the retired splash: clear the boot veil and open How It Works once for new players.
  useLayoutEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('resetHowItWorks') === '1') resetHowItWorksSeen();
    } catch {
      // ignore
    }
    markSplashDone();
    if (!hasSeenHowItWorks()) setShowGuide(true);
    void import('@/lib/tradeup/gameAudio').then((mod) => {
      mod.syncAudioSettings();
      mod.unlockGameAudio();
      mod.preloadGameAudio();
    });
  }, []);

  /* Fetch + parse the Classic engine chunk after Home's reveal, so PLAY isn't a cold load. */
  useEffect(() => {
    const id = window.setTimeout(() => {
      void import('./BillionTradeEngine');
    }, HOME_REVEAL_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, []);

  const handleHubChange = useCallback((tab: HubTab) => {
    setHubTab(tab);
    setScreen('hub');
  }, []);

  const handleOpenShop = useCallback(() => handleHubChange('shop'), [handleHubChange]);
  const handleOpenBoard = useCallback(() => {
    try {
      sessionStorage.setItem('oneb_board_metric', 'bank');
    } catch {
      /* private mode */
    }
    handleHubChange('board');
  }, [handleHubChange]);

  // Mount hub tab bar under the splash so it crossfades in with home (not after).
  const showTabs = screen === 'hub' && !invalidInvite;
  return (
    <LocaleProvider>
      {invalidInvite ? (
        <div className="h2h-lobby" aria-label="Invite unavailable">
          <header className="h2h-lobby__header">
            <p className="h2h-lobby__eyebrow">1V1</p>
            <h1 className="h2h-lobby__title">Can’t join</h1>
          </header>
          <p className="h2h-lobby__status" role="alert">
            {invalidInvite}
          </p>
          <button
            type="button"
            className="h2h-lobby__leave"
            onClick={() => {
              window.history.replaceState({}, '', '/');
              setInvalidInvite(null);
              setScreen('hub');
            }}
          >
            Back to home
          </button>
        </div>
      ) : screen === 'engine' ? (
        <BillionTradeEngine
          key={engineKey}
          onExit={handleExit}
          onPlayAgain={() => {
            setCircuitRun(null);
            setEngineKey((k) => k + 1);
          }}
          circuit={circuitRun}
        />
      ) : screen === 'h2h' ? (
        <HeadToHeadFlow
          key={h2hKey}
          onExit={handleExit}
          pendingJoinCode={pendingH2HJoinCode}
          onJoinCodeConsumed={() => setPendingH2HJoinCode(null)}
        />
      ) : screen === 'trivia' ? (
        <TriviaRunScreen onExit={handleExit} />
      ) : screen === 'voting' ? (
        <CommunityVotingScreen onExit={handleExit} />
      ) : (
        <div className="hub-shell" data-hub-tab={hubTab}>
          {/* Keep hub panes laid out — display:none on Shop killed the glider animation. */}
          <div
            className={`hub-pane${hubTab === 'home' ? ' is-active' : ''}`}
            aria-hidden={hubTab !== 'home'}
          >
            <TradeUpHome
              onPlay={handlePlay}
              onHeadToHead={handleHeadToHead}
              onTrivia={handleTrivia}
              onVoting={COMMUNITY_VOTING_ENABLED ? handleVoting : undefined}
              onOpenShop={handleOpenShop}
              onOpenBoard={handleOpenBoard}
              allowAccountPrompt={!showSplash && !showGuide && hubTab === 'home'}
              active={hubTab === 'home'}
              revealed={!showSplash}
            />
          </div>
          {/* Mount Shop/Board as soon as splash ends so website taps aren't a cold mount.
              Keep panes laid out (visibility only) — never content-visibility:hidden. */}
          {!showSplash ? (
            <>
              <div
                className={`hub-pane${hubTab === 'board' ? ' is-active' : ''}`}
                aria-hidden={hubTab !== 'board'}
              >
                <LeaderboardScreen />
              </div>
              <div
                className={`hub-pane${hubTab === 'shop' ? ' is-active' : ''}`}
                aria-hidden={hubTab !== 'shop'}
              >
                <ShopScreen />
              </div>
              {hubTab === 'rank' ? <RankScreen /> : null}
            </>
          ) : null}
        </div>
      )}

      {/* One shared top chrome for Home · Leaderboard · Shop — same look + place. */}
      {screen === 'hub' &&
      !showSplash &&
      (hubTab === 'home' || hubTab === 'board' || hubTab === 'shop') ? (
        <HomeHubChromeHost onOpenShop={handleOpenShop} />
      ) : null}

      {showGuide && !showSplash ? (
        <Onboarding
          onDone={() => {
            markHowItWorksSeen();
            setShowGuide(false);
          }}
          onPlay={() => {
            markHowItWorksSeen();
            setShowGuide(false);
            handlePlay();
          }}
        />
      ) : null}

      {showTabs ? (
        <div className="oneb-tabbar-host">
          <MobileBottomNav active={hubTab} onChange={handleHubChange} />
        </div>
      ) : null}

      <EarningsSummaryHost enabled={screen === 'hub' && !showSplash && !showGuide && !invalidInvite} />
      {/* Rank progression removed from the product — keep host mounted off. */}
      <RankRewardHost enabled={false} />
      {/* XP/reward animation: hub only — awards still queue during Classic; never over results. */}
      <XpRewardHost
        enabled={
          !showSplash &&
          !showGuide &&
          !invalidInvite &&
          screen !== 'engine' &&
          screen !== 'h2h' &&
          screen !== 'trivia' &&
          screen !== 'voting'
        }
        armWithoutSignal={screen === 'hub'}
        inRun={screen === 'engine' || screen === 'h2h' || screen === 'trivia'}
      />
      <RunResultsPreview />
    </LocaleProvider>
  );
}
