/**
 * Local Quick Match AI — personalities, timing, and draft decisions.
 * Never sees hidden dollar values unless using a Reveal-All style perk (not granted by default).
 * Independent of user spend / history.
 */

import {
  buildEraRoster,
  getDollarValueForSlot,
  listValidSpinPairs,
  type EraOfferPlayer,
  type SpinPair,
} from '@/lib/tradeup/billionDollar';
import { playerFitsSlot } from '@/lib/tradeup/alternatePositions';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';

export type H2HQuickPersonality =
  | 'aggressive'
  | 'conservative'
  | 'positional'
  | 'reroll_heavy'
  | 'balanced';

export type H2HQuickTimingKind =
  | 'spin'
  | 'pick'
  | 'hard_pick'
  | 'reroll'
  | 'place';

export interface H2HQuickOpponent {
  name: string;
  level: number;
  personality: H2HQuickPersonality;
  skill: number; // 0.35–0.92 — pick quality + mistake rate
}

const AI_NAMES = [
  'Court Vision',
  'Glass Cleaner',
  'Iso King',
  'Paint Protector',
  'Corner Specialist',
  'Fast Break',
  'Board Hawk',
  'Pick Architect',
  'Clutch Shooter',
  'Floor General',
  'Rim Runner',
  'Midrange Mage',
  'Lob Threat',
  'Lockdown D',
  'Sixth Man',
  'Triple Double',
  'Hustle Award',
  'Box Score',
  'And-One',
  'Posterizer',
] as const;

const PERSONALITIES: H2HQuickPersonality[] = [
  'aggressive',
  'conservative',
  'positional',
  'reroll_heavy',
  'balanced',
];

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pickOne<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

function normName(name: string): string {
  return name.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
}

/** Decision delay in ms — ranges from product spec, with mild jitter. */
export function h2hQuickAiDelay(kind: H2HQuickTimingKind): number {
  const ranges: Record<H2HQuickTimingKind, [number, number]> = {
    spin: [500, 2000],
    pick: [2000, 6000],
    hard_pick: [5000, 9000],
    reroll: [1000, 3000],
    place: [500, 1500],
  };
  const [a, b] = ranges[kind];
  // Soften extremes so we rarely stack max waits.
  const t = rand(a, b);
  return Math.round(t * (0.85 + Math.random() * 0.25));
}

export function createH2HQuickOpponent(): H2HQuickOpponent {
  const personality = pickOne(PERSONALITIES);
  // Skill varies; personality nudges but does not lock difficulty.
  let skill = rand(0.42, 0.88);
  if (personality === 'aggressive') skill = Math.min(0.92, skill + 0.04);
  if (personality === 'conservative') skill = Math.max(0.38, skill - 0.02);
  if (personality === 'reroll_heavy') skill = Math.min(0.9, skill + 0.02);
  const level = Math.max(1, Math.min(40, Math.round(skill * 28 + rand(1, 8))));
  return {
    name: pickOne(AI_NAMES),
    level,
    personality,
    skill,
  };
}

function scorePlayer(
  player: EraOfferPlayer,
  slot: H2HPosition,
  personality: H2HQuickPersonality,
  open: H2HPosition[],
): number {
  // Public-facing heuristic only — dollarValue is the authored roster strength signal
  // (same data the UI ranks by when values are revealed). AI does not get secret match data.
  const base = getDollarValueForSlot(player, slot);
  let s = base;
  if (personality === 'aggressive') {
    s *= player.dollarValue >= 80_000_000 ? 1.18 : 0.92;
  } else if (personality === 'conservative') {
    // Prefer solid mid-tier certainty over boom/bust stars.
    const mid = Math.abs(player.dollarValue - 55_000_000);
    s *= mid < 25_000_000 ? 1.12 : 0.9;
  } else if (personality === 'positional') {
    if (player.primaryPosition === slot) s *= 1.2;
    // Leave natural slots open when possible.
    if (open.length > 1 && player.primaryPosition !== slot) s *= 0.88;
  }
  return s;
}

export function h2hQuickAiChooseSpin(
  open: H2HPosition[],
  ownedNames: Set<string>,
  personality: H2HQuickPersonality,
): SpinPair {
  const pairs = listValidSpinPairs();
  const tries = personality === 'reroll_heavy' ? 8 : personality === 'aggressive' ? 6 : 4;
  let best: SpinPair | null = null;
  let bestScore = -1;
  for (let i = 0; i < tries; i += 1) {
    const pair = pickOne(pairs);
    const pool = buildEraRoster(pair.team, pair.era)
      .filter((p) => !ownedNames.has(normName(p.name)))
      .filter((p) => open.some((pos) => playerFitsSlot(p, pos)));
    if (!pool.length) continue;
    const top = [...pool].sort((a, b) => b.dollarValue - a.dollarValue)[0]!;
    let score = top.dollarValue;
    if (personality === 'aggressive') score *= top.dollarValue >= 90_000_000 ? 1.25 : 1;
    if (personality === 'positional') {
      const natural = pool.some((p) => open.includes(p.primaryPosition as H2HPosition));
      if (natural) score *= 1.1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = pair;
    }
  }
  return best ?? pickOne(pairs);
}

