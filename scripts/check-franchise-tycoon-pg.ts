/**
 * Franchise Tycoon Phase 1 — PGlite integration tests.
 *
 *   npm run check:tycoon
 *   node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-franchise-tycoon-pg.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationPath = path.join(root, 'supabase/migrations/20261212_1_franchise_tycoon.sql');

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

async function main() {
  const migrationSql = fs.readFileSync(migrationPath, 'utf8');
  const statements = splitSql(migrationSql);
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
  `);

  for (const stmt of statements) {
    try {
      await db.exec(stmt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Migration statement failed:\n', stmt.slice(0, 240), '\n', msg);
      throw err;
    }
  }

  const uid = '11111111-1111-1111-1111-111111111111';
  const uid2 = '22222222-2222-2222-2222-222222222222';

  async function asUser(userId: string, anonymous = false) {
    // Session-level GUCs (is_local=false) so auth.uid() survives across PGlite statements.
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

  await db.query(`INSERT INTO auth.users (id, is_anonymous) VALUES ($1, false), ($2, false)`, [
    uid,
    uid2,
  ]);
  await credit(uid, 1_500_000_000, 'seed-a');
  await db.query(
    `INSERT INTO public.wall_of_fame (user_id, balance_at_induction) VALUES ($1, 1000000000)
     ON CONFLICT DO NOTHING`,
    [uid],
  );
  await db.query(
    `INSERT INTO public.progression_claims (user_id, reward_key) VALUES ($1, 'bank:4')`,
    [uid],
  );

  // --- Successful purchase ---
  try {
    await asUser(uid);
    const before = await db.query<{ balance: string }>(
      `SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`,
      [uid],
    );
    const res = await db.query<{ tycoon_purchase: unknown }>(
      `SELECT public.tycoon_purchase('req-buy-0001', 'Lakers Legacy', '#552583', '#FDB927') AS tycoon_purchase`,
    );
    const state = res.rows[0]!.tycoon_purchase as Record<string, unknown>;
    const owned = state.owned as Record<string, unknown>;
    const after = await db.query<{ balance: string }>(
      `SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(owned.level), 1);
    assert.equal(owned.display_name, 'Lakers Legacy');
    assert.equal(Number(before.rows[0]!.balance) - Number(after.rows[0]!.balance), 1_000_000_000);
    record('purchase_success', true, `balance ${after.rows[0]!.balance}`);
  } catch (err) {
    record('purchase_success', false, err instanceof Error ? err.message : String(err));
  }

  // --- Duplicate request id is idempotent ---
  try {
    await asUser(uid);
    const bal1 = await db.query<{ balance: string }>(
      `SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`,
      [uid],
    );
    await db.query(`SELECT public.tycoon_purchase('req-buy-0001', 'Other', '#000000', '#FFFFFF')`);
    const bal2 = await db.query<{ balance: string }>(
      `SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`,
      [uid],
    );
    assert.equal(bal1.rows[0]!.balance, bal2.rows[0]!.balance);
    const own = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(own.rows[0]!.c, '1');
    record('purchase_duplicate_request', true);
  } catch (err) {
    record('purchase_duplicate_request', false, err instanceof Error ? err.message : String(err));
  }

  // --- Second purchase rejected ---
  try {
    await asUser(uid);
    await db.query(`SELECT public.tycoon_purchase('req-buy-0002', 'Nope', '#111111', '#222222')`);
    record('purchase_already_owned', false, 'expected already_owned');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record('purchase_already_owned', msg.includes('already_owned'), msg);
  }

  // --- Wall of Fame + milestone claim preserved ---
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
    const peak = await db.query<{ p: string }>(`SELECT public.bank_peak($1::uuid)::text AS p`, [uid]);
    assert.ok(Number(peak.rows[0]!.p) >= 1_000_000_000);
    record('milestone_wof_preserved', true, `peak=${peak.rows[0]!.p}`);
  } catch (err) {
    record('milestone_wof_preserved', false, err instanceof Error ? err.message : String(err));
  }

  // --- Upgrade L1 → L2 ---
  try {
    await asUser(uid);
    await credit(uid, 200_000_000, 'seed-upgrade');
    const res = await db.query<{ tycoon_upgrade: unknown }>(
      `SELECT public.tycoon_upgrade('req-up-0002', 2::smallint) AS tycoon_upgrade`,
    );
    const owned = (res.rows[0]!.tycoon_upgrade as Record<string, unknown>).owned as Record<
      string,
      unknown
    >;
    assert.equal(Number(owned.level), 2);
    assert.equal(Number(owned.passive_per_hour), 150_000);
    assert.equal(Number(owned.classic_bonus), 2_000_000);
    record('upgrade_l2_success', true);
  } catch (err) {
    record('upgrade_l2_success', false, err instanceof Error ? err.message : String(err));
  }

  // --- Skip level rejected ---
  try {
    await asUser(uid);
    await credit(uid, 300_000_000, 'seed-skip');
    await db.query(`SELECT public.tycoon_upgrade('req-up-skip', 4::smallint)`);
    record('upgrade_skip_rejected', false, 'expected level_skip');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record('upgrade_skip_rejected', msg.includes('level_skip'), msg);
  }

  // --- Insufficient funds ---
  try {
    await asUser(uid);
    // Drain to under L3 cost ($250M)
    const bal = await db.query<{ balance: string }>(
      `SELECT balance::text FROM public.bank_accounts WHERE user_id = $1`,
      [uid],
    );
    const leave = 10_000_000;
    const drain = Number(bal.rows[0]!.balance) - leave;
    if (drain > 0) {
      await db.query(
        `SELECT public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', 'drain', '{}'::jsonb)`,
        [uid, -drain],
      );
    }
    await db.query(`SELECT public.tycoon_upgrade('req-up-broke', 3::smallint)`);
    record('upgrade_insufficient_funds', false, 'expected insufficient_funds');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record('upgrade_insufficient_funds', msg.includes('insufficient_funds'), msg);
  }

  // --- Not eligible (peak below $1B) ---
  try {
    await asUser(uid2);
    await credit(uid2, 500_000_000, 'seed-b');
    await db.query(`SELECT public.tycoon_purchase('req-buy-low', 'Poor Club', '#010101', '#020202')`);
    record('purchase_not_eligible', false, 'expected not_eligible');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record('purchase_not_eligible', msg.includes('not_eligible'), msg);
  }

  // --- Concurrent-style: two upgrades racing same next level (second request different id) ---
  try {
    await asUser(uid);
    await credit(uid, 500_000_000, 'seed-race');
    // Restore sequential path: currently at L2 after failed L3; fund and take L3 once.
    await db.query(`SELECT public.tycoon_upgrade('req-up-0003', 3::smallint)`);
    try {
      await db.query(`SELECT public.tycoon_upgrade('req-up-0003b', 3::smallint)`);
    } catch {
      /* may throw if unique constraint races before idempotent check — both ok */
    }
    const lvl = await db.query<{ level: number }>(
      `SELECT level FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    const purchases = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM public.tycoon_purchases WHERE user_id = $1 AND to_level = 3`,
      [uid],
    );
    assert.equal(Number(lvl.rows[0]!.level), 3);
    assert.equal(purchases.rows[0]!.c, '1');
    record('upgrade_no_double_level', true);
  } catch (err) {
    record('upgrade_no_double_level', false, err instanceof Error ? err.message : String(err));
  }

  // --- Rates replaced not stacked ---
  try {
    const row = await db.query<{ passive: string; bonus: string }>(
      `SELECT passive_per_hour::text AS passive, classic_bonus::text AS bonus
       FROM public.tycoon_ownership WHERE user_id = $1`,
      [uid],
    );
    assert.equal(Number(row.rows[0]!.passive), 250_000);
    assert.equal(Number(row.rows[0]!.bonus), 3_000_000);
    record('rates_replaced_not_stacked', true);
  } catch (err) {
    record('rates_replaced_not_stacked', false, err instanceof Error ? err.message : String(err));
  }

  // --- Phase 2 stubs remain gated ---
  try {
    const s = await db.query<{ passive: boolean; classic: boolean }>(
      `SELECT passive_enabled AS passive, classic_bonus_enabled AS classic FROM public.tycoon_settings WHERE id`,
    );
    assert.equal(s.rows[0]!.passive, false);
    assert.equal(s.rows[0]!.classic, false);
    record('phase2_earnings_dormant', true);
  } catch (err) {
    record('phase2_earnings_dormant', false, err instanceof Error ? err.message : String(err));
  }

  // --- Anonymous blocked ---
  try {
    await asUser(uid2, true);
    await db.query(`SELECT public.tycoon_purchase('req-anon', 'Guest', '#111111', '#222222')`);
    record('anonymous_blocked', false, 'expected permanent_account_required');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record('anonymous_blocked', msg.includes('permanent_account_required'), msg);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
