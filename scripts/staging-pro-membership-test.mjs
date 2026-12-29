#!/usr/bin/env node
/**
 * Staging-only integration test for 1B RUN PRO: membership, rewards, XP, votes, player requests,
 * run submissions, Beat the Pro and Cash Cups, through the same RPCs the app calls. Creates and removes throwaway accounts.
 *
 *   node scripts/staging-pro-membership-test.mjs
 *
 * It replaces any challenge currently live on staging.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
const url = env.STAGING_SUPABASE_URL || '';
const anonKey = env.STAGING_SUPABASE_ANON_KEY || '';
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}
const pg = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'))('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, env.STAGING_SUPABASE_SERVICE_ROLE_KEY, options);
const SLOTS = ['PG', 'SG', 'SF', 'PF', 'C'];
const users = [];
const comps = [];
const votes = [];
const cups = [];
let passed = 0;
const pass = (s) => {
  passed += 1;
  console.log(`PASS ${s}`);
};
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];

async function makeUser(tag) {
  const email = `pro-test-${randomUUID()}@example.com`;
  const password = `T${randomUUID()}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  users.push(uid);
  const name = `pt_${tag}_${uid.slice(0, 6)}`;
  await db.query('INSERT INTO public.profiles (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username', [uid, name]);
  const client = createClient(url, anonKey, options);
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return {
    uid,
    name,
    call: async (fn, args) => {
      const { data, error } = await client.rpc(fn, args);
      if (error) throw new Error(error.message);
      return data;
    },
    client,
  };
}
const rejects = (p, re) => assert.rejects(p, (e) => re.test(e.message) || assert.fail(`expected ${re}, got: ${e.message}`));
const coins = async (u) => Number((await one('SELECT coalesce((SELECT balance FROM coin_accounts WHERE user_id = $1), 0) AS b', [u.uid])).b);
const bank = async (u) => Number((await one('SELECT coalesce((SELECT balance FROM bank_accounts WHERE user_id = $1), 0) AS b', [u.uid])).b);
const person = (id) => id.toLowerCase().replace(/^hist_[^_]+_[^_]+_/, '');

/** Boards strong enough for a $1B lineup, with five different leading players. */
async function strongBoards() {
  const { rows } = await db.query(`
    SELECT lower(p.team_id) AS team, p.era, p.player_id, s.slot, classic_seat_value(p.player_id, s.slot)::float8 AS value
    FROM franchise_player_pool p CROSS JOIN LATERAL unnest(p.eligible) s(slot)
    ORDER BY value DESC NULLS LAST LIMIT 900`);
  const used = new Set();
  const teams = new Set();
  return SLOTS.map((slot) => {
    const top = rows.find((r) => r.slot === slot && !used.has(person(r.player_id)) && !teams.has(`${r.team}${r.era}`));
    used.add(person(top.player_id));
    teams.add(`${top.team}${top.era}`);
    return top;
  });
}

async function boardValues(team, era) {
  const { rows } = await db.query(`
    SELECT player_id, slot, value::float8 AS value FROM _btp_board_values($1::jsonb) ORDER BY 3 DESC, 1`,
    [JSON.stringify([{ boards: [{ team: team.toLowerCase(), era }] }])]);
  return rows;
}

/** Points the current server spin at a chosen board (test seeding; the RPC flow around it is real). */
async function aim(session, board) {
  await db.query('UPDATE classic_run_sessions SET spin_team = $2, spin_era = $3 WHERE id = $1', [session, board.team, board.era]);
  await db.query(`
    UPDATE classic_run_actions a SET result = a.result || jsonb_build_object('spin_team', upper($2::text), 'spin_era', $3::text)
    WHERE a.session_id = $1 AND (a.result ->> 'spin_seq')::int = (SELECT spin_seq FROM classic_run_sessions WHERE id = $1)
      AND a.kind IN ('spin', 'reroll_team', 'reroll_era')`, [session, board.team, board.era]);
}

/** Plays a Classic run. `weaken`: which round takes a lesser player, so the run can be beaten. */
async function playRun(u, boards, { weaken = 0, reroll = null, paid = false, perk = false } = {}) {
  const session = await u.call('classic_run_begin');
  for (const [i, board] of boards.entries()) {
    await u.call('classic_spin', { p_session: session, p_action_id: `spin_${randomUUID()}` });
    await aim(session, { team: 'det', era: '1990s' });
    if (perk && i === 0) {
      await db.query(`SELECT coin_post($1, 500, 'admin_adjustment', $2, '{}'::jsonb)`, [u.uid, `pro-test:${randomUUID()}`]);
      await u.call('classic_perk_activate', { p_session: session, p_perk: 'xray', p_action_id: `perk_${randomUUID()}` });
    }
    if (reroll === i) {
      await u.call('classic_boost_reroll', { p_session: session, p_kind: 'reroll_team', p_action_id: `rr_${randomUUID()}` });
      if (paid) {
        await db.query(`SELECT coin_post($1, 500, 'admin_adjustment', $2, '{}'::jsonb)`, [u.uid, `pro-test:${randomUUID()}`]);
        await u.call('classic_boost_reroll', { p_session: session, p_kind: 'reroll_team', p_action_id: `rr_${randomUUID()}` });
      }
    }
    await aim(session, board);
    const options = (await boardValues(board.team, board.era)).filter((v) => v.slot === board.slot);
    const choice = weaken === i ? options[1] : options[0];
    await u.call('classic_pick_commit', {
      p_session: session, p_player_id: choice.player_id, p_slot: board.slot, p_action_id: `pick_${randomUUID()}`,
    });
  }
  const res = await u.call('classic_run_submit', { p_session: session });
  return { session, value: res.verified_value };
}

