'use client';

import {
  BILLION_GOAL,
  eraShortLabel,
  formatDollarsExact,
  getDollarValue,
  type DecadeEra,
  type ValuedPlayer,
} from '@/lib/tradeup/billionDollar';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { TEAMS } from '@/lib/tradeup/teams';
import type { Position } from '@/lib/tradeup/types';

type SeatedPlayer = ValuedPlayer & { seatedSlot?: Position; era?: DecadeEra };

function teamLabel(teamId: string): string {
  return TEAMS.find((t) => t.id === teamId)?.name ?? teamId;
}

function eraFromPlayer(player: SeatedPlayer): string {
  if (player.era) return eraShortLabel(player.era);
  const match = /^hist_(\d{4}s)_/.exec(player.id);
  return match?.[1] ? eraShortLabel(match[1] as DecadeEra) : '';
}

function millions(value: number): string {
  return `$${Math.round(value / 1_000_000).toLocaleString('en-US')}M`;
}

/**
 * Fixed-layout share card for html-to-image capture.
 * Keep off-screen when capturing; uses existing brand colors only.
 */
export function ClassicLineupShareCard({
  roster,
  teamValue,
}: {
  roster: SeatedPlayer[];
  teamValue: number;
}) {
  const isBillion = teamValue >= BILLION_GOAL;
  const rows = LINEUP_POSITIONS.flatMap((pos) => {
    const player = roster.find((p) => p.seatedSlot === pos);
    if (!player) return [];
    return [
      {
        pos,
        name: player.name.trim(),
        team: teamLabel(player.teamId),
        era: eraFromPlayer(player),
        value: getDollarValue(player),
      },
    ];
  });

  return (
    <div className="cr-share-card" data-share-card>
      <p className="cr-share-card__brand">1B RUN</p>
      <p className="cr-share-card__total">{formatDollarsExact(teamValue)}</p>
      {isBillion ? <p className="cr-share-card__badge">$1 BILLION LINEUP</p> : null}
      <ol className="cr-share-card__rows">
        {rows.map((row) => (
          <li key={row.pos} className="cr-share-card__row">
            <span className="cr-share-card__pos">{row.pos}</span>
            <span className="cr-share-card__meta">
              <strong>{row.name}</strong>
              <em>
                {row.team}
                {row.era ? ` · ${row.era}` : ''}
              </em>
            </span>
            <span className="cr-share-card__val">{millions(row.value)}</span>
          </li>
        ))}
      </ol>
      <p className="cr-share-card__cta">Think you can beat my lineup?</p>
      <p className="cr-share-card__url">1BRUN.COM</p>
    </div>
  );
}
