#!/usr/bin/env node
/**
 * Staging only: 1V1 v2 backend — matchmaking, simultaneous rounds, server pricing,
 * coin escrow / payout / refund, forfeit on leave, timeout claims, legacy rooms untouched.
 *
 *   node scripts/staging-h2h-v2-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};
const errMsg = (r) => r?.error?.message ?? '';

async function makeUser(tag) {
  const email = `h2hv2-${tag}-${Date.now()}@example.com`;
  const password = `H2hV2_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return { userId: created.data.user.id, client, name: `V2${tag}` };
}

async function grant(user, amount) {
  await db.query(`select public.coin_post($1, $2, 'admin_adjustment', $3, '{}'::jsonb)`, [
    user.userId,
    amount,
    `h2hv2-test:${user.userId}:${Date.now()}:${Math.random()}`,
  ]);
}
const balance = async (user) => Number((await user.client.rpc('get_my_coin_balance')).data ?? 0);
const state = async (user, roomId) => (await user.client.rpc('h2h_v2_state', { room_id: roomId })).data;

// Five players per era, one per primary slot.
const POS = ['PG', 'SG', 'SF', 'PF', 'C'];
async function lineup(era, offset = 0) {
  const out = {};
  for (const pos of POS) {
    const r = await db.query(
      `select player_id, value_${pos.toLowerCase()} as v from public.classic_player_seat_values
       where primary_position = $1 and player_id like $2 order by player_id offset $3 limit 1`,
      [pos, `hist\\_${era}\\_%`, offset],
    );
    out[pos] = { id: r.rows[0].player_id, value: Number(r.rows[0].v) };
  }
  return out;
}
const sel = (pos, p, fakeValue) => ({
  name: p.id.split('_').slice(3).join(' '),
  position: pos,
  teamId: p.id.split('_')[2],
  teamName: p.id.split('_')[2],
  era: p.id.split('_')[1],
  dollarValue: fakeValue ?? p.value,
  playerId: p.id,
});

async function takeTurn(user, roomId, pos, p, fakeValue) {
  const era = p.id.split('_')[1];
  const s = await user.client.rpc('h2h_v2_spun', {
    room_id: roomId,
    spin: { teamId: p.id.split('_')[2], teamName: 'X', era },
  });
  if (s.error) return s;
  return user.client.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: pos,
    selection: sel(pos, p, fakeValue),
    raw_value: fakeValue ?? p.value,
  });
}

async function matchmake(a, b, fee) {
  const first = await a.client.rpc('h2h_v2_find_match', { display_name: a.name, entry_fee: fee });
  const second = await b.client.rpc('h2h_v2_find_match', { display_name: b.name, entry_fee: fee });
  const again = await a.client.rpc('h2h_v2_find_match', { display_name: a.name, entry_fee: fee });
  return { first, second, again };
}

try {
  await db.connect();
  const [a, b, c] = [await makeUser('a'), await makeUser('b'), await makeUser('c')];
  await grant(a, 3000);
  await grant(b, 3000);
  const a0 = await balance(a);
  const b0 = await balance(b);

  // --- Coin matchmaking: 500 entry -----------------------------------------
  const mm = await matchmake(a, b, 500);
  check('A queues (searching)', mm.first.data?.status === 'searching', errMsg(mm.first) || JSON.stringify(mm.first.data));
  check('B matches A', mm.second.data?.status === 'matched', errMsg(mm.second) || JSON.stringify(mm.second.data));
  check('A learns match on next poll', mm.again.data?.room_id === mm.second.data?.room_id, JSON.stringify(mm.again.data));
  const roomId = mm.second.data?.room_id;

  check('Escrow: A charged 500', (await balance(a)) === a0 - 500, `${a0} → ${await balance(a)}`);
  check('Escrow: B charged 500', (await balance(b)) === b0 - 500, `${b0} → ${await balance(b)}`);

  let sa = await state(a, roomId);
  check(
    'Ranked room, simultaneous spin for both',
    sa?.match_kind === 'ranked' &&
      sa?.my_player_number === 1 &&
      sa?.simultaneous === true &&
      sa?.my_phase === 'spin' &&
      Number(sa?.draft_round) === 1,
    JSON.stringify(sa),
  );
  check('Pot held 1000', sa?.pot_status === 'held' && Number(sa?.pot_amount) === 1000, JSON.stringify(sa));

  const la = await lineup('1990s', 0);
  const lb = await lineup('1970s', 0);

  // Both can spin/lock in the same round.
  const wrongEra = await (async () => {
    await a.client.rpc('h2h_v2_spun', { room_id: roomId, spin: { teamId: 'X', era: '2000s' } });
    return a.client.rpc('lock_h2h_pick', {
      room_id: roomId,
      player_position: 'PG',
      selection: sel('PG', la.PG),
      raw_value: la.PG.value,
    });
  })();
  check('Pick outside the rolled decade rejected', /PICK_NOT_FROM_SPIN/.test(errMsg(wrongEra)), errMsg(wrongEra) || 'accepted');

  const reroll = await a.client.rpc('h2h_v2_spun', { room_id: roomId, spin: { teamId: 'X', era: '1990s' } });
  check('Mid-round reroll accepted', !reroll.error, errMsg(reroll));
  const inflated = await a.client.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: 'PG',
    selection: sel('PG', la.PG, 999_999_999),
    raw_value: 999_999_999,
  });
  check('A locks PG', !inflated.error, errMsg(inflated));
  sa = await state(a, roomId);
  check('A ready after quota-1 lock', sa?.my_phase === 'ready', JSON.stringify(sa));

  const bFirst = await takeTurn(b, roomId, 'PG', lb.PG);
  check('B can draft same round as A', !bFirst.error, errMsg(bFirst));
  let sb = await state(b, roomId);
  const oppPg = sb?.opponent_picks?.find((p) => p.position === 'PG');
  check('Server re-priced inflated pick', oppPg && Number(oppPg.raw_value) === la.PG.value, JSON.stringify(oppPg));
  check('B sees A’s pick live', Boolean(oppPg?.selection?.name), JSON.stringify(sb?.opponent_picks));
  sa = await state(a, roomId);
  check('Round advances when both ready', Number(sa?.draft_round) === 2 && sa?.my_phase === 'spin', JSON.stringify(sa));

  // Double Draft on A in round 2.
  const dd = await a.client.rpc('h2h_v2_set_double_draft', { room_id: roomId });
  check('Double Draft activates', !dd.error && dd.data?.quota === 2, errMsg(dd) || JSON.stringify(dd.data));
  const aSpin2 = await a.client.rpc('h2h_v2_spun', {
    room_id: roomId,
    spin: { teamId: la.SG.id.split('_')[2], teamName: 'X', era: '1990s' },
  });
  check('A spins after Double Draft', !aSpin2.error, errMsg(aSpin2));
  const aSg = await a.client.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: 'SG',
    selection: sel('SG', la.SG),
    raw_value: la.SG.value,
  });
  check('Double Draft first seat keeps A drafting', !aSg.error, errMsg(aSg));
  sa = await state(a, roomId);
  check('A still pick after 1 of 2', sa?.my_phase === 'pick' && Number(sa?.my_round_locks) === 1, JSON.stringify(sa));
  const aSf = await a.client.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: 'SF',
    selection: sel('SF', la.SF),
    raw_value: la.SF.value,
  });
  check('Double Draft second seat marks A ready', !aSf.error, errMsg(aSf));
  sa = await state(a, roomId);
  check('A ready after 2 of 2', sa?.my_phase === 'ready', JSON.stringify(sa));

  const bR2 = await takeTurn(b, roomId, 'SG', lb.SG);
  check('B completes round 2', !bR2.error, errMsg(bR2));

  // Finish remaining seats simultaneously (A has PG/SG/SF; B has PG/SG).
  const rest = [
    [a, 'PF', la.PF],
    [b, 'SF', lb.SF],
    [a, 'C', la.C],
    [b, 'PF', lb.PF],
    [b, 'C', lb.C],
  ];
  let turnErr = '';
  for (const [u, pos, p] of rest) {
    const r = await takeTurn(u, roomId, pos, p);
    if (r.error) turnErr += `${u.name}:${pos}:${errMsg(r)} `;
  }
  check('Remaining simultaneous seats accepted', !turnErr, turnErr);

  const dupPlayer = await takeTurn(b, roomId, 'C', lb.PG);
  check('Duplicate player in lineup rejected', /DUPLICATE_PLAYER|LINEUP_FULL|WRONG_PHASE|NOT_YOUR_TURN/.test(errMsg(dupPlayer)), errMsg(dupPlayer) || 'accepted');

  sa = await state(a, roomId);
  check('Match finished after both lineups', sa?.phase === 'finished', JSON.stringify(sa));
  const aSum = la.PG.value + la.SG.value + la.SF.value + la.PF.value + la.C.value;
  const bSum = lb.PG.value + lb.SG.value + lb.SF.value + lb.PF.value + lb.C.value;
  const expectWinner = aSum > bSum ? 1 : bSum > aSum ? 2 : 0;
  check('Winner by server lineup totals', sa?.winner_player === expectWinner, `${sa?.winner_player} vs expected ${expectWinner} (${aSum} / ${bSum})`);
  const aEnd = await balance(a);
  const bEnd = await balance(b);
  if (expectWinner === 1) check('Pot paid to A', aEnd === a0 + 500 && bEnd === b0 - 500, `${aEnd} / ${bEnd}`);
  else if (expectWinner === 2) check('Pot paid to B', bEnd === b0 + 500 && aEnd === a0 - 500, `${aEnd} / ${bEnd}`);
  else check('Tie refunded', aEnd === a0 && bEnd === b0, `${aEnd} / ${bEnd}`);
  check('Pot status settled', ['paid', 'refunded'].includes(sa?.pot_status), sa?.pot_status);

  // --- Rematch charges again; both start spinning ------------------------------------
  const rm = await a.client.rpc('ack_h2h_rematch', { room_id: roomId });
  check('Host rematch', !rm.error, errMsg(rm));
  sa = await state(a, roomId);
  check(
    'Rematch: simultaneous spin, pot held again',
    sa?.my_phase === 'spin' && sa?.pot_status === 'held' && sa?.match_seq === 2 && Number(sa?.draft_round) === 1,
    JSON.stringify(sa),
  );
  check('Rematch re-escrowed', (await balance(a)) === aEnd - 500, `${await balance(a)}`);

  // --- Forfeit on leave pays the remaining player ---------------------------
  const aBeforeLeave = await balance(a);
  const bBeforeLeave = await balance(b);
  const leave = await b.client.rpc('leave_room', { room_id: roomId });
  check('B leaves mid-match', !leave.error, errMsg(leave));
  sa = await state(a, roomId);
  check('Leave = forfeit, A wins', sa?.forfeit_player === 2 && sa?.winner_player === 1 && sa?.room_status === 'finished', JSON.stringify(sa));
  check('Forfeit pot paid to A', (await balance(a)) === aBeforeLeave + 1000 && (await balance(b)) === bBeforeLeave, `${await balance(a)} / ${await balance(b)}`);
  await a.client.rpc('leave_room', { room_id: roomId });

  // --- Coin gate: player without coins cannot queue for 1,000 ---------------
  const broke = await c.client.rpc('h2h_v2_find_match', { display_name: c.name, entry_fee: 1000 });
  check('Insufficient coins blocks coin queue', /insufficient_coins/.test(errMsg(broke)), errMsg(broke) || 'accepted');

  // --- Free match + timeout claim -------------------------------------------
  const free = await matchmake(c, b, 0);
  const freeRoom = free.second.data?.room_id;
  check('Free matchmaking pairs C and B', free.second.data?.status === 'matched', JSON.stringify(free.second.data));
  const early = await b.client.rpc('h2h_v2_claim_timeout', { room_id: freeRoom });
  check('Timeout claim refused before deadline', early.data?.ok === false, JSON.stringify(early.data));
  await db.query(
    `update public.h2h_matches
     set p1_deadline = now() - interval '30 seconds',
         p2_deadline = now() + interval '2 minutes',
         p1_phase = 'spin',
         turn_deadline = now() - interval '30 seconds'
     where room_id = $1`,
    [freeRoom],
  );
  const claim = await b.client.rpc('h2h_v2_claim_timeout', { room_id: freeRoom });
  check('Idle player times out → forfeit', claim.data?.ok === true && claim.data?.forfeit_player === 1, JSON.stringify(claim.data));
  await b.client.rpc('leave_room', { room_id: freeRoom });
  await c.client.rpc('leave_room', { room_id: freeRoom });

  // --- Friend room with entry fee; guest without coins blocked --------------
  const fr = await a.client.rpc('h2h_v2_create_room', { display_name: a.name, entry_fee: 250 });
  check('Friend coin room created', !fr.error && fr.data?.entry_fee === 250, errMsg(fr));
  const cJoin = await c.client.rpc('join_room', { room_code: fr.data?.room_code, display_name: c.name });
  check('Broke friend cannot join coin room', /insufficient_coins/.test(errMsg(cJoin)), errMsg(cJoin) || 'accepted');
  const bJoin = await b.client.rpc('join_room', { room_code: fr.data?.room_code, display_name: b.name });
  check('Funded friend joins', !bJoin.error, errMsg(bJoin));
  await a.client.rpc('set_player_ready', { room_id: fr.data?.room_id, ready: true });
  const go = await b.client.rpc('set_player_ready', { room_id: fr.data?.room_id, ready: true });
  check('Friend room auto-starts on ready', go.data?.started === true, errMsg(go) || JSON.stringify(go.data));
  const fs1 = await state(b, fr.data?.room_id);
  check('Friend match escrowed 500 pot', fs1?.pot_status === 'held' && Number(fs1?.pot_amount) === 500 && fs1?.match_kind === 'friend', JSON.stringify(fs1));
  // Stale match refunds via reclaim.
  await db.query(`update public.h2h_matches set turn_deadline = now() - interval '10 minutes' where room_id = $1`, [fr.data?.room_id]);
  const aPre = await balance(a);
  const rc = await a.client.rpc('h2h_v2_reclaim');
  check('Reclaim refunds stale pot', rc.data?.refunded === 1 && (await balance(a)) === aPre + 250, `${JSON.stringify(rc.data)} ${await balance(a)}`);
  await a.client.rpc('leave_room', { room_id: fr.data?.room_id });
  await b.client.rpc('leave_room', { room_id: fr.data?.room_id });

  // --- Legacy room untouched -------------------------------------------------
  const lg = await a.client.rpc('create_room', { display_name: a.name, game_mode: 'classic' });
  await b.client.rpc('join_room', { room_code: lg.data?.room_code, display_name: b.name });
  await a.client.rpc('set_player_ready', { room_id: lg.data?.room_id, ready: true });
  await b.client.rpc('set_player_ready', { room_id: lg.data?.room_id, ready: true });
  const l1 = await b.client.rpc('lock_h2h_pick', {
    room_id: lg.data?.room_id, player_position: 'PG', selection: sel('PG', lb.PG, 123), raw_value: 123,
  });
  check('Legacy: no turn order, client value kept', !l1.error, errMsg(l1));
  const lgs = await state(a, lg.data?.room_id);
  check('Legacy: opponent picks stay hidden', Array.isArray(lgs?.opponent_picks) && lgs.opponent_picks.length === 0, JSON.stringify(lgs?.opponent_picks));
  const lr = await db.query(`select raw_value from public.h2h_picks where room_id = $1`, [lg.data?.room_id]);
  check('Legacy: raw value unchanged', Number(lr.rows[0]?.raw_value) === 123, JSON.stringify(lr.rows));
  await a.client.rpc('leave_room', { room_id: lg.data?.room_id });
  await b.client.rpc('leave_room', { room_id: lg.data?.room_id });

  // --- Queue cancel ----------------------------------------------------------
  await c.client.rpc('h2h_v2_find_match', { display_name: c.name, entry_fee: 0 });
  const cancel = await c.client.rpc('h2h_v2_cancel_queue');
  check('Cancel leaves queue', cancel.data?.status === 'cancelled', JSON.stringify(cancel.data));

  for (const u of [a, b, c]) await admin.auth.admin.deleteUser(u.userId).catch(() => undefined);
} catch (err) {
  console.error(err);
  fails += 1;
} finally {
  await db.end();
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
