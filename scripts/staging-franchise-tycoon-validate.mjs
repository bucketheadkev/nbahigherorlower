/**
 * Staging-only Franchise Tycoon Phase 1+2 validation.
 * Verified project: wxifsgypdyrruxybcrcw
 *
 *   node scripts/staging-franchise-tycoon-validate.mjs
 *
 * Temporarily enables earnings, uses disposable accounts, restores flags, deletes users.
 * Never targets production.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const LEVELS = [
  { level: 1, cost: 1_000_000_000, passive: 100_000, classic: 1_000_000 },
  { level: 2, cost: 100_000_000, passive: 150_000, classic: 2_000_000 },
  { level: 3, cost: 250_000_000, passive: 250_000, classic: 3_000_000 },
  { level: 4, cost: 500_000_000, passive: 400_000, classic: 5_000_000 },
  { level: 5, cost: 1_000_000_000, passive: 650_000, classic: 8_000_000 },
  { level: 6, cost: 2_000_000_000, passive: 1_000_000, classic: 12_000_000 },
  { level: 7, cost: 5_000_000_000, passive: 1_500_000, classic: 20_000_000 },
];

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging credentials must target wxifsgypdyrruxybcrcw only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const newDb = () => new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

const db = newDb();
await db.connect();
console.log(`staging-tycoon-validate → ${STG}`);

let fails = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
}

const disposable = [];
let priorFlags = null;

async function makeUser(tag) {
  const email = `tycoon-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const password = `Tycoon_${Math.random().toString(36).slice(2)}9!A`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const uid = created.data.user.id;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, `tc${tag}${Date.now().toString(36).slice(-5)}`],
  );
  const u = { uid, email, password, client, tag };
  disposable.push(u);
  return u;
}

async function secondClient(u) {
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await c.auth.signInWithPassword({ email: u.email, password: u.password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'second signIn');
  return c;
}

async function bank(uid) {
  const r = await db.query(
    `select coalesce(balance,0)::text as b from public.bank_accounts where user_id=$1`,
    [uid],
  );
  return Number(r.rows[0]?.b ?? 0);
}

async function bankPost(uid, amount, ref) {
  await db.query(
    `select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`,
    [uid, amount, ref],
  );
}

async function seedEligible(uid, cash = 12_000_000_000) {
  await bankPost(uid, cash, `tycoon-seed-${uid.slice(0, 8)}-${Date.now()}`);
  await db.query(
    `insert into public.wall_of_fame (user_id, balance_at_induction)
     values ($1, 1000000000) on conflict (user_id) do nothing`,
    [uid],
  );
  await db.query(
    `insert into public.progression_claims (user_id, reward_key)
     values ($1, 'bank:4') on conflict do nothing`,
    [uid],
  );
}

/** Same verified insert path classic_run_submit uses (fires rollover + tycoon triggers). */
async function insertClassicRun(uid, value, clientRunId) {
  const r = await db.query(
    `insert into public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1::uuid, $2::bigint, '[]'::jsonb, $3, now())
     returning id::text, verified_value`,
    [uid, value, clientRunId],
  );
  return r.rows[0];
}

async function ledgerCount(uid, kind, sourceRef = null) {
  const r = sourceRef
    ? await db.query(
        `select count(*)::int n, coalesce(sum(amount),0)::text total
         from public.bank_ledger where user_id=$1 and kind=$2 and source_ref=$3`,
        [uid, kind, sourceRef],
      )
    : await db.query(
        `select count(*)::int n, coalesce(sum(amount),0)::text total
         from public.bank_ledger where user_id=$1 and kind=$2`,
        [uid, kind],
      );
  return { n: Number(r.rows[0].n), total: Number(r.rows[0].total) };
}

async function ownership(uid) {
  const r = await db.query(`select * from public.tycoon_ownership where user_id=$1`, [uid]);
  return r.rows[0] || null;
}

async function setAccrualClock(uid, startedAt, lastSettled) {
  await db.query(
    `update public.tycoon_ownership
     set purchased_at = $2::timestamptz,
         upgraded_at = $2::timestamptz,
         income_accrual_started_at = $2::timestamptz,
         income_last_settled_at = $3::timestamptz,
         income_accrued = 0,
         income_carry_units = 0,
         income_rate_snapshot = passive_per_hour
     where user_id = $1::uuid`,
    [uid, startedAt, lastSettled],
  );
}