/** Plays an attempt. pickRank 0 = best at that seat. Stops before the last pick when asked. */
async function playAttempt(u, comp, boards, { weak = false, stopBeforeLast = false, reroll = null } = {}) {
  let a = await u.call('btp_attempt_begin', { p_competition: comp });
  for (const [i, board] of boards.entries()) {
    a = await u.call('btp_attempt_spin', { p_attempt: a.id });
    if (reroll === i) {
      assert.equal(a.reroll, 'team', 'the original reroll is offered in the same round');
      a = await u.call('btp_attempt_reroll', { p_attempt: a.id, p_kind: 'team' });
    }
    assert.equal(a.board.team, board.team.toUpperCase());
    assert.equal(a.board.era, board.era);
    assert.equal(a.reroll, null);
    assert.ok(a.picks.every((p) => !('value' in p)), 'values stay hidden while drafting');
    const options = (await boardValues(board.team, board.era)).filter((v) => v.slot === board.slot);
    const choice = weak ? options[options.length - 1] : options[0];
    const pick = { p_attempt: a.id, p_player_id: choice.player_id, p_slot: board.slot };
    if (stopBeforeLast && i === 4) return pick;
    a = await u.call('btp_attempt_pick', pick);
  }
  return a;
}

async function live() {
  const row = await one(`SELECT id FROM btp_competitions WHERE status = 'live'`);
  if (row) comps.push(row.id);
  return row?.id;
}

