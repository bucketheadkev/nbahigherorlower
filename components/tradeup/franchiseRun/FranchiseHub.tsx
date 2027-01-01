'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { RESULTS, rosterSlots, teamName } from '@/lib/franchise/format';
import {
  abandonRun,
  fetchFranRules,
  refreshFranchise,
  startFranchise,
  useFranchise,
  type Failure,
  type FranConfig,
  type Run,
} from '@/lib/franchise/store';
import { playMenuOpenSound, playUiBackSound, playUiConfirmSound, warmFranchiseSounds } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { requestOpenShop } from '@/lib/tradeup/openShop';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { CoinBalance } from '../xp/CoinBalance';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { FranchiseSheet, type FranTab } from './FranchiseSheet';
import { Go, Problem, TeamTile } from './parts';

gsap.registerPlugin(useGSAP);

const loadGame = () => import('./FranchiseGame').then((m) => ({ default: m.FranchiseGame }));
const FranchiseGame = dynamic(loadGame, { ssr: false });

/** Artwork the next screens open on, fetched while the landing page is being read. */
const ART = ['fran/arena-standard.webp', 'fran/arena-premium.webp', 'fran/arena-elite.webp', 'fran/trophy-sm.webp'];
const COURT = '/images/classic/arena-court-v11.webp';
/** Held, and decoded, so the draft opens with its court already drawn. */
const warmed: HTMLImageElement[] = [];
function warmArt(): void {
  if (warmed.length) return;
  for (const src of [...ART.map((a) => `/images/${a}`), COURT]) {
    const img = new Image();
    img.src = src;
    void img.decode().catch(() => undefined);
    warmed.push(img);
  }
}

/** Where an unfinished franchise was left, in a few words. */
function whereabouts(run: Run): string {
  if (run.status === 'setup') return run.team ? (run.arena ? 'Hiring a coach' : 'Building the arena') : 'Choosing a team';
  if (run.status === 'draft') {
    const spots = rosterSlots(run.config.slots);
    return `${spots.filter((s) => run.roster[s]).length} of ${spots.length} players signed`;
  }
  if (run.status === 'complete' && run.result) return `${RESULTS[run.result]}. Rewards waiting`;
  return run.revealed <= 1 ? 'Season played' : 'In the playoffs';
}

