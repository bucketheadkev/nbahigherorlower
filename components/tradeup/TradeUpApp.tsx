'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useGameReducedMotion } from '@/hooks/useGameReducedMotion';
import { useH2HInviteLink } from '@/hooks/useH2HInviteLink';
import { readInvalidInviteReason, readJoinCodeFromLocation, clearPendingH2HJoinCode } from '@/lib/multiplayer/h2hInvite';
import { warmSpinPairIndex } from '@/lib/tradeup/billionDollar';
import { COMMUNITY_VOTING_ENABLED } from '@/lib/tradeup/communityVoting/config';
import { initAdaptiveQuality } from '@/lib/tradeup/perf/adaptiveQuality';
import { installWebHapticTargets } from '@/lib/tradeup/haptics';
import { retireLocalGambling } from '@/lib/tradeup/rollover';
import { installTapGuard } from '@/lib/tradeup/tapGuard';
import { LocaleProvider } from '@/hooks/useLocale';
import { markHowItWorksSeen, resetHowItWorksSeen } from '@/lib/account/howItWorksStorage';
import {
  BallionSplash,
  clearBootVeil,
  hasIntroFinishedThisLoad,
  INTRO_HOLD_MAX_MS,
  INTRO_MARGIN_MS,
  INTRO_TOTAL_MS,
  resetIntroFinishedThisLoad,
} from './BallionSplash';
import { EarningsSummaryHost } from './EarningsSummary';
import { ProgressionHost } from './progression/ProgressionHost';
import { RankScreen } from './rank/RankScreen';
import { RankRewardHost } from './rank/RankRewardHost';
import { XpRewardHost } from './xp/XpRewardHost';
import { AuditClassicTriviaHarness } from './dev/AuditClassicTriviaHarness';
import { AudioDiagSlot } from './dev/audioDiagSlot';
import { ProgressionPreview } from './dev/ProgressionPreview';
import { RunResultsPreview } from './dev/RunResultsPreview';
import type { CircuitRunConfig } from '@/lib/account/circuitCloud';
import { LeaderboardScreen } from './LeaderboardScreen';
import { MyRunsScreen } from './MyRunsScreen';
import { FranchiseScreen } from './FranchiseScreen';
import { WallOfFamePage } from './WallOfFameScreen';
import { MobileBottomNav, type HubTab } from './MobileBottomNav';
import { HomeHubChromeHost } from './home/HomeHubChromeHost';
import { ShopScreen } from './ShopScreen';
import { TradeUpHome } from './TradeUpHome';
import { GameGuide } from './guide/GameGuide';
import type { GuideId } from '@/lib/i18n/guides';
import { TradeUpLoading } from './TradeUpLoading';
import { isFranchiseTycoonUiEnabled } from '@/lib/tradeup/tycoon/featureFlag';
import { OPEN_COMMUNITY_VOTE_EVENT } from '@/lib/tradeup/openCommunityVote';
import { OPEN_SHOP_EVENT } from '@/lib/tradeup/openShop';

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
/** Shop / Leaderboard (and the guest prompt) wait for Home's entrance, so they never interrupt it. */
const PANES_MOUNT_MS = 1500;

const HOME_ART = [
  '/images/home-v2/arena-navy@3x.webp',
  '/images/home-v2/classic.jpg',
  '/images/home-v2/1v1.jpg',
  '/images/home-v2/money.png',
  '/images/trivia/mode-card.jpg',
  '/images/vote/mode.jpg',
];

/** Survives Strict Mode remounts — intro plays once per page load. */
let splashDoneThisLoad = false;

/** Parent failsafe must survive Strict Mode effect cleanup (same as BallionSplash). */
let parentSplashFailsafeId: number | null = null;

function markSplashDone() {
  splashDoneThisLoad = true;
  clearBootVeil();
}

function clearParentSplashFailsafe() {
  if (parentSplashFailsafeId != null) {
    window.clearTimeout(parentSplashFailsafeId);
    parentSplashFailsafeId = null;
  }
}

function shouldPlaySplash(): boolean {
  return !splashDoneThisLoad && !hasIntroFinishedThisLoad();
}