await db.connect();
try {
  const [pro, bea, cal, admin1] = [await makeUser('pro'), await makeUser('bea'), await makeUser('cal'), await makeUser('adm')];
  await db.query(`INSERT INTO staff_roles (user_id, role) VALUES ($1, 'developer'), ($2, 'admin')`, [pro.uid, admin1.uid]);

  // --- Access ---------------------------------------------------------------
  const guest = createClient(url, anonKey, options);
  for (const [fn, args] of [['pro_state'], ['pro_claim_daily'], ['pro_dev_action', { p_action: 'activate' }], ['btp_submit_run', { p_session: randomUUID() }]]) {
    assert.ok((await guest.rpc(fn, args)).error, `${fn} must refuse signed-out callers`);
  }
  assert.equal((await guest.rpc('btp_state')).error, null, 'anyone can watch Beat the Pro');
  await rejects(bea.call('pro_dev_action', { p_action: 'activate' }), /developer_required/);
  for (const [fn, args] of [
    ['_iap_apply_transaction', { p_user: bea.uid, p_transaction_id: 'hack-1', p_product_id: 'com.1brun.pro.monthly', p_original_transaction_id: null, p_environment: 'Production', p_expires_at: '2099-01-01' }],
    ['coin_grant_iap', { p_user: bea.uid, p_transaction_id: 'hack-1', p_product_id: 'com.1brun.pro.monthly', p_expires_at: '2099-01-01' }],
    ['_btp_tick'], ['_is_pro', { p_uid: bea.uid }], ['iap_sync_subscription', { p_original_transaction_id: 'x', p_auto_renew: true, p_status: 'active' }],
  ]) {
    assert.ok((await bea.client.rpc(fn, args)).error, `${fn} must not be callable`);
  }
  for (const t of ['btp_competitions', 'btp_values', 'btp_attempts', 'staff_roles', 'app_environment', 'front_office_requests', 'iap_subscriptions']) {
    const r = await bea.client.from(t).select('*').limit(1);
    assert.ok(r.error || r.data.length === 0, `${t} must not be readable`);
  }
  pass('clients can reach only the public membership calls');

  // --- Nonmember ------------------------------------------------------------
  let s = await bea.call('pro_state');
  assert.equal(s.active, false);
  assert.equal(s.dev_tools, false);
  assert.equal(s.is_admin, false);
  await rejects(bea.call('pro_claim_daily'), /pro_required/);
  await rejects(bea.call('front_office_submit', { p_player_name: 'Test Man', p_team: 'BOS', p_era: '1990s', p_position: 'PG', p_value: 5e7 }), /pro_required/);
  pass('a nonmember gets no benefits');

  // --- Activation, welcome, daily ------------------------------------------
  const before = await coins(pro);
  s = await pro.call('pro_dev_action', { p_action: 'activate' });
  assert.equal(s.active, true);
  assert.equal(s.auto_renew, true);
  assert.equal(s.simulated, true);
  assert.equal(s.welcome_coins, 1000);
  assert.equal(await coins(pro), before + 1000);
  await rejects(pro.call('pro_dev_action', { p_action: 'activate' }), /already_active/);
  let ent = await pro.call('get_my_entitlements');
  assert.equal(ent.remove_ads, true);
  assert.equal(ent.remove_ads_lifetime, false);
  pass('activation grants membership, ad removal and 1,000 welcome coins once');

  const claims = await Promise.all(Array.from({ length: 6 }, () => pro.call('pro_claim_daily')));
  assert.equal(claims.reduce((n, c) => n + c.granted, 0), 100);
  assert.equal(await coins(pro), before + 1100);
  s = await pro.call('pro_state');
  assert.equal(s.daily.claimed, true);
  const resets = Date.parse(s.daily.resets_at) - Date.parse(s.server_now);
  assert.ok(resets > 0 && resets <= 25 * 3600e3);
  await db.query(`UPDATE coin_ledger SET source_ref = 'pro_daily:2020-01-01' WHERE user_id = $1 AND kind = 'pro_daily'`, [pro.uid]);
  assert.equal((await pro.call('pro_claim_daily')).granted, 100);
  pass('daily coins pay 100 once per day, even with simultaneous taps');

  // --- XP -------------------------------------------------------------------
  const boards = await strongBoards();
  const proRun = await playRun(pro, boards, { weaken: 0, reroll: 2 });
  const beaRun = await playRun(bea, boards, { weaken: 0 });
  assert.ok(proRun.value >= 1e9, `seeded run is a $1B run (${proRun.value})`);
  const xpOf = async (u) => Number((await one(`SELECT sum(xp) AS x FROM xp_grant_ledger WHERE user_id = $1 AND kind = 'classic_run'`, [u.uid])).x);
  assert.equal(await xpOf(bea), 250);
  assert.equal(await xpOf(pro), 500);
  const grant = (u, kind) => one(`SELECT _xp_grant($1, 100, $2, $3) AS x`, [u.uid, kind, `t:${kind}`]).then((r) => r.x);
  assert.deepEqual([await grant(pro, 'h2h_match'), await grant(pro, 'trivia_run'), await grant(pro, 'daily_login')], [200, 200, 100]);
  assert.equal(await grant(bea, 'h2h_match'), 100);
  pass('Classic, 1v1 and Trivia XP double for members only; fixed daily rewards do not');

  // --- Votes ----------------------------------------------------------------
  const { player_id: votee } = await one(`SELECT v.player_id FROM classic_player_seat_values v WHERE v.player_id LIKE 'hist%'
    AND NOT EXISTS (SELECT 1 FROM community_vote_tallies t WHERE t.player_id = v.player_id) ORDER BY random() LIMIT 1`);
  votes.push(votee);
  const v1 = await pro.call('community_vote_cast', { p_player_id: votee, p_direction: 'raise' });
  assert.deepEqual([v1.raise, v1.lower, v1.total], [10, 0, 10]);
  const v2 = await bea.call('community_vote_cast', { p_player_id: votee, p_direction: 'lower' });
  assert.deepEqual([v2.raise, v2.lower, v2.total], [10, 1, 11]);
  const again = await pro.call('community_vote_cast', { p_player_id: votee, p_direction: 'raise' });
  assert.equal(again.error, 'already_voted');
  assert.equal(again.total, 11);
  assert.ok(Number((await one('SELECT value_at_first_vote AS v FROM community_vote_tallies WHERE player_id = $1', [votee])).v) > 0);
  pass('a member vote counts 10, a regular vote counts 1, and neither repeats');

  // --- Solver ---------------------------------------------------------------
  for (let n = 0; n < 12; n += 1) {
    const picks = (await db.query(`SELECT lower(team_id) AS team, era FROM franchise_player_pool GROUP BY 1, 2 ORDER BY random() LIMIT 5`)).rows;
    // Repeat a board now and then, so the same people show up in several rounds.
    if (n % 3 === 0) picks[4] = picks[0];
    if (n % 4 === 0) picks[3] = picks[0];
    const rounds = picks.map((p) => ({ boards: [p] }));
    const got = (await one('SELECT _btp_best($1::jsonb) AS b', [JSON.stringify(rounds)])).b;
    const lists = [];
    for (const p of picks) lists.push(await boardValues(p.team, p.era));
    let best = -1;
    const walk = (r, slots, people, total) => {
      if (r === 5) {
        best = Math.max(best, total);
        return;
      }
      const perSlot = {};
      for (const v of lists[r]) {
        if (slots.has(v.slot) || people.has(person(v.player_id))) continue;
        // Six deep per seat is exhaustive: at most four people can already be taken.
        if ((perSlot[v.slot] = (perSlot[v.slot] ?? 0) + 1) > (n % 3 === 0 || n % 4 === 0 ? 5 : 2)) continue;
        walk(r + 1, new Set([...slots, v.slot]), new Set([...people, person(v.player_id)]), total + v.value);
      }
    };
    walk(0, new Set(), new Set(), 0);
    assert.equal(got ? Number(got.total) : -1, best);
  }
  pass('the lineup solver behind the developer win button matches a brute-force search');

  // --- Submissions ----------------------------------------------------------
  let sub;
  let chk = await bea.call('btp_check_run', { p_session: beaRun.session });
  assert.deepEqual([chk.eligible, chk.pro], [true, false]);
  await rejects(bea.call('btp_submit_run', { p_session: beaRun.session }), /pro_required/);
  await rejects(pro.call('btp_submit_run', { p_session: beaRun.session }), /not_verified/);
  const perfect = await playRun(pro, boards, { weaken: -1 });
  const paidRun = await playRun(pro, boards, { weaken: 1, reroll: 1, paid: true });
  const perkRun = await playRun(pro, boards, { weaken: 1, perk: true });
  sub = await pro.call('btp_submit_run', { p_session: perfect.session });
  assert.equal(sub.status, 'pending', 'the best possible lineup is as welcome as any other');
  await rejects(pro.call('btp_submit_run', { p_session: paidRun.session }), /paid_rerolls/);
  await rejects(pro.call('btp_submit_run', { p_session: perkRun.session }), /perks_used/);
  await rejects(pro.call('btp_submit_run', { p_session: randomUUID() }), /not_verified/);
  const second = await playRun(pro, boards, { weaken: 1 });
  sub = await pro.call('btp_submit_run', { p_session: second.session });
  sub = await pro.call('btp_submit_run', { p_session: proRun.session });
  assert.equal(sub.status, 'pending');
  assert.equal(sub.value, proRun.value);
  const { n: active } = await one(`SELECT count(*)::int AS n FROM btp_submissions WHERE user_id = $1 AND status = 'pending'`, [pro.uid]);
  assert.equal(active, 1);
  pass('only verified, perk-free runs are accepted, one pending at a time, replaceable');

  // --- The shared run picker -------------------------------------------------
  let list = await pro.call('btp_my_runs');
  const inList = (r) => list.runs.find((x) => x.session_id === r.session);
  assert.equal(list.pro, true);
  assert.equal(list.active.session_id, proRun.session);
  assert.deepEqual([inList(proRun).eligible, inList(proRun).value, inList(proRun).lineup.length], [true, proRun.value, 5]);
  assert.deepEqual([inList(paidRun).reason, inList(perkRun).reason], ['paid_rerolls', 'perks_used']);
  assert.equal(inList(perkRun).lineup.length, 5);
  list = await bea.call('btp_my_runs', { p_session: beaRun.session });
  assert.deepEqual([list.pro, list.active, list.runs.length, list.runs[0].eligible], [false, null, 1, true]);
  assert.equal((await cal.call('btp_my_runs', { p_session: beaRun.session })).runs.length, 0, 'nobody sees another player\'s runs');
  assert.ok((await guest.rpc('btp_my_runs')).error);
  pass('every player can browse their own eligible runs; only members can submit one');

  // --- Daily draw -----------------------------------------------------------
  await db.query('BEGIN');
  try {
    await db.query("UPDATE btp_competitions SET status = 'void' WHERE status = 'live'");
    await db.query('UPDATE btp_competitions SET ends_at = now() WHERE ends_at > now()');
    await db.query("UPDATE btp_submissions SET status = 'withdrawn' WHERE status = 'pending' AND user_id <> $1", [pro.uid]);
    const draws = async () => (await one('SELECT count(*)::int AS n FROM btp_draws')).n;
    const liveNow = () => one("SELECT * FROM btp_competitions WHERE status = 'live'");
    const before = await draws();
    await db.query('SELECT _btp_tick()');
    assert.equal(await liveNow(), undefined, 'submitting never starts a competition by itself');
    let state = (await one('SELECT btp_state() AS s')).s;
    assert.equal(state.competition, null);
    assert.equal(state.entrants, 1);
    const wait = Date.parse(state.next_draw_at) - Date.parse(state.server_now);
    assert.ok(wait > 0 && wait <= 864e5);
    // Pretend the scheduled time was ten seconds ago.
    await db.query("CREATE OR REPLACE FUNCTION public._btp_slot(p_at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT now() - interval '10 seconds' $$");
    await db.query('SAVEPOINT drawn');
    await db.query('SELECT _btp_tick()');
    let c = await liveNow();
    assert.equal(c.pro_user_id, pro.uid);
    assert.deepEqual([Number(c.prize), Number(c.defense_prize), c.best_total], [5e7, 1e8, null]);
    assert.equal(c.ends_at - c.starts_at, 864e5, 'exactly 24 hours');
    assert.equal(await draws(), before + 1);
    await db.query("UPDATE btp_competitions SET status = 'void' WHERE id = $1", [c.id]);
    await db.query("UPDATE btp_submissions SET status = 'pending' WHERE id = $1", [c.submission_id]);
    await db.query('SELECT _btp_tick()');
    assert.equal(await liveNow(), undefined, 'one draw per day, whatever happens');
    await db.query('ROLLBACK TO drawn');
    await db.query("UPDATE iap_transactions SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [pro.uid]);
    await db.query('SELECT _btp_tick()');
    assert.equal(await liveNow(), undefined, 'a lapsed member is never drawn');
    assert.equal((await one('SELECT status FROM btp_submissions WHERE user_id = $1 AND session_id = $2', [pro.uid, proRun.session])).status, 'pending');
  } finally {
    await db.query('ROLLBACK');
  }
  const slots = await one(`SELECT _btp_slot('2026-07-01 16:59:59+00') a, _btp_slot('2026-07-01 17:00:00+00') b,
    _btp_next_slot('2026-07-01 17:00:00+00') c, _btp_next_slot('2026-07-01 17:00:01+00') d`);
  assert.deepEqual(Object.values(slots).map((x) => x.toISOString().slice(0, 13)), ['2026-06-30T17', '2026-07-01T17', '2026-07-01T17', '2026-07-02T17']);
  pass('one random draw a day at the scheduled time, exactly 24 hours long, current members only');

  // --- Live challenge -------------------------------------------------------
  await pro.call('pro_dev_action', { p_action: 'btp_feature_mine' });
  const comp = await live();
  let st = await bea.call('btp_state');
  assert.equal(st.competition.pro, pro.name);
  assert.equal(st.competition.target, proRun.value);
  assert.deepEqual([st.competition.prize, st.competition.defense_prize], [5e7, 1e8]);
  assert.ok(!('pro_lineup' in st.competition), 'original picks stay hidden');
  assert.equal(JSON.stringify(st).includes('hist_'), false);
  const left = Date.parse(st.competition.ends_at) - Date.parse(st.server_now);
  assert.ok(Math.abs(left - 86400e3) < 60e3);
  await rejects(pro.call('btp_attempt_begin', { p_competition: comp }), /own_run/);
  await rejects(pro.call('btp_submit_run', { p_session: second.session }), /submission_live/);
  assert.ok((await guest.rpc('btp_attempt_begin', { p_competition: comp })).error);
  pass('the challenge shows the target and hides the picks; the member cannot play their own run');

  const first = await playAttempt(bea, comp, boards, { weak: true, reroll: 2 });
  assert.equal(first.status, 'short');
  assert.ok(first.total < proRun.value);
  assert.ok(first.picks.every((p) => p.value > 0));
  let open = await bea.call('btp_attempt_begin', { p_competition: comp });
  assert.equal(open.attempt_no, 2);
  assert.equal((await bea.call('btp_attempt_begin', { p_competition: comp })).id, open.id, 'an open attempt resumes');
  await rejects(bea.call('btp_attempt_pick', { p_attempt: open.id, p_player_id: 'x', p_slot: 'PG' }), /no_spin/);
  open = await bea.call('btp_attempt_spin', { p_attempt: open.id });
  await rejects(bea.call('btp_attempt_reroll', { p_attempt: open.id, p_kind: 'team' }), /reroll_unavailable/);
  const foreign = (await boardValues(boards[1].team, boards[1].era))[0];
  await rejects(bea.call('btp_attempt_pick', { p_attempt: open.id, p_player_id: foreign.player_id, p_slot: foreign.slot }), /invalid_pick/);
  await rejects(cal.call('btp_attempt_spin', { p_attempt: open.id }), /attempt_not_found/);
  const flex = (await boardValues(boards[0].team, boards[0].era)).find((v, _i, all) => all.filter((x) => x.player_id === v.player_id).length > 1);
  const seats = (await boardValues(boards[0].team, boards[0].era)).filter((v) => v.player_id === flex.player_id).map((v) => v.slot);
  const pickArgs = { p_attempt: open.id, p_player_id: flex.player_id, p_slot: seats[0] };
  open = await bea.call('btp_attempt_pick', pickArgs);
  assert.equal((await bea.call('btp_attempt_pick', pickArgs)).picks.length, 1, 'a retried pick counts once');
  open = await bea.call('btp_attempt_move', { p_attempt: open.id, p_from: seats[0], p_to: seats[1] });
  assert.equal(open.picks[0].slot, seats[1]);
  await rejects(bea.call('btp_attempt_move', { p_attempt: open.id, p_from: seats[1], p_to: seats[1] }), /invalid_move/);
  await bea.call('btp_attempt_forfeit', { p_attempt: open.id });
  pass('attempts replay the same rounds and reroll, validate every pick, resume, and allow seat moves');

  // --- Ties ------------------------------------------------------------------
  const tieArgs = await playAttempt(cal, comp, boards, { stopBeforeLast: true, reroll: 2 });
  const cap = Number((await one('SELECT _btp_best(rounds) AS b FROM btp_competitions WHERE id = $1', [comp])).b.total);
  const soFar = Number((await one("SELECT (SELECT sum((p ->> 'value')::bigint) FROM jsonb_array_elements(picks) p) AS t FROM btp_attempts WHERE id = $1", [tieArgs.p_attempt])).t);
  const lastValue = (await boardValues(boards[4].team, boards[4].era)).find((v) => v.player_id === tieArgs.p_player_id && v.slot === tieArgs.p_slot).value;
  assert.ok(soFar + lastValue <= cap);
  await db.query('UPDATE btp_competitions SET target = $2 WHERE id = $1', [comp, soFar + lastValue]);
  const tied = await cal.call('btp_attempt_pick', tieArgs);
  assert.deepEqual([tied.status, tied.total], ['short', soFar + lastValue]);
  assert.equal(await live(), comp);
  await db.query('UPDATE btp_competitions SET target = $2 WHERE id = $1', [comp, proRun.value]);
  pass('matching the target exactly is not a win');

  // --- Simultaneous winners -------------------------------------------------
  const bankBefore = [await bank(bea), await bank(cal), await bank(pro)];
  const lastBea = await playAttempt(bea, comp, boards, { stopBeforeLast: true, reroll: 2 });
  const lastCal = await playAttempt(cal, comp, boards, { stopBeforeLast: true, reroll: 2 });
  const finals = await Promise.all([bea.call('btp_attempt_pick', lastBea), cal.call('btp_attempt_pick', lastCal)]);
  assert.deepEqual(finals.map((f) => f.status).sort(), ['late', 'won']);
  const won = finals[0].status === 'won' ? 0 : 1;
  const winner = [bea, cal][won];
  assert.equal(await bank(winner), bankBefore[won] + 5e7);
  assert.equal(finals[won].bank_balance, await bank(winner));
  assert.equal(await bank([cal, bea][won]), bankBefore[1 - won]);
  assert.equal(await bank(pro), bankBefore[2]);
  assert.equal((await winner.call('btp_attempt_pick', [lastBea, lastCal][won])).status, 'won');
  assert.equal(await bank(winner), bankBefore[won] + 5e7, 'a retry never pays again');
  const { peak } = await one('SELECT peak_balance::float8 AS peak FROM bank_accounts WHERE user_id = $1', [winner.uid]);
  assert.ok(peak >= 5e7, 'the prize counts toward the Bank leaderboard');
  st = await cal.call('btp_state');
  assert.equal(st.competition.status, 'won');
  assert.equal(st.competition.winner.name, winner.name);
  assert.equal(st.competition.winner.lineup.length, 5);
  assert.equal(st.competition.pro_lineup.length, 5);
  await rejects(cal.call('btp_attempt_begin', { p_competition: comp }), /competition_closed/);
  pass('two winning lineups at once: one winner, one $50M payout, challenge closed, lineups revealed');

  // --- Attempt limit --------------------------------------------------------
  await rejects(pro.call('btp_submit_run', { p_session: proRun.session }), /already_featured/);
  await pro.call('btp_submit_run', { p_session: second.session });
  st = await bea.call('btp_state');
  assert.equal(st.competition.id, comp, 'the next challenge waits for the next draw');
  assert.equal(Date.parse(st.next_draw_at) >= Date.parse(st.competition.ends_at), true);
  await pro.call('pro_dev_action', { p_action: 'btp_next' });
  await rejects(pro.call('pro_dev_action', { p_action: 'btp_next' }), /competition_running/);
  // Another member's pending run may be drawn; this test needs its own.
  await db.query(`UPDATE btp_competitions SET status = 'void' WHERE status = 'live' AND pro_user_id IS DISTINCT FROM $1`, [pro.uid]);
  let comp2 = await live();
  if (!comp2) {
    await pro.call('pro_dev_action', { p_action: 'btp_feature_mine' });
    comp2 = await live();
  }
  for (let n = 0; n < 3; n += 1) assert.equal((await playAttempt(bea, comp2, boards, { weak: true })).status, 'short');
  await rejects(bea.call('btp_attempt_begin', { p_competition: comp2 }), /no_attempts_left/);
  st = await bea.call('btp_state');
  assert.deepEqual([st.attempts_used, st.competition.attempts], [3, 3]);
  pass('three attempts per account, then no more');

  // --- Defended -------------------------------------------------------------
  const proBank = await bank(pro);
  const late = await playAttempt(cal, comp2, boards, { stopBeforeLast: true });
  await db.query('UPDATE btp_competitions SET ends_at = now() WHERE id = $1', [comp2]);
  await Promise.all([bea.call('btp_state'), cal.call('btp_state'), pro.call('btp_state'), cal.call('btp_attempt_pick', late)]);
  assert.equal((await one('SELECT status FROM btp_competitions WHERE id = $1', [comp2])).status, 'defended');
  assert.equal(await bank(pro), proBank + 1e8);
  await pro.call('pro_dev_action', { p_action: 'btp_expire' });
  assert.equal(await bank(pro), proBank + 1e8);
  const { n: paid } = await one(`SELECT count(*)::int AS n FROM bank_ledger WHERE source_ref = ANY ($1)`, [[`btp:${comp}`, `btp:${comp2}`]]);
  assert.equal(paid, 2);
  s = await pro.call('pro_state');
  assert.equal(s.submissions[0].competition.payout, 1e8);
  pass('unbeaten after 24 hours pays the member $100M once; a late winning lineup pays nothing');

  // --- Developer shortcuts --------------------------------------------------
  await pro.call('pro_dev_action', { p_action: 'btp_feature_rival' });
  const rival = await live();
  st = await pro.call('btp_state');
  assert.equal(st.competition.pro, 'Test Pro');
  const b4 = await bank(pro);
  await pro.call('pro_dev_action', { p_action: 'btp_win' });
  assert.equal(await bank(pro), b4 + 5e7);
  assert.ok(rival);
  pass('developer controls run both outcomes through the normal payout');

  // --- Player requests ------------------------------------------------------
  const ask = { p_player_name: '  Zed   Testerson ', p_team: 'BOS', p_era: '1990s', p_position: 'pg', p_value: 55e6, p_reasoning: 'Sixth man' };
  const req = await pro.call('front_office_submit', ask);
  assert.deepEqual([req.player_name, req.team_id, req.status], ['Zed Testerson', 'BOS', 'pending']);
  await rejects(pro.call('front_office_submit', ask), /duplicate_request/);
  await rejects(pro.call('front_office_submit', { ...ask, p_team: 'ZZZ' }), /invalid_team/);
  await rejects(pro.call('front_office_submit', { ...ask, p_player_name: '<b>x</b>' }), /invalid_name/);
  await rejects(pro.call('front_office_submit', { ...ask, p_player_name: 'Larry Bird', p_era: '1980s', p_position: 'SF' }), /already_in_game/);
  await rejects(pro.call('front_office_admin_list'), /admin_required/);
  await rejects(pro.call('front_office_admin_review', { p_id: req.id, p_decision: 'approved' }), /admin_required/);
  const { n: pool } = await one('SELECT count(*)::int AS n FROM franchise_player_pool');
  const queue = await admin1.call('front_office_admin_list');
  assert.ok(queue.requests.some((r) => r.id === req.id && r.username === pro.name));
  await admin1.call('front_office_admin_review', { p_id: req.id, p_decision: 'declined', p_note: 'Not enough games' });
  const mine = await pro.call('front_office_list');
  assert.deepEqual([mine[0].status, mine[0].review_note], ['declined', 'Not enough games']);
  await admin1.call('front_office_admin_review', { p_id: req.id, p_decision: 'approved' });
  assert.equal((await one('SELECT count(*)::int AS n FROM franchise_player_pool')).n, pool);
  assert.equal((await pro.call('pro_state')).front_office.approved, 1);
  assert.deepEqual(await bea.call('front_office_list'), []);
  const board = async (client, args) => {
    const { data, error } = await client.rpc('player_requests_public', args);
    if (error) throw new Error(error.message);
    return data.requests.find((r) => r.id === req.id);
  };
  const seen = await board(guest);
  assert.deepEqual([seen.status, seen.mine, 'reasoning' in seen, 'user_id' in seen], ['approved', false, false, false]);
  assert.equal((await board(pro.client)).mine, true);
  assert.equal(await board(guest, { p_status: 'declined' }), undefined);
  await rejects(bea.call('front_office_admin_hide', { p_id: req.id, p_hidden: true }), /admin_required/);
  await admin1.call('front_office_admin_hide', { p_id: req.id, p_hidden: true });
  assert.equal(await board(guest), undefined);
  assert.equal((await pro.call('front_office_list')).some((r) => r.id === req.id), true);
  pass('requests are public to read, private about who and why, reviewed and hidden only by admins');

  // --- Cash Cups ------------------------------------------------------------
  assert.deepEqual((await guest.rpc('cash_cups_state')).data.cups.filter((c) => !c.slug.startsWith('test-')), [], 'no event is live');
  const cup = (await one(`INSERT INTO cash_cups (slug, title, mode, status, entry_opens_at, starts_at, ends_at, entry_fee_coins, max_entries, prizes)
    VALUES ($1, 'Test Cup', 'classic', 'published', now() - interval '1 hour', now() + interval '1 hour', now() + interval '2 hours', 200, 2, $2) RETURNING id`,
    [`test-${randomUUID().slice(0, 8)}`, JSON.stringify([{ from: 1, to: 1, bank: 25e6, avatar: 'test-cup' }])])).id;
  cups.push(cup);
  await rejects(bea.call('cash_cup_enter', { p_cup: cup }), /entries_closed/);
  assert.equal((await one('SELECT entries_enabled AS e FROM cash_cups_settings')).e, false);
  await db.query('BEGIN');
  try {
    const as = (u) => db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: u.uid, role: 'authenticated' })]);
    const refused = async (sql, args, re) => {
      await db.query('SAVEPOINT x');
      await rejects(db.query(sql, args), re);
      await db.query('ROLLBACK TO x');
    };
    await db.query('UPDATE cash_cups_settings SET entries_enabled = true');
    await db.query('DELETE FROM coin_accounts WHERE user_id = $1', [admin1.uid]);
    await as(admin1);
    await db.query("SELECT bank_post($1, 900000000, 'admin_adjustment', 'cup-test', '{}')", [admin1.uid]);
    await refused('SELECT cash_cup_enter($1)', [cup], /insufficient_coins/);
    const start = {};
    for (const u of [bea, cal]) {
      await db.query("SELECT coin_post($1, 500, 'admin_adjustment', $2, '{}')", [u.uid, `cup:${randomUUID()}`]);
      start[u.uid] = [await coins(u), await bank(u)];
      await as(u);
      await db.query('SELECT cash_cup_enter($1)', [cup]);
      await db.query('SELECT cash_cup_enter($1)', [cup]);
      assert.deepEqual([await coins(u), await bank(u)], [start[u.uid][0] - 200, start[u.uid][1]], 'coins pay the fee, once; Bank Money is untouched');
    }
    await as(pro);
    await refused('SELECT cash_cup_enter($1)', [cup], /cup_full/);
    await db.query('SAVEPOINT entered');
    assert.equal((await one('SELECT _cash_cup_cancel($1) AS n', [cup])).n, 2);
    assert.equal((await one('SELECT _cash_cup_cancel($1) AS n', [cup])).n, 0);
    assert.equal(await coins(bea), start[bea.uid][0]);
    await db.query('ROLLBACK TO entered');
    await db.query("UPDATE cash_cups SET starts_at = now() - interval '30 minutes' WHERE id = $1", [cup]);
    await db.query('SELECT _cash_cup_score($1, $2, 900), _cash_cup_score($1, $3, 800), _cash_cup_score($1, $2, 100)', [cup, bea.uid, cal.uid]);
    assert.equal((await one('SELECT _cash_cup_settle($1) AS n', [cup])).n, 0, 'nothing pays before the end');
    await db.query("UPDATE cash_cups SET ends_at = now() - interval '1 second' WHERE id = $1", [cup]);
    assert.equal((await one('SELECT _cash_cup_settle($1) AS n', [cup])).n, 1);
    assert.equal((await one('SELECT _cash_cup_settle($1) AS n', [cup])).n, 0);
    assert.deepEqual([await bank(bea), await bank(cal)], [start[bea.uid][1] + 25e6, start[cal.uid][1]]);
    assert.equal((await one('SELECT count(*)::int AS n FROM avatar_grants WHERE user_id = $1', [bea.uid])).n, 1);
  } finally {
    await db.query('ROLLBACK');
  }
  pass('Cash Cups are off; when switched on, coins pay entry once, refunds and prizes post once');

  // --- Cancel, renew, expire, lifetime No Ads -------------------------------
  s = await pro.call('pro_dev_action', { p_action: 'cancel' });
  assert.deepEqual([s.active, s.auto_renew], [true, false]);
  const until = Date.parse(s.until);
  s = await pro.call('pro_dev_action', { p_action: 'renew' });
  assert.ok(Date.parse(s.until) > until + 27 * 864e5);
  assert.deepEqual([s.auto_renew, s.welcome_coins], [true, 0]);
  s = await pro.call('pro_dev_action', { p_action: 'expire' });
  assert.equal(s.active, false);
  ent = await pro.call('get_my_entitlements');
  assert.deepEqual([ent.pro_active, ent.remove_ads], [false, false]);
  await rejects(pro.call('pro_claim_daily'), /pro_required/);
  await rejects(pro.call('btp_submit_run', { p_session: second.session }), /pro_required/);
  const iap = async (args) => {
    const { data, error } = await admin.rpc('coin_grant_iap', args);
    if (error) throw new Error(error.message);
    return data;
  };
  const digits = () => String(Math.floor(Math.random() * 9e14) + 1e14);
  const tx = (u, product, extra = {}) => ({ p_user: u.uid, p_transaction_id: digits(), p_product_id: product, p_environment: 'Sandbox', ...extra });
  await iap(tx(pro, 'com.1brun.removeads'));
  await pro.call('pro_dev_action', { p_action: 'activate' });
  await pro.call('pro_dev_action', { p_action: 'expire' });
  ent = await pro.call('get_my_entitlements');
  assert.deepEqual([ent.pro_active, ent.remove_ads, ent.remove_ads_lifetime], [false, true, true]);
  pass('cancel keeps the paid period, renew extends it, expiry ends benefits, lifetime No Ads stays');

  // --- Welcome bonus abuse, refunds, Apple path -----------------------------
  const { n: welcomes } = await one(`SELECT count(*)::int AS n FROM coin_ledger WHERE user_id = $1 AND kind = 'pro_welcome'`, [pro.uid]);
  assert.equal(welcomes, 1, 'resubscribing never repeats the welcome coins');
  await pro.call('pro_dev_action', { p_action: 'reset_rewards' });
  s = await pro.call('pro_dev_action', { p_action: 'activate' });
  assert.equal(s.welcome_coins, 1000);
  assert.equal(s.daily.claimed, false);

  const month = new Date(Date.now() + 30 * 864e5).toISOString();
  const original = digits();
  const sale = tx(cal, 'com.1brun.pro.monthly', { p_original_transaction_id: original, p_expires_at: month });
  const calBefore = await coins(cal);
  const sold = await iap(sale);
  assert.deepEqual([sold.granted, sold.pro_active], [1000, true]);
  assert.equal((await iap(sale)).granted, 0);
  await rejects(iap({ ...sale, p_user: bea.uid }), /iap_account_mismatch/);
  await rejects(iap(tx(bea, 'com.1brun.pro.monthly', { p_original_transaction_id: original, p_expires_at: month })), /iap_account_mismatch/);
  await rejects(iap(tx(bea, 'com.1brun.pro.monthly', { p_environment: 'Simulated', p_expires_at: month })), /invalid_iap_environment/);
  await rejects(iap(tx(bea, 'com.1brun.pro.yearly', { p_expires_at: month })), /unknown_product/);
  assert.equal(await coins(cal), calBefore + 1000);
  await admin.rpc('iap_revoke_transaction', { p_transaction_id: sale.p_transaction_id });
  assert.equal(await coins(cal), calBefore);
  assert.equal((await cal.call('pro_state')).active, false);
  pass('one subscription serves one account; a refund ends access and takes the welcome coins back');

  const lapsed = tx(cal, 'com.1brun.pro.monthly', { p_original_transaction_id: original, p_expires_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await iap(lapsed)).pro_active, false);
  await admin.rpc('iap_sync_subscription', { p_original_transaction_id: original, p_auto_renew: true, p_status: 'grace', p_grace_until: month });
  s = await cal.call('pro_state');
  assert.deepEqual([s.active, s.in_grace], [true, true]);
  await admin.rpc('iap_sync_subscription', { p_original_transaction_id: original, p_auto_renew: false, p_status: 'expired' });
  assert.equal((await cal.call('pro_state')).active, false);
  pass('billing grace keeps access; its end removes it');

  // A deleted account can't make the same Apple subscription look new.
  await db.query('DELETE FROM iap_subscriptions WHERE original_transaction_id = $1', [original]);
  const dan = await makeUser('dan');
  assert.equal((await iap(tx(dan, 'com.1brun.pro.monthly', { p_original_transaction_id: original, p_expires_at: month }))).welcome_coins, 0);
  pass('welcome coins are also limited to once per Apple subscription');

  // --- Production lock ------------------------------------------------------
  await db.query('BEGIN');
  try {
    await db.query(`UPDATE app_environment SET name = 'production' WHERE id`);
    assert.equal((await one('SELECT _is_pro($1) AS p', [pro.uid])).p, false, 'simulated time is worthless in production');
    await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: pro.uid, role: 'authenticated' })]);
    assert.equal((await one('SELECT pro_state() AS s')).s.dev_tools, false);
    await db.query('SAVEPOINT a');
    await rejects(db.query(`SELECT pro_dev_action('activate')`), /dev_tools_disabled/);
    await db.query('ROLLBACK TO a');
    await rejects(db.query(`SELECT _iap_apply_transaction($1, 'sim-xxxx', 'com.1brun.pro.monthly', NULL, 'Simulated', now() + interval '1 day')`, [pro.uid]), /simulated_purchases_disabled/);
  } finally {
    await db.query('ROLLBACK');
  }
  pass('production refuses the simulator and ignores simulated subscriptions');

  console.log(`\n${passed} groups passed`);
} catch (err) {
  console.error('\nFAILED', err);
  process.exitCode = 1;
} finally {
  await live().catch(() => {});
  await db.query(`UPDATE btp_competitions SET status = 'void' WHERE status = 'live' AND id = ANY ($1)`, [comps]);
  await db.query('DELETE FROM btp_competitions WHERE id = ANY ($1) OR pro_user_id = ANY ($2) OR winner_user_id = ANY ($2)', [comps, users]);
  await db.query('DELETE FROM cash_cups WHERE id = ANY ($1)', [cups]);
  await db.query('DELETE FROM pro_welcome_claims WHERE user_id = ANY ($1)', [users]);
  await db.query('DELETE FROM community_vote_tallies WHERE player_id = ANY ($1)', [votes]);
  for (const uid of users) await admin.auth.admin.deleteUser(uid);
  await db.end();
}