async function cleanup() {
  console.log('\n--- cleanup ---');
  try {
    if (priorFlags) {
      await db.query(
        `update public.tycoon_settings
         set passive_enabled = $1,
             classic_bonus_enabled = $2,
             passive_activated_at = $3,
             classic_bonus_activated_at = $4,
             updated_at = now()
         where id`,
        [
          priorFlags.passive_enabled,
          priorFlags.classic_bonus_enabled,
          priorFlags.passive_activated_at,
          priorFlags.classic_bonus_activated_at,
        ],
      );
      const restored = (
        await db.query(
          `select passive_enabled, classic_bonus_enabled from public.tycoon_settings where id`,
        )
      ).rows[0];
      console.log('flags_restored', restored);
    }
  } catch (err) {
    console.error('flag restore failed', err instanceof Error ? err.message : err);
    fails += 1;
  }

  for (const u of disposable) {
    try {
      await db.query(`delete from public.user_leaderboard_runs where user_id=$1`, [u.uid]);
      await db.query(`delete from public.tycoon_purchases where user_id=$1`, [u.uid]);
      await db.query(`delete from public.tycoon_ownership where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_ledger where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_accounts where user_id=$1`, [u.uid]);
      await db.query(`delete from public.progression_claims where user_id=$1`, [u.uid]);
      await db.query(`delete from public.wall_of_fame where user_id=$1`, [u.uid]);
      await db.query(`delete from public.profiles where user_id=$1`, [u.uid]);
      await admin.auth.admin.deleteUser(u.uid);
      console.log('deleted', u.tag, u.uid.slice(0, 8));
    } catch (err) {
      console.error('cleanup user failed', u.tag, err instanceof Error ? err.message : err);
      fails += 1;
    }
  }
}

