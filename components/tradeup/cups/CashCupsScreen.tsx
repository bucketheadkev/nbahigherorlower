'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import {
  beginAttempt,
  fetchBtpState,
  fetchCashCups,
  proErrorText,
  type BtpAttempt,
  type BtpState,
  type CashCupsState,
} from '@/lib/pro/api';
import { requestOpenPro, requestOpenSubmitRun } from '@/lib/pro/open';
import { noteServerTime, usePro } from '@/lib/pro/store';
import { playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { BountyCard, Chevron, LastResult, showOpened, SubmitCard } from './BountyPanels';
import { CashCupCard } from './CashCupCard';

gsap.registerPlugin(useGSAP);

const POLL_MS = 20_000;

/** An attempt that is ready to play, with the competition it belongs to. */
export interface BtpStart {
  attempt: BtpAttempt;
  state: BtpState;
}

/**
 * Bounty: competitions that pay Bank Money, opened from Home. Beat the Pro runs every day and leads; scheduled cups
 * from the server list themselves underneath when there are any.
 */
export const CashCupsScreen = memo(function CashCupsScreen({
  active,
  note: arrivalNote,
  onBack,
  onPlay,
}: {
  active: boolean;
  /** Said once on the way back from an attempt. */
  note: string | null;
  onBack: () => void;
  onPlay: (start: BtpStart) => void;
}) {
  const { state: account, setState: setAccount } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.profile.user_id : null;
  const pro = usePro(accountId).state;
  const submission = pro?.submissions.find((s) => s.status === 'pending' || s.status === 'featured') ?? null;

  const root = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<BtpState | null>(null);
  const [cups, setCups] = useState<CashCupsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState(false);

  const inflight = useRef<Promise<void> | null>(null);
  const refresh = useCallback(async () => {
    if (inflight.current) return inflight.current;
    const run = (async () => {
      const btp = await fetchBtpState();
      if (btp.ok) {
        noteServerTime(btp.data.server_now);
        setData(btp.data);
        setError(null);
      } else setError(btp.error);
      const list = await fetchCashCups();
      if (list.ok) setCups(list.data);
    })();
    inflight.current = run;
    try {
      await run;
    } finally {
      if (inflight.current === run) inflight.current = null;
    }
  }, []);

  // Attempts climb and competitions close while you watch. Load Bounty immediately;
  // do not wait for account resolution or Cash Cups before the first paint.
  useEffect(() => {
    if (!active) return;
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [accountId, active, refresh]);
  useEffect(() => {
    if (!active) setNote(null);
  }, [active]);

  const play = async () => {
    const c = data?.competition;
    if (busy || !data || !c) return;
    hapticTap();
    playUiConfirmSound();
    if (!data.signed_in) {
      setAuth(true);
      return;
    }
    setNote(null);
    setBusy(true);
    const res = await beginAttempt(c.id);
    setBusy(false);
    if (res.ok) {
      onPlay({ attempt: res.data, state: data });
      return;
    }
    setNote(proErrorText(res.error));
    void refresh();
  };

  // Members choose a run; everyone else sees what Pro is. The sheet sorts it out while membership is still loading.
  const submitRun = () => {
    hapticTap();
    playUiConfirmSound();
    if (pro?.active || (accountId && !pro)) requestOpenSubmitRun();
    else requestOpenPro();
  };

  const ended = data?.competition && data.competition.status !== 'live' ? data.competition : null;
  const last = ended ?? data?.previous ?? null;
  const ready = data != null;
  const status = data?.competition?.status;
  useGSAP(
    () => {
      if (!active || getPrefersReducedMotion()) return;
      gsap.fromTo(
        '.cu-in',
        { y: 18, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.45, ease: 'power3.out', stagger: 0.07, clearProps: 'transform,opacity' },
      );
    },
    { scope: root, dependencies: [active, ready, status], revertOnUpdate: true },
  );

  return (
    <div ref={root} className="cu">
      <div className="cu-scroll">
        <header className="cu-head">
          <button
            type="button"
            className="cu-back"
            aria-label="Back to Home"
            onClick={() => {
              hapticTap();
              playUiBackSound();
              onBack();
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M14.500 5.500 8 12l6.500 6.500" />
            </svg>
          </button>
          <h1 className="cu-title">Bounty</h1>
        </header>

        {!data ? (
          <section className="cu-card cu-main is-empty" role="status">
            <h2>Beat the Pro</h2>
            <p>{error ? proErrorText(error) : 'Loading today’s lineup'}</p>
            {error ? (
              <button type="button" className="pm-btn" onClick={() => void refresh()}>
                Try Again
              </button>
            ) : null}
          </section>
        ) : (
          <BountyCard data={data} note={note ?? arrivalNote} busy={busy} onPlay={() => void play()} onRefresh={refresh} />
        )}

        <SubmitCard submission={submission} onOpen={submitRun} />

        <details className="cu-fold cu-in" onToggle={showOpened}>
          <summary>
            How Bounty Works
            <Chevron />
          </summary>
          <ul>
            <li>One Pro member’s lineup is drawn at random each day and stays up for 24 hours.</li>
            <li>You get the same teams and eras in the same order, and the same free rerolls. What each of their players is worth stays hidden until it ends.</li>
            <li>Everyone gets three free attempts. Perks and paid rerolls are off.</li>
            <li>You have to go past the score. A tie doesn’t win.</li>
            <li>The first player past it wins $50M in Bank Money. If nobody does it in 24 hours, the Pro wins $100M.</li>
          </ul>
        </details>

        {last ? <LastResult c={last} /> : null}

        {cups?.cups.length ? (
          <section className="cu-more cu-in" aria-label="More bounties">
            <h2>More bounties</h2>
            {cups.cups.map((cup) => (
              <CashCupCard key={cup.id} cup={cup} signedIn={accountId != null} onSignIn={() => setAuth(true)} onChanged={refresh} />
            ))}
          </section>
        ) : null}
      </div>

      <AccountAuthSheet open={auth} initialView="signup" state={account} onStateChange={setAccount} onClose={() => setAuth(false)} />
    </div>
  );
});