export function h2hQuickAiShouldReroll(
  pair: SpinPair,
  open: H2HPosition[],
  ownedNames: Set<string>,
  personality: H2HQuickPersonality,
  freeRerollsLeft: number,
  paidRerollsUsed: number,
): boolean {
  if (freeRerollsLeft <= 0 && paidRerollsUsed >= 2) return false;
  const pool = buildEraRoster(pair.team, pair.era)
    .filter((p) => !ownedNames.has(normName(p.name)))
    .filter((p) => open.some((pos) => playerFitsSlot(p, pos)))
    .sort((a, b) => b.dollarValue - a.dollarValue);
  if (!pool.length) return freeRerollsLeft > 0 || paidRerollsUsed < 1;

  const top = pool[0]!.dollarValue;
  const weak = top < 45_000_000;
  const meh = top < 65_000_000;

  let chance = 0;
  if (personality === 'reroll_heavy') chance = weak ? 0.85 : meh ? 0.45 : 0.12;
  else if (personality === 'aggressive') chance = weak ? 0.7 : meh ? 0.25 : 0.05;
  else if (personality === 'conservative') chance = weak ? 0.55 : meh ? 0.15 : 0.02;
  else if (personality === 'positional') {
    const natural = pool.some((p) => p.primaryPosition === open[0]);
    chance = !natural && meh ? 0.4 : weak ? 0.5 : 0.08;
  } else chance = weak ? 0.6 : meh ? 0.2 : 0.05;

  // Prefer free rerolls; paid only when board is genuinely weak.
  if (freeRerollsLeft <= 0) chance *= weak ? 0.55 : 0.15;
  return Math.random() < chance;
}

export function h2hQuickAiChoosePlayer(
  pair: SpinPair,
  open: H2HPosition[],
  ownedNames: Set<string>,
  opponent: H2HQuickOpponent,
): { player: EraOfferPlayer; slot: H2HPosition; hard: boolean } | null {
  const pool = buildEraRoster(pair.team, pair.era)
    .filter((p) => !ownedNames.has(normName(p.name)))
    .filter((p) => open.some((pos) => playerFitsSlot(p, pos)));
  if (!pool.length) return null;

  const ranked = pool
    .map((player) => {
      const slot =
        open.find((pos) => pos === player.primaryPosition && playerFitsSlot(player, pos)) ??
        open.find((pos) => playerFitsSlot(player, pos))!;
      return {
        player,
        slot,
        score: scorePlayer(player, slot, opponent.personality, open),
      };
    })
    .sort((a, b) => b.score - a.score);

  const hard = ranked.length >= 3 && ranked[0]!.score - ranked[2]!.score < ranked[0]!.score * 0.08;

  // Mistake: occasionally take 2nd–4th instead of top (more at lower skill).
  const mistakeRate = Math.max(0.04, 0.42 - opponent.skill * 0.4);
  let idx = 0;
  if (Math.random() < mistakeRate && ranked.length > 1) {
    const depth = Math.min(ranked.length - 1, Math.floor(rand(1, 3.5)));
    idx = depth;
  } else {
    // Soft top-weighted sample by skill.
    const weights = ranked.map((_, i) => Math.pow(opponent.skill, i) * (1 / (1 + i * 0.55)));
    const sum = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * sum;
    for (let i = 0; i < weights.length; i += 1) {
      r -= weights[i]!;
      if (r <= 0) {
        idx = i;
        break;
      }
    }
  }

  const choice = ranked[Math.min(idx, ranked.length - 1)]!;
  return { player: choice.player, slot: choice.slot, hard };
}

/** Headless sim helper — comparable AIs draft full lineups; returns totals. */
export function simulateQuickMatchAiVsAi(): {
  a: number;
  b: number;
  personalityA: H2HQuickPersonality;
  personalityB: H2HQuickPersonality;
} {
  const oa = createH2HQuickOpponent();
  const ob = createH2HQuickOpponent();
  const draft = (op: H2HQuickOpponent) => {
    const picks: number[] = [];
    const owned = new Set<string>();
    const open: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
    let free = 3;
    let paid = 0;
    while (open.length) {
      let pair = h2hQuickAiChooseSpin(open, owned, op.personality);
      let guards = 0;
      while (
        guards < 4 &&
        h2hQuickAiShouldReroll(pair, open, owned, op.personality, free, paid)
      ) {
        if (free > 0) free -= 1;
        else paid += 1;
        pair = h2hQuickAiChooseSpin(open, owned, op.personality);
        guards += 1;
      }
      const choice = h2hQuickAiChoosePlayer(pair, open, owned, op);
      if (!choice) {
        // Force a random legal seat if spin empty (rare).
        const pairs = listValidSpinPairs();
        pair = pickOne(pairs);
        continue;
      }
      const value = getDollarValueForSlot(choice.player, choice.slot);
      picks.push(value);
      owned.add(normName(choice.player.name));
      const i = open.indexOf(choice.slot);
      if (i >= 0) open.splice(i, 1);
    }
    return picks.reduce((s, v) => s + v, 0);
  };
  return {
    a: draft(oa),
    b: draft(ob),
    personalityA: oa.personality,
    personalityB: ob.personality,
  };
}
