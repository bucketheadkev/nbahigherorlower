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
  type BtpCompetition,
  type BtpState,
  type BtpSubmission,
  type CashCupsState,
} from '@/lib/pro/api';
import { requestOpenSubmitRun } from '@/lib/pro/open';
import { noteServerTime, usePro } from '@/lib/pro/store';
import { formatCash } from '@/lib/tradeup/bank';
import { playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { PRO_ART } from '../pro/art';
import { CompetitionLineup } from '../pro/BeatTheProLineup';
import { ProTag } from '../pro/RunSubmitSheet';
import { clock, useCountdown } from '../pro/useCountdown';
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
  const member = pro?.active === true;
  const submission = pro?.submissions.find((s) => s.status === 'pending' || s.status === 'featured') ?? null;

  const root = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<BtpState | null>(null);
  const [cups, setCups] = useState<CashCupsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState(false);

  const refresh = useCallback(async () => {
    const [btp, list] = await Promise.all([fetchBtpState(), fetchCashCups()]);
    if (btp.ok) {
      noteServerTime(btp.data.server_now);
      setData(btp.data);
      setError(null);
    } else setError(btp.error);
    if (list.ok) setCups(list.data);
  }, []);

  // Attempts climb and competitions close while you watch.
  useEffect(() => {
    if (!active || account.status === 'loading') return;
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [account.status, accountId, active, refresh]);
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

  const ready = data != null;
  const status = data?.competition?.status;
  useGSAP(
    () => {
      if (!active || getPrefersReducedMotion()) return;
      gsap.fromTo('.cu-hero img', { scale: 1.05 }, { scale: 1, duration: 1.6, ease: 'power3.out' });
      gsap.fromTo('.cu-hero i', { opacity: 0.35 }, { opacity: 0.8, duration: 3.8, ease: 'sine.inOut', yoyo: true, repeat: -1 });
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
        <div className="cu-hero" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={PRO_ART.cupHero} alt="" draggable={false} />
          <i />
        </div>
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
          <Challenge data={data} note={note ?? arrivalNote} busy={busy} onPlay={() => void play()} onRefresh={refresh} />
        )}

        <Opportunity member={member} submission={submission} />

        {data?.competition && data.competition.status !== 'live' ? <Reveal c={data.competition} /> : null}
        {data?.previous ? <LastResult c={data.previous} /> : null}

        {cups?.cups.length ? (
          <section className="cu-more cu-in" aria-label="More bounties">
            <h2>More bounties</h2>
            {cups.cups.map((cup) => (
              <CashCupCard key={cup.id} cup={cup} signedIn={accountId != null} onSignIn={() => setAuth(true)} onChanged={refresh} />
            ))}
          </section>
        ) : null}

        <details className="cu-rules cu-in">
          <summary>
            How Beat the Pro works
            <svg className="pm-chev" viewBox="0 0 8 12" aria-hidden>
              <path d="M2 1.75 6.25 6 2 10.25" />
            </svg>
          </summary>
          <ul>
            <li>One Pro member’s lineup is drawn at random each day and stays up for 24 hours.</li>
            <li>You get the same teams and eras in the same order, and the same free rerolls. Their picks stay hidden until it ends.</li>
            <li>Everyone gets three free attempts. Perks and paid rerolls are off.</li>
            <li>You have to go past the target. A tie doesn’t win.</li>
            <li>One prize per competition: $50,000,000 to the first challenger past the target, or $100,000,000 to an undefeated Pro.</li>
          </ul>
        </details>
      </div>

      <AccountAuthSheet open={auth} initialView="signup" state={account} onStateChange={setAccount} onClose={() => setAuth(false)} />
    </div>
  );
});

/* ---------- The public challenge ---------- */

