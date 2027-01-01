import type { FranConfig, Result, Series, Sim } from './store';

export interface Tie {
  c: Series['c'];
  /** Better seed first; null while the series that decides it is unplayed. */
  hi: string | null;
  lo: string | null;
  /** Present once the series has been watched. */
  s?: Series;
}

const better = (sim: Sim, a: string, b: string) => {
  const x = sim.teams[a]!;
  const y = sim.teams[b]!;
  return x.conf === y.conf ? x.seed <= y.seed : x.w >= y.w;
};

/** Play-in winners take seeds 7 and 8, whatever they finished the season as. */
export function playoffSeeds(sim: Sim): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, t] of Object.entries(sim.teams)) if (t.seed <= 6) out[id] = t.seed;
  for (const conf of ['East', 'West'] as const) {
    const games = sim.playin?.[conf];
    if (!games) continue;
    out[games[0].w] = 7;
    out[games[2].w] = 8;
  }
  return out;
}

/** The fixed bracket with `watched` rounds filled in and the next one drawn from their winners. */
export function bracket(sim: Sim, watched: number): Tie[][] {
  const seeds = playoffSeeds(sim);
  const at = (conf: string, seed: number) => Object.keys(seeds).find((id) => seeds[id] === seed && sim.teams[id]!.conf === conf) ?? null;
  const first: Tie[] = (['East', 'West'] as const).flatMap((c) => [[1, 8], [4, 5], [3, 6], [2, 7]].map(([h, l]) => ({ c, hi: at(c, h!), lo: at(c, l!) })));
  const rounds: Tie[][] = [first];
  for (const size of [4, 2, 1]) {
    const prev = rounds[rounds.length - 1]!;
    rounds.push(
      Array.from({ length: size }, (_, i) => {
        const n = rounds.length - 1;
        const [a, b] = [prev[i * 2]!, prev[i * 2 + 1]!].map((t, j) => (n < watched ? (sim.rounds[n]?.[i * 2 + j]?.w ?? null) : null));
        const swap = a && b && seeds[b]! < seeds[a]! && sim.teams[a]!.conf === sim.teams[b]!.conf;
        const flip = a && b && sim.teams[a]!.conf !== sim.teams[b]!.conf && !better(sim, a, b);
        return { c: size === 1 ? 'Finals' : prev[i * 2]!.c, hi: (swap || flip ? b : a) ?? null, lo: (swap || flip ? a : b) ?? null };
      }),
    );
  }
  return rounds.map((r, n) => r.map((t, i) => {
    const s = n < watched ? sim.rounds[n]?.[i] : undefined;
    return s ? { c: s.c, hi: s.hi, lo: s.lo, s } : t;
  }));
}

export const wins = (s: Series, id: string) => s.g.filter((g) => (g[0] > g[1] ? s.hi : s.lo) === id).length;
export const mySeries = (sim: Sim, round: number) => sim.rounds[round]?.find((s) => s.hi === sim.me || s.lo === sim.me);

/** Playoff games won and lost across every round played. */
export function playoffRecord(sim: Sim): [number, number] {
  let w = 0, l = 0;
  sim.rounds.forEach((_, n) => {
    const s = mySeries(sim, n);
    if (!s) return;
    const mine = wins(s, sim.me);
    w += mine;
    l += s.g.length - mine;
  });
  return [w, l];
}

/** What a run is worth if it ends by losing the round after this one, or with the title. */
export const afterWinning = (round: number, config: FranConfig) => config.rewards[(['r2', 'cf', 'finals', 'champion'] as Result[])[round]!];
