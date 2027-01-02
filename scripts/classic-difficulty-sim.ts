/**
 * Isolated Classic difficulty audit. Uses current roster values and draft rules.
 * Does not write player, Bank, or coin records.
 *
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/classic-difficulty-sim.ts 10000
 */
import { playerFitsSlot } from '../lib/tradeup/alternatePositions';
import {
  BILLION_GOAL,
  buildEraRoster,
  listValidSpinPairs,
  resolveAuthoritativePlayerValue,
  type EraOfferPlayer,
  type SpinPair,
} from '../lib/tradeup/billionDollar';
import { runBonusFor } from '../lib/tradeup/bank';
import { LINEUP_POSITIONS } from '../lib/tradeup/startingLineup';
import type { Position } from '../lib/tradeup/types';
import {
  FREE_ERA_REROLLS_PER_RUN,
  FREE_TEAM_REROLLS_PER_RUN,
  MAX_PAID_REROLLS_PER_RUN,
} from '../lib/tradeup/xp/config';

type Strategy = 'random' | 'average' | 'knowledgeable' | 'optimized';
type RerollMode = 'none' | 'free' | 'paid';

const RUNS = Math.max(1, Number(process.argv[2] || 10000));
const STRATEGIES: Strategy[] = ['random', 'average', 'knowledgeable', 'optimized'];
const REROLL_MODES: RerollMode[] = ['none', 'free', 'paid'];

const pairs = listValidSpinPairs();
const rosterCache = new Map<string, EraOfferPlayer[]>();

function rosterFor(pair: SpinPair): EraOfferPlayer[] {
  const key = `${pair.team.id}|${pair.era}`;
  const hit = rosterCache.get(key);
  if (hit) return hit;
  const roster = buildEraRoster(pair.team, pair.era);
  rosterCache.set(key, roster);
  return roster;
}

function pickOne<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

function respin(kind: 'team' | 'era', current: SpinPair): SpinPair {
  const pool = pairs.filter((pair) =>
    kind === 'team' ? pair.era === current.era && pair.team.id !== current.team.id : pair.team.id === current.team.id && pair.era !== current.era,
  );
  return pool.length ? pickOne(pool) : pickOne(pairs);
}

function eligible(pair: SpinPair, used: Set<string>, open: Position[]): EraOfferPlayer[] {
  return rosterFor(pair).filter(
    (player) => !used.has(player.name.trim().toLowerCase()) && open.some((slot) => playerFitsSlot(player, slot)),
  );
}

function choose(strategy: Strategy, pool: EraOfferPlayer[]): EraOfferPlayer {
  const ranked = [...pool].sort((a, b) => resolveAuthoritativePlayerValue(b) - resolveAuthoritativePlayerValue(a));
  if (strategy === 'random') return pickOne(ranked);
  // Casual: stays in the stronger half of the board, not the median scrub.
  if (strategy === 'average') return pickOne(ranked.slice(0, Math.max(1, Math.ceil(ranked.length * 0.5))));
  // Knows stars: takes the best or second-best remaining fit.
  if (strategy === 'knowledgeable') return pickOne(ranked.slice(0, Math.min(2, ranked.length)));
  return ranked[0]!;
}

function bestValue(pool: EraOfferPlayer[]): number {
  return pool.reduce((max, player) => Math.max(max, resolveAuthoritativePlayerValue(player)), 0);
}

function seat(player: EraOfferPlayer, open: Position[]): Position {
  return open.find((slot) => slot === player.primaryPosition && playerFitsSlot(player, slot)) ?? open.find((slot) => playerFitsSlot(player, slot))!;
}

interface Acc {
  wins: number;
  near: number;
  total: number;
  surplus: number;
  rerolls: number;
  players: Map<string, { n: number; wins: number; value: number }>;
  teams: Map<string, { n: number; wins: number }>;
  eras: Map<string, { n: number; wins: number }>;
}

function empty(): Acc {
  return { wins: 0, near: 0, total: 0, surplus: 0, rerolls: 0, players: new Map(), teams: new Map(), eras: new Map() };
}

function bump(map: Map<string, { n: number; wins: number; value?: number }>, key: string, win: boolean, value = 0) {
  const row = map.get(key) ?? { n: 0, wins: 0, value: 0 };
  row.n += 1;
  if (win) row.wins += 1;
  row.value = (row.value ?? 0) + value;
  map.set(key, row);
}