export function FranchiseHub({ active }: { active: boolean }) {
  const { state: account, setState: setAccount } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.user.id : null;
  const guest = account.status === 'guest' || account.status === 'anonymous' || account.status === 'needs_username';
  const snap = useFranchise(accountId, active);
  const [rules, setRules] = useState<FranConfig | null>(null);
  const [rulesError, setRulesError] = useState<Failure | null>(null);
  const [tab, setTab] = useState<FranTab | null>(null);
  const [signup, setSignup] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  const loadRules = useCallback(() => {
    setRulesError(null);
    void fetchFranRules().then((res) => (typeof res === 'string' ? setRulesError(res) : setRules(res)));
  }, []);
  useEffect(() => {
    if (guest && active && !rules) loadRules();
  }, [guest, active, rules, loadRules]);
  useEffect(() => {
    if (!active) return;
    void loadGame();
    warmFranchiseSounds();
    warmArt();
  }, [active]);

  const state = guest ? null : snap.state;
  const config = state?.config ?? rules;
  const failed = guest ? rulesError : state ? null : snap.error;
  const open = state?.run && !state.run.paid ? state.run : null;
  const career = state?.career ?? {};
  const seasons = career.seasons ?? 0;
  const titles = career.championships ?? 0;
  const short = state != null && config != null && !open && state.coins < config.entry_coins;
  const ready = config != null;

  useGSAP(
    () => {
      if (!ready || !active || getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap.fromTo(q('.fh-beam--l'), { rotation: -4 }, { rotation: 7, duration: 7.5, ease: 'sine.inOut', yoyo: true, repeat: -1 });
      gsap.fromTo(q('.fh-beam--r'), { rotation: 5 }, { rotation: -7, duration: 9, ease: 'sine.inOut', yoyo: true, repeat: -1 });
      gsap.to(q('.fh-halo'), { opacity: 0.72, scale: 1.05, duration: 3.4, ease: 'sine.inOut', yoyo: true, repeat: -1, delay: 1.2 });
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .fromTo(q('.fh-halo'), { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 1.1 }, 0)
        .fromTo(q('.fh-cup'), { y: 54, opacity: 0, scale: 0.94 }, { y: 0, opacity: 1, scale: 1, duration: 0.95 }, 0.05)
        .fromTo(q('.fh-title'), { y: 26, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 0.35)
        .fromTo(q('.fh-line span'), { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.42, stagger: 0.1 }, 0.48)
        .fromTo(q('.fh-act > *'), { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, stagger: 0.07, clearProps: 'transform,opacity' }, 0.62);
    },
    { scope: root, dependencies: [ready, active], revertOnUpdate: true },
  );

  const show = (t: FranTab) => {
    hapticLight();
    playMenuOpenSound();
    setTab(t);
  };
  const build = async () => {
    if (guest) {
      setSignup(true);
      return;
    }
    if (short) {
      requestOpenShop();
      return;
    }
    if (await startFranchise()) setPlaying(true);
  };
  const close = () => {
    setPlaying(false);
    if (accountId) void refreshFranchise(accountId);
  };

  return (
    <div ref={root} className="tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub rv fh">
      <div className="rv-bg" aria-hidden>
        <span className="fh-beam fh-beam--l" />
        <span className="fh-beam fh-beam--r" />
      </div>
      <main className="fh-main">
        <header className="fh-top">
          <button type="button" className="fh-help" onClick={() => show('how')} disabled={!config} aria-label="How to play Franchise">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M9.200 9.100a2.900 2.900 0 1 1 4.300 2.500c-1 .6-1.500 1.100-1.500 2.200M12 17.300v.1" />
            </svg>
          </button>
          {accountId ? <CoinBalance className="fh-coins" /> : null}
        </header>

        <div className="fh-hero" aria-hidden>
          <span className="fh-halo" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="fh-cup" src="/images/fran/trophy.webp" alt="" draggable={false} />
        </div>
        <h1 className="rv-title fh-title">Franchise</h1>
        <p className="fh-line">
          <span>One Billion.</span> <span>One Season.</span> <span>One Championship.</span>
        </p>

        <div className="fh-act">
          {failed ? (
            <section className="rv-guest">
              <h2>{failed === 'unavailable' ? 'Franchise opens soon' : 'Couldn’t load Franchise'}</h2>
              <p>{failed === 'unavailable' ? 'The front office isn’t open yet. Check back soon.' : 'Check your connection. Anything you started is saved.'}</p>
              {failed === 'network' ? <Go onClick={() => (accountId ? void refreshFranchise(accountId) : loadRules())}>Try again</Go> : null}
            </section>
          ) : !config ? (
            <div className="fh-loading" role="status" aria-label="Loading Franchise">
              <span />
              <span />
            </div>
          ) : (
            <>
              {open ? (
                <div className="fh-resume">
                  <button
                    type="button"
                    className="rv-btn fh-build"
                    onClick={() => {
                      hapticMedium();
                      playUiConfirmSound();
                      setPlaying(true);
                    }}
                  >
                    {open.team ? <TeamTile team={open.team} /> : null}
                    <span>
                      Resume Franchise
                      <small>
                        {open.team ? `${teamName(open.team).nick}: ` : ''}
                        {whereabouts(open)}
                      </small>
                    </span>
                  </button>
                  {open.status === 'setup' || open.status === 'draft' ? (
                    <button type="button" className="fh-quit" onClick={() => setLeaving(true)}>
                      Give up this franchise
                    </button>
                  ) : null}
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className="rv-btn fh-build"
                    disabled={snap.busy}
                    aria-busy={snap.busy}
                    onClick={() => {
                      hapticMedium();
                      playUiConfirmSound();
                      void build();
                    }}
                  >
                    {snap.busy ? (
                      <i className="fg-wait" aria-label="Opening" />
                    ) : short ? (
                      'Get coins'
                    ) : (
                      <>
                        Build Franchise
                        <em>
                          <RunCoinIcon size={22} glint={false} />
                          {config.entry_coins}
                        </em>
                      </>
                    )}
                  </button>
                  {short || guest ? (
                    <p className="fh-note">{guest ? 'Create a free account to build and save your franchise.' : `A franchise costs ${config.entry_coins} coins. You have ${state?.coins ?? 0}.`}</p>
                  ) : null}
                </>
              )}
              <dl className="fh-career" aria-label="Your career">
                <div className="is-titles">
                  <dt>Titles</dt>
                  <dd>{titles}</dd>
                </div>
                <div>
                  <dt>Seasons</dt>
                  <dd>{seasons}</dd>
                </div>
                <div>
                  <dt>Finals</dt>
                  <dd>{career.finals ?? 0}</dd>
                </div>
                <div>
                  <dt>Title rate</dt>
                  <dd>{seasons ? `${Math.round((titles / seasons) * 100)}%` : '–'}</dd>
                </div>
                <div>
                  <dt>Best record</dt>
                  <dd>{career.best_wins != null ? `${career.best_wins}–${82 - career.best_wins}` : '–'}</dd>
                </div>
              </dl>
              <button type="button" className="fh-rewards" onClick={() => show('rewards')}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/images/home-v2/money.png" alt="" draggable={false} />
                <span>
                  Win <b>${config.rewards.champion.bank / 1e6}M</b> Bank Money and {config.rewards.champion.coins} coins
                </span>
                <svg viewBox="0 0 8 12" aria-hidden>
                  <path d="M2 1.750 6.250 6 2 10.250" />
                </svg>
              </button>
            </>
          )}
        </div>
      </main>
      {!playing && state ? <Problem error={snap.error} /> : null}

      {leaving ? (
        <div className="fg-ask" role="alertdialog" aria-modal="true" aria-label="Give up this franchise?">
          <div>
            <h2>Give up this franchise?</h2>
            <p>Your team and players are gone for good, and the {open?.config.entry_coins ?? 25} coins aren’t returned.</p>
            <Go
              onClick={() => {
                setLeaving(false);
                void abandonRun();
              }}
            >
              Give it up
            </Go>
            <button
              type="button"
              className="fg-text"
              onClick={() => {
                playUiBackSound();
                setLeaving(false);
              }}
            >
              Keep building
            </button>
          </div>
        </div>
      ) : null}
      {tab && config ? <FranchiseSheet tab={tab} onTab={setTab} config={config} pro={state?.pro === true} onClose={() => setTab(null)} /> : null}
      {playing && state?.run && accountId ? <FranchiseGame run={state.run} state={state} busy={snap.busy} error={snap.error} onClose={close} /> : null}
      <AccountAuthSheet open={signup} initialView="signup" state={account} onStateChange={setAccount} onClose={() => setSignup(false)} />
    </div>
  );
}
