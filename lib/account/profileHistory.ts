/**
 * Account profile stats + recent Classic lineups for the Home profile screen.
 *
 * Permanent accounts: cloud rows for that user_id only (never local guest cache).
 * Guests: on-device Classic history only.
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
/** My Runs hub — full account history window (newest first). */
const HISTORY_LIMIT = 100;

export interface AccountRunHistory {
  gamesPlayed: number;
  wins: number;
  bestTeamValue: number;
  runs: BillionRun[];
}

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

function emptyStats(): AccountProfileStats {
  return {
    gamesPlayed: 0,
    wins: 0,
    winPct: 0,
    bestTeamValue: 0,
    recentRuns: [],
  };
}

async function fetchLeaderboardRuns(userId: string): Promise<{
  gamesPlayed: number;
  runs: BillionRun[];
  best: number;
}> {
  try {
    const supabase = getSupabaseBrowserClient();

    const { count, error: countError } = await supabase
      .from('user_leaderboard_runs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);
    if (countError) {
      console.warn('[profile] games count', countError.message);
    }

    const { data, error } = await supabase
      .from('user_leaderboard_runs')
      .select('id, verified_value, lineup, achieved_at, client_run_id')
      .eq('user_id', userId)
      .order('achieved_at', { ascending: false })
      .limit(HISTORY_LIMIT);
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

function statsFromRuns(
  runs: BillionRun[],
  gamesPlayed: number,
  wins: number,
  bestTeamValue: number,
): AccountProfileStats {
  const played = Math.max(0, gamesPlayed);
  const winCount = Math.max(0, wins);
  const winPct = played > 0 ? Math.round((winCount / played) * 1000) / 10 : 0;
  return {
    gamesPlayed: played,
    wins: winCount,
    winPct: Math.min(100, winPct),
    bestTeamValue: Math.max(0, bestTeamValue),
    recentRuns: normalizeRecent(runs),
  };
}

/** All Classic runs for the My Runs hub (cloud for permanent, local for guest). */
export async function loadAccountRunHistory(): Promise<AccountRunHistory> {
  try {
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    const permanent = Boolean(user && !isAnonymousUser(user));

    if (permanent && user) {
      const [cloud, winsRank] = await Promise.all([
        fetchLeaderboardRuns(user.id),
        fetchMyWinsRank('allTime'),
      ]);
      const cloudWins =
        winsRank.ok && winsRank.standing
          ? Math.max(0, winsRank.standing.wins)
          : cloud.runs.filter(isSuccessfulRun).length;
      const runs = [...cloud.runs].sort((a, b) => {
        if (b.completedAt !== a.completedAt) return b.completedAt - a.completedAt;
        return b.teamValue - a.teamValue;
      });
      return {
        gamesPlayed: cloud.gamesPlayed,
        wins: cloudWins,
        bestTeamValue: cloud.best,
        runs,
      };
    }

    const localRuns = [...getBillionRuns()].sort((a, b) => {
      if (b.completedAt !== a.completedAt) return b.completedAt - a.completedAt;
      return b.teamValue - a.teamValue;
    });
    return {
      gamesPlayed: localRuns.length,
      wins: localRuns.filter(isSuccessfulRun).length,
      bestTeamValue: Math.max(getBestRosterValue(), ...localRuns.map((r) => r.teamValue), 0),
      runs: localRuns,
    };
  } catch (err) {
    console.warn('[profile] run history failed', err);
    return { gamesPlayed: 0, wins: 0, bestTeamValue: 0, runs: [] };
  }
}

const BILLION_HISTORY_LIMIT = 500;

/** Only runs that reached $1B+ — the My Runs hub (cloud for permanent, local for guest). Newest first. */
export async function loadBillionRunHistory(): Promise<BillionRun[]> {
  const newestFirst = (a: BillionRun, b: BillionRun) =>
    b.completedAt !== a.completedAt ? b.completedAt - a.completedAt : b.teamValue - a.teamValue;
  try {
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    if (user && !isAnonymousUser(user)) {
      const { data, error } = await supabase
        .from('user_leaderboard_runs')
        .select('id, verified_value, lineup, achieved_at, client_run_id')
        .eq('user_id', user.id)
        .gte('verified_value', BILLION_GOAL)
        .order('achieved_at', { ascending: false })
        .limit(BILLION_HISTORY_LIMIT);
      if (error) {
        console.warn('[profile] billion runs', error.message);
        return [];
      }
      const runs: BillionRun[] = [];
      for (const row of data ?? []) {
        const value = Math.max(0, Math.round(Number(row.verified_value) || 0));
        const achieved = Date.parse(String(row.achieved_at ?? ''));
        runs.push({
          id:
            (typeof row.client_run_id === 'string' && row.client_run_id.trim()) ||
            String(row.id ?? `lb-${achieved}`),
          completedAt: Number.isFinite(achieved) ? achieved : Date.now(),
          teamValue: value,
          players: seatsToPlayers(row.lineup),
        });
      }
      return runs.filter(isSuccessfulRun).sort(newestFirst);
    }
    return getBillionRuns().filter(isSuccessfulRun).sort(newestFirst);
  } catch (err) {
    console.warn('[profile] billion runs failed', err);
    return [];
  }
}

/** Load games played, wins / win%, PB, and recent expandable lineups. */
export async function loadAccountProfileStats(): Promise<AccountProfileStats> {
  try {
    const supabase = getSupabaseBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const user = sessionData.session?.user ?? null;
    const permanent = Boolean(user && !isAnonymousUser(user));

    if (permanent && user) {
      // Cloud for this user_id only — never blend guest/device cache into the card.
      const [cloud, winsRank] = await Promise.all([
        fetchLeaderboardRuns(user.id),
        fetchMyWinsRank('allTime'),
      ]);
      const cloudWins =
        winsRank.ok && winsRank.standing
          ? Math.max(0, winsRank.standing.wins)
          : cloud.runs.filter(isSuccessfulRun).length;
      return statsFromRuns(cloud.runs, cloud.gamesPlayed, cloudWins, cloud.best);
    }

    // Guest / anonymous: on-device Classic history only.
    const localRuns = getBillionRuns();
    const localBest = Math.max(getBestRosterValue(), ...localRuns.map((r) => r.teamValue), 0);
    const localWins = localRuns.filter(isSuccessfulRun).length;
    return statsFromRuns(localRuns, localRuns.length, localWins, localBest);
  } catch (err) {
    console.warn('[profile] load failed', err);
    return emptyStats();
  }
}
