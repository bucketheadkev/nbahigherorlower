/**
 * Community Voting — staging apply + end-to-end RPC tests.
 * Refuses the production ref. Never prints credentials.
 *
 *   node scripts/staging-community-voting-test.mjs           # tests only
 *   node scripts/staging-community-voting-test.mjs --apply   # apply migration, then test
 *
 * Run scripts/verify-community-voting-cards.ts first (writes tmp/community-voting-ids.json).
 * Tests run inside one transaction that is always rolled back.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PROD_REF = 'rqogjyjfatnyuoorvyix';
const STAGING_REF = 'wxifsgypdyrruxybcrcw';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPLY = process.argv.includes('--apply');

const envFile = path.join(root, '.env.staging.local');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
const dbUrl = (process.env.STAGING_DATABASE_URL ?? '').trim();
if (!dbUrl || !dbUrl.includes(STAGING_REF) || dbUrl.includes(PROD_REF)) {
  console.error('STAGING_DATABASE_URL missing or not staging. Refusing.');
  process.exit(2);
}

const require = createRequire(path.join(root, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await client.connect();

const MIGRATION = path.join(root, 'supabase/migrations/20261129_2_community_voting.sql');
if (APPLY) {
  const t0 = Date.now();
  await client.query(fs.readFileSync(MIGRATION, 'utf8'));
  console.log(`applied ${path.relative(root, MIGRATION)} (${Date.now() - t0} ms)`);
}

let pass = 0;
let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  -> ${detail}` : ''}`);
};

const q = async (sql, params = []) => (await client.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];

async function as(user, role = 'authenticated') {
  await client.query('RESET ROLE');
  const claims = JSON.stringify({
    sub: user.id,
    role,
    aud: 'authenticated',
    is_anonymous: Boolean(user.anon),
  });
  await client.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user.id]);
  await client.query(`select set_config('request.jwt.claim.role', $1, true)`, [role]);
  await client.query(`SET LOCAL ROLE ${role}`);
}

async function rpc(user, sql, params = [], role) {
  await as(user, role);
  const rows = await q(sql, params);
  await client.query('RESET ROLE');
  return rows;
}

async function attempt(user, sql, params = [], role) {
  await client.query('SAVEPOINT sp');
  try {
    const rows = await rpc(user, sql, params, role);
    await client.query('RELEASE SAVEPOINT sp');
    return { rows };
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT sp');
    await client.query('RESET ROLE');
    return { error: e.message };
  }
}

const cast = async (u, pid, dir) =>
  (await rpc(u, `select public.community_vote_cast($1, $2) r`, [pid, dir]))[0].r;
const state = async (u) => (await rpc(u, `select public.community_vote_state() r`))[0].r;

async function createUser(tag, { anon = false } = {}) {
  const id = randomUUID();
  await q(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_anonymous)
     values ($1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, crypt('TempVote9!', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), $3)`,
    [id, anon ? null : `vote-e2e-${tag}-${Date.now()}@example.com`, anon],
  );
  return { id, anon, tag };
}

const WILT = 'hist_1960s_GSW_wilt_chamberlain';
const SHAQ = 'hist_2000s_CLE_shaquille_o_neal';

await client.query('BEGIN');
try {
  // ── Card pool ──
  const idsPath = path.join(root, 'tmp/community-voting-ids.json');
  const ids = JSON.parse(fs.readFileSync(idsPath, 'utf8'));
  const known = await one(
    `select count(*)::int n from public.classic_player_seat_values where player_id = any($1::text[])`,
    [ids],
  );
  check(`all ${ids.length} voting cards are authoritative server ids`, known.n === ids.length, `${known.n}`);

  const u1 = await createUser('a');
  const u2 = await createUser('b');
  const u3 = await createUser('c');
  const u4 = await createUser('d');
  const anon = await createUser('anon', { anon: true });

  // ── Auth ──
  const anonState = await attempt(anon, `select public.community_vote_state()`);
  check('anonymous state rejected', /permanent_account_required/.test(anonState.error ?? ''), anonState.error);
  const anonCast = await attempt(anon, `select public.community_vote_cast($1,'raise')`, [WILT]);
  check('anonymous vote rejected', /permanent_account_required/.test(anonCast.error ?? ''), anonCast.error);

  // ── State + reset clock ──
  const s0 = await state(u1);
  const week = await one(`select date_trunc('week', now() at time zone 'utc')::date::text w`);
  check('state: no votes yet', Array.isArray(s0.votes) && s0.votes.length === 0);
  check('state: week starts Monday UTC', s0.week_start === week.w, `${s0.week_start} vs ${week.w}`);
  const resetMs = Date.parse(s0.resets_at) - Date.parse(`${week.w}T00:00:00Z`);
  check('state: resets exactly 7 days after week start', resetMs === 7 * 86400000, `${resetMs}`);
  check('state: free access (no paywall)', s0.access === 'everyone' && s0.has_access === true);

  // ── Validation ──
  for (const [label, pid, dir, re] of [
    ['unknown hist id', 'hist_1990s_XXX_nobody', 'raise', /invalid_player/],
    ['non-hist id', 'nba_lebron', 'raise', /invalid_player/],
    ['empty id', '', 'raise', /invalid_player/],
    ['bad direction', WILT, 'sideways', /invalid_direction/],
  ]) {
    const r = await attempt(u1, `select public.community_vote_cast($1,$2)`, [pid, dir]);
    check(`rejects ${label}`, re.test(r.error ?? ''), r.error ?? 'no error');
  }

  // ── Cast + duplicates ──
  const c1 = await cast(u1, WILT, 'raise');
  check('first vote counts', c1.ok === true && c1.raise === 1 && c1.lower === 0 && c1.total === 1, JSON.stringify(c1));
  const dup = await cast(u1, WILT, 'lower');
  check(
    'duplicate vote refused, original kept',
    dup.ok === false && dup.error === 'already_voted' && dup.direction === 'raise' && dup.total === 1,
    JSON.stringify(dup),
  );
  const dupSame = await cast(u1, WILT, 'raise');
  check('repeat same direction refused', dupSame.ok === false && dupSame.total === 1, JSON.stringify(dupSame));
  const rows = await one(`select count(*)::int n from public.community_votes where user_id=$1`, [u1.id]);
  check('exactly one stored vote row', rows.n === 1, `${rows.n}`);

  const c2 = await cast(u1, SHAQ, 'lower');
  check('different card is an independent poll', c2.ok === true && c2.lower === 1 && c2.total === 1);

  // ── Hidden until voted ──
  const s3 = await state(u3);
  check('results hidden before voting', s3.votes.length === 0, JSON.stringify(s3.votes));

  const c3 = await cast(u2, WILT, 'lower');
  check('second voter tally 1/1', c3.raise === 1 && c3.lower === 1 && c3.total === 2, JSON.stringify(c3));
  const c4 = await cast(u3, WILT, 'raise');
  check('third voter tally 2/1', c4.raise === 2 && c4.lower === 1 && c4.total === 3, JSON.stringify(c4));
  const pct = Math.round((c4.raise / c4.total) * 100);
  check('raise percentage 67 / lower 33', pct === 67 && 100 - pct === 33, `${pct}`);

  const s1 = await state(u1);
  const w = s1.votes.find((v) => v.player_id === WILT);
  check(
    'state: only my voted cards, with live totals',
    s1.votes.length === 2 && w && w.direction === 'raise' && w.total === 3,
    JSON.stringify(s1.votes),
  );

  const integrity = await one(
    `select count(*)::int n from public.community_vote_tallies t
     left join (select week_start, player_id,
                       count(*) filter (where direction=1) r, count(*) filter (where direction=-1) l
                from public.community_votes group by 1,2) v using (week_start, player_id)
     where t.raise_count <> coalesce(v.r,0) or t.lower_count <> coalesce(v.l,0)`,
  );
  check('tallies match vote rows', integrity.n === 0, `${integrity.n}`);

  const snap = await one(
    `select value_at_first_vote v from public.community_vote_tallies where player_id=$1 and week_start=$2::date`,
    [WILT, week.w],
  );
  check('first-vote value snapshot = authoritative $210M', Number(snap.v) === 210000000, `${snap.v}`);

  // ── Direct table access blocked ──
  const direct = await attempt(u1, `select * from public.community_votes limit 1`);
  check('players cannot read vote rows directly', /permission denied/.test(direct.error ?? ''), direct.error);
  const directT = await attempt(u1, `insert into public.community_vote_tallies (week_start, player_id) values (current_date, $1)`, [WILT]);
  check('players cannot write tallies directly', /permission denied/.test(directT.error ?? ''), directT.error);

  // ── Weekly reset (simulate the week rolling over) ──
  await q(`update public.community_votes set week_start = week_start - 7 where user_id = any($1::uuid[])`, [
    [u1.id, u2.id, u3.id],
  ]);
  await q(
    `update public.community_vote_tallies set week_start = week_start - 7
     where week_start = $1::date and player_id = any($2::text[])`,
    [week.w, [WILT, SHAQ]],
  );
  const sNew = await state(u1);
  check('new week: my votes cleared', sNew.votes.length === 0, JSON.stringify(sNew.votes));
  const again = await cast(u1, WILT, 'lower');
  check('new week: can vote same card again', again.ok === true && again.total === 1 && again.lower === 1, JSON.stringify(again));
  const prev = await one(
    `select raise_count r, lower_count l from public.community_vote_tallies
     where player_id=$1 and week_start = $2::date - 7`,
    [WILT, week.w],
  );
  check('previous week history preserved', prev && prev.r === 2 && prev.l === 1, JSON.stringify(prev));

  // ── Developer review ──
  const adminAsPlayer = await attempt(u1, `select * from public.community_vote_week_results(null)`);
  check('review RPC blocked for players', /permission denied|service_role_required/.test(adminAsPlayer.error ?? ''), adminAsPlayer.error);
  const review = await rpc(
    u1,
    `select * from public.community_vote_week_results(($1::date - 7))`,
    [week.w],
    'service_role',
  );
  const wr = review.find((r) => r.player_id === WILT);
  check(
    'review RPC (service role) returns history with %',
    wr && wr.raise_count === 2 && wr.lower_count === 1 && Number(wr.raise_pct) === 66.7,
    JSON.stringify(wr),
  );

  // ── Rate limit ──
  await q(`update public.community_vote_config set burst_max_votes = 3 where id='default'`);
  for (const pid of ids.slice(0, 3)) await cast(u4, pid, 'raise');
  const burst = await attempt(u4, `select public.community_vote_cast($1,'raise')`, [ids[3]]);
  check('burst rate limit enforced', /rate_limited/.test(burst.error ?? ''), burst.error);

  // ── Membership gate (prepared, not active) ──
  await q(`update public.community_vote_config set access = 'members', burst_max_votes = 90 where id='default'`);
  const gated = await attempt(u4, `select public.community_vote_cast($1,'raise')`, [ids[10]]);
  check('members-only switch blocks votes', /membership_required/.test(gated.error ?? ''), gated.error);
  const gs = await state(u4);
  check('members-only switch reported in state', gs.has_access === false && gs.access === 'members');

  await q(`update public.community_vote_config set enabled = false, access='everyone' where id='default'`);
  const closed = await attempt(u4, `select public.community_vote_cast($1,'raise')`, [ids[11]]);
  check('kill switch closes voting', /voting_closed/.test(closed.error ?? ''), closed.error);
} finally {
  await client.query('ROLLBACK');
  await client.end();
}

console.log(`\n${pass} passed, ${fail} failed (all test data rolled back)`);
process.exit(fail ? 1 : 0);
