/**
 * Classic valuation / rollover regressions:
 * - Eligible alternate seats get full player value (no primary haircut).
 * - Exact $1.010B settled lineup → $10M rollover.
 * - Seat catalog (generated JSON) matches client for the iPhone $7M mismatch lineup.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { getDollarValueForSlot } from '../lib/tradeup/billionDollar';
import { decadePlayerToTradePlayer } from '../lib/tradeup/decadeRosters';
import { playerFitsSlot } from '../lib/tradeup/alternatePositions';
import { rolloverFor, ROLLOVER_GOAL } from '../lib/tradeup/rollover';
import type { Position } from '../lib/tradeup/types';

const require = createRequire(import.meta.url);
const decadeData = require('../lib/tradeup/data/decadeRosters.json') as Record<
  string,
  Record<string, Array<Record<string, unknown>>>
>;
const seats = require('../data/classic-player-seat-values.json') as Array<{
  player_id: string;
  primary_position: Position;
  value_pg: number;
  value_sg: number;
  value_sf: number;
  value_pf: number;
  value_c: number;
}>;

function findPlayer(id: string) {
  for (const era of Object.keys(decadeData)) {
    for (const team of Object.keys(decadeData[era])) {
      for (const row of decadeData[era][team]) {
        const p = decadePlayerToTradePlayer(row as never, team, era as never);
        if (p.id === id) return p;
      }
    }
  }
  throw new Error(`missing player ${id}`);
}

const seatById = Object.fromEntries(seats.map((r) => [r.player_id, r]));

function seatValue(id: string, slot: Position): number {
  const row = seatById[id];
  assert.ok(row, `seat catalog missing ${id}`);
  const key = `value_${slot.toLowerCase()}` as const;
  return Number((row as Record<string, unknown>)[key]);
}

// --- Exact $1.010B → $10M ---
assert.equal(rolloverFor(1_010_000_000), 10_000_000);
assert.equal(ROLLOVER_GOAL, 1_000_000_000);

// Production iPhone mismatch lineup (run 3156f936…): client $1.010B, stale prod Dirk made verified $1.007B.
const mismatchLineup: Array<{ id: string; slot: Position }> = [
  { id: 'hist_2020s_GSW_stephen_curry', slot: 'PG' },
  { id: 'hist_2020s_WAS_trae_young', slot: 'SG' },
  { id: 'hist_2010s_DAL_luka_doncic', slot: 'SF' },
  { id: 'hist_2020s_PHX_kevin_durant', slot: 'PF' },
  { id: 'hist_2010s_DAL_dirk_nowitzki', slot: 'C' },
];

let clientTotal = 0;
let catalogTotal = 0;
for (const { id, slot } of mismatchLineup) {
  const player = findPlayer(id);
  assert.equal(playerFitsSlot(player, slot), true, `${id} must fit ${slot}`);
  const client = Math.round(getDollarValueForSlot(player, slot));
  const catalog = seatValue(id, slot);
  assert.equal(catalog, client, `${id} @ ${slot}: catalog ${catalog} != client ${client}`);
  // Full value at primary and seated slot (no alt haircut in catalog).
  const primary = Math.round(getDollarValueForSlot(player, player.primaryPosition));
  assert.equal(client, primary, `${id} alt seat must equal primary value`);
  assert.equal(seatValue(id, player.primaryPosition), seatValue(id, slot));
  clientTotal += client;
  catalogTotal += catalog;
}

// After Dec 2026 pub raise (+$1M on $203–210M / +$5M on $180–196M): lineup $1.004B.
assert.equal(clientTotal, 1_004_000_000);
assert.equal(catalogTotal, 1_004_000_000);
assert.equal(rolloverFor(clientTotal), rolloverFor(1_004_000_000));
assert.equal(rolloverFor(catalogTotal), rolloverFor(1_004_000_000));

// Dirk specifically: PF primary, C alternate, override $201M → $200M (not in raise bands).
const dirk = findPlayer('hist_2010s_DAL_dirk_nowitzki');
assert.equal(dirk.primaryPosition, 'PF');
assert.equal(playerFitsSlot(dirk, 'C'), true);
assert.equal(Math.round(getDollarValueForSlot(dirk, 'C')), 200_000_000);
assert.equal(seatValue('hist_2010s_DAL_dirk_nowitzki', 'C'), 200_000_000);
assert.equal(seatValue('hist_2010s_DAL_dirk_nowitzki', 'PF'), 200_000_000);

// Catalog has no primary/alternate seat spreads.
const spreads = seats.filter((r) => {
  const vals = [r.value_pg, r.value_sg, r.value_sf, r.value_pf, r.value_c];
  return new Set(vals).size > 1;
});
assert.equal(spreads.length, 0, `seat catalog still has ${spreads.length} primary/alt spreads`);

console.log('check-classic-rollover-valuation: ok');