/** App shell — Classic + Head-to-Head with hub tabs. */
export function TradeUpApp() {
  const reduceMotion = useGameReducedMotion();
  const [screen, setScreen] = useState<Screen>('hub');
  const [hubTab, setHubTab] = useState<HubTab>('home');
  /** My Runs / Wall of Fame / Franchise mount on first visit, then stay laid out like the other panes. */
  const [visitedRuns, setVisitedRuns] = useState(false);
  const [visitedWall, setVisitedWall] = useState(false);
  const [visitedFranchise, setVisitedFranchise] = useState(false);
  const franchiseUi = isFranchiseTycoonUiEnabled();
  const [engineKey, setEngineKey] = useState(0);
  const [circuitRun, setCircuitRun] = useState<CircuitRunConfig | null>(null);
  const [h2hKey, setH2hKey] = useState(0);
  /**
   * Start false so SSR never paints the z-200 veil. Enable in useLayoutEffect
   * on the client — never gate on a second `splashMounted` flag (that desync
   * left showSplash true with no intro and dead pointer-events).
   */
  const [showSplash, setShowSplash] = useState(false);
  /** Splash brand is flying into place: Home, chrome and dock come alive underneath it. */
  const [splashHandoff, setSplashHandoff] = useState(false);
  const [panesReady, setPanesReady] = useState(false);
  /** Tutorial / How-It-Works overlay retired — splash stays. */
  const showGuide = false;
  const [appReady, setAppReady] = useState(false);
  const [pendingH2HJoinCode, setPendingH2HJoinCode] = useState<string | null>(null);
  const [invalidInvite, setInvalidInvite] = useState<string | null>(null);
  const [openGuide, setOpenGuide] = useState<GuideId | null>(null);

  useH2HInviteLink((code) => {
    setPendingH2HJoinCode(code);
    setH2hKey((k) => k + 1);
    setScreen('h2h');
    markSplashDone();
    clearParentSplashFailsafe();
    setShowSplash(false);
  });

  useEffect(() => {
    const invalid = readInvalidInviteReason();
    if (invalid) {
      setInvalidInvite(invalid);
      markSplashDone();
      clearParentSplashFailsafe();
      setShowSplash(false);
      return;
    }
    if (readJoinCodeFromLocation()) {
      markSplashDone();
      clearParentSplashFailsafe();
      setShowSplash(false);
      setScreen('h2h');
    }
  }, []);

  useEffect(() => {
    initAdaptiveQuality();
    retireLocalGambling();
    // Decode Home art, fonts, and the Classic engine before the intro may hand off.
    const artDecoded = Promise.all(
      HOME_ART.map((src) => {
        const img = new Image();
        img.src = src;
        return img.decode?.().catch(() => undefined) ?? Promise.resolve();
      }),
    );
    const artReady = artDecoded;
    const engineReady = import('./BillionTradeEngine').then(
      () => undefined,
      () => undefined,
    );
    const fontsReady = document.fonts?.ready?.then(() => undefined) ?? Promise.resolve();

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
      mod.warmSplashSounds();
      if (bootCancelled) return;
      removeAudioUnlock = mod.installPhoneAudioUnlock();
    });

    const readyId = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        void Promise.all([artReady, engineReady, fontsReady]).then(() => {
          if (!bootCancelled) setAppReady(true);
        });
      });
    });

    return () => {
      bootCancelled = true;
      removeTapGuard();
      removeWebHaptics();
      removeAudioUnlock();
      window.cancelAnimationFrame(readyId);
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

  /**
   * Re-entering 1v1 must NOT abandon an active waiting/playing lobby.
   * HeadToHeadFlow restores usable rooms and only leaveRoom's dead ones.
   * Leaving here raced friends joining by code and left hosts stuck waiting.
   */
  const handleHeadToHead = useCallback(() => {
    clearPendingH2HJoinCode();
    setH2hKey((k) => k + 1);
    setScreen('h2h');
  }, []);

  const handleTrivia = useCallback(() => {
    setScreen('trivia');
  }, []);

  const handleVoting = useCallback(() => {
    setOpenGuide(null);
    setScreen('voting');
  }, []);

  const handleExit = useCallback(() => {
    setCircuitRun(null);
    clearPendingH2HJoinCode();
    setHubTab('home');
    setScreen('hub');
  }, []);

  const handleSplashHandoff = useCallback(() => setSplashHandoff(true), []);

  const handleSplashDone = useCallback(() => {
    markSplashDone();
    clearParentSplashFailsafe();
    setShowSplash(false);
    setSplashHandoff(false);
    markHowItWorksSeen();
    void import('@/lib/tradeup/gameAudio').then((mod) => {
      mod.syncAudioSettings();
      mod.unlockGameAudio();
      mod.preloadGameAudio();
    });
  }, []);

  // Client-only splash enable — before paint, no secondary mount flag.
  useLayoutEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('replaySplash') === '1' || params.get('splash') === '1') {
        splashDoneThisLoad = false;
        resetIntroFinishedThisLoad();
      }
    } catch {
      // ignore
    }
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('resetHowItWorks') === '1') resetHowItWorksSeen();
    } catch {
      // ignore
    }
    if (!shouldPlaySplash()) {
      markSplashDone();
      setShowSplash(false);
      markHowItWorksSeen();
      return;
    }
    setShowSplash(true);
  }, []);

  useEffect(() => {
    if (!showSplash) return;
    if (!shouldPlaySplash()) {
      markSplashDone();
      setShowSplash(false);
      markHowItWorksSeen();
      return;
    }
    // Parent nuclear failsafe — Strict Mode must not clear this timer.
    if (parentSplashFailsafeId != null) return;
    const ms = (reduceMotion ? 720 : INTRO_TOTAL_MS) + INTRO_HOLD_MAX_MS + INTRO_MARGIN_MS + 600;
    parentSplashFailsafeId = window.setTimeout(() => {
      parentSplashFailsafeId = null;
      markSplashDone();
      setShowSplash(false);
      setSplashHandoff(false);
      markHowItWorksSeen();
    }, ms);
  }, [showSplash, reduceMotion]);

  /* Fetch + parse the Classic engine chunk after Home's reveal, so PLAY isn't a cold load. */
  useEffect(() => {
    if (showSplash) return;
    const id = window.setTimeout(() => {
      void import('./BillionTradeEngine');
    }, HOME_REVEAL_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [showSplash]);

  useEffect(() => {
    if (showSplash || panesReady) return;
    const id = window.setTimeout(() => setPanesReady(true), PANES_MOUNT_MS);
    return () => window.clearTimeout(id);
  }, [showSplash, panesReady]);

  const handleHubChange = useCallback((tab: HubTab) => {
    if (tab !== 'home') setPanesReady(true);
    if (tab === 'runs') setVisitedRuns(true);
    if (tab === 'wall') setVisitedWall(true);
    if (tab === 'franchise') setVisitedFranchise(true);
    setOpenGuide(null);
    setHubTab(tab);
    setScreen('hub');
  }, []);

  const handleOpenShop = useCallback(() => handleHubChange('shop'), [handleHubChange]);
  const handleOpenWall = useCallback(() => handleHubChange('wall'), [handleHubChange]);
  const handleOpenMyRuns = useCallback(() => handleHubChange('runs'), [handleHubChange]);
  const handleOpenBankGuide = useCallback(() => {
    setOpenGuide('bank-money');
  }, []);

  useEffect(() => {
    const onShop = () => handleOpenShop();
    window.addEventListener(OPEN_SHOP_EVENT, onShop);
    return () => window.removeEventListener(OPEN_SHOP_EVENT, onShop);
  }, [handleOpenShop]);

  useEffect(() => {
    window.addEventListener(OPEN_COMMUNITY_VOTE_EVENT, handleVoting);
    return () => window.removeEventListener(OPEN_COMMUNITY_VOTE_EVENT, handleVoting);
  }, [handleVoting]);

  useEffect(() => {
    if (screen !== 'hub') setOpenGuide(null);
  }, [screen]);

  // Hub dock mounts only while visible. Home clearance uses CSS fallback / last
  // measured --home-tabbar-h, so unmounting during splash/overlays is safe.
  const showTabs = screen === 'hub' && !invalidInvite;
  /** Splash must not paint the dock — tied to screen state, not z-index. */
  const homeRevealed = !showSplash || splashHandoff;
  const navHiddenByScreen = !homeRevealed;
  const [navOccludedByOverlay, setNavOccludedByOverlay] = useState(false);
  const navHidden = navHiddenByScreen || navOccludedByOverlay;
  const dockVisible = showTabs && !navHidden;

  useEffect(() => {
    if (!showTabs) {
      setNavOccludedByOverlay(false);
      return;
    }

    const OVERLAY_SEL = [
      '.settings-drawer',
      '.settings-name-modal',
      '.rh3-sheet',
      '.cc-sheet',
      '.hc-shot',
      '.hof-overlay',
      '.ap[role="dialog"]',
      '.pp[role="dialog"]',
      '.gg',
    ].join(',');

    const syncOverlayOcclusion = () => {
      setNavOccludedByOverlay(Boolean(document.body.querySelector(OVERLAY_SEL)));
    };

    syncOverlayOcclusion();
    const mo = new MutationObserver(syncOverlayOcclusion);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [showTabs]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.hubDock = dockVisible ? 'visible' : 'hidden';
    return () => {
      delete root.dataset.hubDock;
    };
  }, [dockVisible]);

  useLayoutEffect(() => {
    if (!splashHandoff) return;
    const root = document.documentElement;
    root.dataset.splashHandoff = '';
    return () => {
      delete root.dataset.splashHandoff;
    };
  }, [splashHandoff]);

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
              onOpenBankGuide={handleOpenBankGuide}
              onOpenWall={handleOpenWall}
              allowAccountPrompt={!showSplash && panesReady && !showGuide && !openGuide && hubTab === 'home'}
              active={hubTab === 'home'}
              revealed={homeRevealed}
              brandHeld={splashHandoff}
            />
          </div>
          {/* Mount Shop/Board right after Home's entrance so website taps aren't a cold mount.
              Keep panes laid out (visibility only) — never content-visibility:hidden. */}
          {!showSplash && panesReady ? (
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
                <ShopScreen active={hubTab === 'shop'} />
              </div>
              {visitedRuns ? (
                <div
                  className={`hub-pane${hubTab === 'runs' ? ' is-active' : ''}`}
                  aria-hidden={hubTab !== 'runs'}
                >
                  <MyRunsScreen />
                </div>
              ) : null}
              {franchiseUi && visitedFranchise ? (
                <div
                  className={`hub-pane${hubTab === 'franchise' ? ' is-active' : ''}`}
                  aria-hidden={hubTab !== 'franchise'}
                >
                  <FranchiseScreen active={hubTab === 'franchise'} />
                </div>
              ) : null}
              {visitedWall ? (
                <div
                  className={`hub-pane${hubTab === 'wall' ? ' is-active' : ''}`}
                  aria-hidden={hubTab !== 'wall'}
                >
                  <WallOfFamePage active={hubTab === 'wall'} />
                </div>
              ) : null}
              {hubTab === 'rank' ? <RankScreen /> : null}
            </>
          ) : null}
        </div>
      )}

      {/* Shared top chrome — hidden on Franchise + Wall of Fame to reclaim vertical space. */}
      {screen === 'hub' &&
      homeRevealed &&
      (hubTab === 'home' || hubTab === 'board' || hubTab === 'shop' || hubTab === 'runs') ? (
        <HomeHubChromeHost
          onOpenShop={handleOpenShop}
          onOpenMyRuns={franchiseUi ? handleOpenMyRuns : undefined}
        />
      ) : null}

      {showSplash ? (
        <BallionSplash
          onDone={handleSplashDone}
          onHandoff={handleSplashHandoff}
          reduceMotion={reduceMotion}
          appReady={appReady}
        />
      ) : null}

      {dockVisible ? (
        <div className="oneb-tabbar-host" data-hub-dock-host="visible">
          <MobileBottomNav active={hubTab} onChange={handleHubChange} />
        </div>
      ) : null}

      {openGuide && typeof document !== 'undefined'
        ? createPortal(<GameGuide initial={openGuide} onBack={() => setOpenGuide(null)} />, document.body)
        : null}

      <EarningsSummaryHost enabled={screen === 'hub' && !showSplash && !showGuide && !openGuide && !invalidInvite} />
      <ProgressionHost enabled={screen === 'hub' && !showSplash && !showGuide && !openGuide && !invalidInvite} />
      {/* Rank progression removed from the product — keep host mounted off. */}
      <RankRewardHost enabled={false} />
      {/* XP/reward animation: hub only — awards still queue during Classic; never over results. */}
      <XpRewardHost
        enabled={
          !showSplash &&
          !showGuide &&
          !openGuide &&
          !invalidInvite &&
          screen !== 'engine' &&
          screen !== 'h2h' &&
          screen !== 'trivia' &&
          screen !== 'voting'
        }
        armWithoutSignal={screen === 'hub'}
        inRun={screen === 'engine' || screen === 'h2h' || screen === 'trivia'}
      />
      <ProgressionPreview />
      <RunResultsPreview />
      <AuditClassicTriviaHarness />
      <AudioDiagSlot />
    </LocaleProvider>
  );
}