function simulate(strategy: Strategy, rerolls: RerollMode, acc: Acc) {
  const used = new Set<string>();
  const open = [...LINEUP_POSITIONS];
  const picked: EraOfferPlayer[] = [];
  let freeTeam = rerolls === 'none' ? 0 : FREE_TEAM_REROLLS_PER_RUN;
  let freeEra = rerolls === 'none' ? 0 : FREE_ERA_REROLLS_PER_RUN;
  let paid = rerolls === 'paid' ? MAX_PAID_REROLLS_PER_RUN : 0;
  let spent = 0;
  let doubleDraft = process.argv[3] === 'double';

  for (let i = 0; i < 5 && open.length; i += 1) {
    let pair = pickOne(pairs);
    let pool = eligible(pair, used, open);
    const wantReroll = strategy === 'knowledgeable' || strategy === 'optimized' || (strategy === 'average' && rerolls !== 'none');
    const floor = strategy === 'optimized' ? 175_000_000 : strategy === 'knowledgeable' ? 150_000_000 : 110_000_000;
    while (wantReroll && (pool.length === 0 || bestValue(pool) < floor)) {
      if (freeTeam > 0) {
        freeTeam -= 1;
        pair = respin('team', pair);
      } else if (freeEra > 0) {
        freeEra -= 1;
        pair = respin('era', pair);
      } else if (paid > 0) {
        paid -= 1;
        pair = respin(Math.random() < 0.5 ? 'team' : 'era', pair);
      } else break;
      spent += 1;
      pool = eligible(pair, used, open);
    }
    if (!pool.length) {
      pair = pickOne(pairs);
      pool = eligible(pair, used, open);
    }
    if (!pool.length) break;
    const take = (choicePool: EraOfferPlayer[]) => {
      const player = choose(strategy, choicePool);
      const slot = seat(player, open);
      open.splice(open.indexOf(slot), 1);
      used.add(player.name.trim().toLowerCase());
      picked.push(player);
    };
    take(pool);
    if (doubleDraft && open.length) {
      const second = eligible(pair, used, open);
      if (second.length) {
        take(second);
        doubleDraft = false;
        i += 1;
      }
    }
  }

  const total = picked.reduce((sum, player) => sum + resolveAuthoritativePlayerValue(player), 0);
  const win = total >= BILLION_GOAL;
  acc.total += total;
  acc.rerolls += spent;
  if (win) {
    acc.wins += 1;
    acc.surplus += runBonusFor(total);
  } else if (total >= 900_000_000) acc.near += 1;

  for (const player of picked) {
    bump(acc.players, `${player.name} · ${player.teamId} · ${player.sourceEra ?? ''}`, win, resolveAuthoritativePlayerValue(player));
    bump(acc.teams, player.teamId, win);
    bump(acc.eras, String(player.sourceEra ?? ''), win);
  }
}

function topWinShare(map: Map<string, { n: number; wins: number }>, minN: number, limit: number) {
  return [...map.entries()]
    .filter(([, row]) => row.n >= minN)
    .map(([key, row]) => ({ key, n: row.n, winPct: Number(((100 * row.wins) / row.n).toFixed(2)) }))
    .sort((a, b) => b.winPct - a.winPct || b.n - a.n)
    .slice(0, limit);
}

const report: Record<string, unknown> = { runsPerCell: RUNS, goal: BILLION_GOAL };

for (const strategy of STRATEGIES) {
  for (const rerolls of REROLL_MODES) {
    const acc = empty();
    for (let i = 0; i < RUNS; i += 1) simulate(strategy, rerolls, acc);
    const key = `${strategy}/${rerolls}`;
    report[key] = {
      winPct: Number(((100 * acc.wins) / RUNS).toFixed(2)),
      avgLineup: Math.round(acc.total / RUNS),
      nearMissPct: Number(((100 * acc.near) / RUNS).toFixed(2)),
      avgSurplusBank: Math.round(acc.surplus / RUNS),
      avgRerolls: Number((acc.rerolls / RUNS).toFixed(2)),
    };
    if (strategy === 'optimized' && rerolls === 'free') {
      report.optimizedFreeLeaders = {
        players: topWinShare(acc.players, 40, 12),
        teams: topWinShare(acc.teams, 200, 8),
        eras: topWinShare(acc.eras, 200, 7),
      };
    }
  }
}

console.log(JSON.stringify(report, null, 2));
