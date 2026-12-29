'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  claimProDaily,
  fetchFrontOffice,
  proErrorText,
  withdrawSubmission,
  type BtpSubmission,
  type FrontOfficeRequest,
  type ProState,
} from '@/lib/pro/api';
import {
  chosenRun,
  requestOpenBeatThePro,
  requestOpenPlayerRequest,
  requestOpenSubmitRun,
  setChosenRun,
} from '@/lib/pro/open';
import { refreshPro } from '@/lib/pro/store';
import { formatCash } from '@/lib/tradeup/bank';
import { playErrorSound, playRewardClaimSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { getTeam } from '@/lib/tradeup/teams';
import { NoAdsMark } from '../noads/NoAdsMark';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { PRO_ART } from './art';
import { LineupTiles } from './LineupTiles';
import { clock, useCountdown } from './useCountdown';

export const REQUEST_STATUS = {
  pending: ['wait', 'Pending'],
  approved: ['won', 'Approved'],
  declined: ['off', 'Declined'],
} as const;

/** What a member opens Pro for: collect, submit a run, request a player, see where both stand. */
export function ProDashboard({
  state,
  accountId,
  welcome,
  go,
  onCollected,
  onCollectStart,
  onCollectCancel,
}: {
  state: ProState;
  accountId: string;
  welcome: boolean;
  go: (open: () => void) => () => void;
  onCollected: (from: Element | null) => void;
  onCollectStart: () => number | null;
  onCollectCancel: (token: number | null) => void;
}) {
  const active = state.submissions.find((s) => s.status === 'pending' || s.status === 'featured') ?? null;
  /** The lineup that brought them here, until it is submitted or dismissed. */
  const [ready, setReady] = useState(chosenRun);
  const waiting = ready && active?.session_id !== ready.session_id ? ready : null;
  useEffect(() => {
    if (ready && active?.session_id === ready.session_id) setChosenRun(null);
  }, [active?.session_id, ready]);

  return (
    <div className="pm-dash">
      {welcome ? (
        <p className="pm-welcome pm-in" role="status">
          <RunCoinIcon size={22} glint={false} /> 1,000 welcome coins added
        </p>
      ) : null}

      {waiting ? (
        <section className="pm-card pm-ready pm-in" aria-label="Your lineup is ready">
          <header>
            <h2>Your lineup is ready</h2>
            <strong>{formatCash(waiting.value)}</strong>
          </header>
          <LineupTiles seats={waiting.lineup} />
          <button type="button" className="pm-btn pm-btn--blue" onClick={go(() => requestOpenSubmitRun(waiting.session_id))}>
            Submit Your Run
          </button>
          <button
            type="button"
            className="pm-text"
            onClick={() => {
              hapticLight();
              setChosenRun(null);
              setReady(null);
            }}
          >
            Not now
          </button>
        </section>
      ) : null}

      <DailyCoins state={state} accountId={accountId} onCollected={onCollected} onCollectStart={onCollectStart} onCollectCancel={onCollectCancel} />

      <Submissions state={state} accountId={accountId} active={active} showSubmit={!waiting} go={go} />
      <Requests state={state} go={go} />

      <ul className="pm-active pm-in" aria-label="Active benefits">
        <li>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={PRO_ART.xp} alt="" draggable={false} />
          <span>2× XP</span>
        </li>
        <li>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={PRO_ART.vote} alt="" draggable={false} />
          <span>10× votes</span>
        </li>
        <li>
          <span className="pm-active__noads" aria-hidden>
            <NoAdsMark />
          </span>
          <span>No forced ads</span>
        </li>
      </ul>
    </div>
  );
}

function DailyCoins({
  state,
  accountId,
  onCollected,
  onCollectStart,
  onCollectCancel,
}: {
  state: ProState;
  accountId: string;
  onCollected: (from: Element | null) => void;
  onCollectStart: () => number | null;
  onCollectCancel: (token: number | null) => void;
}) {
  const coin = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = useCountdown(state.daily.resets_at);
  const { claimed, amount } = state.daily;

  const collect = async () => {
    if (busy || claimed) return;
    hapticTap();
    setBusy(true);
    setError(null);
    const token = onCollectStart();
    let res: Awaited<ReturnType<typeof claimProDaily>>;
    try {
      res = await claimProDaily();
    } catch (e) {
      onCollectCancel(token);
      throw e;
    }
    if (!res.ok || res.data.granted <= 0) onCollectCancel(token);
    if (res.ok) {
      hapticSuccess();
      playRewardClaimSound('coins');
      if (res.data.granted > 0) onCollected(coin.current);
    } else {
      playErrorSound();
      setError(proErrorText(res.error));
    }
    await refreshPro(accountId);
    setBusy(false);
  };

  return (
    <section className={`pm-daily pm-in${claimed ? ' is-claimed' : ''}`} aria-label="Daily coins">
      <span className="pm-daily__coin" ref={coin} aria-hidden>
        <RunCoinIcon size={56} glint={!claimed} />
      </span>
      <span className="pm-daily__copy">
        <strong>{amount} coins</strong>
        <em role={error ? 'alert' : undefined}>{error ?? (claimed ? 'Collected today' : 'Ready to collect')}</em>
      </span>
      {claimed ? (
        <span className="pm-daily__next">
          <em>Next in</em>
          <time>{clock(left)}</time>
        </span>
      ) : (
        <button type="button" className="pm-daily__btn" onClick={() => void collect()} disabled={busy} aria-busy={busy}>
          {busy ? <i className="pm-spin" /> : 'Collect'}
        </button>
      )}
    </section>
  );
}

function Submissions({
  state,
  accountId,
  active,
  showSubmit,
  go,
}: {
  state: ProState;
  accountId: string;
  active: BtpSubmission | null;
  showSubmit: boolean;
  go: (open: () => void) => () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const withdraw = async () => {
    if (busy) return;
    hapticTap();
    setBusy(true);
    const res = await withdrawSubmission();
    setError(res.ok ? null : proErrorText(res.error));
    await refreshPro(accountId);
    setBusy(false);
  };

  return (
    <section className="pm-card pm-card--art pm-in" aria-label="Run submissions">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="pm-card__art is-cup" src={PRO_ART.cup} alt="" draggable={false} />
      <header>
        <h2>Submit Your Run</h2>
      </header>
      <p>
        <b>$100,000,000</b> if your featured lineup survives 24 hours undefeated.
      </p>
      {state.submissions.length ? (
        <ul className="pm-subs">
          {state.submissions.map((s) => (
            <Submission key={s.id} s={s} busy={busy} onWithdraw={() => void withdraw()} />
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="fo-note is-bad" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pm-card__row">
        {showSubmit && active?.status !== 'featured' ? (
          <button type="button" className="pm-btn pm-btn--blue" onClick={go(() => requestOpenSubmitRun())}>
            {active ? 'Replace Run' : 'Choose a Run'}
          </button>
        ) : null}
        <button type="button" className="pm-btn" onClick={go(requestOpenBeatThePro)}>
          Cash Cups
        </button>
      </div>
    </section>
  );
}

function Submission({ s, busy, onWithdraw }: { s: BtpSubmission; busy: boolean; onWithdraw: () => void }) {
  const c = s.competition;
  const live = s.status === 'featured' && c?.status === 'live' ? c : null;
  const left = useCountdown(live?.ends_at ?? null);
  const [tone, text] =
    s.status === 'pending'
      ? ['wait', 'In the daily draw']
      : live
        ? ['live', `Live, ${clock(left)} left`]
        : s.status === 'rejected'
          ? ['off', 'Couldn’t be featured']
          : c?.status === 'defended'
            ? ['won', `Undefeated, +${formatCash(c.payout)}`]
            : c?.winner
              ? ['off', `Beaten by ${c.winner}`]
              : ['off', 'Finished'];
  return (
    <li>
      <span>
        <strong>{formatCash(s.value)}</strong>
        {s.status === 'pending' ? <em>{text}</em> : c ? <em>{c.attempts === 1 ? '1 attempt' : `${c.attempts.toLocaleString('en-US')} attempts`}</em> : null}
      </span>
      <span className="pm-subs__end">
        {s.status === 'pending' ? (
          <button type="button" className="pm-text" onClick={onWithdraw} disabled={busy}>
            Withdraw
          </button>
        ) : (
          <span className={`pm-tag is-${tone}`}>{text}</span>
        )}
      </span>
    </li>
  );
}

function Requests({ state, go }: { state: ProState; go: (open: () => void) => () => void }) {
  const { pending, approved, declined } = state.front_office;
  const total = pending + approved + declined;
  const [list, setList] = useState<FrontOfficeRequest[]>([]);

  const load = useCallback(async () => {
    const res = await fetchFrontOffice();
    if (res.ok) setList(res.data);
  }, []);
  useEffect(() => {
    if (total > 0) void load();
  }, [approved, declined, load, pending, total]);

  return (
    <section className="pm-card pm-card--art pm-in" aria-label="Player requests">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="pm-card__art is-request" src={PRO_ART.request} alt="" draggable={false} />
      <header>
        <h2>Request a Player</h2>
      </header>
      <p>
        {total === 0
          ? 'Name a player we’re missing and the value they deserve.'
          : [pending ? `${pending} pending` : null, approved ? `${approved} approved` : null, declined ? `${declined} declined` : null]
              .filter(Boolean)
              .join(', ')}
      </p>
      {list.length ? (
        <ul className="pm-subs">
          {list.slice(0, 3).map((r) => {
            const [tone, text] = REQUEST_STATUS[r.status];
            return (
              <li key={r.id}>
                <span>
                  <strong>{r.player_name}</strong>
                  <em>
                    {r.position}, {getTeam(r.team_id)?.name ?? r.team_id}, {r.era}
                  </em>
                </span>
                <span className={`pm-tag is-${tone}`}>{text}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="pm-card__row">
        <button type="button" className="pm-btn pm-btn--blue" onClick={go(requestOpenPlayerRequest)}>
          {total ? 'Requests and Decisions' : 'Request a Player'}
        </button>
      </div>
    </section>
  );
}
