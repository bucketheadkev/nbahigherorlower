import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isAnonymousUser } from '@/lib/account/userKind';
import { getHistPlayerById } from '@/lib/tradeup/decadeRosters';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import type { Position } from '@/lib/tradeup/types';
import type { LineupSeat, SubmittableRun } from '@/lib/pro/api';

const HIST = /^hist_(\d{4}s)_([A-Za-z]+)_/;

/** Team and era for a Classic seat. Leaderboard rows store the player id and slot only. */
export function boardOf(playerId: string, team?: string | null, era?: string | null): { team: string; era: string } {
  const hist = getHistPlayerById(playerId);
  const parsed = HIST.exec(playerId);
  return {
    team: (team || hist?.teamId || parsed?.[2] || '').toLowerCase(),
    era: era || (hist as { era?: string } | undefined)?.era || parsed?.[1] || '',
  };
}

function seatsFromLineup(lineup: unknown): LineupSeat[] {
  if (!Array.isArray(lineup)) return [];
  const seats: LineupSeat[] = [];
  for (const raw of lineup) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as { slot?: unknown; player_id?: unknown; team?: unknown; era?: unknown; value?: unknown };
    const slot = String(row.slot ?? '').toUpperCase();
    const playerId = typeof row.player_id === 'string' ? row.player_id : '';
    if (!LINEUP_POSITIONS.includes(slot as Position) || !playerId) continue;
    const board = boardOf(playerId, typeof row.team === 'string' ? row.team : '', typeof row.era === 'string' ? row.era : '');
    if (!board.team || !board.era) continue;
    const value = Number(row.value);
    seats.push({
      slot: slot as Position,
      player_id: playerId,
      team: board.team,
      era: board.era,
      ...(Number.isFinite(value) && value > 0 ? { value } : {}),
    });
  }
  return seats;
}

export function lineupComplete(seats: LineupSeat[] | null | undefined): boolean {
  if (!seats || seats.length < 5) return false;
  const slots = new Set(seats.map((seat) => seat.slot));
  return LINEUP_POSITIONS.every((slot) => slots.has(slot));
}

/**
 * Bounty lists runs from the Classic session log, which often stops before all five picks.
 * The verified leaderboard lineup still has the five players My Runs shows.
 */
export async function fillRunLineups(runs: SubmittableRun[]): Promise<SubmittableRun[]> {
  if (runs.length === 0 || runs.every((run) => lineupComplete(run.lineup))) {
    return runs.map((run) => ({ ...run, lineup: seatsFromLineup(run.lineup) }));
  }
  try {
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    if (!user || isAnonymousUser(user)) return runs;
    const sessionIds = runs.map((run) => run.session_id).filter(Boolean);
    const { data, error } = await supabase
      .from('user_leaderboard_runs')
      .select('client_run_id, lineup')
      .eq('user_id', user.id)
      .in('client_run_id', sessionIds);
    if (error || !data) return runs;
    const bySession = new Map<string, LineupSeat[]>();
    for (const row of data) {
      const id = typeof row.client_run_id === 'string' ? row.client_run_id.trim() : '';
      if (!id || bySession.has(id)) continue;
      const seats = seatsFromLineup(row.lineup);
      if (lineupComplete(seats)) bySession.set(id, seats);
    }
    return runs.map((run) => {
      const current = seatsFromLineup(run.lineup);
      if (lineupComplete(current)) return { ...run, lineup: current };
      const filled = bySession.get(run.session_id);
      return filled ? { ...run, lineup: filled } : { ...run, lineup: current };
    });
  } catch {
    return runs;
  }
}
