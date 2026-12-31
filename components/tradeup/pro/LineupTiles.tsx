'use client';

import { useMemo, type CSSProperties } from 'react';
import type { LineupSeat } from '@/lib/pro/api';
import { boardOf } from '@/lib/pro/runLineups';
import { buildEraRoster, type DecadeEra } from '@/lib/tradeup/billionDollar';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { teamRowStyle } from '@/lib/tradeup/teamColors';
import { getTeam } from '@/lib/tradeup/teams';

/** The player behind a server lineup seat, from the game's own rosters. */
export const playerOf = (seat: LineupSeat) => {
  const board = boardOf(seat.player_id, seat.team, seat.era);
  const team = getTeam(board.team.toUpperCase());
  return {
    team,
    player: team ? buildEraRoster(team, board.era as DecadeEra).find((p) => p.id === seat.player_id) : undefined,
  };
};

const millions = (n: number) => `$${Math.round(n / 1_000_000)}M`;
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
const surname = (name: string) => {
  const parts = name.trim().split(/\s+/);
  while (parts.length > 1 && SUFFIX.test(parts[parts.length - 1]!)) parts.pop();
  return parts[parts.length - 1] ?? name;
};

/** Five seats side by side, PG to C, each on its team's colour. */
export function LineupTiles({ seats }: { seats: LineupSeat[] }) {
  const row = useMemo(
    () => LINEUP_POSITIONS.flatMap((slot) => {
      const seat = seats.find((s) => String(s.slot).toUpperCase() === slot);
      return seat ? [{ seat: { ...seat, slot }, ...playerOf(seat) }] : [];
    }),
    [seats],
  );
  return (
    <ul className="lt" aria-label="Lineup">
      {row.map(({ seat, team, player }) => {
        const name = surname(player?.name ?? 'Player');
        return (
          <li
            key={seat.slot}
            style={{ ...teamRowStyle(team?.id), '--len': Math.max(6, name.length) } as CSSProperties}
            aria-label={`${seat.slot}, ${player?.name ?? 'Player'}, ${team?.name ?? seat.team}, ${seat.era}`}
          >
            <b>{seat.slot}</b>
            <strong>{name}</strong>
            {seat.value != null ? <em>{millions(seat.value)}</em> : <em>{seat.era}</em>}
          </li>
        );
      })}
    </ul>
  );
}
