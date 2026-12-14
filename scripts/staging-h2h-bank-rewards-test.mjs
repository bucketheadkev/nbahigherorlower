#!/usr/bin/env node
/**
 * Staging: private 1v1 Bank rewards ($5M win, 3/day Pacific, free friend only).
 * Refuses production. Creates temp users; deletes at end.
 *
 *   node scripts/staging-h2h-bank-rewards-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
const WIN = 5_000_000;

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

async function makeUser(tag) {
  const email = `h2hbank-${tag}-${Date.now()}@example.com`;
  const password = `H2hBank_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return { userId: created.data.user.id, client, tag };
}

async function bankBalance(uid) {
  const r = await db.query(`select coalesce(balance,0)::bigint as b from public.bank_accounts where user_id=$1`, [
    uid,
  ]);
  return Number(r.rows[0]?.b ?? 0);
}

async function tryAward(opts) {
  const r = await db.query(
    `select public._h2h_try_award_bank_win(
      $1::uuid, $2::uuid, $3::smallint, $4::smallint, $5::text, $6::uuid, $7::integer, $8::bigint, $9::text
    ) as j`,
    [
      opts.p1,
      opts.p2,
      opts.winner,
      opts.forfeit,
      opts.mode,
      opts.room,
      opts.seq,
      opts.fee ?? 0,
      opts.kind ?? 'friend',
    ],
  );
  return r.rows[0].j;
}

async function ledgerCount(uid, kind = 'h2h_win') {
  const r = await db.query(
    `select count(*)::int as n from public.bank_ledger where user_id=$1 and kind=$2`,
    [uid, kind],
  );
  return r.rows[0].n;
}

const users = [];
try {
  await db.connect();

  // Migration surface
  const fn = await db.query(
    `select to_regprocedure('public._h2h_try_award_bank_win(uuid,uuid,smallint,smallint,text,uuid,integer,bigint,text)') is not null as ok`,
  );
  check('migration applied (_h2h_try_award_bank_win)', fn.rows[0].ok);

  const a = await makeUser('a');
  const b = await makeUser('b');
  const guest = await admin.auth.admin.createUser({
    email: `h2hbank-g-${Date.now()}@example.com`,
    password: `H2hBank_g_${Math.random().toString(36).slice(2)}9!`,
    email_confirm: true,
    // permanent; we'll mark anonymous separately if column exists
  });
  users.push(a, b);
  if (guest.data?.user) users.push({ userId: guest.data.user.id });

  const roomClassic = crypto.randomUUID();
  const roomTrivia = crypto.randomUUID();
  const room2 = crypto.randomUUID();

  // Ensure rooms exist for FK-free award helper (helper does not require rooms row)
  // Win #1 classic
  const balA0 = await bankBalance(a.userId);
  const balB0 = await bankBalance(b.userId);
  const w1 = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'classic',
    room: roomClassic,
    seq: 1,
  });
  check('classic win awards $5M', w1.awarded === true && Number(w1.amount) === WIN, JSON.stringify(w1));
  check('classic win daily 1/3', Number(w1.daily_used) === 1 && Number(w1.daily_remaining) === 2, JSON.stringify(w1));
  check('classic winner balance +5M', (await bankBalance(a.userId)) === balA0 + WIN);
  check('classic loser balance unchanged', (await bankBalance(b.userId)) === balB0);

  // Duplicate same match
  const w1dup = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'classic',
    room: roomClassic,
    seq: 1,
  });
  check('duplicate match no second credit', w1dup.awarded === true && w1dup.reason === 'already', JSON.stringify(w1dup));
  check('ledger still one row for match', (await ledgerCount(a.userId)) === 1);

  // Loss / draw / forfeit
  const loss = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 2,
    forfeit: null,
    mode: 'classic',
    room: roomClassic,
    seq: 2,
  });
  check('loss pays winner only (p2)', loss.awarded === true && Number(loss.amount) === WIN, JSON.stringify(loss));
  // That was B's first win — reset narrative: use new rooms for A's remaining tests
  // Actually B got $5M — fine. Continue A's cap with trivia wins.

  const draw = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 0,
    forfeit: null,
    mode: 'trivia',
    room: roomTrivia,
    seq: 1,
  });
  check('draw pays $0', draw.awarded === false && draw.reason === 'no_winner', JSON.stringify(draw));

  const forfeit = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: 2,
    mode: 'trivia',
    room: roomTrivia,
    seq: 2,
  });
  check('forfeit pays $0', forfeit.awarded === false && forfeit.reason === 'forfeit', JSON.stringify(forfeit));

  const fee = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'classic',
    room: room2,
    seq: 1,
    fee: 250,
  });
  check('entry fee pays $0', fee.awarded === false && fee.reason === 'not_free', JSON.stringify(fee));

  const ranked = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'classic',
    room: room2,
    seq: 2,
    kind: 'ranked',
  });
  check('ranked pays $0', ranked.awarded === false && ranked.reason === 'not_private', JSON.stringify(ranked));

  const self = await tryAward({
    p1: a.userId,
    p2: a.userId,
    winner: 1,
    forfeit: null,
    mode: 'classic',
    room: room2,
    seq: 3,
  });
  check('self-match pays $0', self.awarded === false && self.reason === 'invalid_players', JSON.stringify(self));

  // Rematch-style new seq — A's second win (shared daily with classic)
  const rematch = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'trivia',
    room: roomTrivia,
    seq: 10,
  });
  check('trivia rematch win awards', rematch.awarded === true && Number(rematch.daily_used) === 2, JSON.stringify(rematch));

  // Third win for A
  const third = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'classic',
    room: crypto.randomUUID(),
    seq: 1,
  });
  check('third win awards (cap reached after)', third.awarded === true && Number(third.daily_used) === 3, JSON.stringify(third));

  // Fourth win — XP would still apply in product; Bank must not
  const fourth = await tryAward({
    p1: a.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'trivia',
    room: crypto.randomUUID(),
    seq: 1,
  });
  check('fourth win daily_cap no Bank', fourth.awarded === false && fourth.reason === 'daily_cap', JSON.stringify(fourth));
  check('A ledger exactly 3 h2h_win', (await ledgerCount(a.userId)) === 3);

  // Shared classic+trivia already proven via rematch/third mix
  check('shared daily across modes', Number(third.daily_used) === 3);

  // Client RPC as A
  const rpc = await a.client.rpc('get_my_h2h_bank_daily');
  check(
    'get_my_h2h_bank_daily exhausted',
    !rpc.error && rpc.data?.daily_exhausted === true && Number(rpc.data?.daily_used) === 3,
    rpc.error?.message || JSON.stringify(rpc.data),
  );

  const rpcMatch = await a.client.rpc('get_h2h_bank_reward', {
    p_mode: 'classic',
    p_room_id: roomClassic,
    p_match_seq: 1,
  });
  check(
    'get_h2h_bank_reward shows awarded match',
    !rpcMatch.error && rpcMatch.data?.awarded === true && Number(rpcMatch.data?.amount) === WIN,
    rpcMatch.error?.message || JSON.stringify(rpcMatch.data),
  );

  // Concurrent duplicate submissions — same ref
  const concRoom = crypto.randomUUID();
  // Use a fresh winner C so concurrent test isn't capped
  const c = await makeUser('c');
  users.push(c);
  const [c1, c2] = await Promise.all([
    tryAward({
      p1: c.userId,
      p2: b.userId,
      winner: 1,
      forfeit: null,
      mode: 'classic',
      room: concRoom,
      seq: 1,
    }),
    tryAward({
      p1: c.userId,
      p2: b.userId,
      winner: 1,
      forfeit: null,
      mode: 'classic',
      room: concRoom,
      seq: 1,
    }),
  ]);
  const paid = [c1, c2].filter((x) => x.reason === 'paid').length;
  const already = [c1, c2].filter((x) => x.reason === 'already').length;
  check('concurrent same match: one paid', paid === 1 && already === 1, JSON.stringify({ c1, c2 }));
  check('concurrent ledger one row', (await ledgerCount(c.userId)) === 1);

  // Concurrent different matches racing toward cap for C (2 more allowed after 1)
  const rA = crypto.randomUUID();
  const rB = crypto.randomUUID();
  const rC = crypto.randomUUID();
  const [d1, d2, d3] = await Promise.all([
    tryAward({ p1: c.userId, p2: b.userId, winner: 1, forfeit: null, mode: 'trivia', room: rA, seq: 1 }),
    tryAward({ p1: c.userId, p2: b.userId, winner: 1, forfeit: null, mode: 'classic', room: rB, seq: 1 }),
    tryAward({ p1: c.userId, p2: b.userId, winner: 1, forfeit: null, mode: 'trivia', room: rC, seq: 1 }),
  ]);
  const cPaid = [d1, d2, d3].filter((x) => x.awarded && x.reason === 'paid').length;
  const cCap = [d1, d2, d3].filter((x) => x.reason === 'daily_cap').length;
  check('concurrent cap: exactly 2 more paid (total 3)', cPaid === 2 && cCap === 1, JSON.stringify({ d1, d2, d3 }));
  check('C ledger at daily max 3', (await ledgerCount(c.userId)) === 3);

  // Pacific midnight: backdate one ledger day and confirm new day can pay
  const d = await makeUser('d');
  users.push(d);
  const yRoom = crypto.randomUUID();
  const yWin = await tryAward({
    p1: d.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'classic',
    room: yRoom,
    seq: 1,
  });
  check('D first win today', yWin.awarded === true, JSON.stringify(yWin));
  await db.query(
    `update public.bank_ledger
     set created_at = (timezone('America/Los_Angeles', now())::date - 1)::timestamp
                       AT TIME ZONE 'America/Los_Angeles' + interval '12 hours'
     where user_id = $1 and kind = 'h2h_win'`,
    [d.userId],
  );
  const reset = await tryAward({
    p1: d.userId,
    p2: b.userId,
    winner: 1,
    forfeit: null,
    mode: 'trivia',
    room: crypto.randomUUID(),
    seq: 1,
  });
  check(
    'after Pacific day roll, new win pays (used=1)',
    reset.awarded === true && Number(reset.daily_used) === 1,
    JSON.stringify(reset),
  );

  // Live Classic finish path via room+match rows (trigger _bank_on_h2h_finish)
  const e = await makeUser('e');
  const f = await makeUser('f');
  users.push(e, f);
  const live = await e.client.rpc('h2h_v2_create_room', { display_name: 'PlayerE', entry_fee: 0 });
  check('live room create', !live.error && live.data?.room_id, live.error?.message);
  const liveRoom = live.data?.room_id;
  if (liveRoom) {
    const joined = await f.client.rpc('join_room', {
      room_code: live.data.room_code,
      display_name: 'PlayerF',
    });
    check('live room join', !joined.error, joined.error?.message);

    await db.query(
      `update public.rooms
       set match_kind='friend', entry_fee=0, turn_seconds=greatest(coalesce(turn_seconds,0), 25)
       where id=$1`,
      [liveRoom],
    );

    await db.query(
      `insert into public.h2h_matches (
         room_id, match_seq, phase, p1_user_id, p2_user_id, winner_player, forfeit_player, updated_at
       ) values ($1, 1, 'selecting', $2, $3, null, null, now())
       on conflict (room_id) do update
         set match_seq=1, phase='selecting', p1_user_id=excluded.p1_user_id, p2_user_id=excluded.p2_user_id,
             winner_player=null, forfeit_player=null, updated_at=now()`,
      [liveRoom, e.userId, f.userId],
    );

    const before = await bankBalance(e.userId);
    await db.query(
      `update public.h2h_matches
       set phase='finished', winner_player=1, forfeit_player=null, updated_at=now()
       where room_id=$1`,
      [liveRoom],
    );
    const after = await bankBalance(e.userId);
    const liveLedger = await db.query(
      `select amount, kind, source_ref from public.bank_ledger
       where user_id=$1 and kind='h2h_win' and source_ref = $2`,
      [e.userId, `h2h_bank:classic:${liveRoom}:m1`],
    );
    check(
      'live classic finish trigger posts ledger',
      liveLedger.rowCount === 1 && after === before + WIN,
      JSON.stringify({ before, after, rows: liveLedger.rows }),
    );

    // Trivia finish helper → Bank award for F
    const beforeT = await bankBalance(f.userId);
    await db.query(
      `insert into public.h2h_trivia_matches (
         room_id, match_seq, phase, p1_user_id, p2_user_id,
         p1_score, p2_score, p1_correct_ms, p2_correct_ms,
         current_q, question_count, deck, winner_player, forfeit_player, updated_at
       ) values (
         $1, 1, 'question', $2, $3,
         2, 9, 9000, 1000,
         9, 10, '[]'::jsonb, null, null, now()
       )
       on conflict (room_id) do update set
         match_seq=1, phase='question', p1_user_id=$2, p2_user_id=$3,
         p1_score=2, p2_score=9, p1_correct_ms=9000, p2_correct_ms=1000,
         winner_player=null, forfeit_player=null, deck='[]'::jsonb, updated_at=now()`,
      [liveRoom, e.userId, f.userId],
    );
    await db.query(
      `select public._h2h_trivia_finish(t) from public.h2h_trivia_matches t where t.room_id=$1`,
      [liveRoom],
    );
    const afterT = await bankBalance(f.userId);
    const tLedger = await db.query(
      `select source_ref from public.bank_ledger
       where user_id=$1 and kind='h2h_win' and source_ref = $2`,
      [f.userId, `h2h_bank:trivia:${liveRoom}:m1`],
    );
    check(
      'live trivia finish awards bank',
      tLedger.rowCount === 1 && afterT === beforeT + WIN,
      JSON.stringify({ beforeT, afterT, rows: tLedger.rows }),
    );
  }

  console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAIL(s)`);
  process.exitCode = fails === 0 ? 0 : 1;
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  for (const u of users) {
    if (u?.userId) await admin.auth.admin.deleteUser(u.userId).catch(() => undefined);
  }
  await db.end().catch(() => undefined);
}
