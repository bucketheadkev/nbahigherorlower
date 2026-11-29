/**
 * Checks the live Community Voting pool against the reference export
 * (name + team + era + value) and against the staging-mirrored hist_* ids.
 *
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/verify-community-voting-cards.ts [path/to/community-voting-players.json]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { getVotingCards, votingTierForValue } from '../lib/tradeup/communityVoting/cards';

type Ref = { name: string; team: string; era: string; value: number; votingTier: string };

const refPath =
  process.argv[2] ?? `${process.env.USERPROFILE ?? process.env.HOME}/Downloads/community-voting-players.json`;
const ref = (JSON.parse(readFileSync(refPath, 'utf8')) as { players: Ref[] }).players;

const cards = getVotingCards();
const key = (name: string, team: string, era: string) => `${name}|${team}|${era}`;
const byKey = new Map(cards.map((c) => [key(c.name, c.teamName, c.era), c]));

const missing: Ref[] = [];
const valueDiff: Array<{ ref: Ref; live: number }> = [];
const tierDiff: Array<{ ref: Ref; live: string }> = [];
const matched = new Set<string>();
for (const r of ref) {
  const c = byKey.get(key(r.name, r.team, r.era));
  if (!c) {
    missing.push(r);
    continue;
  }
  matched.add(c.id);
  if (c.value !== r.value) valueDiff.push({ ref: r, live: c.value });
  if (c.tier !== r.votingTier) tierDiff.push({ ref: r, live: c.tier });
}
const extra = cards.filter((c) => !matched.has(c.id));

const counts = { GOAT: 0, S: 0, A: 0 } as Record<string, number>;
for (const c of cards) counts[c.tier] += 1;

const boundary = [
  [111_999_999, null],
  [112_000_000, 'A'],
  [160_000_000, 'A'],
  [161_000_000, 'S'],
  [199_000_000, 'S'],
  [200_000_000, 'GOAT'],
  [225_000_000, 'GOAT'],
] as const;
const boundaryFails = boundary.filter(([v, t]) => votingTierForValue(v) !== t);

console.log(
  JSON.stringify(
    {
      reference: ref.length,
      live: cards.length,
      matched: matched.size,
      liveTierCounts: counts,
      missingFromLive: missing.slice(0, 10),
      extraInLive: extra.slice(0, 10).map((c) => ({ id: c.id, value: c.value })),
      valueDiffs: valueDiff.length,
      tierDiffs: tierDiff.slice(0, 10),
      uniqueIds: new Set(cards.map((c) => c.id)).size,
      boundaryFails,
    },
    null,
    2,
  ),
);
const ok =
  missing.length === 0 &&
  extra.length === 0 &&
  valueDiff.length === 0 &&
  tierDiff.length === 0 &&
  boundaryFails.length === 0;
mkdirSync('tmp', { recursive: true });
writeFileSync('tmp/community-voting-ids.json', JSON.stringify(cards.map((c) => c.id)));
console.log(ok ? 'OK — live pool matches reference' : 'MISMATCH');
process.exit(ok ? 0 : 1);
