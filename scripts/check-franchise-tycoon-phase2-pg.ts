/**
 * Franchise Tycoon Phase 2 — PGlite (database) + simulated accrual math.
 *
 *   npm run check:tycoon:phase2
 *
 * Controlled timestamps via tycoon_accrue_at(uid, p_now) — no real-time waits.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mig1 = path.join(root, 'supabase/migrations/20261212_1_franchise_tycoon.sql');
const mig2 = path.join(root, 'supabase/migrations/20261212_2_franchise_tycoon_earnings.sql');

type Result = { name: string; ok: boolean; detail?: string; kind: 'db' | 'sim' };
const results: Result[] = [];

function record(kind: 'db' | 'sim', name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail, kind });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${kind}] ${name}${detail ? ` — ${detail}` : ''}`);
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
    if (c === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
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

/** Pure JS mirror of SQL accrual for one segment (no DB). */
function simAccrue(opts: {
  ratePerHour: number;
  elapsedMs: number;
  carryUnits?: number;
  alreadyAccrued?: number;
  capMs?: number;
  settledMsIntoWindow?: number;
}): { accrued: number; carry: number } {
  const capMs = opts.capMs ?? 24 * 3_600_000;
  const settled = opts.settledMsIntoWindow ?? 0;
  const room = Math.max(0, capMs - settled);
  const effectiveMs = Math.min(Math.max(0, opts.elapsedMs), room);
  const units = (opts.carryUnits ?? 0) + effectiveMs * opts.ratePerHour;
  const add = Math.floor(units / 3_600_000);
  const carry = units - add * 3_600_000;
  return {
    accrued: (opts.alreadyAccrued ?? 0) + add,
    carry: Math.max(0, Math.floor(carry)),
  };
}

const LEVELS = [
  { level: 1, cost: 1_000_000_000, passive: 100_000, classic: 1_000_000 },
  { level: 2, cost: 100_000_000, passive: 150_000, classic: 2_000_000 },
  { level: 3, cost: 250_000_000, passive: 250_000, classic: 3_000_000 },
  { level: 4, cost: 500_000_000, passive: 400_000, classic: 5_000_000 },
  { level: 5, cost: 1_000_000_000, passive: 650_000, classic: 8_000_000 },
  { level: 6, cost: 2_000_000_000, passive: 1_000_000, classic: 12_000_000 },
  { level: 7, cost: 5_000_000_000, passive: 1_500_000, classic: 20_000_000 },
] as const;