function Challenge({
  data,
  note,
  busy,
  onPlay,
  onRefresh,
}: {
  data: BtpState;
  note: string | null;
  busy: boolean;
  onPlay: () => void;
  onRefresh: () => Promise<void>;
}) {
  const c = data.competition;
  const live = c?.status === 'live';
  const until = live ? c.ends_at : data.next_draw_at ?? c?.ends_at;
  const left = useCountdown(until, () => window.setTimeout(() => void onRefresh(), 1200));
  const time = (
    <span className="cu-clock">
      <em>{live ? 'Ends in' : 'Next lineup in'}</em>
      <time>{clock(left)}</time>
    </span>
  );

  if (!c) {
    return (
      <section className="cu-card cu-main cu-in" aria-label="Beat the Pro">
        <header>
          <h2>Beat the Pro</h2>
          {time}
        </header>
        <div className="cu-target">
          <p>A new lineup to beat is drawn every day</p>
        </div>
        <Prize amount={data.prize ?? 50_000_000} text="to the first player who beats it" />
        <p className="cu-meta" role="status">
          {note ??
            (data.entrants
              ? `${data.entrants.toLocaleString('en-US')} ${data.entrants === 1 ? 'lineup' : 'lineups'} in the next draw`
              : 'No lineups in the next draw yet')}
        </p>
      </section>
    );
  }

  if (!live) {
    const won = c.status === 'won' && c.winner;
    return (
      <section className={`cu-card cu-main cu-in is-over`} aria-label="Beat the Pro result">
        <header>
          <h2>Beat the Pro</h2>
          {time}
        </header>
        <div className="cu-target">
          <p>{won ? <><b>{c.winner!.name}</b> beat {c.pro}</> : <><b>{c.pro}</b> went undefeated</>}</p>
          <strong>{formatCash(won ? c.winner!.total : c.target)}</strong>
          {won ? <p className="cu-target__was">Target {formatCash(c.target)}</p> : null}
        </div>
        <Prize amount={won ? c.prize : c.defense_prize} plus text={`won by ${won ? c.winner!.name : c.pro}`} />
        <p className="cu-meta" role="status">
          {note ?? attemptsText(c.attempts)}
        </p>
      </section>
    );
  }

  const attemptsLeft = Math.max(0, data.max_attempts - data.attempts_used);
  const open = data.open_attempt;
  const playable = !c.is_mine && (!data.signed_in || open != null || attemptsLeft > 0);
  const best = data.my_best ? `Your best: ${formatCash(data.my_best)}` : null;
  return (
    <section className="cu-card cu-main cu-in is-live" aria-label="Beat the Pro">
      <header>
        <h2>Beat the Pro</h2>
        {time}
      </header>
      <div className="cu-target">
        <p>
          {c.is_mine ? 'Your lineup' : <><b>{c.pro}</b>’s lineup</>}
        </p>
        <strong>{formatCash(c.target)}</strong>
      </div>
      <Prize
        amount={c.is_mine ? c.defense_prize : c.prize}
        text={c.is_mine ? 'if it stays undefeated until the clock runs out' : 'Be the first to beat this lineup.'}
      />
      {playable ? (
        <button type="button" className="btp-cta" onClick={onPlay} disabled={busy} aria-busy={busy}>
          {busy ? <i className="pm-spin" /> : <span>{open ? `Resume Attempt ${open.attempt_no}` : 'Play Free'}</span>}
        </button>
      ) : null}
      <p className="cu-meta" role="status">
        {note ??
          [
            attemptsText(c.attempts),
            c.is_mine || !data.signed_in
              ? null
              : open
                ? 'Your picks are saved'
                : attemptsLeft > 0
                  ? `${attemptsLeft} of ${data.max_attempts} left`
                  : 'You’ve used all three',
            c.is_mine ? null : best,
          ]
            .filter(Boolean)
            .join('  ·  ')}
      </p>
    </section>
  );
}

const attemptsText = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'attempt' : 'attempts'}`;

function Prize({ amount, text, plus = false }: { amount: number; text: string; plus?: boolean }) {
  return (
    <p className="cu-prize">
      <strong>
        {plus ? '+' : ''}
        {formatCash(amount)}
      </strong>
      <span>{text}</span>
    </p>
  );
}

/* ---------- The member's side ---------- */

function Opportunity({ member, submission }: { member: boolean; submission: BtpSubmission | null }) {
  return (
    <section className="cu-card cu-pro cu-in" aria-label="Submit your run">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="cu-pro__emblem" src={PRO_ART.emblem} alt="" draggable={false} />
      <h2>Think your lineup is unbeatable?</h2>
      <p className="cu-prize">
        <strong>$100,000,000</strong>
        <span>Earn $100M if your featured lineup survives 24 hours undefeated.</span>
      </p>
      <button
        type="button"
        className="pm-btn pm-btn--blue"
        onClick={() => {
          hapticTap();
          playUiConfirmSound();
          requestOpenSubmitRun();
        }}
      >
        SUBMIT YOUR RUN {member ? null : <ProTag />}
      </button>
      {submission ? (
        <p className="cu-meta">
          {submission.status === 'featured'
            ? `Your ${formatCash(submission.value)} lineup is featured`
            : `Your ${formatCash(submission.value)} lineup is in the draw`}
        </p>
      ) : null}
    </section>
  );
}

/* ---------- Results ---------- */

function Reveal({ c }: { c: BtpCompetition }) {
  if (!c.winner && !c.pro_lineup) return null;
  return (
    <section className="cu-reveal cu-in" aria-label="Final lineups">
      {c.winner ? <CompetitionLineup name={c.winner.name} seats={c.winner.lineup} total={c.winner.total} win /> : null}
      {c.pro_lineup ? <CompetitionLineup name={c.pro} seats={c.pro_lineup} total={c.target} /> : null}
    </section>
  );
}

function LastResult({ c }: { c: BtpCompetition }) {
  return (
    <details className="btp-prev cu-in">
      <summary>
        <span>
          <strong>Last result</strong>
          <em>
            {c.status === 'won' && c.winner
              ? `${c.winner.name} beat ${c.pro} and won ${formatCash(c.prize)}`
              : `${c.pro} went undefeated and won ${formatCash(c.defense_prize)}`}
          </em>
        </span>
        <svg className="pm-chev" viewBox="0 0 8 12" aria-hidden>
          <path d="M2 1.75 6.25 6 2 10.25" />
        </svg>
      </summary>
      {c.winner ? <CompetitionLineup name={c.winner.name} seats={c.winner.lineup} total={c.winner.total} win /> : null}
      {c.pro_lineup ? <CompetitionLineup name={c.pro} seats={c.pro_lineup} total={c.target} /> : null}
    </details>
  );
}
