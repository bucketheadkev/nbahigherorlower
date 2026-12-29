'use client';

import type { CSSProperties } from 'react';
import type { LineupSeat } from '@/lib/pro/api';
import { formatCash } from '@/lib/tradeup/bank';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { teamRowStyle } from '@/lib/tradeup/teamColors';
import { playerOf } from './LineupTiles';

/** A finished competition's lineup, revealed once nobody can use it. */
export function CompetitionLineup({ name, seats, total, win = false }: { name: string; seats: LineupSeat[]; total: number; win?: boolean }) {
  return (
    <section className="btp-lineup">
      <header>
        <h2>
          {name}
          <em>{win ? 'Winning lineup' : 'Featured lineup'}</em>
        </h2>
        <strong className={win ? 'is-win' : ''}>{formatCash(total)}</strong>
      </header>
      <ul>
        {LINEUP_POSITIONS.map((slot) => {
          const seat = seats.find((s) => s.slot === slot);
          return seat ? <SeatRow key={slot} seat={seat} /> : null;
        })}
      </ul>
    </section>
  );
}

export function SeatRow({ seat, valueRef }: { seat: LineupSeat; valueRef?: string }) {
  const { team, player } = playerOf(seat);
  return (
    <li className="btp-row" style={teamRowStyle(team?.id) as CSSProperties}>
      <span className="btp-row__pos">{seat.slot}</span>
      <span className="btp-row__who">
        <strong>{player?.name ?? 'Player'}</strong>
        <em>
          {team?.name ?? seat.team} · {seat.era}
        </em>
      </span>
      <span className={`btp-row__val${valueRef ? ` ${valueRef}` : ''}`}>{seat.value != null ? formatCash(seat.value) : ''}</span>
    </li>
  );
}
