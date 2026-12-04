/**
 * Lobby seat parsing / Ready gate helpers (mirrors hooks/useRoomLobby.slotFor).
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-h2h-lobby-seats.ts
 */
import assert from 'node:assert/strict';

type Row = { user_id: string; player_number: 1 | 2; joined_at: string };

function asPlayerNumber(value: unknown): 1 | 2 {
  return Number(value) === 2 ? 2 : 1;
}

function slotFor(players: Row[], number: 1 | 2): Row | null {
  const hit = players.find((p) => Number(p.player_number) === number) ?? null;
  if (hit) return hit;
  if (players.length >= 2) {
    const sorted = [...players].sort((a, b) => String(a.joined_at).localeCompare(String(b.joined_at)));
    return sorted[number - 1] ?? null;
  }
  return null;
}

assert.equal(asPlayerNumber('2'), 2);
assert.equal(asPlayerNumber(2), 2);
assert.equal(asPlayerNumber('1'), 1);

{
  const players: Row[] = [
    { user_id: 'a', player_number: 1, joined_at: '2026-01-01T00:00:00.000Z' },
    { user_id: 'b', player_number: 2, joined_at: '2026-01-01T00:00:01.000Z' },
  ];
  assert.equal(slotFor(players, 1)?.user_id, 'a');
  assert.equal(slotFor(players, 2)?.user_id, 'b');
}

{
  const players: Row[] = [
    { user_id: 'host', player_number: 1, joined_at: '2026-01-01T00:00:00.000Z' },
    { user_id: 'guest', player_number: 1, joined_at: '2026-01-01T00:00:01.000Z' },
  ];
  assert.equal(slotFor(players, 1)?.user_id, 'host');
  assert.equal(slotFor(players, 2)?.user_id, 'guest');
}

console.log('check-h2h-lobby-seats: ok');
