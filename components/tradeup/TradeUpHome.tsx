'use client';

import {
  memo,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useAchievementCloudSync } from '@/hooks/useAchievementCloudSync';
import { useGameReducedMotion } from '@/hooks/useGameReducedMotion';
import { useLocale } from '@/hooks/useLocale';
import { useSound } from '@/hooks/useSound';
import {
  hasSeenAccountPrompt,
  markAccountPromptSeen,
  resetAccountPromptSeen,
} from '@/lib/account/accountPromptStorage';
import { hasAdFreeAccess } from '@/lib/purchases';
import { preloadClassicArena } from '@/lib/tradeup/classicArenaAssets';
import {
  playBallBounceSound,
  playMenuOpenSound,
  playUiConfirmSound,
  playUiTapSound,
} from '@/lib/tradeup/gameAudio';
import { COINS_WELCOME, ensureWelcomeCoins } from '@/lib/tradeup/xp';
import { AccountAuthSheet, type AccountSheetView } from './AccountAuthSheet';
import { AccountProgressPrompt } from './AccountProgressPrompt';
import { INTRO_BALL_HOVER, INTRO_FLIGHT_MS, introBallFrame } from './BallionSplash';
import { HomeModesSheet } from './HomeModesSheet';
import { CoachClipboardSheet, DailyClipboardButton } from './daily/CoachClipboard';
import { HomeRisingBubbles } from './home/HomeRisingBubbles';
import { HomeVault } from './home/HomeVault';
import { BountyButton } from './home/BountyButton';
import { NoAdsButton } from './noads/NoAdsButton';
import { ProButton } from './pro/ProButton';
import { requestOpenBeatThePro } from '@/lib/pro/open';
import { NoAdsScreen, preloadNoAdsArt } from './noads/NoAdsScreen';
import { WallOfFameScreen } from './WallOfFameScreen';
import { useAdFree } from '@/hooks/useAdFree';
import { useBankBalance } from '@/hooks/useBankBalance';

gsap.registerPlugin(useGSAP);

interface TradeUpHomeProps {
  onPlay: () => void;
  onHeadToHead: () => void;
  onTrivia?: () => void;
  onVoting?: () => void;
  onOpenWall?: () => void;
  onOpenBounty: () => void;
  allowAccountPrompt?: boolean;
  /** Home pane is the visible hub tab — idle motion pauses otherwise. */
  active?: boolean;
  /** Splash is handing off (or gone) — run the entrance timeline. */
  revealed?: boolean;
  /** The splash is flying its copy of the brand into place; keep ours laid out but hidden. */
  brandHeld?: boolean;
}

const WORDMARK = ['1', 'B', ' ', 'R', 'U', 'N'];

/** Center-circle centre in the stage art (fractions of plate width / height). */
const PLATE_SPOT = { x: 0.503, y: 0.482 };
const PLATE_RATIO = 9 / 16;

/**
 * Premium home body — "Center Stage": cobalt arena floor, the game ball on the spotlit centre
 * circle (tap = dribble, flick up = tip off a run), Bank readout, live wordmark, slanted CTAs.
 * All Home motion is GSAP; framer-motion stays in sheets/chrome only.
 * Top chrome lives in HomeHubChromeHost (shared).
 * Memoized so hub Shop taps don't rebuild the home tree on website.
 */
