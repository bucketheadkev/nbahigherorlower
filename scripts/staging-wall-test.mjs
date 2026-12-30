#!/usr/bin/env node
/**
 * Staging-only database test for Wall of Fame jerseys: who may make one, what is accepted, that
 * induction rows never change, and pages, sorting, search and places on a wall of thousands.
 *
 *   node scripts/staging-wall-members.mjs     (fills the wall)
 *   node scripts/staging-wall-test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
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
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}
const pg = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'))('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, env.STAGING_SUPABASE_SERVICE_ROLE_KEY, options);
const anon = createClient(url, env.STAGING_SUPABASE_ANON_KEY, options);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const users = [];
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed += 1;
    console.log(`PASS ${name}${note ? ` (${note})` : ''}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 6).join('\n     ')}`);
  }
}
async function makeUser(name) {
  const email = `wall-${randomUUID()}@example.com`;
  const password = `T${randomUUID()}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  users.push(uid);
  await db.query('INSERT INTO public.profiles (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username', [uid, name]);
  const client = createClient(url, env.STAGING_SUPABASE_ANON_KEY, options);
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { uid, name, client };
}
const credit = (u, amount) => db.query(`SELECT bank_post($1, $2, 'halfcourt_shot', $3)`, [u.uid, amount, randomUUID()]);
const save = (u, name, number, team) => u.client.rpc('save_my_wall_jersey', { p_name: name, p_number: number, p_team: team });
const wall = async (offset = 0, limit = 60, sort = 'oldest', query = null, client = anon) => {
  const r = await client.rpc('get_wall_jerseys', { p_offset: offset, p_limit: limit, p_sort: sort, p_query: query });
  if (r.error) throw r.error;
  return r.data;
};
const induction = (u) => one('SELECT inducted_at::text, balance_at_induction::text, display_name, signed_at::text FROM wall_of_fame WHERE user_id = $1', [u.uid]);

const tag = randomUUID().slice(0, 5);
try {
  const a = await makeUser(`WallTest_${tag}`);
  const b = await makeUser(`WallTwin_${tag}`);

  await test('Under $1B: no place, and no jersey can be saved', async () => {
    await credit(a, 999_999_999);
    assert.deepEqual((await a.client.rpc('get_my_wall_jersey')).data, {});
    assert.match((await save(a, 'EARLY', '1', 'LAL')).error.message, /not_inducted/);
  });

  let original;
  await test('The dollar that reaches $1B inducts, exactly as before', async () => {
    await credit(a, 1);
    original = await induction(a);
    assert.equal(original.balance_at_induction, '1000000000');
    const me = (await a.client.rpc('get_my_wall_jersey')).data;
    const { members } = await wall(0, 1);
    assert.equal(me.n, members);
    assert.equal(me.name, null);
  });

  await test('A jersey saves in capitals and shows on the wall', async () => {
    const r = await save(a, '  big   mike ', '00', 'BOS');
    assert.equal(r.error, null);
    assert.deepEqual([r.data.name, r.data.num, r.data.team], ['BIG MIKE', '00', 'BOS']);
    const [top] = (await wall(0, 1, 'newest')).entries;
    assert.deepEqual([top.user, top.name, top.num, top.team], [a.name, 'BIG MIKE', '00', 'BOS']);
  });

  await test('Editing and spending keep the original induction', async () => {
    assert.equal((await save(a, "O'NEAL JR.", '34', 'LAL')).error, null);
    await credit(a, -600_000_000).catch(() => db.query('UPDATE bank_accounts SET balance = 400000000 WHERE user_id = $1', [a.uid]));
    assert.equal((await save(a, 'DONČIĆ', '77', 'LAL')).error?.message, 'invalid_name');
    assert.equal((await save(a, 'PEÑA-ÉLAN', '7', 'DAL')).error, null);
    assert.deepEqual(await induction(a), original);
  });

  await test('Two members may share a number, a team and a name', async () => {
    await credit(b, 1_000_000_000);
    assert.equal((await save(b, 'PEÑA-ÉLAN', '7', 'DAL')).error, null);
  });

  await test('Every number from 00 to 99 and all 30 teams', async () => {
    await db.query('BEGIN');
    try {
      const teams = (await one(`SELECT array_agg(t) AS t FROM (SELECT DISTINCT team AS t FROM wall_jerseys) x`)).t;
      assert.equal(teams.length, 30);
      for (const n of ['00', ...Array.from({ length: 100 }, (_, i) => String(i))]) await db.query('UPDATE wall_jerseys SET number = $2 WHERE user_id = $1', [b.uid, n]);
      for (const t of teams) await db.query('UPDATE wall_jerseys SET team = $2 WHERE user_id = $1', [b.uid, t]);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  await test('Bad names, numbers and teams are refused', async () => {
    for (const [name, num, team, why] of [
      ['', '1', 'LAL', 'invalid_name'],
      ['   ', '1', 'LAL', 'invalid_name'],
      ['...', '1', 'LAL', 'invalid_name'],
      ['THIRTEENCHARS', '1', 'LAL', 'invalid_name'],
      ['<B>HI</B>', '1', 'LAL', 'invalid_name'],
      ['ZЕRO', '1', 'LAL', 'invalid_name'],
      ['OK', '100', 'LAL', 'invalid_number'],
      ['OK', '07', 'LAL', 'invalid_number'],
      ['OK', '-1', 'LAL', 'invalid_number'],
      ['OK', '', 'LAL', 'invalid_number'],
      ['OK', '1', 'XXX', 'invalid_team'],
      ['OK', '1', null, 'invalid_team'],
      ['F U C K', '1', 'LAL', 'name_blocked'],
      ['SH1T', '1', 'LAL', 'name_blocked'],
      ['N1GG4', '1', 'LAL', 'name_blocked'],
      ['BIG D1CK', '1', 'LAL', 'name_blocked'],
    ])
      assert.equal((await save(b, name, num, team)).error?.message, why, `${name}/${num}/${team}`);
    assert.equal((await b.client.rpc('get_my_wall_jersey')).data.name, 'PEÑA-ÉLAN');
  });

  await test('Tables and the filter are closed to players', async () => {
    for (const client of [anon, b.client]) {
      assert.ok((await client.from('wall_jerseys').select('*').limit(1)).error);
      assert.ok((await client.from('wall_jerseys').update({ name: 'HACK' }).eq('user_id', a.uid)).error);
      assert.ok((await client.from('wall_name_blocks').select('*').limit(1)).error);
      assert.ok((await client.rpc('_wall_name_blocked', { p_name: 'X' })).error);
    }
    assert.ok((await anon.rpc('save_my_wall_jersey', { p_name: 'A', p_number: '1', p_team: 'LAL' })).error);
  });

  await test('Every page joins up in both orders, with no gaps or repeats', async () => {
    const { members } = await wall(0, 1);
    assert.ok(members >= 2000, `only ${members} on the wall`);
    for (const sort of ['oldest', 'newest']) {
      const seen = [];
      for (let o = 0; o < members; o += 100) seen.push(...(await wall(o, 100, sort)).entries);
      assert.equal(new Set(seen.map((e) => e.user)).size, members);
      seen.forEach((e, i) => assert.equal(e.n, sort === 'oldest' ? i + 1 : members - i));
      const times = seen.map((e) => Date.parse(e.at));
      assert.ok(times.every((t, i) => !i || (sort === 'oldest' ? t >= times[i - 1] : t <= times[i - 1])));
    }
    assert.equal((await wall(0, 5000)).entries.length, 100);
    return `${members} members`;
  });

  await test('Search by username and by jersey name, best match first', async () => {
    const byUser = await wall(0, 10, 'newest', `walltest_${tag}`);
    assert.deepEqual([byUser.total, byUser.entries[0].user], [1, a.name]);
    const byName = await wall(0, 10, 'newest', 'peña-é');
    assert.equal(byName.total, 2);
    const exact = await wall(0, 10, 'oldest', 'buckets');
    assert.ok(exact.total > 50 && exact.entries.every((e) => e.name === 'BUCKETS'));
    assert.equal((await wall(0, 10, 'newest', '%')).total, 0);
    assert.equal((await wall(0, 10, 'newest', "'; drop table x; --")).total, 0);
    const all = await wall(0, 100, 'newest', `_${tag}`);
    assert.equal(all.total, 2);
    const p1 = await wall(0, 40, 'newest', 'swish');
    const p2 = await wall(40, 40, 'newest', 'swish');
    assert.ok(p2.entries.length === 40 && p2.total === p1.total);
    assert.equal(new Set([...p1.entries, ...p2.entries].map((e) => e.user)).size, 80);
  });

  await test('Career statistics match the saved runs', async () => {
    const some = (await db.query('SELECT p.username FROM wall_of_fame w JOIN profiles p USING (user_id) JOIN user_leaderboard_runs r USING (user_id) GROUP BY 1 LIMIT 3')).rows;
    for (const { username } of some) {
      const got = (await anon.rpc('get_wall_member', { p_username: username })).data;
      const want = await one(
        `SELECT count(*)::int AS games, (count(*) FILTER (WHERE verified_value >= 1000000000))::int AS wins, max(verified_value)::text AS best
         FROM user_leaderboard_runs r JOIN profiles p USING (user_id) WHERE p.username = $1`, [username]);
      assert.deepEqual([got.games, got.wins, String(got.best)], [want.games, want.wins, want.best]);
      assert.ok(!('user_id' in got));
    }
    assert.equal((await anon.rpc('get_wall_member', { p_username: 'nobody_here_x' })).data, null);
    return `${some.length} members with runs`;
  });

  await test('Older apps still read the wall', async () => {
    const r = await anon.rpc('get_wall_of_fame_page', { p_offset: 0, p_limit: 5 });
    assert.equal(r.error, null);
    assert.equal(r.data.entries.length, 5);
    assert.equal((await b.client.rpc('get_my_wall_signature')).error, null);
  });

  await test('Pages, search and places stay quick', async () => {
    // Time spent inside the database, best of three once the plan is warm.
    const time = async (sql) => {
      const runs = [];
      for (let i = 0; i < 3; i += 1) runs.push((await one(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`))['QUERY PLAN'][0]['Execution Time']);
      return Math.round(Math.min(...runs));
    };
    const top = await time(`SELECT get_wall_jerseys(0, 60, 'newest', null)`);
    const deep = await time(`SELECT get_wall_jerseys(3600, 60, 'newest', null)`);
    const find = await time(`SELECT get_wall_jerseys(0, 60, 'newest', 'bro')`);
    const place = await time(`SELECT _wall_place('${a.uid}')`);
    assert.ok(Math.max(top, deep, find, place) < 150, `${top}/${deep}/${find}/${place}`);
    return `top ${top} ms, deep ${deep} ms, search ${find} ms, place ${place} ms`;
  });

  await test('Deleting an account takes its jersey with it', async () => {
    await admin.auth.admin.deleteUser(b.uid);
    assert.equal((await one('SELECT count(*)::int AS n FROM wall_jerseys WHERE user_id = $1', [b.uid])).n, 0);
  });
} finally {
  for (const uid of users) await admin.auth.admin.deleteUser(uid).catch(() => {});
  await db.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
