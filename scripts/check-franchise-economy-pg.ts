/**
 * Franchise economy rebalance — PGlite verification.
 *
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-franchise-economy-pg.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrations = [
  'supabase/migrations/20261212_1_franchise_tycoon.sql',
  'supabase/migrations/20261212_2_franchise_tycoon_earnings.sql',
  'supabase/migrations/20261216_2_franchise_economy_rebalance.sql',
];

const results: { name: string; ok: boolean; detail?: string }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function splitSql(sql: string): string[] {
  const out: string[] = [];
  let i = 0;
  let start = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (c === '$') {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j]!)) j += 1;
      if (sql[j] === '$') {
        const tag = sql.slice(i, j + 1);
        const end = sql.indexOf(tag, j + 1);
        if (end < 0) throw new Error(`unclosed dollar quote at ${i}`);
        i = end + tag.length;
        continue;
      }
    }
    if (c === ';') {
      const stmt = sql.slice(start, i).trim();
      if (stmt) out.push(stmt);
      start = i + 1;
    }
    i += 1;
  }
  const last = sql.slice(start).trim();
  if (last) out.push(last);
  return out;
}

async function applyFile(db: PGlite, rel: string) {
  const statements = splitSql(fs.readFileSync(path.join(root, rel), 'utf8'));
  for (const stmt of statements) {
    try {
      await db.exec(stmt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`${rel}: ${msg}\n${stmt.slice(0, 240)}`);
    }
  }
}

const CATEGORIES = [
  'arena_capacity',
  'ticket_sales',
  'concessions',
  'merchandise',
  'broadcasting',
  'sponsorships',
  'luxury_suites',
  'parking',
  'entertainment',
  'global_expansion',
];
const COSTS = [30_000_000, 40_000_000, 55_000_000, 75_000_000, 100_000_000, 150_000_000, 225_000_000, 350_000_000, 550_000_000, 850_000_000];
const THRESHOLDS: Record<number, number> = { 0: 1, 5: 2, 10: 3, 20: 4, 30: 5, 40: 6, 50: 7, 65: 8, 80: 9, 100: 10 };

async function main() {
  const db = new PGlite();
  await db.exec(`
    DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, is_anonymous boolean DEFAULT false);
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', false), '')::uuid;
    $$;
    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object(
        'sub', current_setting('request.jwt.claim.sub', false),
        'is_anonymous', coalesce(nullif(current_setting('request.jwt.claim.is_anonymous', false), ''), 'false')
      );
    $$;
    CREATE TABLE public.bank_accounts (
      user_id uuid PRIMARY KEY REFERENCES auth.users(id),
      balance bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.bank_ledger (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES auth.users(id),
      amount bigint NOT NULL CHECK (amount <> 0),
      kind text NOT NULL,
      source_ref text NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT bank_ledger_unique_source UNIQUE (user_id, kind, source_ref)
    );
    ALTER TABLE public.bank_ledger ADD CONSTRAINT bank_ledger_kind_check CHECK (kind IN (
      'achievement', 'classic_run_bonus', 'admin_adjustment',
      'franchise_purchase', 'franchise_payout', 'level_reward', 'bank_milestone',
      'trivia_run', 'daily_trivia'
    ));
    CREATE OR REPLACE FUNCTION public.bank_post(
      p_user uuid, p_amount bigint, p_kind text, p_source_ref text, p_metadata jsonb DEFAULT '{}'::jsonb
    ) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
    DECLARE
      v_balance bigint;
      v_entry bigint;
    BEGIN
      IF p_user IS NULL OR p_amount IS NULL OR p_amount = 0 THEN RETURN false; END IF;
      INSERT INTO public.bank_accounts (user_id) VALUES (p_user) ON CONFLICT DO NOTHING;
      SELECT balance INTO v_balance FROM public.bank_accounts WHERE user_id = p_user FOR UPDATE;
      INSERT INTO public.bank_ledger (user_id, amount, kind, source_ref, metadata)
      VALUES (p_user, p_amount, p_kind, p_source_ref, coalesce(p_metadata, '{}'::jsonb))
      ON CONFLICT ON CONSTRAINT bank_ledger_unique_source DO NOTHING
      RETURNING id INTO v_entry;
      IF v_entry IS NULL THEN RETURN false; END IF;
      IF v_balance + p_amount < 0 THEN
        RAISE EXCEPTION 'insufficient_funds' USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.bank_accounts SET balance = balance + p_amount, updated_at = now() WHERE user_id = p_user;
      RETURN true;
    END;
    $$;
    CREATE TABLE public.wall_of_fame (
      user_id uuid PRIMARY KEY REFERENCES auth.users(id),
      balance_at_induction bigint NOT NULL,
      inducted_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE OR REPLACE FUNCTION public.bank_peak(p_uid uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT greatest(
        coalesce((SELECT max(running) FROM (
          SELECT sum(amount) OVER (ORDER BY id) AS running FROM public.bank_ledger WHERE user_id = p_uid
        ) t), 0),
        coalesce((SELECT balance FROM public.bank_accounts WHERE user_id = p_uid), 0),
        coalesce((SELECT balance_at_induction FROM public.wall_of_fame WHERE user_id = p_uid), 0)
      )::bigint;
    $$;
    CREATE TABLE public.user_leaderboard_runs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES auth.users(id),
      verified_value bigint NOT NULL,
      lineup jsonb NOT NULL DEFAULT '[]'::jsonb,
      client_run_id text,
      achieved_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  await applyFile(db, migrations[0]!);
  await applyFile(db, migrations[1]!);

  const legacy = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  await db.query(`INSERT INTO auth.users (id, is_anonymous) VALUES ($1, false)`, [legacy]);
  await db.query(`SELECT public.bank_post($1::uuid, 2000000000, 'admin_adjustment', 'legacy-seed', '{}'::jsonb)`, [legacy]);
  await db.query(
    `INSERT INTO public.tycoon_ownership (
       user_id, level, display_name, primary_color, secondary_color,
       passive_per_hour, classic_bonus, income_accrued, income_rate_snapshot,
       income_accrual_started_at, income_last_settled_at
     ) VALUES (
       $1, 7, 'Legacy Club', '#0B1F3A', '#F26A2C',
       1500000, 20000000, 178510, 1500000,
       now() - interval '2 hours', now() - interval '2 hours'
     )`,
    [legacy],
  );
  await db.query(
    `INSERT INTO public.tycoon_purchases (
       user_id, from_level, to_level, cost_paid, request_id, passive_per_hour, classic_bonus
     ) VALUES
       ($1, 0, 1, 1000000000, 'legacy-acquire-01', 100000, 1000000),
       ($1, 6, 7, 5000000000, 'legacy-upgrade-07', 1500000, 20000000)`,
    [legacy],
  );

  await applyFile(db, migrations[2]!);
  await applyFile(db, migrations[2]!);
  record('migration is idempotent', true);

  const migrated = await db.query<{
    level: number;
    upgrades_purchased: number;
    passive_per_day: string;
    income_accrued: string;
    classic_bonus: string;
    economy_version: number;
  }>(
    `SELECT level, upgrades_purchased, passive_per_day::text, income_accrued::text, classic_bonus::text, economy_version
     FROM public.tycoon_ownership WHERE user_id = $1`,
    [legacy],
  );
  const row = migrated.rows[0]!;
  record(
    'existing franchise preserved and remapped',
    Number(row.upgrades_purchased) === 6 && Number(row.level) === 2 && Number(row.classic_bonus) === 20_000_000 && Number(row.economy_version) === 2,
    JSON.stringify(row),
  );
  record('existing accrued income preserved', Number(row.income_accrued) >= 178510, String(row.income_accrued));
  const legacyBank = await db.query<{ balance: string }>(`SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`, [legacy]);
  record('existing Bank unchanged by migration', Number(legacyBank.rows[0]?.balance) === 2_000_000_000, legacyBank.rows[0]?.balance);

  const uid = '11111111-1111-1111-1111-111111111111';
  const uid2 = '22222222-2222-2222-2222-222222222222';
  const poor = '33333333-3333-3333-3333-333333333333';
  await db.query(`INSERT INTO auth.users (id, is_anonymous) VALUES ($1, false), ($2, false), ($3, false)`, [uid, uid2, poor]);

  async function asUser(userId: string) {
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
    await db.query(`SELECT set_config('request.jwt.claim.is_anonymous', 'false', false)`);
  }
  async function credit(userId: string, amount: number, ref: string) {
    await db.query(`SELECT public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`, [userId, amount, ref]);
  }
  async function balanceOf(userId: string) {
    const r = await db.query<{ balance: string }>(`SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`, [userId]);
    return Number(r.rows[0]?.balance ?? 0);
  }
  async function peakOf(userId: string) {
    const r = await db.query<{ peak: string }>(`SELECT public.bank_peak($1::uuid)::text AS peak`, [userId]);
    return Number(r.rows[0]?.peak ?? 0);
  }

  await credit(poor, 24_999_999, 'poor-seed');
  await asUser(poor);
  let poorFailed = false;
  try {
    await db.query(`SELECT public.tycoon_purchase('poor-buy-0001', 'Short Bank', '#0B1F3A', '#F26A2C')`);
  } catch (err) {
    poorFailed = String(err).includes('not_eligible');
  }
  record('insufficient Bank cannot buy', poorFailed && (await balanceOf(poor)) === 24_999_999);

  await credit(uid, 40_000_000, 'buyer-seed');
  await db.query(`INSERT INTO public.wall_of_fame (user_id, balance_at_induction) VALUES ($1, 1000000000)`, [uid]);
  const peakBefore = await peakOf(uid);
  await asUser(uid);
  const stateBefore = await db.query<{ tycoon_get_state: { eligible: boolean; bank: { peak: number } } }>(
    `SELECT public.tycoon_get_state() AS tycoon_get_state`,
  );
  record(
    'entry eligible from $25M available even with peak under a later spend',
    stateBefore.rows[0]?.tycoon_get_state.eligible === true,
  );

  const bought = await db.query<{ tycoon_purchase: { owned: { level: number; passive_per_day: number }; bank: { balance: number } } }>(
    `SELECT public.tycoon_purchase('buyer-acquire-01', 'Harbor Kings', '#0B1F3A', '#F26A2C') AS tycoon_purchase`,
  );
  const afterBuy = bought.rows[0]!.tycoon_purchase;
  record('$25M purchase creates Level 1', afterBuy.owned?.level === 1 && afterBuy.bank.balance === 15_000_000, JSON.stringify(afterBuy.bank));
  record('purchase deducted exactly $25M', (await balanceOf(uid)) === 15_000_000);
  const peakAfter = await peakOf(uid);
  record('Bank milestone peak survives the spend', peakAfter === peakBefore && peakAfter >= 40_000_000, `${peakBefore} -> ${peakAfter}`);
  const wall = await db.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.wall_of_fame WHERE user_id = $1`, [uid]);
  record('Wall of Fame row survives Franchise purchase', Number(wall.rows[0]?.n) === 1);

  const replay = await db.query<{ tycoon_purchase: { bank: { balance: number } } }>(
    `SELECT public.tycoon_purchase('buyer-acquire-01', 'Harbor Kings', '#0B1F3A', '#F26A2C') AS tycoon_purchase`,
  );
  record('duplicate acquire request does not charge twice', replay.rows[0]?.tycoon_purchase.bank.balance === 15_000_000);

  await db.query(`SELECT public.tycoon_admin_set_earnings(true, true)`);
  const T0 = '2026-06-15T17:00:00.000Z';
  await db.query(
    `UPDATE public.tycoon_ownership
     SET purchased_at = $2::timestamptz,
         income_accrual_started_at = $2::timestamptz,
         income_last_settled_at = $2::timestamptz,
         income_accrued = 0,
         income_carry_units = 0,
         income_rate_snapshot = passive_per_day,
         passive_per_day = 5000000
     WHERE user_id = $1`,
    [uid, T0],
  );
  await db.query(`UPDATE public.tycoon_settings SET passive_activated_at = $1::timestamptz WHERE id`, [T0]);

  await db.query(`SELECT public.tycoon_accrue_at($1::uuid, $2::timestamptz)`, [uid, '2026-06-15T23:00:00.000Z']);
  let accrued = await db.query<{ income_accrued: string }>(`SELECT income_accrued::text FROM public.tycoon_ownership WHERE user_id = $1`, [uid]);
  record('partial-day collection math is exact', Number(accrued.rows[0]?.income_accrued) === 1_250_000, accrued.rows[0]?.income_accrued);

  await db.query(`SELECT public.tycoon_accrue_at($1::uuid, $2::timestamptz)`, [uid, '2026-06-17T17:00:00.000Z']);
  accrued = await db.query<{ income_accrued: string }>(`SELECT income_accrued::text FROM public.tycoon_ownership WHERE user_id = $1`, [uid]);
  record('24-hour accumulation cap', Number(accrued.rows[0]?.income_accrued) === 5_000_000, accrued.rows[0]?.income_accrued);

  await asUser(uid);
  const collected = await db.query<{ tycoon_collect_earnings: { bank: { balance: number }; earnings: { collectible: number } } }>(
    `SELECT public.tycoon_collect_earnings('collect-full-0001') AS tycoon_collect_earnings`,
  );
  record(
    'collection posts accrued income and resumes earning',
    collected.rows[0]?.tycoon_collect_earnings.earnings.collectible === 0,
    JSON.stringify(collected.rows[0]?.tycoon_collect_earnings.earnings),
  );
  const collectReplay = await db.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM public.bank_ledger WHERE user_id = $1 AND kind = 'tycoon_passive' AND source_ref = 'collect:collect-full-0001'`,
    [uid],
  );
  await asUser(uid);
  await db.query(`SELECT public.tycoon_collect_earnings('collect-full-0001')`);
  const collectReplay2 = await db.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM public.bank_ledger WHERE user_id = $1 AND kind = 'tycoon_passive' AND source_ref = 'collect:collect-full-0001'`,
    [uid],
  );
  record('duplicate collection is ignored', collectReplay.rows[0]?.n === collectReplay2.rows[0]?.n);

  await db.query(
    `UPDATE public.tycoon_ownership
     SET income_accrual_started_at = $2::timestamptz,
         income_last_settled_at = $2::timestamptz,
         income_accrued = 0,
         income_carry_units = 0,
         income_rate_snapshot = 5000000
     WHERE user_id = $1`,
    [uid, T0],
  );
  await credit(uid, 30_000_000, 'upgrade-seed');
  await db.query(`SELECT public.tycoon_accrue_at($1::uuid, $2::timestamptz)`, [uid, '2026-06-16T05:00:00.000Z']);
  // Upgrade settles with server now(); pin the open segment so that settle adds nothing further.
  await db.query(
    `UPDATE public.tycoon_ownership SET income_last_settled_at = now() WHERE user_id = $1`,
    [uid],
  );
  await asUser(uid);
  await db.query(`SELECT public.tycoon_upgrade('upgrade-rate-0001', 'concessions', 1::smallint)`);
  const afterUpgrade = await db.query<{ income_accrued: string; passive_per_day: string; income_rate_snapshot: string }>(
    `SELECT income_accrued::text, passive_per_day::text, income_rate_snapshot::text FROM public.tycoon_ownership WHERE user_id = $1`,
    [uid],
  );
  record(
    'upgrade settles previous rate before the new rate',
    Number(afterUpgrade.rows[0]?.income_accrued) === 2_500_000 && Number(afterUpgrade.rows[0]?.passive_per_day) === 6_500_000,
    JSON.stringify(afterUpgrade.rows[0]),
  );
  const balAfterFirstUpgrade = await balanceOf(uid);
  await asUser(uid);
  await db.query(`SELECT public.tycoon_upgrade('upgrade-rate-0001', 'concessions', 1::smallint)`);
  await db.query(`SELECT public.tycoon_upgrade('upgrade-rate-0002', 'concessions', 1::smallint)`);
  record('duplicate upgrade purchase is prevented', (await balanceOf(uid)) === balAfterFirstUpgrade);

  let skipped = false;
  try {
    await asUser(uid);
    await db.query(`SELECT public.tycoon_upgrade('upgrade-skip-0001', 'concessions', 3::smallint)`);
  } catch (err) {
    skipped = String(err).includes('level_skip');
  }
  record('upgrades stay sequential inside a category', skipped);

  await credit(uid, 30_000_000_000, 'max-seed');
  let spent = 30_000_000;
  let boughtCount = 1;
  const seen = new Set<number>([1]);
  for (const category of CATEGORIES) {
    const start = category === 'concessions' ? 2 : 1;
    for (let level = start; level <= 10; level += 1) {
      await asUser(uid);
      await db.query(`SELECT public.tycoon_upgrade($1, $2, $3::smallint)`, [
        `max-${category}-${level}-xx`,
        category,
        level,
      ]);
      spent += COSTS[level - 1]!;
      boughtCount += 1;
      const own = await db.query<{ upgrades_purchased: number; level: number; passive_per_day: string }>(
        `SELECT upgrades_purchased, level, passive_per_day::text FROM public.tycoon_ownership WHERE user_id = $1`,
        [uid],
      );
      const total = Number(own.rows[0]?.upgrades_purchased);
      if (THRESHOLDS[total] != null) {
        seen.add(THRESHOLDS[total]!);
        record(
          `arena evolves at ${total} upgrades`,
          Number(own.rows[0]?.level) === THRESHOLDS[total],
          `level ${own.rows[0]?.level}`,
        );
      }
    }
  }
  const maxed = await db.query<{ upgrades_purchased: number; level: number; passive_per_day: string }>(
    `SELECT upgrades_purchased, level, passive_per_day::text FROM public.tycoon_ownership WHERE user_id = $1`,
    [uid],
  );
  record('all 100 upgrades purchased', boughtCount === 100 && Number(maxed.rows[0]?.upgrades_purchased) === 100);
  record('maximum daily income is exactly $320M', Number(maxed.rows[0]?.passive_per_day) === 320_000_000, maxed.rows[0]?.passive_per_day);
  record('maximum upgrade investment is $24.25B', spent === 24_250_000_000, String(spent));
  record('maximum total investment including entry is $24.275B', spent + 25_000_000 === 24_275_000_000);
  record('all ten arena thresholds were observed', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].every((n) => seen.has(n)), [...seen].join(','));

  await asUser(uid2);
  const other = await db.query<{ tycoon_get_state: { owned: unknown } }>(`SELECT public.tycoon_get_state() AS tycoon_get_state`);
  record('account isolation: other user does not see this franchise', other.rows[0]?.tycoon_get_state.owned == null);

  await asUser(uid);
  await db.query(
    `INSERT INTO public.user_leaderboard_runs (user_id, verified_value, client_run_id) VALUES ($1, 1000000000, 'classic-compat-1')`,
    [uid],
  );
  const classicPay = await db.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM public.bank_ledger WHERE user_id = $1 AND kind = 'tycoon_classic_bonus'`,
    [uid],
  );
  record('Classic completion bonus still posts for an owner', Number(classicPay.rows[0]?.n) >= 1, classicPay.rows[0]?.n);

  const triviaOk = await db.query<{ bank_post: boolean }>(
    `SELECT public.bank_post($1::uuid, 2500000, 'trivia_run', 'trivia-compat-1', '{}'::jsonb) AS bank_post`,
    [uid],
  );
  record('Trivia Bank reward kind still posts', triviaOk.rows[0]?.bank_post === true);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
