#!/usr/bin/env node
/**
 * Staging-only integration test for Rivals. Creates and removes throwaway accounts.
 *
 *   node scripts/staging-rivals-test.mjs
 *
 * Time travel runs inside transactions that roll back. The payout race uses real commits on a
 * private day in 2020 that is deleted afterwards.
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
const connect = async () => {
  const c = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await c.connect();
  return c;
};
const db = await connect();
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, env.STAGING_SUPABASE_SERVICE_ROLE_KEY, options);
const M = 1_000_000;
const RACE_DAY = '2020-06-15';
const users = [];
let passed = 0;
let failed = 0;

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => (await q(sql, args))[0];
const val = async (sql, args = []) => Object.values((await one(sql, args)) ?? { x: null })[0];
const num = async (sql, args) => Number(await val(sql, args));

async function test(name, fn, { rollback = true } = {}) {
  if (rollback) await db.query('BEGIN');
  try {
    const note = await fn();
    passed += 1;
    console.log(`PASS ${name}${note ? ` (${note})` : ''}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${e.stack?.split('\n').slice(0, 4).join('\n     ')}`);
  } finally {
    if (rollback) await db.query('ROLLBACK');
  }
}

async function makeUser(tag) {
  const email = `rivals-test-${randomUUID()}@example.com`;
  const password = `T${randomUUID()}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  users.push(uid);
  const name = `rv_${tag}_${uid.slice(0, 6)}`;
  await db.query('INSERT INTO public.profiles (user_id, username) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username', [uid, name]);
  const client = createClient(url, anonKey, options);
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { uid, name, client };
}

/** A real ledger credit at a chosen moment. */
const credit = async (u, amount, at, kind = 'halfcourt_shot', ref = randomUUID()) => {
  await db.query('SELECT bank_post($1, $2, $3, $4)', [u.uid, amount, kind, ref]);
  await db.query('UPDATE bank_ledger SET created_at = $2 WHERE user_id = $1 AND kind = $3 AND source_ref = $4', [u.uid, at, kind, ref]);
  return ref;
};
const state = (u, at) => val('SELECT _rivals_state($1, $2)', [u.uid, at]);
const bank = (u) => num('SELECT coalesce((SELECT balance FROM bank_accounts WHERE user_id = $1), 0)', [u.uid]);
const groupOf = (u, day) => val('SELECT group_id FROM rivals_entries WHERE user_id = $1 AND day = $2', [u.uid, day]);
const plus = (iso, seconds) => new Date(new Date(iso).getTime() + seconds * 1000).toISOString();
const claim = (u, day) => val('SELECT _rivals_claim($1, $2)', [u.uid, day]);
const xp = (u) => num('SELECT xp_total_for($1)', [u.uid]);
const coins = (u) => num('SELECT coalesce((SELECT balance FROM coin_accounts WHERE user_id = $1), 0)', [u.uid]);
const me = (s) => s.players.find((p) => p.me);
/** Every prize as the brief states it: [min, max] in dollars, XP. */
const PRIZE = (place) => (place === 1 ? [8 * M, 25 * M, 1000] : place === 2 ? [4 * M, 7 * M, 750] : place === 3 ? [1 * M, 3 * M, 500] : place <= 10 ? [250_000, 750_000, 250] : null);
/** Gives the simulated seats of a group exact totals, all reached one hour in. */
async function rig(group, totals, at = 3600) {
  const seats = await q('SELECT seat FROM rivals_entries WHERE group_id = $1 AND user_id IS NULL ORDER BY seat', [group]);
  for (const [i, { seat }] of seats.entries()) {
    const t = totals[i] ?? 0;
    await db.query('UPDATE rivals_entries SET ticks = $3, gains = $4 WHERE group_id = $1 AND seat = $2', [group, seat, t ? [at] : [], t ? [t] : []]);
  }
}
const today = await val(`SELECT _rivals_day_of(now())::text`);
const DAY = await one(`SELECT ($1::date + 1)::text AS day, _rivals_start_of($1::date + 1) AS s, _rivals_start_of($1::date + 2) AS e`, [today]);
const start = DAY.s.toISOString();
const end = DAY.e.toISOString();