export const TradeUpHome = memo(function TradeUpHome({
  onPlay,
  onHeadToHead,
  onTrivia,
  onVoting,
  onOpenWall,
  onOpenBounty,
  allowAccountPrompt = true,
  active = true,
  revealed = true,
  brandHeld = false,
}: TradeUpHomeProps) {
  const { resume } = useSound();
  const { t } = useLocale();
  const reduceMotion = useGameReducedMotion();
  const { state: accountState, setState: setAccountState } = useAccountAuth();
  useAchievementCloudSync(accountState);
  const [promptOpen, setPromptOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetView, setSheetView] = useState<AccountSheetView>('menu');
  const [modesOpen, setModesOpen] = useState(false);
  const [dailyOpen, setDailyOpen] = useState(false);
  const [wallOpen, setWallOpen] = useState(false);
  const [noAdsOpen, setNoAdsOpen] = useState(false);
  /** Signing in was needed to buy No Ads: come back to it when the account sheet closes. */
  const noAdsAfterAccount = useRef(false);
  const [launching, setLaunching] = useState(false);
  /** Portal only after mount so the server HTML and the first client render match. */
  const [veilReady, setVeilReady] = useState(false);
  const launchTimerRef = useRef<number | null>(null);
  const bankBalance = useBankBalance(accountState.status) ?? 0;
  const isPermanent = accountState.status === 'permanent';
  const adFree = useAdFree(isPermanent ? accountState.profile.user_id : null);
  const wallUsername = isPermanent ? accountState.profile.username : null;

  const rootRef = useRef<HTMLDivElement>(null);
  const idleRef = useRef<gsap.core.Timeline | null>(null);
  const introPlayed = useRef(false);
  const introDone = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;
  const introFrame = useRef(0);
  const brandHeldRef = useRef(brandHeld);
  brandHeldRef.current = brandHeld;

  useEffect(() => {
    setVeilReady(true);
  }, []);

  useEffect(() => {
    ensureWelcomeCoins(COINS_WELCOME);
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      preloadClassicArena();
      new Image().src = '/images/home-v2/classic.jpg';
      new Image().src = '/images/home-v2/1v1.jpg';
      new Image().src = '/images/trivia/mode-card.jpg';
      new Image().src = '/images/vote/mode.jpg';
    }, 1500);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    let observer: ResizeObserver | null = null;
    let observed: HTMLElement | null = null;
    let tries = 0;
    let retryId = 0;

    const apply = (bar: HTMLElement) => {
      // Footprint = bar top → viewport bottom (includes safe-area inside the iOS bar once).
      const rect = bar.getBoundingClientRect();
      const measured = Math.max(0, Math.round(window.innerHeight - rect.top));
      // Reject transient layouts; CSS fallback already includes safe-area once.
      if (rect.height < 24 || measured < Math.max(40, Math.round(rect.height) - 2)) return;
      root.style.setProperty('--home-tabbar-h', `${measured}px`);
    };

    const attach = () => {
      // Dock unmounts during splash/overlays — keep last --home-tabbar-h (or CSS fallback).
      const bar = document.querySelector<HTMLElement>('.oneb-tabbar');
      if (!bar) {
        if (tries < 40) {
          tries += 1;
          retryId = window.setTimeout(attach, 50);
        }
        return;
      }
      tries = 0;
      if (observed !== bar) {
        observer?.disconnect();
        observed = bar;
        observer = new ResizeObserver(() => apply(bar));
        observer.observe(bar);
      }
      apply(bar);
    };

    attach();
    window.addEventListener('resize', attach);
    window.visualViewport?.addEventListener('resize', attach);
    window.visualViewport?.addEventListener('scroll', attach);
    return () => {
      window.clearTimeout(retryId);
      observer?.disconnect();
      window.removeEventListener('resize', attach);
      window.visualViewport?.removeEventListener('resize', attach);
      window.visualViewport?.removeEventListener('scroll', attach);
    };
    // Remeasure when splash ends / Home becomes the visible hub tab.
  }, [revealed, active]);

  /* Lock the court's centre circle under the hero dial at any viewport size. */
  useEffect(() => {
    const stage = rootRef.current?.querySelector<HTMLElement>('.rh9-stage');
    const dial = rootRef.current?.querySelector<HTMLElement>('.rh9-vault__dial');
    const plate = rootRef.current?.querySelector<HTMLElement>('.rh9-plate');
    if (!stage || !dial || !plate) return;
    const apply = () => {
      const s = stage.getBoundingClientRect();
      const d = dial.getBoundingClientRect();
      if (!s.width || !s.height) return;
      const h = Math.max(s.height * 1.12, (s.width * 1.06) / PLATE_RATIO);
      const w = h * PLATE_RATIO;
      const cx = d.left - s.left + d.width / 2;
      const cy = d.top - s.top + d.height * 0.9;
      const left = Math.min(0, Math.max(s.width - w, cx - w * PLATE_SPOT.x));
      const top = Math.min(0, Math.max(s.height - h, cy - h * PLATE_SPOT.y));
      plate.style.width = `${w.toFixed(1)}px`;
      plate.style.height = `${h.toFixed(1)}px`;
      plate.style.left = `${left.toFixed(1)}px`;
      plate.style.top = `${top.toFixed(1)}px`;
      plate.classList.add('is-placed');
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(stage);
    observer.observe(dial);
    return () => observer.disconnect();
  }, []);

  const navLockRef = useRef(false);

  useEffect(() => {
    return () => {
      if (launchTimerRef.current != null) window.clearTimeout(launchTimerRef.current);
    };
  }, []);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('resetAccountPrompt') === '1') {
        resetAccountPromptSeen();
        params.delete('resetAccountPrompt');
        const next = `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', next);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!allowAccountPrompt) {
      setPromptOpen(false);
      return;
    }
    if (accountState.status === 'loading') return;
    if (accountState.status === 'permanent') {
      setPromptOpen(false);
      return;
    }
    if (accountState.status === 'needs_username') {
      setPromptOpen(false);
      setSheetView('claim');
      setSheetOpen(true);
      return;
    }
    if (hasSeenAccountPrompt()) {
      setPromptOpen(false);
      return;
    }
    setPromptOpen(true);
  }, [accountState.status, allowAccountPrompt]);

  /* Entrance + ambient loops. Idle stays paused unless Home is the visible tab. */
  const { contextSafe } = useGSAP(
    () => {
      const q = gsap.utils.selector(rootRef);
      const plate = q('.rh9-plate');
      const spot = q('.rh9-plate__spot');
      const cone = q('.rh9-cone');
      const lift = q('.rh9-bg__lift');
      const impact = q('.rh9-impact');
      const word = q('.rh9-logo__word');
      const chars = q('.rh9-logo__char');
      const tagline = q('.rh9-tagline__word');
      const orb = q('.rh9-vault__orb');
      const ball = q('.rh9-vault__ball');
      const shadow = q('.rh9-vault__shadow');
      const readout = q('.rh9-vault__readout');
      const wof = q('.rh9-vault__wof-wrap');
      const ctas = q('.rh9-cta');
      const all = [
        plate,
        spot,
        cone,
        lift,
        impact,
        word,
        chars,
        tagline,
        orb,
        ball,
        shadow,
        readout,
        wof,
        ctas,
      ];

      if (reduceMotion) {
        idleRef.current?.kill();
        idleRef.current = null;
        gsap.set(all.flat(), { clearProps: 'all' });
        introPlayed.current = true;
        introDone.current = true;
        return;
      }

      /* Splash / unreveal: reset entrance flags in this layout pass (before paint). */
      if (!revealed) {
        cancelAnimationFrame(introFrame.current);
        idleRef.current?.kill();
        idleRef.current = null;
        introPlayed.current = false;
        introDone.current = false;
        /* Brand and ball rest at their true positions: the splash measures them for its handoff. */
        gsap.set([chars, tagline, orb, ball], { clearProps: 'transform,opacity,visibility' });
        gsap.set(ctas, { y: 44, autoAlpha: 0 });
        return;
      }

      const buildIdle = () => {
        const idle = gsap.timeline({ paused: true });
        idle
          .to(plate, { scale: 1.03, duration: 16, ease: 'sine.inOut', yoyo: true, repeat: -1 }, 0)
          .to(spot, { autoAlpha: 0.78, duration: 3.6, ease: 'sine.inOut', yoyo: true, repeat: -1 }, 0)
          .to(cone, { autoAlpha: 0.7, duration: 4.4, ease: 'sine.inOut', yoyo: true, repeat: -1 }, 0.6)
          .to(orb, { y: -7, duration: 2.4, ease: 'sine.inOut', yoyo: true, repeat: -1 }, 0)
          .to(shadow, { scale: 0.9, autoAlpha: 0.75, duration: 2.4, ease: 'sine.inOut', yoyo: true, repeat: -1 }, 0)
          .fromTo(
            q('.rh9-cta__sheen'),
            { xPercent: 0 },
            { xPercent: 520, duration: 1.15, ease: 'power2.inOut', repeat: -1, repeatDelay: 3.6 },
            1.2,
          )
          /* PLAY breath — soft scale + aura so the eye lands here without a flashy pulse. */
          .to(
            q('.rh9-cta--play .rh9-cta__live'),
            {
              scale: 1.028,
              duration: 2.65,
              ease: 'sine.inOut',
              yoyo: true,
              repeat: -1,
              force3D: true,
            },
            0.2,
          )
          .fromTo(
            q('.rh9-cta--play .rh9-cta__aura'),
            { autoAlpha: 0.28, scale: 0.94 },
            {
              autoAlpha: 0.72,
              scale: 1.06,
              duration: 2.65,
              ease: 'sine.inOut',
              yoyo: true,
              repeat: -1,
              force3D: true,
            },
            0.2,
          )
          /* MODES — quieter, phase-offset breath so both feel alive. */
          .to(
            q('.rh9-cta--modes .rh9-cta__live'),
            {
              scale: 1.014,
              duration: 3.2,
              ease: 'sine.inOut',
              yoyo: true,
              repeat: -1,
              force3D: true,
            },
            1.1,
          )
          .fromTo(
            q('.rh9-cta--modes .rh9-cta__aura'),
            { autoAlpha: 0.12, scale: 0.96 },
            {
              autoAlpha: 0.36,
              scale: 1.03,
              duration: 3.2,
              ease: 'sine.inOut',
              yoyo: true,
              repeat: -1,
              force3D: true,
            },
            1.1,
          );
        return idle;
      };

      /*
       * If a prior intro was marked started but never finished (Strict Mode remount /
       * splash flicker killing the timeline), force CTAs visible — otherwise PLAY/MODES
       * stay at autoAlpha:0 and never receive clicks. Always rebuild ambient idle.
       */
      if (introPlayed.current) {
        if (!introDone.current) {
          gsap.set(ctas, { y: 0, autoAlpha: 1 });
          introDone.current = true;
        }
        idleRef.current?.kill();
        const idle = buildIdle();
        idleRef.current = idle;
        if (activeRef.current) idle.play(0);
        return;
      }

      /* Brand arrives with the splash: skip our own cover + type reveal, bring the rest in under it. */
      const handoff = brandHeldRef.current;
      const beat = handoff ? 0.52 : 0;
      const flight = INTRO_FLIGHT_MS / 1000;

      gsap.set(lift, { autoAlpha: handoff ? 0 : 1 });
      gsap.set(plate, { scale: 1.14, transformOrigin: '50% 47%' });
      gsap.set(spot, { autoAlpha: 0 });
      gsap.set(cone, { autoAlpha: 0 });
      if (!handoff) {
        gsap.set(chars, { yPercent: 150 });
        gsap.set(tagline, { y: 10, autoAlpha: 0 });
      }
      gsap.set(orb, { clearProps: 'transform' });
      const orbBox = handoff ? orb[0]?.getBoundingClientRect() : null;
      if (orbBox?.width) {
        /* The splash leather is this ball in macro: start oversized, seams lined up, then pull back. */
        const macro = introBallFrame();
        gsap.set(orb, {
          x: macro.x - (orbBox.left + orbBox.width / 2),
          y: macro.y - (orbBox.top + orbBox.height / 2),
          scale: (macro.radius * 2) / orbBox.width,
          autoAlpha: 1,
        });
        gsap.set(ball, { rotation: macro.tilt });
      } else {
        gsap.set(orb, { y: -260, autoAlpha: 0 });
        gsap.set(ball, { rotation: -120 });
      }
      gsap.set(shadow, { scale: 0.3, autoAlpha: 0 });
      gsap.set(readout, { y: 18, autoAlpha: 0 });
      gsap.set(wof, { y: 14, autoAlpha: 0 });
      gsap.set(ctas, { y: 44, autoAlpha: 0 });

      cancelAnimationFrame(introFrame.current);

      /* App flips showSplash on in a layout effect after first render — wait a frame and re-check. */
      const start = () => {
        if (!revealedRef.current || introPlayed.current) return;
        introPlayed.current = true;

        const idle = buildIdle();
        idleRef.current = idle;

        const tl = gsap
          .timeline({
            defaults: { ease: 'expo.out' },
            onComplete: () => {
              introDone.current = true;
              if (activeRef.current) idle.play(0);
            },
          })
          .to(lift, { autoAlpha: 0, duration: 1.1, ease: 'power2.inOut' }, 0)
          .to(plate, { scale: 1, duration: 2.4, ease: 'power3.out' }, 0)
          /* Arena light hits the centre circle: two-stage flicker, then settles. */
          .to(spot, { keyframes: { autoAlpha: [0, 0.7, 0.25, 1] }, duration: 0.42, ease: 'none' }, 0.22)
          .to(cone, { keyframes: { autoAlpha: [0, 0.6, 0.2, 1] }, duration: 0.42, ease: 'none' }, 0.24)
          .to(readout, { y: 0, autoAlpha: 1, duration: 0.85 }, 1.15 - beat)
          .to(wof, { y: 0, autoAlpha: 1, duration: 0.85 }, 1.25 - beat)
          .to(ctas, { y: 0, autoAlpha: 1, duration: 0.9, stagger: 0.08, ease: 'back.out(1.4)' }, 1.3 - beat);

        if (handoff) {
          const fall = 0.62;
          tl.to(orb, { x: 0, y: -INTRO_BALL_HOVER, scale: 1, duration: flight, ease: 'power3.inOut' }, 0)
            .to(ball, { rotation: 0, duration: flight, ease: 'power3.inOut' }, 0)
            .to(orb, { y: 0, duration: fall, ease: 'bounce.out' }, flight)
            .to(shadow, { scale: 1, autoAlpha: 1, duration: 0.42, ease: 'power2.out' }, flight - 0.2)
            /* First two floor contacts of bounce.out, on the ball itself. */
            .call(() => playBallBounceSound(0.5), [], flight + fall / 2.75)
            .call(() => playBallBounceSound(0.24), [], flight + (fall * 2) / 2.75);
        } else {
          tl.to(orb, { autoAlpha: 1, duration: 0.12, ease: 'none' }, 0.5)
            .to(orb, { y: 0, duration: 0.95, ease: 'bounce.out' }, 0.5)
            .to(ball, { rotation: 0, duration: 1.3, ease: 'power3.out' }, 0.5)
            .to(shadow, { scale: 1, autoAlpha: 1, duration: 0.95, ease: 'bounce.out' }, 0.5)
            .to(chars, { yPercent: 0, duration: 0.75, stagger: 0.05 }, 0.7)
            .fromTo(impact, { autoAlpha: 0.5 }, { autoAlpha: 0, duration: 0.6, ease: 'power2.out', immediateRender: false }, 0.84)
            .to(word, { keyframes: { y: [0, 3, -1, 0] }, duration: 0.28, ease: 'none' }, 0.95)
            .to(tagline, { y: 0, autoAlpha: 1, duration: 0.8, stagger: 0.12 }, 1.0);
        }
      };
      introFrame.current = requestAnimationFrame(() => {
        introFrame.current = requestAnimationFrame(start);
      });
    },
    { scope: rootRef, dependencies: [revealed, reduceMotion] },
  );

  useEffect(() => {
    const idle = idleRef.current;
    if (!idle || !introDone.current) return;
    if (active) idle.play();
    else idle.pause();
  }, [active]);

  /* Failsafe: never leave hub CTAs invisible after splash if the entrance timeline aborted. */
  useEffect(() => {
    if (!revealed) return;
    const id = window.setTimeout(() => {
      const root = rootRef.current;
      if (!root) return;
      const ctas = root.querySelectorAll<HTMLElement>('.rh9-cta');
      if (!ctas.length) return;
      const stuck = [...ctas].some((el) => {
        const st = getComputedStyle(el);
        return st.visibility === 'hidden' || Number(st.opacity) < 0.5;
      });
      if (!stuck) {
        introDone.current = true;
        return;
      }
      gsap.set(ctas, { y: 0, autoAlpha: 1 });
      root.dataset.ctaFailsafe = '1';
      introPlayed.current = true;
      introDone.current = true;
      if (!idleRef.current && !reduceMotion && activeRef.current) {
        /* Failsafe path — kick ambient breath if intro never completed. */
        idleRef.current?.play(0);
      }
    }, 4500);
    return () => window.clearTimeout(id);
  }, [revealed, reduceMotion]);

  const pressIn = contextSafe((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (reduceMotion || e.button !== 0) return;
    const btn = e.currentTarget;
    gsap.killTweensOf(btn);
    gsap.to(btn, {
      scale: 0.935,
      y: 2,
      duration: 0.14,
      ease: 'power3.out',
      overwrite: 'auto',
      force3D: true,
    });
  });

  const pressOut = contextSafe((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (reduceMotion) return;
    const btn = e.currentTarget;
    gsap.killTweensOf(btn);
    gsap.to(btn, {
      scale: 1,
      y: 0,
      duration: 0.72,
      ease: 'elastic.out(1.08, 0.36)',
      overwrite: 'auto',
      force3D: true,
    });
  });

  /** Soft press + full-screen navy veil — no camera shake. */
  const playLaunchFx = contextSafe(() => {
    if (reduceMotion) return;
    const cta = rootRef.current?.querySelector('.rh9-cta--play');
    const veil = document.querySelector('.rh9-play-veil');
    const tl = gsap.timeline({ defaults: { overwrite: 'auto' } });
    if (cta) {
      tl.to(cta, { scale: 0.94, y: 2, duration: 0.1, ease: 'power3.out', force3D: true }, 0).to(
        cta,
        { scale: 1, y: 0, duration: 0.55, ease: 'elastic.out(1.05, 0.4)', force3D: true },
        0.1,
      );
    }
    if (veil) {
      tl.fromTo(veil, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.32, ease: 'power2.inOut' }, 0.04);
    }
  });

  const go = (fn: () => void, sound: () => void) => (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    if (navLockRef.current || launching) return;
    navLockRef.current = true;
    try {
      resume();
      sound();
      fn();
    } finally {
      window.setTimeout(() => {
        navLockRef.current = false;
      }, 800);
    }
  };

  /** Clean fade bridge into Classic — no shake, no splash loader flash. */
  const launchClassic = () => {
    if (launching || navLockRef.current) return;
    navLockRef.current = true;
    resume();
    playUiConfirmSound();
    setLaunching(true);
    playLaunchFx();
    const delay = reduceMotion ? 40 : 340;
    if (launchTimerRef.current != null) window.clearTimeout(launchTimerRef.current);
    launchTimerRef.current = window.setTimeout(() => {
      launchTimerRef.current = null;
      navLockRef.current = false;
      onPlay();
    }, delay);
  };

  const openSheet = (view: AccountSheetView) => {
    setPromptOpen(false);
    setSheetView(view);
    setSheetOpen(true);
  };

  const continueAsGuest = () => {
    markAccountPromptSeen();
    setPromptOpen(false);
  };

  const ballTap = (gain: number) => {
    resume();
    playBallBounceSound(gain);
  };

  return (
    <div
      ref={rootRef}
      className={`tradeup-shell tradeup-shell--home tradeup-shell--hub run-home rh7 rh9${
        launching ? ' is-launching' : ''
      }${brandHeld ? ' is-brand-held' : ''}`}
    >
      <div className="rh9-stage">
        <div className="rh9-bg" aria-hidden>
          <div className="rh9-plate">
            <div className="rh9-plate__floor" />
            <div className="rh9-plate__spot" />
          </div>
          <div className="rh9-cone" />
          <div className="rh9-bg__shade" />
          <div className="rh9-bg__lift" />
        </div>
        {!reduceMotion && active ? <HomeRisingBubbles /> : null}

        <main className="rh9-main">
          <header className="rh9-brand">
            <h1 className="rh9-logo" aria-label="1B RUN">
              <span className="rh9-logo__word" aria-hidden>
                {WORDMARK.map((ch, i) =>
                  ch === ' ' ? (
                    <span key={i} className="rh9-logo__gap" />
                  ) : (
                    <span key={i} className="rh9-logo__mask">
                      <span className="rh9-logo__char">{ch}</span>
                    </span>
                  ),
                )}
              </span>
            </h1>
            <p className="rh9-tagline">
              <span className="rh9-tagline__word rh9-tagline__chase">CHASE</span>
              <span className="rh9-tagline__word rh9-tagline__amt">$1 BILLION</span>
            </p>
          </header>

          <HomeVault
            revealed={revealed}
            active={active}
            onOpenWall={go(onOpenWall ?? (() => setWallOpen(true)), playUiTapSound)}
            locked={launching}
            onTipOff={launchClassic}
            onDribble={ballTap}
            onPressIn={pressIn}
            onPressOut={pressOut}
          />

          <div className="rh9-actions">
            <button
              type="button"
              className="rh9-cta rh9-cta--play"
              onPointerDown={pressIn}
              onPointerUp={pressOut}
              onPointerLeave={pressOut}
              onPointerCancel={pressOut}
              onClick={(e) => {
                if (e.button !== 0) return;
                launchClassic();
              }}
            >
              <span className="rh9-cta__live">
                <span className="rh9-cta__aura" aria-hidden />
                <span className="rh9-cta__body" aria-hidden>
                  <span className="rh9-cta__sheen" />
                </span>
                <span className="rh9-cta__label">{t('home.playButton')}</span>
              </span>
            </button>
            <button
              type="button"
              className="rh9-cta rh9-cta--modes"
              onPointerDown={pressIn}
              onPointerUp={pressOut}
              onPointerLeave={pressOut}
              onPointerCancel={pressOut}
              onClick={go(() => setModesOpen(true), playUiConfirmSound)}
            >
              <span className="rh9-cta__live">
                <span className="rh9-cta__aura" aria-hidden />
                <span className="rh9-cta__body" aria-hidden />
                <span className="rh9-cta__label">{t('home.modesButton')}</span>
              </span>
            </button>
          </div>
        </main>
      </div>

      <div className="rh9-flash" aria-hidden />
      <div className="rh9-impact" aria-hidden />
      {veilReady
        ? createPortal(
            <div className={`rh9-play-veil${launching ? ' is-on' : ''}`} aria-hidden />,
            document.body,
          )
        : null}

      {active && revealed ? (
        <DailyClipboardButton
          signedIn={isPermanent}
          onOpen={go(() => setDailyOpen(true), playMenuOpenSound)}
        />
      ) : null}
      {active && revealed ? <BountyButton label={t('nav.bounty')} onOpen={go(onOpenBounty, playMenuOpenSound)} /> : null}
      {active && revealed ? (
        <div className="home-tiles">
          <ProButton accountId={isPermanent ? accountState.profile.user_id : null} />
          {adFree === false ? (
            <NoAdsButton onReady={preloadNoAdsArt} onOpen={go(() => setNoAdsOpen(true), playMenuOpenSound)} />
          ) : null}
        </div>
      ) : null}
      {noAdsOpen ? (
        <NoAdsScreen
          accountId={isPermanent ? accountState.profile.user_id : null}
          onNeedAccount={(view) => {
            noAdsAfterAccount.current = true;
            setNoAdsOpen(false);
            openSheet(view);
          }}
          onClose={() => setNoAdsOpen(false)}
        />
      ) : null}
      <CoachClipboardSheet
        open={dailyOpen}
        onClose={() => setDailyOpen(false)}
        signedIn={isPermanent}
        onSignIn={() => {
          setDailyOpen(false);
          openSheet('signup');
        }}
        onPlayClassic={launchClassic}
        onPlayTrivia={onTrivia}
      />

      <HomeModesSheet
        open={modesOpen}
        onClose={() => setModesOpen(false)}
        onClassic={launchClassic}
        onHeadToHead={onHeadToHead}
        onTrivia={onTrivia}
        onVoting={onVoting}
        onBeatThePro={requestOpenBeatThePro}
      />

      <AccountProgressPrompt
        open={promptOpen && !sheetOpen}
        onCreateAccount={() => openSheet('signup')}
        onLogIn={() => openSheet('login')}
        onContinueAsGuest={continueAsGuest}
      />

      <AccountAuthSheet
        open={sheetOpen}
        initialView={sheetView}
        state={accountState}
        onStateChange={setAccountState}
        onClose={() => {
          setSheetOpen(false);
          if (!noAdsAfterAccount.current) return;
          noAdsAfterAccount.current = false;
          if (!hasAdFreeAccess()) setNoAdsOpen(true);
        }}
      />

      <WallOfFameScreen
        open={wallOpen}
        preview
        username={wallUsername}
        permanent={isPermanent}
        bankBalance={bankBalance}
        onClose={() => setWallOpen(false)}
        onSignIn={() => {
          setWallOpen(false);
          openSheet('signup');
        }}
      />
    </div>
  );
});