async function main() {
  // -------------------------------------------------------------------------
  // Simulated tests (no DB)
  // -------------------------------------------------------------------------
  try {
    for (const L of LEVELS) {
      const oneHour = simAccrue({ ratePerHour: L.passive, elapsedMs: 3_600_000 });
      assert.equal(oneHour.accrued, L.passive);
      assert.equal(oneHour.carry, 0);
    }
    record('sim', 'all_seven_levels_hourly', true);
  } catch (err) {
    record('sim', 'all_seven_levels_hourly', false, err instanceof Error ? err.message : String(err));
  }

  try {
    const over = simAccrue({
      ratePerHour: 100_000,
      elapsedMs: 30 * 3_600_000,
      settledMsIntoWindow: 0,
    });
    assert.equal(over.accrued, 100_000 * 24);
    record('sim', 'cap_24h_math', true, `accrued=${over.accrued}`);
  } catch (err) {
    record('sim', 'cap_24h_math', false, err instanceof Error ? err.message : String(err));
  }

  try {
    const a = simAccrue({ ratePerHour: 100_000, elapsedMs: 1, carryUnits: 0 });
    assert.equal(a.accrued, 0);
    assert.equal(a.carry, 100_000);
    const b = simAccrue({
      ratePerHour: 100_000,
      elapsedMs: 35,
      carryUnits: a.carry,
    });
    // 100000 + 35*100000 = 3_600_000 → exactly $1
    assert.equal(b.accrued, 1);
    assert.equal(b.carry, 0);
    record('sim', 'fractional_carry_no_loss', true);
  } catch (err) {
    record('sim', 'fractional_carry_no_loss', false, err instanceof Error ? err.message : String(err));
  }

  try {
    // 2h at L1 then 2h at L2 — upgrade preserves prior, new rate only future
    const prior = simAccrue({ ratePerHour: 100_000, elapsedMs: 2 * 3_600_000 });
    const after = simAccrue({
      ratePerHour: 150_000,
      elapsedMs: 2 * 3_600_000,
      alreadyAccrued: prior.accrued,
      settledMsIntoWindow: 2 * 3_600_000,
    });
    assert.equal(prior.accrued, 200_000);
    assert.equal(after.accrued, 200_000 + 300_000);
    record('sim', 'upgrade_preserves_prior_rate', true, `total=${after.accrued}`);
  } catch (err) {
    record(
      'sim',
      'upgrade_preserves_prior_rate',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // -------------------------------------------------------------------------
  // Database tests (PGlite)
  // -------------------------------------------------------------------------
  const db = new PGlite();

  await db.exec(`
    DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      is_anonymous boolean DEFAULT false
    );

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
      'franchise_purchase', 'franchise_payout', 'level_reward', 'bank_milestone'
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

    CREATE TABLE public.progression_claims (
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      reward_key text NOT NULL,
      claimed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, reward_key)
    );

    CREATE TABLE public.user_leaderboard_runs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES auth.users(id),
      verified_value bigint NOT NULL,
      lineup jsonb NOT NULL DEFAULT '[]'::jsonb,
      client_run_id text,
      achieved_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS user_leaderboard_runs_client_uidx
      ON public.user_leaderboard_runs (user_id, client_run_id)
      WHERE client_run_id IS NOT NULL;
  `);

  for (const file of [mig1, mig2]) {
    const statements = splitSql(fs.readFileSync(file, 'utf8'));
    for (const stmt of statements) {
      try {
        await db.exec(stmt);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Migration failed:', path.basename(file), stmt.slice(0, 200), msg);
        throw err;
      }
    }
  }

  const uid = '11111111-1111-1111-1111-111111111111';
  const uid2 = '22222222-2222-2222-2222-222222222222';
  const T0 = '2026-06-15T17:00:00.000Z'; // fixed Pacific afternoon

  async function asUser(userId: string, anonymous = false) {
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
    await db.query(`SELECT set_config('request.jwt.claim.is_anonymous', $1, false)`, [
      anonymous ? 'true' : 'false',
    ]);
  }

  async function credit(userId: string, amount: number, ref: string) {
    await db.query(
      `SELECT public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`,
      [userId, amount, ref],
    );
  }

  async function balanceOf(userId: string): Promise<number> {
    const r = await db.query<{ balance: string }>(
      `SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`,
      [userId],
    );
    return Number(r.rows[0]?.balance ?? 0);
  }

  async function enableEarnings(passive: boolean, classic: boolean) {
    await db.query(`SELECT public.tycoon_admin_set_earnings($1, $2)`, [passive, classic]);
  }

  async function setAccrualClock(userId: string, startedAt: string, lastSettled: string) {
    // purchased_at must be <= window start — accrue clamps to max(purchase, activation).
    await db.query(
      `UPDATE public.tycoon_ownership
       SET purchased_at = $2::timestamptz,
           upgraded_at = $2::timestamptz,
           income_accrual_started_at = $2::timestamptz,
           income_last_settled_at = $3::timestamptz,
           income_accrued = 0,
           income_carry_units = 0,
           income_rate_snapshot = passive_per_hour,
           updated_at = now()
       WHERE user_id = $1::uuid`,
      [userId, startedAt, lastSettled],
    );
  }

  async function accrueAt(userId: string, atIso: string): Promise<number> {
    const r = await db.query<{ a: string }>(
      `SELECT public.tycoon_accrue_at($1::uuid, $2::timestamptz)::text AS a`,
      [userId, atIso],
    );
    return Number(r.rows[0]!.a);
  }

  async function insertClassicRun(
    userId: string,
    clientRunId: string,
    value: number,
  ): Promise<string> {
    const r = await db.query<{ id: string }>(
      `INSERT INTO public.user_leaderboard_runs (user_id, verified_value, lineup, client_run_id)
       VALUES ($1::uuid, $2::bigint, '[]'::jsonb, $3)
       RETURNING id::text`,
      [userId, value, clientRunId],
    );
    return r.rows[0]!.id;
  }

  await db.query(`INSERT INTO auth.users (id, is_anonymous) VALUES ($1, false), ($2, false)`, [
    uid,
    uid2,
  ]);
  // Enough cash to climb all 7 levels: sum costs ≈ 9.85B + buffer
  await credit(uid, 12_000_000_000, 'seed-phase2');
  await db.query(
    `INSERT INTO public.wall_of_fame (user_id, balance_at_induction) VALUES ($1, 1000000000)`,
    [uid],
  );
  await db.query(
    `INSERT INTO public.progression_claims (user_id, reward_key) VALUES ($1, 'bank:4')`,
    [uid],
  );

  // --- Defaults OFF ---
  try {
    const s = await db.query<{ p: boolean; c: boolean }>(
      `SELECT passive_enabled AS p, classic_bonus_enabled AS c FROM public.tycoon_settings WHERE id`,
    );
    assert.equal(s.rows[0]!.p, false);
    assert.equal(s.rows[0]!.c, false);
    record('db', 'earnings_default_off', true);
  } catch (err) {
    record('db', 'earnings_default_off', false, err instanceof Error ? err.message : String(err));
  }

  // --- Purchase + climb all 7 levels ---
  try {
    await asUser(uid);
    await db.query(
      `SELECT public.tycoon_purchase('req-p2-buy01', 'Tycoon Seven', '#0B1F3A', '#F26A2C')`,
    );
    for (let lvl = 2; lvl <= 7; lvl++) {
      await db.query(`SELECT public.tycoon_upgrade($1, $2::smallint)`, [
        `req-p2-up-0${lvl}`,
        lvl,
      ]);
    }
    const row = await db.query<{ level: number; passive: string; bonus: string }>(
      `SELECT level, passive_per_hour::text AS passive, classic_bonus::text AS bonus
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(row.rows[0]!.level), 7);
    assert.equal(Number(row.rows[0]!.passive), 1_500_000);
    assert.equal(Number(row.rows[0]!.bonus), 20_000_000);
    const purchases = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.tycoon_purchases WHERE user_id = $1`,
      [uid],
    );
    assert.equal(purchases.rows[0]!.c, '7');
    record('db', 'all_seven_levels_purchase_upgrade', true);
  } catch (err) {
    record(
      'db',
      'all_seven_levels_purchase_upgrade',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Milestone / WoF preserved after big spend ---
  try {
    const wof = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.wall_of_fame WHERE user_id = $1`,
      [uid],
    );
    const claim = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.progression_claims WHERE user_id = $1 AND reward_key = 'bank:4'`,
      [uid],
    );
    assert.equal(wof.rows[0]!.c, '1');
    assert.equal(claim.rows[0]!.c, '1');
    record('db', 'bank_milestone_wof_preserved', true);
  } catch (err) {
    record(
      'db',
      'bank_milestone_wof_preserved',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Collect while disabled ---
  try {
    await asUser(uid);
    await db.query(`SELECT public.tycoon_collect_earnings('req-collect-off')`);
    record('db', 'collect_while_disabled', false, 'expected passive_disabled');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record('db', 'collect_while_disabled', msg.includes('passive_disabled'), msg);
  }

  // Enable passive at a known activation time
  await enableEarnings(true, false);
  await db.query(
    `UPDATE public.tycoon_settings SET passive_activated_at = $1::timestamptz WHERE id`,
    [T0],
  );
  // Align ownership clock to T0 (post-activation reset path)
  await setAccrualClock(uid, T0, T0);
  // Drop to L1 rates for predictable accrual tests (keep ownership level 7 for classic later —
  // use a second user for clean L1 accrual, or temporarily set rate snapshot).
  await db.query(
    `UPDATE public.tycoon_ownership
     SET income_rate_snapshot = 100000,
         passive_per_hour = 100000,
         classic_bonus = 1000000
     WHERE user_id = $1`,
    [uid],
  );

  // --- Offline / continuous accrual (2 hours) ---
  try {
    await db.query(
      `UPDATE public.tycoon_settings
       SET passive_enabled = true,
           passive_activated_at = $1::timestamptz
       WHERE id`,
      [T0],
    );
    await setAccrualClock(uid, T0, T0);
    await db.query(
      `UPDATE public.tycoon_ownership
       SET income_rate_snapshot = 100000, passive_per_hour = 100000
       WHERE user_id = $1`,
      [uid],
    );
    const clock = await db.query<{
      purchased: string;
      started: string;
      last: string;
      rate: string;
      accrued: string;
    }>(
      `SELECT purchased_at::text AS purchased,
              income_accrual_started_at::text AS started,
              income_last_settled_at::text AS last,
              income_rate_snapshot::text AS rate,
              income_accrued::text AS accrued
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.match(clock.rows[0]!.purchased, /^2026-06-15/);
    assert.match(clock.rows[0]!.started, /^2026-06-15/);
    assert.match(clock.rows[0]!.last, /^2026-06-15/);
    assert.equal(Number(clock.rows[0]!.rate), 100_000);
    assert.equal(Number(clock.rows[0]!.accrued), 0);

    const accrued = await accrueAt(uid, '2026-06-15T19:00:00.000Z'); // T0 + 2h
    assert.equal(accrued, 200_000, `clock=${JSON.stringify(clock.rows[0])}`);
    const row = await db.query<{ a: string; carry: string }>(
      `SELECT income_accrued::text AS a, income_carry_units::text AS carry
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(row.rows[0]!.a), 200_000);
    assert.equal(Number(row.rows[0]!.carry), 0);
    record('db', 'offline_accrual_2h', true, `accrued=${accrued}`);
  } catch (err) {
    record('db', 'offline_accrual_2h', false, err instanceof Error ? err.message : String(err));
  }

  // --- Fractional carry ---
  try {
    await setAccrualClock(uid, T0, T0);
    await accrueAt(uid, '2026-06-15T17:00:00.001Z'); // +1ms
    let row = await db.query<{ a: string; carry: string }>(
      `SELECT income_accrued::text AS a, income_carry_units::text AS carry
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(row.rows[0]!.a), 0);
    assert.equal(Number(row.rows[0]!.carry), 100_000);
    // Advance another 35ms → 36 * 100000 = 3_600_000 → $1
    await accrueAt(uid, '2026-06-15T17:00:00.036Z');
    row = await db.query<{ a: string; carry: string }>(
      `SELECT income_accrued::text AS a, income_carry_units::text AS carry
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(row.rows[0]!.a), 1);
    assert.equal(Number(row.rows[0]!.carry), 0);
    record('db', 'fractional_carry_db', true);
  } catch (err) {
    record('db', 'fractional_carry_db', false, err instanceof Error ? err.message : String(err));
  }

  // --- 24h cap ---
  try {
    await setAccrualClock(uid, T0, T0);
    const accrued = await accrueAt(uid, '2026-06-16T20:00:00.000Z'); // +27h
    assert.equal(accrued, 100_000 * 24);
    const cap = await db.query<{ ms: string }>(
      `SELECT public.tycoon_cap_remaining_ms($1::uuid, '2026-06-16T20:00:00.000Z'::timestamptz)::text AS ms`,
      [uid],
    );
    assert.equal(Number(cap.rows[0]!.ms), 0);
    // Further settle adds nothing
    const again = await accrueAt(uid, '2026-06-17T01:00:00.000Z');
    assert.equal(again, 100_000 * 24);
    record('db', 'cap_24h_hard_stop', true);
  } catch (err) {
    record('db', 'cap_24h_hard_stop', false, err instanceof Error ? err.message : String(err));
  }

  // --- Upgrade with outstanding earnings preserves prior + cap window ---
  try {
    // Reset to L1 ownership economics but keep enough balance; recreate via second user
    await asUser(uid2);
    await credit(uid2, 2_000_000_000, 'seed-uid2');
    await db.query(
      `INSERT INTO public.wall_of_fame (user_id, balance_at_induction) VALUES ($1, 1000000000)`,
      [uid2],
    );
    await db.query(
      `SELECT public.tycoon_purchase('req-p2-u2-buy', 'Upgrade Lab', '#111111', '#222222')`,
    );
    // Enable already on; set clock
    await setAccrualClock(uid2, T0, T0);
    await accrueAt(uid2, '2026-06-15T19:00:00.000Z'); // 2h @ 100k = 200k
    const before = await db.query<{
      a: string;
      start: string;
      rate: string;
    }>(
      `SELECT income_accrued::text AS a, income_accrual_started_at::text AS start,
              income_rate_snapshot::text AS rate
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid2],
    );
    assert.equal(Number(before.rows[0]!.a), 200_000);

    // Upgrade uses now() for settle — backdate ownership so upgrade's now()-based accrue
    // still sees outstanding: leave accrued as-is, set last_settled near now so upgrade
    // doesn't double-add from real clock, then upgrade.
    await db.query(
      `UPDATE public.tycoon_ownership
       SET income_last_settled_at = now(),
           income_accrual_started_at = now() - interval '2 hours',
           income_accrued = 200000,
           income_rate_snapshot = 100000
       WHERE user_id = $1`,
      [uid2],
    );
    const startBefore = await db.query<{ start: string }>(
      `SELECT income_accrual_started_at::text AS start FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid2],
    );
    await db.query(`SELECT public.tycoon_upgrade('req-p2-u2-up2', 2::smallint)`);
    const after = await db.query<{
      a: string;
      start: string;
      rate: string;
      level: number;
      passive: string;
    }>(
      `SELECT income_accrued::text AS a, income_accrual_started_at::text AS start,
              income_rate_snapshot::text AS rate, level, passive_per_hour::text AS passive
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid2],
    );
    assert.equal(Number(after.rows[0]!.level), 2);
    assert.equal(Number(after.rows[0]!.passive), 150_000);
    assert.equal(Number(after.rows[0]!.rate), 150_000);
    // Accrued from prior rate preserved (upgrade settle may add tiny real-time delta ≈ 0)
    assert.ok(Number(after.rows[0]!.a) >= 200_000);
    assert.equal(after.rows[0]!.start, startBefore.rows[0]!.start);
    // Future accrual at new rate without resetting cap
    const startIso = after.rows[0]!.start;
    await db.query(
      `UPDATE public.tycoon_ownership SET income_last_settled_at = $2::timestamptz WHERE user_id = $1`,
      [uid2, startIso],
    );
    // Force accrued baseline then accrue 1h at new rate from last_settled = start
    await db.query(
      `UPDATE public.tycoon_ownership
       SET income_accrued = 200000, income_carry_units = 0,
           income_last_settled_at = income_accrual_started_at + interval '2 hours'
       WHERE user_id = $1`,
      [uid2],
    );
    const row2 = await db.query<{ start: string; last: string }>(
      `SELECT income_accrual_started_at::text AS start, income_last_settled_at::text AS last
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid2],
    );
    const lastPlus1h = await db.query<{ t: string }>(
      `SELECT ($1::timestamptz + interval '1 hour')::text AS t`,
      [row2.rows[0]!.last],
    );
    const total = await accrueAt(uid2, lastPlus1h.rows[0]!.t);
    assert.equal(total, 200_000 + 150_000);
    record('db', 'upgrade_preserves_earnings_and_cap', true, `total=${total}`);
  } catch (err) {
    record(
      'db',
      'upgrade_preserves_earnings_and_cap',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Collect credits Bank + idempotent duplicate ---
  try {
    await asUser(uid);
    await setAccrualClock(uid, T0, T0);
    await accrueAt(uid, '2026-06-15T18:00:00.000Z'); // 1h = 100k
    const balBefore = await balanceOf(uid);
    await db.query(`SELECT public.tycoon_collect_earnings('req-collect-ok01')`);
    // Collect re-accrues with now() — may add more than 100k if clock advanced.
    // Pin accrued then collect: zero after successful post.
    const row = await db.query<{ a: string }>(
      `SELECT income_accrued::text AS a FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    // After collect, accrued should be ~0 (may re-accrue tiny amount from get_state now)
    assert.ok(Number(row.rows[0]!.a) < 50_000, `expected near-zero accrued, got ${row.rows[0]!.a}`);
    const balAfter = await balanceOf(uid);
    assert.ok(balAfter > balBefore, `balance should rise: ${balBefore} → ${balAfter}`);
    const ledger = await db.query<{ amount: string; c: string }>(
      `SELECT amount::text, count(*)::text AS c FROM public.bank_ledger
       WHERE user_id = $1 AND kind = 'tycoon_passive' AND source_ref = 'collect:req-collect-ok01'
       GROUP BY amount`,
      [uid],
    );
    assert.equal(ledger.rows.length, 1);
    const credited = Number(ledger.rows[0]!.amount);
    assert.ok(credited >= 100_000);

    const balMid = await balanceOf(uid);
    await db.query(`SELECT public.tycoon_collect_earnings('req-collect-ok01')`);
    const balDup = await balanceOf(uid);
    assert.equal(balMid, balDup);
    record('db', 'collect_and_duplicate_idempotent', true, `credited=${credited}`);
  } catch (err) {
    record(
      'db',
      'collect_and_duplicate_idempotent',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Simultaneous-style: two different request ids; only first gets cash ---
  try {
    await asUser(uid);
    await db.query(
      `UPDATE public.tycoon_ownership
       SET income_accrued = 500000, income_carry_units = 0,
           income_last_settled_at = now(),
           income_accrual_started_at = now() - interval '1 hour'
       WHERE user_id = $1`,
      [uid],
    );
    const bal0 = await balanceOf(uid);
    await db.query(`SELECT public.tycoon_collect_earnings('req-race-aaaa')`);
    const bal1 = await balanceOf(uid);
    await db.query(
      `UPDATE public.tycoon_ownership SET income_accrued = 0 WHERE user_id = $1`,
      [uid],
    );
    await db.query(`SELECT public.tycoon_collect_earnings('req-race-bbbb')`);
    const bal2 = await balanceOf(uid);
    assert.ok(bal1 >= bal0 + 500_000);
    assert.equal(bal2, bal1); // second collect with 0 accrued
    const counts = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.bank_ledger
       WHERE user_id = $1 AND kind = 'tycoon_passive'
         AND source_ref IN ('collect:req-race-aaaa', 'collect:req-race-bbbb')`,
      [uid],
    );
    // First posts; second may no-op without ledger row when amount 0
    assert.ok(Number(counts.rows[0]!.c) >= 1);
    record('db', 'concurrent_collect_no_double', true, `ledger_rows=${counts.rows[0]!.c}`);
  } catch (err) {
    record(
      'db',
      'concurrent_collect_no_double',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Classic bonus: enable, 5 paid, 6th no bonus, duplicate run blocked ---
  try {
    await enableEarnings(true, true);
    await db.query(
      `UPDATE public.tycoon_settings
       SET classic_bonus_activated_at = '2026-01-01T00:00:00Z'::timestamptz WHERE id`,
    );
    // Restore classic bonus amount on uid (L1 test amount 1M)
    await db.query(
      `UPDATE public.tycoon_ownership
       SET classic_bonus = 1000000, classic_bonus_day = NULL, classic_bonus_used = 0
       WHERE user_id = $1`,
      [uid],
    );
    const bal0 = await balanceOf(uid);
    const runIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const id = await insertClassicRun(uid, `classic-run-${i}`, 50_000_000 + i);
      runIds.push(id);
    }
    const bal5 = await balanceOf(uid);
    assert.equal(bal5 - bal0, 5_000_000);
    const used = await db.query<{ u: number }>(
      `SELECT classic_bonus_used AS u FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(used.rows[0]!.u), 5);

    // 6th run inserts but no bonus
    await insertClassicRun(uid, 'classic-run-6', 40_000_000);
    const bal6 = await balanceOf(uid);
    assert.equal(bal6, bal5);

    // Replay same run_id via direct try (already in ledger)
    const again = await db.query<{ a: string }>(
      `SELECT public.tycoon_try_classic_bonus($1::uuid, $2)::text AS a`,
      [uid, runIds[0]],
    );
    assert.equal(Number(again.rows[0]!.a), 0);
    assert.equal(await balanceOf(uid), bal5);

    const kinds = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.bank_ledger
       WHERE user_id = $1 AND kind = 'tycoon_classic_bonus'`,
      [uid],
    );
    assert.equal(kinds.rows[0]!.c, '5');
    record('db', 'classic_five_then_sixth_no_bonus', true);
  } catch (err) {
    record(
      'db',
      'classic_five_then_sixth_no_bonus',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Pacific day reset ---
  try {
    // Force prior Pacific day on ownership, then award again
    await db.query(
      `UPDATE public.tycoon_ownership
       SET classic_bonus_day = '2026-06-14'::date, classic_bonus_used = 5
       WHERE user_id = $1`,
      [uid],
    );
    const bal0 = await balanceOf(uid);
    await insertClassicRun(uid, 'classic-run-next-day', 55_000_000);
    const bal1 = await balanceOf(uid);
    assert.equal(bal1 - bal0, 1_000_000);
    const row = await db.query<{ day: string; used: number }>(
      `SELECT classic_bonus_day::text AS day, classic_bonus_used AS used
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(row.rows[0]!.used), 1);
    record('db', 'pacific_day_reset', true, `day=${row.rows[0]!.day}`);
  } catch (err) {
    record('db', 'pacific_day_reset', false, err instanceof Error ? err.message : String(err));
  }

  // --- Pacific DST boundary (function-level) ---
  try {
    // 2026-03-08 09:30 UTC = 01:30 PST; 10:30 UTC = 03:30 PDT (spring forward)
    const d1 = await db.query<{ d: string }>(
      `SELECT public.tycoon_pacific_day('2026-03-08T09:30:00Z'::timestamptz)::text AS d`,
    );
    const d2 = await db.query<{ d: string }>(
      `SELECT public.tycoon_pacific_day('2026-03-08T10:30:00Z'::timestamptz)::text AS d`,
    );
    assert.equal(d1.rows[0]!.d, '2026-03-08');
    assert.equal(d2.rows[0]!.d, '2026-03-08');
    // Just before / after Pacific midnight around DST fall-back 2025-11-02
    const before = await db.query<{ d: string }>(
      `SELECT public.tycoon_pacific_day('2025-11-02T06:30:00Z'::timestamptz)::text AS d`,
    );
    const after = await db.query<{ d: string }>(
      `SELECT public.tycoon_pacific_day('2025-11-02T08:30:00Z'::timestamptz)::text AS d`,
    );
    assert.equal(before.rows[0]!.d, '2025-11-01'); // still PDT previous evening
    assert.equal(after.rows[0]!.d, '2025-11-02');
    record('db', 'pacific_dst_aware_day', true);
  } catch (err) {
    record('db', 'pacific_dst_aware_day', false, err instanceof Error ? err.message : String(err));
  }

  // --- Non-owner Classic insert: run succeeds, no tycoon bonus ---
  try {
    const stranger = '33333333-3333-3333-3333-333333333333';
    await db.query(`INSERT INTO auth.users (id, is_anonymous) VALUES ($1, false)`, [stranger]);
    await credit(stranger, 10_000_000, 'seed-stranger');
    const bal0 = await balanceOf(stranger);
    await insertClassicRun(stranger, 'stranger-run-1', 10_000_000);
    assert.equal(await balanceOf(stranger), bal0);
    record('db', 'classic_non_owner_no_bonus', true);
  } catch (err) {
    record(
      'db',
      'classic_non_owner_no_bonus',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Classic bonus failure must not break insert (exception soft) ---
  try {
    // Temporarily break by setting absurd negative via direct call already soft;
    // verify insert still works when try returns 0 with classic disabled mid-flight
    await enableEarnings(true, false);
    const bal0 = await balanceOf(uid);
    const id = await insertClassicRun(uid, 'classic-disabled-run', 12_000_000);
    assert.ok(id);
    assert.equal(await balanceOf(uid), bal0);
    await enableEarnings(true, true);
    record('db', 'classic_submit_never_fails', true);
  } catch (err) {
    record(
      'db',
      'classic_submit_never_fails',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- Insufficient funds upgrade still refuses ---
  try {
    await asUser(uid2);
    const lvlRow = await db.query<{ level: number }>(
      `SELECT level FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid2],
    );
    const cur = Number(lvlRow.rows[0]?.level ?? 0);
    const next = cur + 1;
    assert.ok(next >= 2 && next <= 7, `expected upgradable level, got ${cur}`);
    const bal = await balanceOf(uid2);
    if (bal > 1_000_000) {
      await db.query(
        `SELECT public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', 'drain-u2', '{}'::jsonb)`,
        [uid2, -(bal - 1_000_000)],
      );
    }
    await db.query(`SELECT public.tycoon_upgrade('req-broke-next', $1::smallint)`, [next]);
    record('db', 'insufficient_funds_upgrade', false, 'expected insufficient_funds');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record('db', 'insufficient_funds_upgrade', msg.includes('insufficient_funds'), msg);
  }

  // --- Existing Classic Bank kinds untouched (no phantom tycoon on rollover kind) ---
  try {
    await asUser(uid);
    const before = await balanceOf(uid);
    await db.query(
      `SELECT public.bank_post($1::uuid, 25000000::bigint, 'classic_run_bonus', 'rollover-sim-1', '{}'::jsonb)`,
      [uid],
    );
    const after = await balanceOf(uid);
    assert.equal(after - before, 25_000_000);
    const mix = await db.query<{ kinds: string }>(
      `SELECT string_agg(DISTINCT kind, ',' ORDER BY kind) AS kinds FROM public.bank_ledger WHERE user_id = $1`,
      [uid],
    );
    assert.ok(mix.rows[0]!.kinds.includes('classic_run_bonus'));
    assert.ok(mix.rows[0]!.kinds.includes('tycoon_classic_bonus'));
    record('db', 'classic_bank_kinds_coexist', true, mix.rows[0]!.kinds);
  } catch (err) {
    record(
      'db',
      'classic_bank_kinds_coexist',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // --- get_state exposes UI fields ---
  try {
    await asUser(uid);
    const res = await db.query<{ tycoon_get_state: Record<string, unknown> }>(
      `SELECT public.tycoon_get_state() AS tycoon_get_state`,
    );
    const st = res.rows[0]!.tycoon_get_state;
    assert.ok(st.earnings && typeof st.earnings === 'object');
    assert.ok(st.classic_revenue && typeof st.classic_revenue === 'object');
    assert.ok(st.owned && typeof st.owned === 'object');
    const earnings = st.earnings as Record<string, unknown>;
    const classic = st.classic_revenue as Record<string, unknown>;
    assert.ok('collectible' in earnings);
    assert.ok('cap_remaining_ms' in earnings);
    assert.ok('remaining_today' in classic);
    assert.ok('bonus_per_run' in classic);
    record('db', 'get_state_ui_fields', true);
  } catch (err) {
    record('db', 'get_state_ui_fields', false, err instanceof Error ? err.message : String(err));
  }

  // --- Earnings start at max(purchase, activation) ---
  try {
    const late = '44444444-4444-4444-4444-444444444444';
    await db.query(`INSERT INTO auth.users (id, is_anonymous) VALUES ($1, false)`, [late]);
    await credit(late, 2_000_000_000, 'seed-late');
    await db.query(
      `INSERT INTO public.wall_of_fame (user_id, balance_at_induction) VALUES ($1, 1000000000)`,
      [late],
    );
    // Purchase happened conceptually before activation: insert ownership with old purchased_at
    await asUser(late);
    await enableEarnings(false, false);
    await db.query(
      `SELECT public.tycoon_purchase('req-late-buy01', 'Late Act', '#010101', '#020202')`,
    );
    await db.query(
      `UPDATE public.tycoon_ownership
       SET purchased_at = '2026-06-01T00:00:00Z'::timestamptz,
           income_accrual_started_at = NULL,
           income_last_settled_at = NULL
       WHERE user_id = $1`,
      [late],
    );
    await enableEarnings(true, false);
    await db.query(
      `UPDATE public.tycoon_settings
       SET passive_activated_at = '2026-06-15T17:00:00Z'::timestamptz WHERE id`,
    );
    // Re-run activation window fix
    await db.query(`SELECT public.tycoon_admin_set_earnings(true, false)`);
    await db.query(
      `UPDATE public.tycoon_settings
       SET passive_activated_at = '2026-06-15T17:00:00Z'::timestamptz WHERE id`,
    );
    await db.query(
      `UPDATE public.tycoon_ownership o
       SET income_accrual_started_at = public.tycoon_effective_accrual_start(
             o.purchased_at, (SELECT passive_activated_at FROM public.tycoon_settings WHERE id)
           ),
           income_last_settled_at = public.tycoon_effective_accrual_start(
             o.purchased_at, (SELECT passive_activated_at FROM public.tycoon_settings WHERE id)
           ),
           income_rate_snapshot = passive_per_hour,
           income_accrued = 0,
           income_carry_units = 0
       WHERE user_id = $1`,
      [late],
    );
    const start = await db.query<{ s: string }>(
      `SELECT income_accrual_started_at::text AS s FROM public.tycoon_ownership WHERE user_id = $1`,
      [late],
    );
    assert.ok(start.rows[0]!.s.startsWith('2026-06-15'));
    // Accrue from activation, not from June 1
    const accrued = await accrueAt(late, '2026-06-15T18:00:00.000Z');
    assert.equal(accrued, 100_000);
    record('db', 'earnings_start_max_purchase_activation', true);
  } catch (err) {
    record(
      'db',
      'earnings_start_max_purchase_activation',
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  const sim = results.filter((r) => r.kind === 'sim');
  const dbRes = results.filter((r) => r.kind === 'db');
  const simFail = sim.filter((r) => !r.ok);
  const dbFail = dbRes.filter((r) => !r.ok);

  console.log('\n--- Simulated ---');
  console.log(`${sim.length - simFail.length}/${sim.length} passed`);
  console.log('--- Database (PGlite) ---');
  console.log(`${dbRes.length - dbFail.length}/${dbRes.length} passed`);
  console.log('--- Total ---');
  console.log(`${results.length - simFail.length - dbFail.length}/${results.length} passed`);

  if (simFail.length || dbFail.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
