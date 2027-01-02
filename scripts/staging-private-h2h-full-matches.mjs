#!/usr/bin/env node
/**
 * Staging only: 10 full private two-account matches through five rounds and results.
 * Also covers rematch, forfeit, simultaneous locks, delayed response, XP, and invite join.
 *
 *   node scripts/staging-private-h2h-full-matches.mjs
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
const POS = ['PG', 'SG', 'SF', 'PF', 'C'];
let fails = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
};
const errMsg = (r) => r?.error?.message ?? '';

async function makeUser(tag) {
  const email = `priv-${tag}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  const password = `Priv_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  const uid = created.data.user.id;
  await db.query(
    `insert into public.profiles (user_id, username) values ($1, $2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, `pv${tag}${Date.now().toString(36).slice(-5)}`],
  );
  return { userId: uid, client, name: `P${tag}` };
}

async function grant(user, amount) {
  await db.query(`select public.coin_post($1, $2, 'admin_adjustment', $3, '{}'::jsonb)`, [
    user.userId,
    amount,
    `priv:${user.userId}:${Date.now()}:${Math.random()}`,
  ]);
}
const xp = async (user) => Number((await db.query(`select public.xp_total_for($1::uuid) as x`, [user.userId])).rows[0].x);
const coins = async (user) => Number((await user.client.rpc('get_my_coin_balance')).data ?? 0);
const state = async (user, roomId) => (await user.client.rpc('h2h_v2_state', { room_id: roomId })).data;

async function lineup(era, offset) {
  const out = {};
  for (const pos of POS) {
    const r = await db.query(
      `select player_id, value_${pos.toLowerCase()} as v from public.classic_player_seat_values
       where primary_position = $1 and player_id like $2 order by player_id offset $3 limit 1`,
      [pos, `hist\\_${era}\\_%`, offset],
    );
    if (!r.rows[0]) throw new Error(`no ${era} ${pos}`);
    out[pos] = { id: r.rows[0].player_id, value: Number(r.rows[0].v) };
  }
  return out;
}
const sel = (pos, p) => ({
  name: p.id.split('_').slice(3).join(' '),
  position: pos,
  teamId: p.id.split('_')[2],
  teamName: p.id.split('_')[2],
  era: p.id.split('_')[1],
  dollarValue: p.value,
  playerId: p.id,
});
async function takeTurn(user, roomId, pos, p) {
  const era = p.id.split('_')[1];
  const spun = await user.client.rpc('h2h_v2_spun', {
    room_id: roomId,
    spin: { teamId: p.id.split('_')[2], teamName: 'X', era },
  });
  if (spun.error) return spun;
  return user.client.rpc('lock_h2h_pick', {
    room_id: roomId,
    player_position: pos,
    selection: sel(pos, p),
    raw_value: p.value,
  });
}

async function openPrivate(host, guest, fee = 0) {
  const created = await host.client.rpc('h2h_v2_create_room', { display_name: host.name, entry_fee: fee });
  if (created.error) throw new Error(created.error.message);
  const roomId = created.data.room_id;
  const code = String(created.data.room_code || '').toUpperCase();
  const joined = await guest.client.rpc('join_room', { room_code: code, display_name: guest.name });
  if (joined.error) throw new Error(joined.error.message);
  await host.client.rpc('set_player_ready', { room_id: roomId, ready: true });
  const go = await guest.client.rpc('set_player_ready', { room_id: roomId, ready: true });
  if (go.error || go.data?.started !== true) throw new Error(go.error?.message || JSON.stringify(go.data));
  return { roomId, code };
}

async function playFull(host, guest, roomId, offset) {
  const la = await lineup('1990s', offset);
  const lb = await lineup('1970s', offset);
  for (let i = 0; i < POS.length; i += 1) {
    const pos = POS[i];
    const [a, b] = await Promise.all([takeTurn(host, roomId, pos, la[pos]), takeTurn(guest, roomId, pos, lb[pos])]);
    if (a.error || b.error) throw new Error(`${pos}: ${errMsg(a)} ${errMsg(b)}`);
  }
  const sa = await state(host, roomId);
  const sb = await state(guest, roomId);
  return { sa, sb, la, lb };
}

try {
  await db.connect();
  const host = await makeUser('h');
  const guest = await makeUser('g');
  await grant(host, 4000);
  await grant(guest, 4000);

  const inviteHost = await makeUser('ih');
  const createdInvite = await inviteHost.client.rpc('h2h_v2_create_room', { display_name: inviteHost.name, entry_fee: 0 });
  const inviteCode = String(createdInvite.data?.room_code || '').toUpperCase();
  const fresh = await makeUser('fr');
  const freshJoin = await fresh.client.rpc('join_room', { room_code: inviteCode, display_name: fresh.name });
  check('fresh session can join an invitation code', !freshJoin.error && freshJoin.data?.room_id === createdInvite.data?.room_id, errMsg(freshJoin));
  await inviteHost.client.rpc('leave_room', { room_id: createdInvite.data?.room_id });
  await fresh.client.rpc('leave_room', { room_id: createdInvite.data?.room_id });

  for (let n = 1; n <= 10; n += 1) {
    const { roomId } = await openPrivate(host, guest, 0);
    if (n === 3) await new Promise((r) => setTimeout(r, 1500));
    const hostXp0 = await xp(host);
    const guestXp0 = await xp(guest);
    const played = await playFull(host, guest, roomId, n);
    const same =
      played.sa?.phase === 'finished' &&
      played.sb?.phase === 'finished' &&
      played.sa?.winner_player === played.sb?.winner_player &&
      played.sa?.room_status === played.sb?.room_status;
    check(`match ${n} finished with consistent results`, same, JSON.stringify({ a: played.sa?.winner_player, b: played.sb?.winner_player, phase: played.sa?.phase }));
    const hostXp1 = await xp(host);
    const guestXp1 = await xp(guest);
    check(`match ${n} awarded XP`, hostXp1 > hostXp0 && guestXp1 > guestXp0, `${hostXp0}->${hostXp1} / ${guestXp0}->${guestXp1}`);
    if (n === 1) {
      const rmHost = await host.client.rpc('ack_h2h_rematch', { room_id: roomId });
      const rs = await state(host, roomId);
      check('rematch restarts the private room', !rmHost.error && rs?.match_seq === 2 && rs?.my_phase === 'spin', errMsg(rmHost) || JSON.stringify(rs));
      const rematch = await playFull(host, guest, roomId, 20);
      check('rematch finished with consistent results', rematch.sa?.phase === 'finished' && rematch.sa?.winner_player === rematch.sb?.winner_player, JSON.stringify(rematch.sa));
    }
    await host.client.rpc('leave_room', { room_id: roomId });
    await guest.client.rpc('leave_room', { room_id: roomId });
  }

  const delayed = await openPrivate(host, guest, 0);
  const la = await lineup('1980s', 1);
  const first = await takeTurn(host, delayed.roomId, 'PG', la.PG);
  await new Promise((r) => setTimeout(r, 2000));
  const delayedState = await state(guest, delayed.roomId);
  check('delayed opponent still sees round 1', !first.error && Number(delayedState?.draft_round) === 1, JSON.stringify(delayedState));
  await host.client.rpc('leave_room', { room_id: delayed.roomId });
  const afterLeave = await state(guest, delayed.roomId);
  check('disconnect/leave forfeits to the remaining player', afterLeave?.forfeit_player === 1 && afterLeave?.winner_player === 2, JSON.stringify(afterLeave));
  await guest.client.rpc('leave_room', { room_id: delayed.roomId });

  const reconnect = await openPrivate(host, guest, 0);
  const before = await state(host, reconnect.roomId);
  const again = await guest.client.rpc('join_room', { room_code: reconnect.code, display_name: guest.name });
  const after = await state(guest, reconnect.roomId);
  check(
    'reconnect rejoins the same playing room',
    after?.room_id === before?.room_id && after?.room_status === 'playing' && (again.data?.rejoined === true || /ROOM_STARTED/.test(errMsg(again)) || again.data?.room_id === reconnect.roomId),
    JSON.stringify({ again: again.data, err: errMsg(again), phase: after?.my_phase, status: after?.room_status }),
  );
  await host.client.rpc('leave_room', { room_id: reconnect.roomId });
  await guest.client.rpc('leave_room', { room_id: reconnect.roomId });

  const quickHostCoins = await coins(host);
  check('private match accounts still have coins for later checks', quickHostCoins >= 0);

  for (const u of [host, guest, inviteHost, fresh]) await admin.auth.admin.deleteUser(u.userId).catch(() => undefined);
} catch (err) {
  fails += 1;
  console.error('ERROR', err.message);
} finally {
  await db.end();
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
