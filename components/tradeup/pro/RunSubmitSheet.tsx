'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { fetchBtpState, fetchMyRuns, ineligibleLabel, ineligibleText, proErrorText, submitRun, type MyRuns, type SubmittableRun } from '@/lib/pro/api';
import { chosenRun, requestOpenBeatThePro, requestOpenPro, setChosenRun } from '@/lib/pro/open';
import { noteServerTime, refreshPro, usePro } from '@/lib/pro/store';
import { formatCash } from '@/lib/tradeup/bank';
import { playAccountSuccessSound, playErrorSound, playUiBackSound, playUiConfirmSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { PRO_ART } from './art';
import { LineupTiles, playerOf } from './LineupTiles';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { teamRowStyle } from '@/lib/tradeup/teamColors';
import { clock, useCountdown } from './useCountdown';

gsap.registerPlugin(useGSAP);

const when = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(iso));

/**
 * The one way a run enters the daily draw, from Bounty, My Runs, a $1B+ result or the dashboard.
 * Anyone can choose and preview; members confirm here, everyone else is offered Pro with the lineup kept.
 */
export function RunSubmitSheet({
  runId,
  covered,
  onClose,
}: {
  runId: string | null;
  /** The membership screen is on top; it owns Escape and the way back. */
  covered: boolean;
  onClose: () => void;
}) {
  const { state: account, setState: setAccount } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.profile.user_id : null;
  const member = usePro(accountId).state?.active === true;

  const root = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const [data, setData] = useState<MyRuns | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<SubmittableRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState(false);
  const [done, setDone] = useState<{ next: string | null } | null>(null);
  const [reduce] = useState(() => getPrefersReducedMotion());
  const left = useCountdown(done?.next);

  useEffect(() => holdInterruptions(), []);
  useEffect(() => {
    alive.current = true;
    root.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
    };
  }, []);

  const wanted = useRef(runId ?? chosenRun()?.session_id ?? null);
  const load = useCallback(async () => {
    const res = await fetchMyRuns(wanted.current);
    if (!alive.current) return;
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setData(res.data);
    const pick = wanted.current ? res.data.runs.find((r) => r.session_id === wanted.current) : undefined;
    if (pick) setRun((prev) => prev ?? pick);
    wanted.current = null;
  }, []);
  useEffect(() => {
    if (accountId) void load();
  }, [accountId, load, member]);

  const close = useCallback(() => {
    playUiBackSound();
    hapticLight();
    if (reduce || !root.current) {
      onClose();
      return;
    }
    gsap.to(root.current, { opacity: 0, duration: 0.2, ease: 'power2.in', onComplete: onClose });
  }, [onClose, reduce]);

  const back = useCallback(() => {
    if (!run || done || (data && data.runs.length < 2)) {
      close();
      return;
    }
    playUiBackSound();
    hapticLight();
    setRun(null);
    setError(null);
  }, [close, data, done, run]);

  useEffect(() => {
    if (covered || auth) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [auth, back, covered]);

  const active = data?.active ?? null;
  const mine = run != null && active?.session_id === run.session_id;

  const submit = async () => {
    if (!run || busy || !accountId) return;
    hapticTap();
    playUiConfirmSound();
    if (!member) {
      setChosenRun(run);
      requestOpenPro('run');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await submitRun(run.session_id);
    if (!res.ok) {
      playErrorSound();
      if (alive.current) {
        setError(res.error);
        setBusy(false);
      }
      await refreshPro(accountId);
      return;
    }
    setChosenRun(null);
    hapticSuccess();
    playAccountSuccessSound();
    const [state] = await Promise.all([fetchBtpState(), refreshPro(accountId)]);
    if (state.ok) noteServerTime(state.data.server_now);
    if (!alive.current) return;
    setBusy(false);
    setDone({ next: state.ok ? state.data.next_draw_at ?? null : null });
  };

  const view = done ? 'done' : account.status !== 'loading' && !accountId ? 'guest' : run ? 'preview' : 'pick';

  useGSAP(
    () => {
      if (!reduce) gsap.fromTo(root.current, { opacity: 0 }, { opacity: 1, duration: 0.22, ease: 'power1.out' });
    },
    { scope: root },
  );
  useGSAP(
    () => {
      if (reduce) return;
      gsap.fromTo('.rs-in', { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.36, ease: 'power3.out', stagger: 0.04, clearProps: 'transform,opacity' });
    },
    { scope: root, dependencies: [view, data != null], revertOnUpdate: true },
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div ref={root} className={`rs is-${view}${covered ? '' : ' is-top'}`} role="dialog" aria-modal="true" aria-label="Submit your run" tabIndex={-1}>
        <div className="rs-bg" aria-hidden />
        <div className="pm-top">
          <button type="button" className="pm-icon" onClick={back} aria-label={view === 'preview' && (data?.runs.length ?? 0) > 1 ? 'All runs' : 'Close'}>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d={view === 'preview' && (data?.runs.length ?? 0) > 1 ? 'M15 5l-7 7 7 7' : 'M6 6l12 12M18 6 6 18'} />
            </svg>
          </button>
        </div>

        <div className="rs-scroll">
          <header className="rs-head rs-in">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PRO_ART.cup} alt="" draggable={false} />
            <h1>{done ? 'You’re in the draw' : 'Confirm Submission'}</h1>
            {done ? null : (
              <p className="rs-prize">
                <strong>$100,000,000</strong>
                <span>if your featured lineup survives 24 hours undefeated</span>
              </p>
            )}
          </header>

          {view === 'guest' ? (
            <p className="rs-empty rs-in">Sign in to choose one of your $1 billion runs.</p>
          ) : view === 'pick' ? (
            !data ? (
              <p className="rs-empty" role="status">
                {error ? proErrorText(error) : 'Loading your runs'}
              </p>
            ) : data.runs.length === 0 ? (
              <p className="rs-empty rs-in">Finish a Classic run worth $1 billion or more and it will be here, ready to submit.</p>
            ) : (
              <>
                <h2 className="rs-sub rs-in">Choose a lineup</h2>
                <ul className="rs-list">
                  {data.runs.map((r) => {
                    const entered = active?.session_id === r.session_id;
                    return (
                      <li key={r.session_id} className="rs-in">
                        <button
                          type="button"
                          className={`rs-run${r.eligible || entered ? '' : ' is-off'}`}
                          onClick={() => {
                            hapticLight();
                            playWallTapSound();
                            setRun(r);
                          }}
                        >
                          <span className="rs-run__kicker">
                            <span>{when(r.completed_at)}</span>
                            <em>
                              {entered
                                ? active!.status === 'featured'
                                  ? 'Featured now'
                                  : 'In the draw'
                                : r.eligible
                                  ? 'Ready to submit'
                                  : ineligibleLabel(r.reason)}
                            </em>
                          </span>
                          <strong className="rs-run__value">{formatCash(r.value)}</strong>
                          <span className="rs-run__roster" aria-hidden>
                            {LINEUP_POSITIONS.map((slot) => {
                              const seat = r.lineup.find((item) => String(item.slot).toUpperCase() === slot);
                              const who = seat ? playerOf(seat) : null;
                              return (
                                <span key={slot} className="rs-run__chip" style={teamRowStyle(who?.team?.id)}>
                                  {slot}
                                </span>
                              );
                            })}
                          </span>
                          <span className="rs-run__names">
                            {LINEUP_POSITIONS.map((slot) => {
                              const seat = r.lineup.find((item) => String(item.slot).toUpperCase() === slot);
                              const who = seat ? playerOf(seat) : null;
                              return who?.player?.name?.trim().split(/\s+/).pop() ?? '—';
                            }).join('  ·  ')}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )
          ) : run ? (
            <section className="rs-lineup rs-in" aria-label="Your lineup">
              <p>
                <strong>{formatCash(run.value)}</strong>
              </p>
              <LineupTiles seats={run.lineup} />
            </section>
          ) : null}

          {view === 'preview' && run && (run.eligible || mine) ? (
            <ul className="rs-facts rs-in">
              <li>One member lineup is drawn at random each day. Submitting gives yours a chance to be featured.</li>
              <li>If it’s drawn, every challenger gets the same teams and eras you had. They see your players and your team’s total, but not what each player is worth.</li>
              <li>The first to beat it wins $50,000,000. If nobody does in 24 hours, you win $100,000,000.</li>
            </ul>
          ) : null}

          {done ? (
            <p className="rs-next rs-in">
              {done.next ? (
                <>
                  Next draw in <time>{clock(left)}</time>
                </>
              ) : (
                'The next lineup is drawn within a day.'
              )}
              <span>If yours isn’t drawn, it stays in for the next one. You can replace it until it’s featured.</span>
            </p>
          ) : null}
        </div>

        {view === 'pick' ? null : (
          <footer className="pm-foot">
            {view === 'guest' ? (
              <button type="button" className="pm-cta" onClick={() => setAuth(true)}>
                <span className="pm-cta__go">Sign In</span>
              </button>
            ) : done ? (
              <button
                type="button"
                className="pm-cta"
                onClick={() => {
                  hapticTap();
                  playUiConfirmSound();
                  requestOpenBeatThePro();
                }}
              >
                <span className="pm-cta__go">Open Bounty</span>
              </button>
            ) : mine ? (
              <p className="is-note" role="status">
                {active!.status === 'featured' ? 'This lineup is featured right now.' : 'This lineup is in the daily draw.'}
              </p>
            ) : run && !run.eligible ? (
              <p className="is-note" role="status">
                {ineligibleText(run.reason)}
              </p>
            ) : active?.status === 'featured' ? (
              <p className="is-note" role="status">
                {proErrorText('submission_live')}
              </p>
            ) : (
              <>
                <button type="button" className="pm-cta" onClick={() => void submit()} disabled={busy} aria-busy={busy}>
                  {busy ? (
                    <i className="pm-spin" />
                  ) : (
                    <>
                      <span className="pm-cta__go">Confirm Submission</span>
                      {member ? null : <ProTag />}
                    </>
                  )}
                </button>
                <p className={error ? 'is-note' : ''} role="status">
                  {error
                    ? proErrorText(error)
                    : active
                      ? `Replaces your ${formatCash(active.value)} lineup in the draw.`
                      : member
                        ? 'You can replace it any time before it’s featured.'
                        : 'Submitting is part of 1B Run Pro. We’ll keep this lineup selected.'}
                </p>
              </>
            )}
          </footer>
        )}
      </div>
      <AccountAuthSheet open={auth} initialView="signup" state={account} onStateChange={setAccount} onClose={() => setAuth(false)} />
    </>,
    document.body,
  );
}

/** Small steel tag beside an action that belongs to members. */
export function ProTag() {
  return (
    <span className="pro-tag" aria-label="Pro">
      PRO
    </span>
  );
}
