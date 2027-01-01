'use client';

import { memo, useMemo, type SyntheticEvent } from 'react';
import type { BtpCompetition, BtpState, BtpSubmission, LineupSeat } from '@/lib/pro/api';
import { formatCash } from '@/lib/tradeup/bank';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { getTeamColors } from '@/lib/tradeup/teamColors';
import { ArenaJersey } from '../draft/ArenaJersey';
import { CompetitionLineup } from '../pro/BeatTheProLineup';
import { playerOf } from '../pro/LineupTiles';
import { ProWord } from '../pro/ProWord';
import { clock, useCountdown } from '../pro/useCountdown';

const short = (n: number) => `$${Math.round(n / 1_000_000)}M`;

/** A row that opens near the dock slides up so what it opened is on screen. */
export const showOpened = (e: SyntheticEvent<HTMLDetailsElement>) => {
  if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest', behavior: getPrefersReducedMotion() ? 'auto' : 'smooth' });
};

export const Chevron = () => (
  <svg className="pm-chev" viewBox="0 0 8 12" aria-hidden>
    <path d="M2 1.75 6.25 6 2 10.25" />
  </svg>
);

/* ---------- The bounty ---------- */

export function BountyCard({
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
  const until = live ? c.ends_at : (data.next_draw_at ?? c?.ends_at);
  const time = clock(useCountdown(until, () => window.setTimeout(() => void onRefresh(), 1200)));

  if (!live) {
    return (
      <section className="cu-card cu-main is-waiting cu-in" aria-label="Next bounty">
        <Reward title="First to Beat the Lineup" amount={data.prize ?? 50_000_000} />
        <Jerseys seats={null} />
        <div className="cu-facts">
          <p>
            <span>Team value</span>
            <strong className="is-hidden">Hidden</strong>
          </p>
          <p>
            <span>Next lineup in</span>
            <strong>
              <time>{time}</time>
            </strong>
          </p>
        </div>
        <p className="cu-wait" role="status">
          {note ??
            (data.entrants
              ? 'A new lineup will be selected when the timer expires.'
              : 'No lineups submitted yet. Be the first.')}
        </p>
      </section>
    );
  }

  const left = Math.max(0, data.max_attempts - data.attempts_used);
  const open = data.open_attempt;
  const playable = !c.is_mine && (!data.signed_in || open != null || left > 0);
  // Nothing under the button until there is something to say.
  const status =
    note ??
    (c.is_mine
      ? `${c.attempts.toLocaleString('en-US')} ${c.attempts === 1 ? 'attempt' : 'attempts'} so far`
      : [
          open ? 'Your picks are saved' : null,
          !open && data.attempts_used > 0 ? (left > 0 ? `${left} of ${data.max_attempts} attempts left` : 'No attempts left') : null,
          data.my_best ? `Your best: ${formatCash(data.my_best)}` : null,
        ]
          .filter(Boolean)
          .join('  ·  '));

  return (
    <section className="cu-card cu-main is-live cu-in" aria-label="Live bounty">
      <header>
        <span className="cu-live">
          <i aria-hidden />
          Live Bounty
        </span>
        <span className="cu-clock">
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="9.500" />
            <path d="M12 6.500V12l3.600 2.200" />
          </svg>
          <time aria-label={`Ends in ${time}`}>{time}</time>
        </span>
      </header>
      <Reward title={c.is_mine ? 'You Win if Nobody Beats It' : 'First to Beat the Lineup'} amount={c.is_mine ? c.defense_prize : c.prize} />
      <Jerseys seats={c.jerseys ?? null} />
      <div className="cu-score">
        <p>{c.is_mine ? 'Your team value' : 'Team value to beat'}</p>
        <strong>{formatCash(c.target)}</strong>
      </div>
      {playable ? (
        <button type="button" className={`btp-cta${open ? ' is-resume' : ''}`} onClick={onPlay} disabled={busy} aria-busy={busy}>
          {busy ? <i className="pm-spin" /> : <span>{open ? `Resume Attempt ${open.attempt_no}` : 'Play Now'}</span>}
        </button>
      ) : null}
      {status ? (
        <p className="cu-meta" role="status">
          {status}
        </p>
      ) : null}
    </section>
  );
}

/** What beating the lineup pays, said once and in one place. */
function Reward({ title, amount }: { title: string; amount: number }) {
  return (
    <>
      <h2>{title}</h2>
      <p className="cu-prize">
        <strong className="cu-reward">{short(amount)}</strong>
        <span>Bank Money</span>
      </p>
    </>
  );
}

const UNKNOWN = { primary: '#0c2263', accent: '#1d3f96' };

/** The featured five in Classic's jerseys, PG to C. Without a lineup they are dark shirts with question marks. */
const Jerseys = memo(
  function Jerseys({ seats }: { seats: LineupSeat[] | null }) {
    const row = useMemo(
      () =>
        LINEUP_POSITIONS.map((slot) => {
          const seat = seats?.find((s) => s.slot === slot);
          const { team, player } = seat ? playerOf(seat) : { team: null, player: null };
          const colors = team && player ? getTeamColors(team.id) : null;
          return { slot, name: colors ? player!.name : null, team: team?.name, era: seat?.era, colors };
        }),
      [seats],
    );
    return (
      <ul className="cu-five" aria-label={seats ? 'Featured lineup' : 'Lineup not revealed'}>
        {row.map(({ slot, name, team, era, colors }) => (
          <li key={slot} className={colors ? undefined : 'is-unknown'} aria-label={name ? `${slot}, ${name}, ${team}, ${era}` : slot}>
            <ArenaJersey position={slot} playerName={name ?? '?'} colors={colors ?? UNKNOWN} />
          </li>
        ))}
      </ul>
    );
  },
  // Each poll brings a new but identical list.
  (a, b) => JSON.stringify(a.seats) === JSON.stringify(b.seats),
);

/* ---------- The member's side ---------- */

export function SubmitCard({ submission, onOpen }: { submission: BtpSubmission | null; onOpen: () => void }) {
  return (
    <button type="button" className="cu-card cu-pro cu-in" onClick={onOpen}>
      <span className="cu-plate">
        <b>1B RUN</b>
        <ProWord id="pro-bounty-" />
      </span>
      <span className="cu-pro__text">
        <strong>Submit Your Run</strong>
        <span>Earn $100M if your featured lineup stays unbeaten for 24 hours.</span>
        {submission ? (
          <em>
            Your {formatCash(submission.value)} run is {submission.status === 'featured' ? 'featured' : 'in the draw'}
          </em>
        ) : null}
      </span>
      <Chevron />
    </button>
  );
}

/* ---------- Results ---------- */

export function LastResult({ c }: { c: BtpCompetition }) {
  return (
    <details className="cu-fold cu-in" onToggle={showOpened}>
      <summary>
        <span>
          Last Result
          <em>
            {c.status === 'won' && c.winner ? `${c.winner.name} beat ${c.pro} for ${short(c.prize)}` : `${c.pro} went unbeaten for ${short(c.defense_prize)}`}
          </em>
        </span>
        <Chevron />
      </summary>
      {c.winner ? <CompetitionLineup name={c.winner.name} seats={c.winner.lineup} total={c.winner.total} win /> : null}
      {c.pro_lineup ? <CompetitionLineup name={c.pro} seats={c.pro_lineup} total={c.target} /> : null}
    </details>
  );
}