try {
  // -------------------------------------------------------------------------
  // Preflight + permissions
  // -------------------------------------------------------------------------
  const objects = (
    await db.query(`
    select
      to_regclass('public.tycoon_ownership') is not null as ownership,
      to_regprocedure('public.tycoon_collect_earnings(text)') is not null as collect,
      to_regprocedure('public.tycoon_accrue_at(uuid,timestamptz)') is not null as accrue,
      exists(select 1 from pg_trigger where tgname='tycoon_on_classic_run_trg') as tycoon_trg,
      exists(select 1 from pg_trigger where tgname='classic_rollover_on_run_trg') as rollover_trg
  `)
  ).rows[0];
  check('migrations_present', !!(objects.ownership && objects.collect && objects.accrue && objects.tycoon_trg));
  check('classic_rollover_trigger_intact', objects.rollover_trg === true);

  const perms = await db.query(`
    select p.proname,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname='public' and p.proname like 'tycoon_%'
    order by 1
  `);
  const byName = Object.fromEntries(perms.rows.map((r) => [r.proname, r]));
  for (const name of [
    'tycoon_get_state',
    'tycoon_purchase',
    'tycoon_upgrade',
    'tycoon_collect_earnings',
    'tycoon_set_identity',
  ]) {
    const row = byName[name];
    const anonOk = name === 'tycoon_get_state' ? true : row?.anon_exec === false;
    check(`perm_client_${name}`, !!(row?.auth_exec && anonOk), JSON.stringify(row));
  }
  for (const name of [
    'tycoon_accrue_at',
    'tycoon_try_classic_bonus',
    'tycoon_admin_set_earnings',
    'tycoon_effective_accrual_start',
    'tycoon_cap_remaining_ms',
    'tycoon_lock_user',
    'tycoon_require_user',
    'tycoon_on_classic_run',
  ]) {
    const row = byName[name];
    check(
      `perm_internal_${name}`,
      !!(row && row.anon_exec === false && row.auth_exec === false),
      JSON.stringify(row),
    );
  }

  priorFlags = (
    await db.query(
      `select passive_enabled, classic_bonus_enabled, passive_activated_at, classic_bonus_activated_at
       from public.tycoon_settings where id`,
    )
  ).rows[0];
  check(
    'flags_default_off_before_test',
    priorFlags.passive_enabled === false && priorFlags.classic_bonus_enabled === false,
    JSON.stringify(priorFlags),
  );

  await db.query(`select public.tycoon_admin_set_earnings(true, true)`);
  const enabled = (
    await db.query(`select passive_enabled, classic_bonus_enabled from public.tycoon_settings where id`)
  ).rows[0];
  check('earnings_enabled_for_test', enabled.passive_enabled && enabled.classic_bonus_enabled);

  // -------------------------------------------------------------------------
  // Purchase + all 7 levels + WoF / milestones
  // -------------------------------------------------------------------------
  const owner = await makeUser('own');
  const isol = await makeUser('iso');
  await seedEligible(owner.uid);
  await seedEligible(isol.uid, 2_000_000_000);

  const balBeforeBuy = await bank(owner.uid);
  const buyReq = `buy-${randomUUID()}`.slice(0, 80);
  const buy = await owner.client.rpc('tycoon_purchase', {
    p_request_id: buyReq,
    p_display_name: 'Staging Tycoon',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  check('purchase_rpc_ok', !buy.error, buy.error?.message);
  const balAfterBuy = await bank(owner.uid);
  check(
    'purchase_deducts_1b',
    balBeforeBuy - balAfterBuy === 1_000_000_000,
    `${balBeforeBuy}->${balAfterBuy}`,
  );
  check('purchase_level_1', Number((await ownership(owner.uid))?.level) === 1);
  check(
    'wof_preserved_after_purchase',
    Number(
      (await db.query(`select count(*)::int n from public.wall_of_fame where user_id=$1`, [owner.uid]))
        .rows[0].n,
    ) === 1,
  );
  check(
    'milestone_claim_preserved',
    Number(
      (
        await db.query(
          `select count(*)::int n from public.progression_claims where user_id=$1 and reward_key='bank:4'`,
          [owner.uid],
        )
      ).rows[0].n,
    ) === 1,
  );

  let climbOk = true;
  for (let lvl = 2; lvl <= 7; lvl++) {
    const res = await owner.client.rpc('tycoon_upgrade', {
      p_request_id: `up-${lvl}-${randomUUID()}`.slice(0, 80),
      p_to_level: lvl,
    });
    if (res.error) {
      climbOk = false;
      check(`upgrade_l${lvl}`, false, res.error.message);
      break;
    }
    const row = await ownership(owner.uid);
    const def = LEVELS[lvl - 1];
    const ok =
      Number(row.level) === lvl &&
      Number(row.passive_per_hour) === def.passive &&
      Number(row.classic_bonus) === def.classic;
    check(`upgrade_l${lvl}`, ok, `lvl=${row.level} rate=${row.passive_per_hour}`);
    if (!ok) climbOk = false;
  }
  check('all_seven_levels', climbOk && Number((await ownership(owner.uid))?.level) === 7);

  const dupBuy = await owner.client.rpc('tycoon_purchase', {
    p_request_id: `buy-dup-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Nope',
    p_primary_color: '#111111',
    p_secondary_color: '#222222',
  });
  check(
    'duplicate_purchase_rejected',
    !!dupBuy.error && /already_owned/i.test(dupBuy.error.message || ''),
    dupBuy.error?.message,
  );

  // Bank reconcile: acquire + upgrades ledger vs balance
  const spendKinds = await db.query(
    `select coalesce(sum(-amount),0)::text spent
     from public.bank_ledger
     where user_id=$1 and kind in ('tycoon_acquire','tycoon_upgrade')`,
    [owner.uid],
  );
  const expectedSpend = LEVELS.reduce((s, l) => s + l.cost, 0);
  check(
    'bank_spend_reconcile_levels',
    Number(spendKinds.rows[0].spent) === expectedSpend,
    `spent=${spendKinds.rows[0].spent} expected=${expectedSpend}`,
  );

  // -------------------------------------------------------------------------
  // Passive income
  // -------------------------------------------------------------------------
  const earner = await makeUser('earn');
  await seedEligible(earner.uid, 2_500_000_000);
  const buyE = await earner.client.rpc('tycoon_purchase', {
    p_request_id: `buy-e-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Earner Club',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  check('earner_purchase', !buyE.error, buyE.error?.message);

  const T0 = '2026-06-15T17:00:00.000Z';
  await db.query(`update public.tycoon_settings set passive_activated_at=$1::timestamptz where id`, [
    T0,
  ]);
  await setAccrualClock(earner.uid, T0, T0);
  const a2 = await db.query(
    `select public.tycoon_accrue_at($1::uuid,'2026-06-15T19:00:00.000Z'::timestamptz)::text a`,
    [earner.uid],
  );
  check('passive_offline_2h', Number(a2.rows[0].a) === 200_000, a2.rows[0].a);

  await setAccrualClock(earner.uid, T0, T0);
  const aCap = await db.query(
    `select public.tycoon_accrue_at($1::uuid,'2026-06-16T20:00:00.000Z'::timestamptz)::text a`,
    [earner.uid],
  );
  check('passive_24h_cap', Number(aCap.rows[0].a) === 2_400_000, aCap.rows[0].a);

  await db.query(
    `update public.tycoon_ownership
     set income_accrued=100000, income_carry_units=0, income_last_settled_at=now()
     where user_id=$1`,
    [earner.uid],
  );
  const balPre = await bank(earner.uid);
  const collectReq = `collect-${randomUUID()}`.slice(0, 80);
  const col1 = await earner.client.rpc('tycoon_collect_earnings', { p_request_id: collectReq });
  check('collect_rpc_ok', !col1.error, col1.error?.message);
  const balPost = await bank(earner.uid);
  const passive = await ledgerCount(earner.uid, 'tycoon_passive');
  check(
    'collect_credits_bank',
    balPost >= balPre + 100_000 && passive.n >= 1,
    `Δ=${balPost - balPre} n=${passive.n}`,
  );
  await earner.client.rpc('tycoon_collect_earnings', { p_request_id: collectReq });
  check('collect_duplicate_idempotent', (await bank(earner.uid)) === balPost);

  await db.query(
    `update public.tycoon_ownership
     set income_accrued=200000, income_carry_units=0, income_rate_snapshot=100000,
         income_accrual_started_at=now()-interval '2 hours', income_last_settled_at=now()
     where user_id=$1`,
    [earner.uid],
  );
  const startBefore = (await ownership(earner.uid)).income_accrual_started_at;
  const up2 = await earner.client.rpc('tycoon_upgrade', {
    p_request_id: `up2-${randomUUID()}`.slice(0, 80),
    p_to_level: 2,
  });
  check('upgrade_with_outstanding_ok', !up2.error, up2.error?.message);
  const afterUp = await ownership(earner.uid);
  check('upgrade_preserves_accrued', Number(afterUp.income_accrued) >= 200_000, String(afterUp.income_accrued));
  check(
    'upgrade_preserves_cap_window',
    String(afterUp.income_accrual_started_at) === String(startBefore),
  );
  check(
    'upgrade_new_rate_for_future',
    Number(afterUp.income_rate_snapshot) === 150_000 && Number(afterUp.passive_per_hour) === 150_000,
  );

  // -------------------------------------------------------------------------
  // Simultaneous requests (separate connections)
  // -------------------------------------------------------------------------
  const raceBuy = await makeUser('raceBuy');
  await seedEligible(raceBuy.uid, 2_500_000_000);
  const c1 = raceBuy.client;
  const c2 = await secondClient(raceBuy);
  const [r1, r2] = await Promise.all([
    c1.rpc('tycoon_purchase', {
      p_request_id: `race-buy-a-${randomUUID()}`.slice(0, 80),
      p_display_name: 'Race Buy',
      p_primary_color: '#0B1F3A',
      p_secondary_color: '#F26A2C',
    }),
    c2.rpc('tycoon_purchase', {
      p_request_id: `race-buy-b-${randomUUID()}`.slice(0, 80),
      p_display_name: 'Race Buy 2',
      p_primary_color: '#0B1F3A',
      p_secondary_color: '#F26A2C',
    }),
  ]);
  const ownRace = await ownership(raceBuy.uid);
  const acquireN = await ledgerCount(raceBuy.uid, 'tycoon_acquire');
  const buyOk = (!r1.error ? 1 : 0) + (!r2.error ? 1 : 0);
  check(
    'simultaneous_purchase_single_own',
    Number(ownRace?.level) === 1 && acquireN.n === 1 && buyOk === 1,
    `ok=${buyOk} owns=${!!ownRace} acquireN=${acquireN.n} e1=${r1.error?.message || ''} e2=${r2.error?.message || ''}`,
  );

  const raceUp = await makeUser('raceUp');
  await seedEligible(raceUp.uid, 2_500_000_000);
  await raceUp.client.rpc('tycoon_purchase', {
    p_request_id: `race-up-buy-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Race Up',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  const u1 = raceUp.client;
  const u2 = await secondClient(raceUp);
  const [ur1, ur2] = await Promise.all([
    u1.rpc('tycoon_upgrade', {
      p_request_id: `race-up-a-${randomUUID()}`.slice(0, 80),
      p_to_level: 2,
    }),
    u2.rpc('tycoon_upgrade', {
      p_request_id: `race-up-b-${randomUUID()}`.slice(0, 80),
      p_to_level: 2,
    }),
  ]);
  const upOwn = await ownership(raceUp.uid);
  const upPurchases = await db.query(
    `select count(*)::int n from public.tycoon_purchases where user_id=$1 and to_level=2`,
    [raceUp.uid],
  );
  check(
    'simultaneous_upgrade_single',
    Number(upOwn?.level) === 2 && Number(upPurchases.rows[0].n) === 1,
    `lvl=${upOwn?.level} n=${upPurchases.rows[0].n} e1=${ur1.error?.message || ''} e2=${ur2.error?.message || ''}`,
  );

  // Simultaneous collect via two clients + pinned accrued
  // Freeze rate so a serialized second collect cannot mint dust as a second ledger row.
  await db.query(
    `update public.tycoon_ownership
     set income_accrued=777000, income_carry_units=0, income_last_settled_at=now(),
         income_rate_snapshot=0, passive_per_hour=0
     where user_id=$1`,
    [raceUp.uid],
  );
  const balRace0 = await bank(raceUp.uid);
  const reqColA = `race-col-a-${randomUUID()}`.slice(0, 80);
  const reqColB = `race-col-b-${randomUUID()}`.slice(0, 80);
  const [cr1, cr2] = await Promise.all([
    u1.rpc('tycoon_collect_earnings', { p_request_id: reqColA }),
    u2.rpc('tycoon_collect_earnings', { p_request_id: reqColB }),
  ]);
  const balRace1 = await bank(raceUp.uid);
  const passRace = await ledgerCount(raceUp.uid, 'tycoon_passive');
  const largePosts = await db.query(
    `select count(*)::int n, coalesce(max(amount),0)::text mx
     from public.bank_ledger
     where user_id=$1 and kind='tycoon_passive' and amount >= 777000`,
    [raceUp.uid],
  );
  // Advisory lock serializes: exactly one credit of the pinned pool (not ~1.55M).
  check(
    'simultaneous_collect_no_double',
    Number(largePosts.rows[0].n) === 1 &&
      Number(largePosts.rows[0].mx) === 777_000 &&
      balRace1 === balRace0 + 777_000 &&
      passRace.n === 1,
    `Δ=${balRace1 - balRace0} n=${passRace.n} largeN=${largePosts.rows[0].n} e1=${cr1.error?.message || ''} e2=${cr2.error?.message || ''}`,
  );

  // Separate DB connections racing upgrade on another user
  const raceDb = await makeUser('raceDb');
  await seedEligible(raceDb.uid, 2_500_000_000);
  await raceDb.client.rpc('tycoon_purchase', {
    p_request_id: `race-db-buy-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Race Db',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  const dbA = newDb();
  const dbB = newDb();
  await dbA.connect();
  await dbB.connect();
  try {
    await dbA.query(`select set_config('request.jwt.claim.sub',$1,false)`, [raceDb.uid]);
    await dbA.query(`select set_config('request.jwt.claim.is_anonymous','false',false)`);
    await dbB.query(`select set_config('request.jwt.claim.sub',$1,false)`, [raceDb.uid]);
    await dbB.query(`select set_config('request.jwt.claim.is_anonymous','false',false)`);
    const reqA = `db-up-a-${randomUUID()}`.slice(0, 80);
    const reqB = `db-up-b-${randomUUID()}`.slice(0, 80);
    const settled = await Promise.allSettled([
      dbA.query(`select public.tycoon_upgrade($1, 2::smallint)`, [reqA]),
      dbB.query(`select public.tycoon_upgrade($1, 2::smallint)`, [reqB]),
    ]);
    const lvl = Number((await ownership(raceDb.uid))?.level);
    const n = Number(
      (
        await db.query(
          `select count(*)::int n from public.tycoon_purchases where user_id=$1 and to_level=2`,
          [raceDb.uid],
        )
      ).rows[0].n,
    );
    check(
      'simultaneous_db_upgrade_single',
      lvl === 2 && n === 1,
      `lvl=${lvl} n=${n} s0=${settled[0].status} s1=${settled[1].status}`,
    );
  } finally {
    await dbA.end().catch(() => {});
    await dbB.end().catch(() => {});
  }

  // -------------------------------------------------------------------------
  // Classic runs: above / at / below $1B, losses, 5+1, isolation
  // -------------------------------------------------------------------------
  // Owner is L7 → classic bonus $20M
  const classicBonus = 20_000_000;
  await db.query(
    `update public.tycoon_ownership
     set classic_bonus_day=null, classic_bonus_used=0 where user_id=$1`,
    [owner.uid],
  );

  const below = await insertClassicRun(owner.uid, 500_000_000, `below-${Date.now()}`);
  const belowBonus = await ledgerCount(owner.uid, 'tycoon_classic_bonus', below.id);
  const belowRoll = await ledgerCount(owner.uid, 'classic_run_bonus', below.id);
  check('classic_below_1b_gets_franchise_bonus', belowBonus.n === 1 && belowBonus.total === classicBonus);
  check('classic_below_1b_no_rollover', belowRoll.n === 0, `n=${belowRoll.n}`);
  check('losing_run_reaches_bonus_trigger', belowBonus.n === 1);

  const exact = await insertClassicRun(owner.uid, 1_000_000_000, `exact-${Date.now()}`);
  const exactBonus = await ledgerCount(owner.uid, 'tycoon_classic_bonus', exact.id);
  const exactRoll = await ledgerCount(owner.uid, 'classic_run_bonus', exact.id);
  check('classic_exact_1b_franchise_bonus', exactBonus.n === 1 && exactBonus.total === classicBonus);
  check('classic_exact_1b_no_rollover_surplus', exactRoll.n === 0);

  const above = await insertClassicRun(owner.uid, 1_008_000_000, `above-${Date.now()}`);
  const aboveBonus = await ledgerCount(owner.uid, 'tycoon_classic_bonus', above.id);
  const aboveRoll = await ledgerCount(owner.uid, 'classic_run_bonus', above.id);
  check('classic_above_1b_franchise_bonus', aboveBonus.n === 1 && aboveBonus.total === classicBonus);
  check('classic_above_1b_rollover_8m', aboveRoll.n === 1 && aboveRoll.total === 8_000_000, `${aboveRoll.total}`);

  // Two more to reach 5 (already 3)
  for (let i = 4; i <= 5; i++) {
    await insertClassicRun(owner.uid, 400_000_000 + i, `cap-${i}-${Date.now()}`);
  }
  const used = Number((await ownership(owner.uid)).classic_bonus_used);
  const bonusTotal = await ledgerCount(owner.uid, 'tycoon_classic_bonus');
  check('classic_first_five_bonuses', used === 5 && bonusTotal.n === 5, `used=${used} n=${bonusTotal.n}`);

  const balBefore6 = await bank(owner.uid);
  const sixth = await insertClassicRun(owner.uid, 1_012_000_000, `sixth-${Date.now()}`);
  const sixthBonus = await ledgerCount(owner.uid, 'tycoon_classic_bonus', sixth.id);
  const sixthRoll = await ledgerCount(owner.uid, 'classic_run_bonus', sixth.id);
  const balAfter6 = await bank(owner.uid);
  check('classic_sixth_no_franchise_bonus', sixthBonus.n === 0);
  check(
    'classic_sixth_keeps_rollover',
    sixthRoll.n === 1 && sixthRoll.total === 12_000_000 && balAfter6 === balBefore6 + 12_000_000,
    `roll=${sixthRoll.total} Δ=${balAfter6 - balBefore6}`,
  );

  // Replay same run_id via try → no double
  const replay = await db.query(
    `select public.tycoon_try_classic_bonus($1::uuid, $2)::text a`,
    [owner.uid, above.id],
  );
  check('classic_no_duplicate_bonus', Number(replay.rows[0].a) === 0);

  // Isolation: isol has franchise but owner bonuses don't leak; isol with no ownership yet
  const isolOwnBefore = await ownership(isol.uid);
  check('isolation_no_ownership_yet', isolOwnBefore === null);
  const isolRun = await insertClassicRun(isol.uid, 1_005_000_000, `isol-${Date.now()}`);
  const isolBonus = await ledgerCount(isol.uid, 'tycoon_classic_bonus', isolRun.id);
  check('isolation_non_owner_no_franchise_bonus', isolBonus.n === 0);
  // isol can still get rollover
  const isolRoll = await ledgerCount(isol.uid, 'classic_run_bonus', isolRun.id);
  check('isolation_non_owner_keeps_rollover', isolRoll.n === 1 && isolRoll.total === 5_000_000);

  // Unauthorized: anon cannot purchase; authenticated cannot call admin/accrue via RPC
  const anonClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const anonBuy = await anonClient.rpc('tycoon_purchase', {
    p_request_id: `anon-${randomUUID()}`.slice(0, 80),
    p_display_name: 'Anon',
    p_primary_color: '#0B1F3A',
    p_secondary_color: '#F26A2C',
  });
  check('unauthorized_anon_purchase', !!anonBuy.error, anonBuy.error?.message);

  const adminRpc = await owner.client.rpc('tycoon_admin_set_earnings', {
    p_passive: false,
    p_classic: false,
  });
  check(
    'unauthorized_admin_rpc',
    !!adminRpc.error,
    adminRpc.error?.message || 'unexpected success',
  );

  const accrueRpc = await owner.client.rpc('tycoon_accrue_at', {
    p_uid: owner.uid,
    p_now: new Date().toISOString(),
  });
  check('unauthorized_accrue_rpc', !!accrueRpc.error, accrueRpc.error?.message || 'unexpected success');

  // Cross-user: isol cannot see owner ownership via table select (RLS)
  const cross = await isol.client.from('tycoon_ownership').select('user_id,level').eq('user_id', owner.uid);
  check(
    'rls_cannot_read_other_ownership',
    !cross.error && (cross.data?.length ?? 0) === 0,
    JSON.stringify(cross),
  );

  // -------------------------------------------------------------------------
  // Classic rollover + trivia regression smoke
  // -------------------------------------------------------------------------
  check('rollover_still_pays_with_tycoon', aboveRoll.total === 8_000_000 && sixthRoll.total === 12_000_000);

  // Trivia payment path still accepts bank_post of existing kinds (no constraint break)
  try {
    await bankPost(isol.uid, 1, `trivia-kind-probe-${Date.now()}`);
    // Ensure classic_run_bonus / level_reward still allowed
    await db.query(
      `select public.bank_post($1::uuid, 1::bigint, 'level_reward', $2, '{}'::jsonb)`,
      [isol.uid, `level-probe-${Date.now()}`],
    );
    check('bank_kinds_trivia_level_intact', true);
  } catch (err) {
    check('bank_kinds_trivia_level_intact', false, err instanceof Error ? err.message : String(err));
  }

  // Final bank reconcile for owner: seed + credits - spends
  const ownerLedger = await db.query(
    `select coalesce(sum(amount),0)::text s from public.bank_ledger where user_id=$1`,
    [owner.uid],
  );
  const ownerBal = await bank(owner.uid);
  check(
    'owner_bank_ledger_matches_balance',
    Number(ownerLedger.rows[0].s) === ownerBal,
    `sum=${ownerLedger.rows[0].s} bal=${ownerBal}`,
  );
} catch (err) {
  console.error('FATAL', err);
  fails += 1;
} finally {
  await cleanup();
  await db.end().catch(() => {});
}

console.log(`\n${fails === 0 ? 'ALL PASS' : `${fails} FAILED`}`);
process.exit(fails ? 1 : 0);
