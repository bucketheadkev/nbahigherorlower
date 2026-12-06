#!/usr/bin/env node
/**
 * Staging: two permanent accounts play a private Trivia 1v1 end-to-end.
 * Refuses production. Creates temp users; deletes at end.
 *
 *   node scripts/staging-h2h-trivia-test.mjs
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
const envFile = path.join(ROOT, '.env.staging.local');
if (!fs.existsSync(envFile)) {
  console.error('Missing .env.staging.local');
  process.exit(2);
}
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !anon || !service || !dbUrl.includes(STG)) {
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

async function makeUser(tag) {
  const email = `trivh2h-${tag}-${Date.now()}@example.com`;
  const password = `TrivH2h_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  return { userId: created.data.user.id, client, name: `T${tag}` };
}

const users = [];
try {
  await db.connect();
  const rpcProbe = await admin.rpc('h2h_trivia_state', { room_id: '00000000-0000-0000-0000-000000000000' });
  const missing =
    /could not find the function|PGRST202|schema cache/i.test(rpcProbe.error?.message || '') ||
    /does not exist/i.test(rpcProbe.error?.message || '');
  if (missing) {
    console.error(
      'Staging missing h2h_trivia_* RPCs. Paste supabase/admin/2026-12-05_H2H_TRIVIA_PASTE.sql first.',
    );
    process.exit(3);
  }

  const a = await makeUser('a');
  const b = await makeUser('b');
  users.push(a, b);

  const created = await a.client.rpc('create_room', {
    display_name: a.name,
    game_mode: 'trivia',
  });
  check('create trivia room', !created.error && created.data?.game_mode === 'trivia', created.error?.message);
  const roomId = created.data?.room_id;
  const roomCode = String(created.data?.room_code || '').toUpperCase();
  check('room code', Boolean(roomId && roomCode), roomCode);

  const classic = await a.client.rpc('create_room', {
    display_name: a.name,
    game_mode: 'classic',
  });
  check('classic still creatable', !classic.error && classic.data?.game_mode === 'classic', classic.error?.message);
  if (classic.data?.room_id) {
    try {
      await a.client.rpc('leave_room', { room_id: classic.data.room_id });
    } catch {
      /* ignore */
    }
  }

  const joined = await b.client.rpc('join_room', { room_code: roomCode, display_name: b.name });
  check('join trivia by code', !joined.error && joined.data?.room_id === roomId, joined.error?.message);

  const readyA = await a.client.rpc('set_player_ready', { room_id: roomId, ready: true });
  const readyB = await b.client.rpc('set_player_ready', { room_id: roomId, ready: true });
  check('both ready', !readyA.error && !readyB.error, readyA.error?.message || readyB.error?.message);

  // Auto-start or host start.
  if (!readyA.data?.started && !readyB.data?.started) {
    const start = await a.client.rpc('start_room', { room_id: roomId });
    check('host start_room', !start.error, start.error?.message);
  } else {
    check('auto-start on ready', true);
  }

  let stateA = (await a.client.rpc('h2h_trivia_state', { room_id: roomId })).data;
  let stateB = (await b.client.rpc('h2h_trivia_state', { room_id: roomId })).data;
  check('shared question', stateA?.question?.id && stateA.question.id === stateB?.question?.id, stateA?.question?.id);
  check('no correct index pre-reveal', stateA?.question?.correct_index == null, String(stateA?.question?.correct_index));
  check('same order', stateA?.current_q === 0 && stateB?.current_q === 0);

  // Play until finished: A picks 0, B picks 1. Reveal waits burn iterations, so loop generously.
  let answered = 0;
  let sawReveal = false;
  for (let step = 0; step < 60; step += 1) {
    stateA = (await a.client.rpc('h2h_trivia_state', { room_id: roomId })).data;
    if (stateA?.phase === 'finished') break;
    if (stateA?.phase === 'reveal') {
      sawReveal = true;
      if (stateA.question?.correct_index == null) {
        check('reveal exposes correct', false);
      }
      await new Promise((r) => setTimeout(r, 2300));
      continue;
    }
    const q = stateA?.current_q ?? 0;
    const ansA = await a.client.rpc('h2h_trivia_answer', {
      room_id: roomId,
      q_index: q,
      choice_index: 0,
    });
    const ansB = await b.client.rpc('h2h_trivia_answer', {
      room_id: roomId,
      q_index: q,
      choice_index: 1,
    });
    if (ansA.error && !/STALE|WRONG_PHASE|TURN_EXPIRED/i.test(ansA.error.message || '')) {
      check(`answer Q${q} A`, false, ansA.error.message);
      break;
    }
    if (ansB.error && !/STALE|WRONG_PHASE|TURN_EXPIRED/i.test(ansB.error.message || '')) {
      check(`answer Q${q} B`, false, ansB.error.message);
      break;
    }
    answered += 1;
    if (answered === 1) {
      const dup = await a.client.rpc('h2h_trivia_answer', {
        room_id: roomId,
        q_index: q,
        choice_index: 0,
      });
      check(
        'duplicate answer ignored',
        !dup.error || /STALE|WRONG_PHASE/i.test(dup.error.message || ''),
        dup.error?.message,
      );
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  check('answered all questions', answered >= 10, String(answered));
  check('saw at least one reveal', sawReveal);
  stateB = (await b.client.rpc('h2h_trivia_state', { room_id: roomId })).data;
  check('match finished', stateA?.phase === 'finished' && stateB?.phase === 'finished', stateA?.phase);
  check('winner set', stateA?.winner_player === 0 || stateA?.winner_player === 1 || stateA?.winner_player === 2);
  check('scores synced', stateA?.p1_score === stateB?.p1_score && stateA?.p2_score === stateB?.p2_score);

  // XP ledger — first finish grants once (win 150 / loss-tie 50).
  const xpA = await db.query(
    `select xp, source_ref from public.xp_grant_ledger
     where user_id = $1 and source_ref like $2`,
    [a.userId, `h2h_trivia:${roomId}:%`],
  );
  const xpB = await db.query(
    `select xp, source_ref from public.xp_grant_ledger
     where user_id = $1 and source_ref like $2`,
    [b.userId, `h2h_trivia:${roomId}:%`],
  );
  check('xp granted A', xpA.rows.length >= 1, JSON.stringify(xpA.rows));
  check('xp granted B', xpB.rows.length >= 1, JSON.stringify(xpB.rows));
  check(
    'xp amounts 50 or 150',
    [...xpA.rows, ...xpB.rows].every((r) => r.xp === 50 || r.xp === 150),
  );

  const remA = await a.client.rpc('h2h_trivia_rematch', { room_id: roomId });
  const remB = await b.client.rpc('h2h_trivia_rematch', { room_id: roomId });
  check('rematch both', !remA.error && !remB.error, remA.error?.message || remB.error?.message);
  stateA = (await a.client.rpc('h2h_trivia_state', { room_id: roomId })).data;
  check('rematch new match', stateA?.phase === 'question' && stateA?.match_seq >= 2, String(stateA?.match_seq));

  console.log(fails ? `\n${fails} FAIL(s)` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
} catch (err) {
  console.error(err);
  process.exit(1);
} finally {
  for (const u of users) {
    try {
      await admin.auth.admin.deleteUser(u.userId);
    } catch {
      /* ignore */
    }
  }
  try {
    await db.end();
  } catch {
    /* ignore */
  }
}
