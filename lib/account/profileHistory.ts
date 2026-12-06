/**
 * Account profile stats + recent Classic lineups for the Home profile screen.
 */

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isAnonymousUser } from '@/lib/account/userKind';
import { BILLION_GOAL, getDollarValueForSlot } from '@/lib/tradeup/billionDollar';
import {
  getBillionRuns,
  type BillionRun,
  type BillionRunPlayer,
} from '@/lib/tradeup/billionRuns';
import { getHistPlayerById } from '@/lib/tradeup/decadeRosters';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import { getBestRosterValue } from '@/lib/tradeup/storage';
import { TEAMS } from '@/lib/tradeup/teams';
import type { Position } from '@/lib/tradeup/types';
import { fetchMyWinsRank } from '@/lib/account/winsLeaderboardCloud';

const RECENT_LIMIT = 10;

export interface AccountProfileStats {
  gamesPlayed: number;
  /** Classic $1B finishes (wins). */
  wins: number;
  /** wins / gamesPlayed · 0–100. */
  winPct: number;
  bestTeamValue: number;
  /** Last 10 runs by date, then sorted least → most value for the list. */
  recentRuns: BillionRun[];
}

export function isSuccessfulRun(run: BillionRun): boolean {
  return run.teamValue >= BILLION_GOAL;
}

type LeaderboardLineupSeat = { player_id?: string; slot?: string };

function teamName(teamId: string): string {
  return TEAMS.find((t) => t.id === teamId)?.fullName ?? teamId;
}

function playerFromSeat(playerId: string, slot: Position): BillionRunPlayer {
  const hist = getHistPlayerById(playerId);
  const m = /^hist_(\d{4}s)_([A-Za-z]+)_/.exec(playerId);
  const teamId = hist?.teamId ?? m?.[2] ?? '';
  const era = (hist as { era?: string } | undefined)?.era ?? m?.[1] ?? '—';
  const name =
    hist?.name ??
    playerId
      .replace(/^hist_\d{4}s_[A-Za-z]+_/, '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  const dollarValue = hist ? getDollarValueForSlot(hist, slot) : 0;
  return {
    name,
    position: slot,
    teamId,
    teamName: teamName(teamId),
    era,
    dollarValue,
  };
}

function seatsToPlayers(lineup: unknown): BillionRunPlayer[] {
  const seats = Array.isArray(lineup) ? (lineup as LeaderboardLineupSeat[]) : [];
  const bySlot = new Map<string, string>();
  for (const seat of seats) {
    const slot = String(seat.slot ?? '').toUpperCase();
    const id = typeof seat.player_id === 'string' ? seat.player_id : '';
    if (LINEUP_POSITIONS.includes(slot as Position) && id) bySlot.set(slot, id);
  }
  return LINEUP_POSITIONS.map((slot) => {
    const id = bySlot.get(slot);
    if (!id) {
      return {
        name: '—',
        position: slot,
        teamId: '',
        teamName: '—',
        era: '—',
        dollarValue: 0,
      };
    }
    return playerFromSeat(id, slot);
  });
}

function normalizeRecent(runs: BillionRun[]): BillionRun[] {
  const byId = new Map<string, BillionRun>();
  for (const run of runs) {
    if (!run?.id || !Number.isFinite(run.teamValue)) continue;
    const prev = byId.get(run.id);
    if (!prev || run.completedAt >= prev.completedAt) byId.set(run.id, run);
  }
  const newest = [...byId.values()]
    .sort((a, b) => b.completedAt - a.completedAt)
    .slice(0, RECENT_LIMIT);
  return newest.sort((a, b) => {
    if (a.teamValue !== b.teamValue) return a.teamValue - b.teamValue;
    return a.completedAt - b.completedAt;
  });
}

async function fetchLeaderboardRuns(): Promise<{
  gamesPlayed: number;
  runs: BillionRun[];
  best: number;
}> {
  try {
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    if (!user || isAnonymousUser(user)) {
      return { gamesPlayed: 0, runs: [], best: 0 };
    }

    const { count, error: countError } = await supabase
      .from('user_leaderboard_runs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id);
    if (countError) {
      console.warn('[profile] games count', countError.message);
    }

    const { data, error } = await supabase
      .from('user_leaderboard_runs')
      .select('id, verified_value, lineup, achieved_at, client_run_id')
      .eq('user_id', user.id)
      .order('achieved_at', { ascending: false })
      .limit(40);
    if (error) {
      console.warn('[profile] recent runs', error.message);
      return {
        gamesPlayed: Math.max(0, count ?? 0),
        runs: [],
        best: 0,
      };
    }

    let best = 0;
    const runs: BillionRun[] = [];
    for (const row of data ?? []) {
      const value = Math.max(0, Math.round(Number(row.verified_value) || 0));
      best = Math.max(best, value);
      const achieved = Date.parse(String(row.achieved_at ?? ''));
      const id =
        (typeof row.client_run_id === 'string' && row.client_run_id.trim()) ||
        String(row.id ?? `lb-${achieved}`);
      runs.push({
        id,
        completedAt: Number.isFinite(achieved) ? achieved : Date.now(),
        teamValue: value,
        players: seatsToPlayers(row.lineup),
      });
    }

    return {
      gamesPlayed: Math.max(0, count ?? runs.length),
      runs,
      best,
    };
  } catch (err) {
    console.warn('[profile] history failed', err);
    return { gamesPlayed: 0, runs: [], best: 0 };
  }
}

/** Load games played, wins / win%, PB, and recent expandable lineups. */
export async function loadAccountProfileStats(): Promise<AccountProfileStats> {
  const localRuns = getBillionRuns();
  const localBest = getBestRosterValue();
  const [cloud, winsRank] = await Promise.all([
    fetchLeaderboardRuns(),
    fetchMyWinsRank('allTime'),
  ]);

  const merged = [...cloud.runs];
  for (const run of localRuns) {
    if (!merged.some((r) => r.id === run.id)) merged.push(run);
  }

  const gamesPlayed = Math.max(cloud.gamesPlayed, localRuns.length, merged.length);
  const localWins = merged.filter(isSuccessfulRun).length;
  const cloudWins =
    winsRank.ok && winsRank.standing ? Math.max(0, winsRank.standing.wins) : 0;
  const wins = Math.max(cloudWins, localWins);
  const winPct = gamesPlayed > 0 ? Math.round((wins / gamesPlayed) * 1000) / 10 : 0;
  const bestTeamValue = Math.max(localBest, cloud.best, ...merged.map((r) => r.teamValue), 0);

  return {
    gamesPlayed,
    wins,
    winPct: Math.min(100, winPct),
    bestTeamValue,
    recentRuns: normalizeRecent(merged),
  };
}