try {
  const [a, b, c, d] = await Promise.all(['a', 'b', 'c', 'd'].map(makeUser));

  await test('days run 2 AM to 2 AM Pacific with no gap or overlap for four years', async () => {
    const r = await one(`
      WITH d AS (SELECT g::date AS day, _rivals_start_of(g::date) s, _rivals_start_of(g::date + 1) e FROM generate_series('2026-01-01'::timestamp, '2029-12-31', '1 day') g)
      SELECT count(*)::int n, count(*) FILTER (WHERE _rivals_day_of(s) = day AND _rivals_day_of(s - interval '1 microsecond') = day - 1 AND _rivals_day_of(e - interval '1 microsecond') = day)::int ok,
        count(*) FILTER (WHERE e - s = interval '23 hours')::int short, count(*) FILTER (WHERE e - s = interval '25 hours')::int long,
        count(*) FILTER (WHERE e - s = interval '24 hours')::int normal FROM d`);
    assert.equal(r.ok, r.n);
    assert.deepEqual([r.short, r.long, r.short + r.long + r.normal], [4, 4, r.n]);
    return `${r.n} days, 4 of 23h, 4 of 25h`;
  });

  await test('spring forward and fall back land on the right instants', async () => {
    const r = await one(`SELECT _rivals_start_of('2027-03-14') a, _rivals_start_of('2027-03-15') b, _rivals_start_of('2027-11-07') c, _rivals_start_of('2027-11-06') d`);
    assert.deepEqual([r.a, r.b, r.c, r.d].map((x) => x.toISOString()),
      ['2027-03-14T10:00:00.000Z', '2027-03-15T09:00:00.000Z', '2027-11-07T10:00:00.000Z', '2027-11-06T09:00:00.000Z']);
  });

  await test('a session time zone cannot move the day', async () => {
    const at = '2027-01-10T09:59:59Z';
    const base = await val('SELECT _rivals_day_of($1)::text', [at]);
    for (const tz of ['Asia/Tokyo', 'Pacific/Kiritimati', 'Etc/GMT+12']) {
      await db.query(`SET LOCAL timezone = '${tz}'`);
      assert.equal(await val('SELECT _rivals_day_of($1)::text', [at]), base);
      assert.equal(await num(`SELECT extract(epoch FROM _rivals_start_of('2027-01-10'))`), Date.parse('2027-01-10T10:00:00Z') / 1000);
    }
  });

  await test('8,000 simulated days match the balancing table', async () => {
    const rows = await q(`SELECT s.ticks, s.gains, CASE WHEN g % 2 = 0 THEN 82800 ELSE 86400 END AS len
      FROM generate_series(1, 8000) g CROSS JOIN LATERAL _rivals_schedule((SELECT config->'sim' FROM rivals_config WHERE g > 0), CASE WHEN g % 2 = 0 THEN 82800 ELSE 86400 END) s`);
    const totals = rows.map((r) => r.gains.reduce((x, y) => x + Number(y), 0) / M);
    let inside = 0;
    let breaks = 0;
    let idle = 0;
    let ticks = 0;
    for (const r of rows) {
      r.ticks.forEach((t, i) => {
        assert.ok(t >= 1 && t < r.len, `tick ${t} outside ${r.len}`);
        ticks += 1;
        if (Number(r.gains[i]) === 0) idle += 1;
        if (!i) return;
        const gap = t - r.ticks[i - 1];
        if (gap <= 600) { assert.ok(gap >= 300, `gap ${gap}`); inside += 1; } else { assert.ok(gap >= 2700, `gap ${gap}`); breaks += 1; }
      });
    }
    const share = (lo, hi) => totals.filter((t) => t >= lo && t <= hi).length / totals.length;
    for (const [lo, hi, w] of [[0, 0, 0.2], [1, 4, 0.34], [5, 9, 0.24], [10, 17, 0.16], [18, 29, 0.052], [30, 49, 0.007], [50, 62, 0.001]]) {
      const sd = Math.sqrt((w * (1 - w)) / totals.length);
      assert.ok(Math.abs(share(lo, hi) - w) < 4.5 * sd, `${lo}-${hi}: ${share(lo, hi)} vs ${w}`);
    }
    const p = (x) => `${(x * 100).toFixed(1)}%`;
    return `$0 ${p(share(0, 0))}, $10M+ ${p(share(10, 99))}, $30M+ ${p(share(30, 99))}; ${inside} gaps of 5-10 min, ${breaks} long breaks, ${p(idle / ticks)} idle ticks`;
  });

  await test('every roll lands in the advertised range at the advertised odds', async () => {
    const rows = await q(`SELECT (r->>'from')::int AS place, _rivals_prize(r->'bank', roll, spot / 1000.0)::float8 AS n, roll
      FROM rivals_config, jsonb_array_elements(config->'rewards') r, generate_series(0, 9999, 25) roll, generate_series(0, 999, 7) spot`);
    const by = {};
    for (const r of rows) (by[r.place] ??= []).push(r);
    for (const [place, list] of Object.entries(by)) {
      const [lo, hi] = PRIZE(Number(place));
      assert.equal(Math.min(...list.map((r) => r.n)), lo);
      assert.equal(Math.max(...list.map((r) => r.n)), hi);
      const unit = Number(place) <= 3 ? M : 50_000;
      assert.ok(list.every((r) => r.n % unit === 0), `${place}: prize off a ${unit} step`);
    }
    for (const r of by[1]) assert.ok(r.roll < 9000 ? r.n >= 8 * M && r.n <= 14 * M : r.n >= 15 * M && r.n <= 25 * M, `${r.roll}: ${r.n}`);
    const cfg = await val("SELECT config->'rewards' FROM rivals_config");
    assert.deepEqual(cfg.map((r) => [r.from, r.to, r.xp, r.coins?.amount ?? 0, r.coins?.bps ?? 0]), [[1, 1, 1000, 1000, 100], [2, 2, 750, 1000, 100], [3, 3, 500, 1000, 100], [4, 10, 250, 0, 0]]);
    return `${rows.length} combinations`;
  });

  await test('200,000 server rolls are uniform', async () => {
    const r = await one(`WITH r AS MATERIALIZED (SELECT _rivals_roll() + 0 * g AS x, _rivals_spot() + 0 * g AS y FROM generate_series(1, 200000) g),
      b AS (SELECT x / 500 AS k, count(*) n FROM r GROUP BY 1), c AS (SELECT floor(y * 20) AS k, count(*) n FROM r GROUP BY 1)
      SELECT (SELECT sum(power(n - 10000, 2) / 10000) FROM b)::float8 AS chi, (SELECT sum(power(n - 10000, 2) / 10000) FROM c)::float8 AS chi2, (SELECT count(*) FROM c)::int AS buckets,
        (SELECT min(x) FROM r)::int lo, (SELECT max(x) FROM r)::int hi, (SELECT max(y) FROM r)::float8 AS top,
        (SELECT count(*) FROM r WHERE x >= 9000)::int big, (SELECT count(*) FROM r WHERE x < 100)::int coins`);
    assert.equal(r.buckets, 20);
    assert.ok(r.chi < 50 && r.chi2 < 50, `chi ${r.chi} ${r.chi2}`);
    assert.ok(r.lo >= 0 && r.hi <= 9999 && r.top < 1);
    assert.ok(Math.abs(r.big - 20000) < 650 && Math.abs(r.coins - 2000) < 220);
    return `$15M+ ${(r.big / 2000).toFixed(2)}%, coins ${(r.coins / 2000).toFixed(2)}%`;
  });

  await test('the app call enters a player with no fee and returns 40 unique competitors', async () => {
    const before = await bank(a);
    const asked = Date.now();
    const { data, error } = await a.client.rpc('rivals_state');
    const took = Date.now() - asked;
    assert.equal(error, null, error?.message);
    assert.ok(took < 3000, `first visit took ${took} ms`);
    assert.equal(data.players.length, 40);
    assert.equal(new Set(data.players.map((p) => p.name.toLowerCase())).size, 40);
    assert.deepEqual(data.players.map((p) => p.rank), Array.from({ length: 40 }, (_, i) => i + 1));
    assert.equal(me(data).name, a.name);
    assert.equal(me(data).earned, 0);
    assert.equal(await bank(a), before);
    for (const p of data.players) assert.deepEqual(Object.keys(p).sort(), ['earned', 'id', 'me', 'name', 'rank']);
    assert.ok(!/ticks|gains|schedule|simulat|"roll/i.test(JSON.stringify(data)));
    const stems = await one(`SELECT count(*)::int n, count(DISTINCT stem)::int s FROM rivals_entries e JOIN rivals_names n USING (name) WHERE group_id = $1`, [await groupOf(a, today)]);
    assert.deepEqual([stems.n, stems.s], [39, 39]);
    const again = await a.client.rpc('rivals_state');
    assert.deepEqual(again.data.players.map((p) => p.name).sort(), data.players.map((p) => p.name).sort());
  }, { rollback: false });

  await test('clients cannot read tables, call internals, or act for someone else', async () => {
    for (const t of ['rivals_config', 'rivals_days', 'rivals_groups', 'rivals_entries', 'rivals_results', 'rivals_names']) {
      const r = await a.client.from(t).select('*').limit(1);
      assert.ok(r.error, `${t} readable`);
    }
    const w = await a.client.from('rivals_results').insert({ user_id: a.uid, day: today, rank: 1, group_size: 40, earned: 1 });
    assert.ok(w.error);
    for (const [fn, args] of [['_rivals_state', { p_user: b.uid, p_at: end }], ['_rivals_tick', { p_at: end }], ['rivals_tick', {}],
      ['_rivals_settle_group', { p_group: 1, p_at: end }], ['_rivals_enter', { p_user: a.uid, p_day: today, p_at: end }], ['rivals_activity_report', {}], ['_rivals_roll', {}]]) {
      assert.ok((await a.client.rpc(fn, args)).error, `${fn} callable`);
    }
    const guest = createClient(url, anonKey, options);
    assert.ok((await guest.rpc('rivals_state')).error);
    const rules = await guest.rpc('rivals_rules');
    assert.equal(rules.error, null);
    assert.equal(rules.data.group_size, 40);
    assert.equal(rules.data.rewards.length, 4);
  }, { rollback: false });

  await test('only eligible Bank earned today counts, and spending never lowers it', async () => {
    await state(a, plus(start, 60));
    await credit(a, 4 * M, plus(start, 100));
    await credit(a, 7 * M, plus(start, 200), 'level_reward');
    await credit(a, 9 * M, plus(start, 200), 'admin_adjustment');
    await credit(a, 50 * M, plus(start, 200), 'rivals_reward');
    await credit(a, 6 * M, plus(start, 200), 'classic_run_bonus');
    await credit(a, 3 * M, plus(start, -1));
    await credit(a, -2 * M, plus(start, 300), 'tycoon_upgrade');
    assert.equal(me(await state(a, plus(start, 400))).earned, 4 * M);
    const run = randomUUID();
    await db.query(`INSERT INTO classic_run_sessions (user_id, status, leaderboard_run_id) VALUES ($1, 'completed', $2)`, [a.uid, run]);
    await credit(a, 5 * M, plus(start, 350), 'classic_run_bonus', run);
    assert.equal(me(await state(a, plus(start, 400))).earned, 9 * M);
    await db.query(`UPDATE rivals_days SET config = jsonb_set(config, '{eligible,halfcourt_shot,daily_cap}', '3000000') WHERE day = $1`, [DAY.day]);
    assert.equal(me(await state(a, plus(start, 400))).earned, 8 * M);
    return 'unverified Classic, level, admin, Rivals and pre-2 AM money ignored; daily cap works';
  });

  await test('everyone starts at $0 and offline progress matches minute-by-minute viewing', async () => {
    const first = await state(a, start);
    assert.ok(first.players.every((p) => p.earned === 0));
    const g = await groupOf(a, DAY.day);
    const prev = new Map(first.players.map((p) => [p.id, 0]));
    let changes = 0;
    let order = first.players.map((p) => p.id).join();
    for (let h = 1; h <= 24; h += 1) {
      const s = await state(a, plus(start, h * 3600 - (h === 24 ? 1 : 0)));
      for (const p of s.players) { assert.ok(p.earned >= prev.get(p.id)); prev.set(p.id, p.earned); }
      const now = s.players.map((p) => p.id).join();
      if (now !== order) changes += 1;
      order = now;
    }
    const jump = await q('SELECT seat, earned FROM _rivals_standings($1, $2)', [g, end]);
    for (const r of jump) assert.equal(Number(r.earned), prev.get(r.seat));
    const planned = await num('SELECT sum(x) FROM rivals_entries, unnest(gains) x WHERE group_id = $1', [g]);
    assert.equal([...prev.values()].reduce((x, y) => x + y, 0), planned);
    return `order changed in ${changes} of 24 hours`;
  });

  await test('simulated scores ignore what the player earns', async () => {
    await state(a, plus(start, 60));
    const others = async () => (await state(a, plus(start, 50000))).players.filter((p) => !p.me).map((p) => [p.id, p.earned]).sort((x, y) => x[0] - y[0]);
    const before = await others();
    await credit(a, 500 * M, plus(start, 40000));
    const s = await state(a, plus(start, 50000));
    assert.equal(me(s).rank, 1);
    assert.deepEqual(await others(), before);
  });

  await test('ties go to whoever reached the total first', async () => {
    await state(a, plus(start, 60));
    const g = await groupOf(a, DAY.day);
    await rig(g, [10 * M, 6 * M, 6 * M], 3600);
    await credit(a, 6 * M, plus(start, 3599));
    assert.equal(me(await state(a, plus(start, 4000))).rank, 2);
    await db.query('UPDATE bank_ledger SET created_at = $2 WHERE user_id = $1', [a.uid, plus(start, 3601)]);
    assert.equal(me(await state(a, plus(start, 4000))).rank, 4);
    await credit(a, 1 * M, plus(start, 3700));
    assert.equal(me(await state(a, plus(start, 4000))).rank, 2);
  });

  await test('each placement stores its own prize, hides it, and pays it on claim', async () => {
    for (const place of [1, 2, 3, 4, 7, 10, 11, 40]) {
      await db.query('SAVEPOINT s');
      await state(a, plus(start, 60));
      await rig(await groupOf(a, DAY.day), Array.from({ length: place - 1 }, () => 90 * M));
      await credit(a, 2 * M, plus(start, 500));
      const was = [await bank(a), await xp(a), await coins(a)];
      const s = await state(a, plus(end, 30));
      const row = await one('SELECT * FROM rivals_results WHERE user_id = $1 AND day = $2', [a.uid, DAY.day]);
      assert.equal(row.rank, place);
      assert.deepEqual([await bank(a), await xp(a), await coins(a)], was, 'paid before the claim');
      const want = PRIZE(place);
      if (!want) {
        assert.deepEqual([Number(row.bank_reward), row.xp_reward, Number(row.coin_reward), s.waiting.length], [0, 0, 0, 0]);
        await db.query('SAVEPOINT c');
        await assert.rejects(claim(a, DAY.day), /nothing_to_claim/);
        await db.query('ROLLBACK TO c');
      } else {
        assert.deepEqual(s.waiting, [{ day: DAY.day, rank: place, group_size: 40, earned: 2 * M }]);
        assert.ok(!s.results.some((r) => r.day === DAY.day), 'the amount leaked before the claim');
        const paid = await claim(a, DAY.day);
        assert.ok(paid.bank >= want[0] && paid.bank <= want[1], `${place}: ${paid.bank}`);
        assert.deepEqual([paid.bank, paid.xp, paid.coins, paid.paid_now], [Number(row.bank_reward), want[2], Number(row.coin_reward), true]);
        assert.ok(place <= 3 || paid.coins === 0);
        const now = [await bank(a), await xp(a), await coins(a)];
        assert.deepEqual(now, [was[0] + paid.bank, was[1] + paid.xp, was[2] + paid.coins]);
        assert.deepEqual([paid.bank_balance, paid.xp_total, paid.coin_balance], now);
        const again = await claim(a, DAY.day);
        assert.deepEqual({ ...again, paid_now: true }, paid);
        assert.equal(again.paid_now, false);
        assert.deepEqual([await bank(a), await xp(a), await coins(a)], now, 'paid twice');
        const after = await state(a, plus(end, 60));
        assert.deepEqual([after.waiting.length, after.results[0].bank, after.results[0].xp], [0, paid.bank, paid.xp]);
      }
      await db.query('ROLLBACK TO s');
    }
    await state(a, plus(start, 60));
    await rig(await groupOf(a, DAY.day), []);
    const s = await state(a, plus(end, 30));
    assert.deepEqual([s.waiting.length, s.results[0].earned, s.results[0].bank], [0, 0, 0]);
    return '1st, 2nd, 3rd, 4th, 7th, 10th, 11th, 40th and $0';
  });

  await test('the coin bonus is separate for 1st, 2nd and 3rd and pays 1,000 once', async () => {
    for (const i of [0, 1, 2]) {
      await db.query('SAVEPOINT s');
      await db.query("UPDATE rivals_config SET config = jsonb_set(config, $1::text[], '10000')", [`{rewards,${i},coins,bps}`]);
      await state(a, plus(start, 60));
      await rig(await groupOf(a, DAY.day), Array.from({ length: i }, () => 90 * M));
      await credit(a, 2 * M, plus(start, 500));
      await state(a, plus(end, 30));
      const paid = await claim(a, DAY.day);
      assert.equal(paid.coins, 1000);
      assert.ok(paid.bank >= PRIZE(i + 1)[0]);
      await claim(a, DAY.day);
      assert.equal(await num(`SELECT sum(amount) FROM coin_ledger WHERE user_id = $1 AND kind = 'rivals_reward'`, [a.uid]), 1000);
      await db.query('ROLLBACK TO s');
    }
  });

  await test('an offline player who never opened Rivals is entered, settled and kept a prize', async () => {
    await credit(b, 95 * M, plus(start, 80000));
    const before = await bank(b);
    await db.query('SELECT _rivals_tick($1)', [plus(start, 80060)]);
    assert.ok(await groupOf(b, DAY.day));
    const early = await val('SELECT _rivals_tick($1)', [plus(end, 5)]);
    assert.equal(early.settled, 0, 'settled inside the grace period');
    const t = await val('SELECT _rivals_tick($1)', [plus(end, 25)]);
    assert.ok(t.settled >= 1 && t.failed === 0);
    const r = await one('SELECT * FROM rivals_results WHERE user_id = $1 AND day = $2', [b.uid, DAY.day]);
    assert.equal(r.rank, 1);
    assert.equal(await bank(b), before);
    for (let i = 0; i < 5; i += 1) await db.query('SELECT _rivals_tick($1)', [plus(end, 60 + i * 60)]);
    const same = await one('SELECT * FROM rivals_results WHERE user_id = $1 AND day = $2', [b.uid, DAY.day]);
    assert.deepEqual([same.bank_reward, same.coin_reward, same.rolls], [r.bank_reward, r.coin_reward, r.rolls], 'the prize was rolled again');
    // Two months of resets and clean-ups later it is still there.
    for (const d of [1, 2, 60]) await db.query('SELECT _rivals_tick($1)', [plus(end, d * 86400 + 60)]);
    assert.deepEqual((await state(b, plus(end, 60 * 86400 + 90))).waiting.map((w) => w.day), [DAY.day]);
    assert.equal((await claim(b, DAY.day)).bank, Number(r.bank_reward));
    assert.equal((await bank(b)) - before, Number(r.bank_reward));
    return 'unclaimed prize intact after 60 days';
  });

  await test('credits in the last seconds count for that day and nowhere else', async () => {
    await credit(b, 95 * M, plus(end, -1));
    await credit(b, 4 * M, end);
    const s = await state(b, plus(end, 30));
    assert.equal(s.waiting[0].earned, 95 * M);
    assert.equal(me(s).earned, 4 * M);
  });

  await test('a new day resets scores, keeps the prize out, and rotates every competitor', async () => {
    const s1 = await state(a, plus(start, 60));
    await credit(a, 95 * M, plus(start, 500));
    const s2 = await state(a, plus(end, 30));
    assert.equal(s2.day, await val('SELECT ($1::date + 1)::text', [DAY.day]));
    assert.equal(s2.waiting.length, 1);
    await claim(a, DAY.day);
    assert.equal(me(await state(a, plus(end, 40))).earned, 0, 'a prize counted toward the next race');
    const names = new Set(s1.players.filter((p) => !p.me).map((p) => p.name));
    assert.equal(s2.players.filter((p) => names.has(p.name)).length, 0);
    let last = end;
    const met = new Set([...names, ...s2.players.filter((p) => !p.me).map((p) => p.name)]);
    for (let i = 0; i < 8; i += 1) {
      last = plus(last, 86400);
      for (const p of (await state(a, plus(last, 3700))).players) if (!p.me) { assert.ok(!met.has(p.name), p.name); met.add(p.name); }
    }
    return `${met.size} different names across 10 days`;
  });

  await test('days away without the scheduler settle on return and wait oldest first', async () => {
    await credit(a, 95 * M, plus(start, 500));
    await credit(a, 95 * M, plus(start, 86400 + 500));
    const before = await bank(a);
    const s = await state(a, plus(start, 3 * 86400 + 9000));
    assert.equal(s.waiting.length, 2);
    assert.equal(s.waiting[0].day, DAY.day);
    assert.ok(s.waiting[0].day < s.waiting[1].day && s.waiting.every((r) => r.earned === 95 * M));
    // Any order works, and one claim leaves the other alone.
    const second = await claim(a, s.waiting[1].day);
    assert.deepEqual((await state(a, plus(start, 3 * 86400 + 9060))).waiting.map((w) => w.day), [DAY.day]);
    const first = await claim(a, DAY.day);
    assert.equal((await bank(a)) - before, first.bank + second.bank);
  });

  await test('real players take over $0 seats when matchmaking opens up', async () => {
    await db.query(`UPDATE rivals_config SET config = jsonb_set(config, '{max_real_per_group}', '3')`);
    const at = plus(start, 40000);
    const before = await state(a, at);
    const g = await groupOf(a, DAY.day);
    const sB = await state(b, at);
    const sC = await state(c, at);
    await state(d, at);
    assert.equal(await groupOf(b, DAY.day), g);
    assert.equal(await groupOf(c, DAY.day), g);
    assert.notEqual(await groupOf(d, DAY.day), g);
    assert.equal(sC.players.length, 40);
    const real = new Set([a.name, b.name, c.name]);
    const old = new Map(before.players.map((p) => [p.id, p]));
    for (const p of sC.players) {
      if (real.has(p.name)) assert.equal(old.get(p.id).earned, 0);
      else assert.deepEqual([p.name, p.earned], [old.get(p.id).name, old.get(p.id).earned]);
    }
    assert.equal(me(sB).name, b.name);
    await credit(a, 95 * M, plus(at, 60));
    await credit(b, 90 * M, plus(at, 60));
    const s = await state(a, plus(end, 30));
    assert.equal(s.waiting[0].rank, 1);
    assert.equal((await state(b, plus(end, 40))).waiting[0].rank, 2);
  });

  await test('odds and balancing are frozen for the day; bad configs are refused', async () => {
    const s1 = await state(a, plus(start, 60));
    await db.query(`UPDATE rivals_config SET config = jsonb_set(config, '{rewards,0,bank}', '[{"min":1000000,"max":1000000,"step":1,"bps":10000}]')`);
    assert.deepEqual((await state(a, plus(start, 120))).rewards, s1.rewards);
    assert.equal((await state(a, plus(end, 30))).rewards[0].bank[0].max, M);
    for (const [p, v] of [['{rewards,0,bank}', '[{"min":1,"max":1,"step":1,"bps":9999}]'], ['{rewards,0,bank}', '[{"amount":1,"bps":10000}]'], ['{rewards,0,bank}', '[{"min":5,"max":4,"step":1,"bps":10000}]'], ['{rewards,0,xp}', '5000'], ['{eligible,rivals_reward}', '{"label":"x"}'], ['{sim,tiers}', '[{"w":1,"min":0,"max":0}]'], ['{group_size}', '1']]) {
      await db.query('SAVEPOINT s');
      await assert.rejects(db.query('UPDATE rivals_config SET config = jsonb_set(config, $1::text[], $2::jsonb)', [p, v]), /rivals_config/);
      await db.query('ROLLBACK TO s');
    }
  });

  await test('a claim that fails part way pays nothing and works the next time', async () => {
    await db.query(`UPDATE rivals_config SET config = jsonb_set(config, '{rewards,0,coins,bps}', '10000')`);
    await state(a, plus(start, 60));
    await rig(await groupOf(a, DAY.day), []);
    await credit(a, 95 * M, plus(start, 500));
    await state(a, plus(end, 30));
    const was = [await bank(a), await xp(a), await coins(a)];
    await db.query('SAVEPOINT s');
    // XP is the last thing a claim writes, after Bank and coins are already in.
    await db.query(`ALTER TABLE xp_grant_ledger ADD CONSTRAINT rivals_test_block CHECK (user_id <> '${a.uid}') NOT VALID`);
    await db.query('SAVEPOINT c');
    await assert.rejects(claim(a, DAY.day), /rivals_test_block/);
    await db.query('ROLLBACK TO c');
    assert.deepEqual([await bank(a), await xp(a), await coins(a)], was);
    assert.equal((await state(a, plus(end, 40))).waiting.length, 1);
    await db.query('ROLLBACK TO s');
    const paid = await claim(a, DAY.day);
    assert.deepEqual([await bank(a), await xp(a), await coins(a)], [was[0] + paid.bank, was[1] + 1000, was[2] + 1000]);
  });

  await test('24 simultaneous settlements and 20 simultaneous claims pay exactly once', async () => {
    await db.query(`INSERT INTO rivals_days (day, starts_at, ends_at, config) SELECT $1, _rivals_start_of($1), _rivals_start_of($1::date + 1), config FROM rivals_config`, [RACE_DAY]);
    const s = await val('SELECT _rivals_start_of($1)', [RACE_DAY]);
    await db.query('BEGIN');
    await credit(c, 95 * M, plus(s, 5000));
    await db.query('COMMIT');
    const was = [await bank(c), await xp(c)];
    const conns = await Promise.all(Array.from({ length: 12 }, connect));
    await Promise.all(conns.map((x, i) => (i % 2 ? x.query('SELECT _rivals_state($1, now())', [c.uid]) : x.query('SELECT _rivals_tick(now())'))));
    await Promise.all([...conns.map((x) => x.query('SELECT _rivals_tick(now())')), ...Array.from({ length: 6 }, () => c.client.rpc('rivals_state'))]);
    const r = await one('SELECT * FROM rivals_results WHERE user_id = $1 AND day = $2', [c.uid, RACE_DAY]);
    assert.deepEqual([r.rank, r.claimed_at], [1, null]);
    assert.deepEqual([await bank(c), await xp(c)], was);
    const state1 = (await c.client.rpc('rivals_state')).data;
    assert.deepEqual(Object.keys(state1.waiting[0]).sort(), ['day', 'earned', 'group_size', 'rank']);
    const stolen = await a.client.rpc('rivals_claim', { p_day: RACE_DAY });
    assert.match(stolen.error?.message ?? '', /nothing_to_claim/);
    const claims = await Promise.all([
      ...conns.map((x) => x.query('SELECT _rivals_claim($1, $2) AS r', [c.uid, RACE_DAY]).then((y) => y.rows[0].r)),
      ...Array.from({ length: 8 }, () => c.client.rpc('rivals_claim', { p_day: RACE_DAY }).then((y) => { assert.equal(y.error, null); return y.data; })),
    ]);
    await Promise.all(conns.map((x) => x.end()));
    assert.equal(claims.filter((x) => x.paid_now).length, 1);
    assert.ok(claims.every((x) => x.bank === Number(r.bank_reward) && x.xp === 1000));
    const l = await one(`SELECT count(*)::int n, sum(amount)::bigint s FROM bank_ledger WHERE user_id = $1 AND kind = 'rivals_reward'`, [c.uid]);
    assert.deepEqual([l.n, Number(l.s)], [1, Number(r.bank_reward)]);
    assert.deepEqual([await bank(c), await xp(c)], [was[0] + Number(r.bank_reward), was[1] + 1000]);
    return `paid $${Number(r.bank_reward) / M}M once`;
  }, { rollback: false });

  await test('test rewards work here, are refused on production, and never invent a prize', async () => {
    assert.equal((await d.client.rpc('rivals_state')).data.test_tools, true);
    assert.ok((await d.client.rpc('rivals_test_reward', { p_rank: 11 })).error);
    assert.ok((await createClient(url, anonKey, options).rpc('rivals_test_reward', { p_rank: 1 })).error);
    assert.equal((await d.client.rpc('rivals_test_reward', { p_rank: 2, p_bonus: true })).error, null);
    const [w] = (await d.client.rpc('rivals_state')).data.waiting;
    assert.equal(w.rank, 2);
    const { data } = await d.client.rpc('rivals_claim', { p_day: w.day });
    assert.deepEqual([data.xp, data.coins], [750, 1000]);
    assert.ok(data.bank >= 4 * M && data.bank <= 7 * M);
    await db.query('BEGIN');
    try {
      await db.query("UPDATE app_environment SET name = 'production'");
      assert.equal((await state(d, new Date().toISOString())).test_tools, false);
      await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: d.uid, role: 'authenticated' })]);
      await assert.rejects(db.query('SELECT rivals_test_reward(1, true)'), /not_available/);
    } finally {
      await db.query('ROLLBACK');
    }
  }, { rollback: false });

  await test('days Rivals was switched off are not opened or paid', async () => {
    const days = await q('SELECT day::text, settled_at IS NOT NULL AS done FROM rivals_days WHERE day > current_date - 20 ORDER BY day');
    const from = await val("SELECT config->>'starts_on' FROM rivals_config");
    await db.query('DELETE FROM rivals_days WHERE day > $1::date - 3', [from]);
    await db.query('SELECT _rivals_ensure_days(now())');
    assert.equal(await val('SELECT min(day)::text FROM rivals_days WHERE day > $1::date - 3', [from]), from);
    return `first day back ${from}, ${days.length} on record`;
  });

  await test('simultaneous first visits create one entry', async () => {
    await Promise.all(Array.from({ length: 8 }, () => d.client.rpc('rivals_state')));
    assert.equal(await num('SELECT count(*) FROM rivals_entries WHERE user_id = $1 AND day = $2', [d.uid, today]), 1);
    const t0 = performance.now();
    for (let i = 0; i < 5; i += 1) await d.client.rpc('rivals_state');
    return `refresh ${Math.round((performance.now() - t0) / 5)} ms round trip`;
  }, { rollback: false });

  await test('the scheduler is running', async () => {
    const r = await one(`SELECT active, schedule FROM cron.job WHERE jobname = 'rivals-tick'`);
    assert.deepEqual([r?.active, r?.schedule], [true, '* * * * *']);
    const runs = await one(`SELECT count(*)::int n, count(*) FILTER (WHERE status = 'failed')::int bad FROM cron.job_run_details WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'rivals-tick')`);
    assert.equal(runs.bad, 0);
    return `${runs.n} runs so far`;
  });

  console.log('\nBalance:', JSON.stringify(await val('SELECT rivals_activity_report(60)'), null, 1));
} finally {
  await db.query('DELETE FROM rivals_days WHERE day = $1', [RACE_DAY]);
  const groups = await q('SELECT DISTINCT group_id FROM rivals_entries WHERE user_id = ANY($1::uuid[])', [users]);
  await db.query('DELETE FROM rivals_groups WHERE id = ANY($1::bigint[])', [groups.map((g) => g.group_id)]);
  for (const id of users) await admin.auth.admin.deleteUser(id);
  await db.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
