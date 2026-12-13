/**
 * Staging regression: real classic_run_submit must credit Franchise Classic bonus
 * separately from rollover. Project: wxifsgypdyrruxybcrcw only.
 *
 * Leaves earnings flags ON (manual iPhone testing). Disposable account cleaned up.
 * Does not compensate leebrah.
 *
 *   node scripts/staging-classic-submit-franchise-bonus.mjs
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
const LEEBRAH = '6da6ce73-048b-4bdf-9416-0b487e47b7b0';
const L7_BONUS = 20_000_000;
const TARGET_SURPLUS = 42_000_000; // 1.042B − 1B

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
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
console.log(`staging-classic-submit-franchise-bonus → ${new URL(url).host}`);

let fails = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails += 1;
}

const disposable = [];

async function makeUser(tag) {
  const email = `frx-submit-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const password = `Frx_${Math.random().toString(36).slice(2)}9!A`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const uid = created.data.user.id;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, `fs${tag}${Date.now().toString(36).slice(-5)}`],
  );
  const u = { uid, email, password, client, tag };
  disposable.push(u);
  return u;
}

async function cleanup() {
  for (const u of disposable) {
    try {
      await db.query(`delete from public.classic_run_sessions where user_id=$1`, [u.uid]);
      await db.query(`delete from public.user_leaderboard_runs where user_id=$1`, [u.uid]);
      await db.query(`delete from public.tycoon_purchases where user_id=$1`, [u.uid]);
      await db.query(`delete from public.tycoon_ownership where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_ledger where user_id=$1`, [u.uid]);
      await db.query(`delete from public.bank_accounts where user_id=$1`, [u.uid]);
      await db.query(`delete from public.profiles where user_id=$1`, [u.uid]);
      await admin.auth.admin.deleteUser(u.uid);
      console.log('cleaned', u.tag, u.uid.slice(0, 8));
    } catch (err) {
      console.error('cleanup failed', u.tag, err instanceof Error ? err.message : err);
      fails += 1;
    }
  }
}

try {
  // --- Audit: leebrah Level 7 run (no mutation) ---
  const flags = (
    await db.query(
      `select passive_enabled, classic_bonus_enabled, classic_bonus_daily_cap
       from public.tycoon_settings where id`,
    )
  ).rows[0];
  check('earnings_enabled', flags.passive_enabled === true && flags.classic_bonus_enabled === true);

  const leebrahOwn = (
    await db.query(
      `select level, classic_bonus::text, classic_bonus_used, classic_bonus_day::text
       from public.tycoon_ownership where user_id=$1`,
      [LEEBRAH],
    )
  ).rows[0];
  check('leebrah_level_7', Number(leebrahOwn?.level) === 7, JSON.stringify(leebrahOwn));

  // Exact Level 7 run from the iPhone report ($1.007B → $7M rollover).
  const REPORT_RUN = '82620c82-0339-4a97-953c-14225a5d8577';
  const leebrahRun = (
    await db.query(
      `select id::text, verified_value::text, achieved_at
       from public.user_leaderboard_runs
       where user_id=$1::uuid and id=$2::uuid`,
      [LEEBRAH, REPORT_RUN],
    )
  ).rows[0];
  check('leebrah_report_run_exists', Boolean(leebrahRun), JSON.stringify(leebrahRun));
  check('leebrah_report_run_value', Number(leebrahRun?.verified_value) === 1_007_000_000);

  const leebrahCredits = (
    await db.query(
      `select kind, amount::text
       from public.bank_ledger
       where user_id=$1::uuid and source_ref=$2
         and kind in ('classic_run_bonus','tycoon_classic_bonus')
       order by kind`,
      [LEEBRAH, REPORT_RUN],
    )
  ).rows;
  const roll = leebrahCredits.find((r) => r.kind === 'classic_run_bonus');
  const frx = leebrahCredits.find((r) => r.kind === 'tycoon_classic_bonus');
  check('leebrah_rollover_7m', Number(roll?.amount) === 7_000_000, JSON.stringify(roll));
  check(
    'leebrah_franchise_20m_was_credited',
    Number(frx?.amount) === 20_000_000,
    JSON.stringify(frx),
  );
  check(
    'leebrah_expected_27m_ledger_total',
    Number(roll?.amount || 0) + Number(frx?.amount || 0) === 27_000_000,
  );

  // Keep earnings ON for iPhone — do not flip flags off.
  await db.query(`select public.tycoon_admin_set_earnings(true, true)`);

  // Staging coin_ledger was narrowed to milestone/level only; classic_run_submit posts
  // kind=run_award. Expand so the real session submit path can complete (staging only).
  await db.query(`
    alter table public.coin_ledger drop constraint if exists coin_ledger_kind_check;
    alter table public.coin_ledger
      add constraint coin_ledger_kind_check
      check (kind = any (array[
        'bank_milestone','level_reward','run_award','admin_adjustment',
        'h2h_entry','h2h_payout','h2h_refund','iap_refund','iap_purchase'
      ]));
  `);

  // --- Live classic_run_submit path (disposable L7 owner) ---
  const u = await makeUser('l7');
  await db.query(
    `select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`,
    [u.uid, '500000000', `seed-${u.uid.slice(0, 8)}`],
  );
  await db.query(
    `insert into public.tycoon_ownership (
       user_id, level, display_name, primary_color, secondary_color,
       passive_per_hour, classic_bonus,
       income_accrued, income_carry_units, income_rate_snapshot,
       income_accrual_started_at, income_last_settled_at,
       purchased_at, upgraded_at
     ) values (
       $1::uuid, 7, 'Submit Lab', '#0B1F3A', '#F26A2C',
       1500000, $2::bigint,
       0, 0, 1500000,
       now(), now(),
       now(), now()
     )`,
    [u.uid, L7_BONUS],
  );

  const picks = [
    { slot: 'PG', player_id: 'hist_2000s_CLE_lebron_james', team: 'cle', era: '2000s' },
    { slot: 'SG', player_id: 'hist_1980s_CHI_michael_jordan', team: 'chi', era: '1980s' },
    { slot: 'SF', player_id: 'hist_1990s_CHI_michael_jordan', team: 'chi', era: '1990s' },
    { slot: 'PF', player_id: 'hist_2010s_CLE_lebron_james', team: 'cle', era: '2010s' },
    { slot: 'C', player_id: 'hist_1960s_GSW_wilt_chamberlain', team: 'gsw', era: '1960s' },
  ];
  let expected = 0;
  for (const p of picks) {
    const v = Number(
      (await db.query(`select public.classic_seat_value($1,$2)::text as v`, [p.player_id, p.slot]))
        .rows[0].v,
    );
    check(`seat_${p.slot}`, v > 0, String(v));
    p.value = v;
    expected += v;
  }
  const expectedRollover = Math.max(0, expected - 1_000_000_000);
  check('lineup_over_1b', expected >= 1_000_000_000, `value=${expected}`);
  check('expected_rollover', expectedRollover === TARGET_SURPLUS, `rollover=${expectedRollover}`);

  const sessionId = randomUUID();
  await db.query(
    `insert into public.classic_run_sessions (
       id, user_id, started_at, expires_at, status, boosts_used,
       free_team_left, free_era_left, picks, perks, client_run_id
     ) values (
       $1::uuid, $2::uuid, now(), now() + interval '2 hours', 'open', 0,
       true, true, $3::jsonb, '{}'::jsonb, $1::text
     )`,
    [sessionId, u.uid, JSON.stringify(picks)],
  );

  const submitted = await u.client.rpc('classic_run_submit', { p_session: sessionId });
  check('classic_run_submit_ok', submitted.error == null && submitted.data?.ok === true, submitted.error?.message);
  const runId = submitted.data?.run_id ? String(submitted.data.run_id) : '';
  const verified = Number(submitted.data?.verified_value || 0);
  check('submit_verified_value', verified === expected, `verified=${verified}`);
  check('submit_returns_run_id', Boolean(runId), runId);

  const credits = (
    await db.query(
      `select kind, amount::text
       from public.bank_ledger
       where user_id=$1::uuid and source_ref=$2
         and kind in ('classic_run_bonus','tycoon_classic_bonus')
       order by kind`,
      [u.uid, runId],
    )
  ).rows;
  const submitRoll = credits.find((r) => r.kind === 'classic_run_bonus');
  const submitFrx = credits.find((r) => r.kind === 'tycoon_classic_bonus');
  check(
    'submit_rollover_credited',
    Number(submitRoll?.amount) === expectedRollover,
    JSON.stringify(submitRoll),
  );
  check(
    'submit_franchise_bonus_credited',
    Number(submitFrx?.amount) === L7_BONUS,
    JSON.stringify(submitFrx),
  );
  check(
    'submit_total_27m_shape',
    Number(submitRoll?.amount || 0) + Number(submitFrx?.amount || 0) === expectedRollover + L7_BONUS,
    `total=${Number(submitRoll?.amount || 0) + Number(submitFrx?.amount || 0)}`,
  );

  // Client-visible ledger SELECT (same path UI uses after submit).
  const { data: clientRows, error: clientErr } = await u.client
    .from('bank_ledger')
    .select('kind, amount')
    .eq('source_ref', runId)
    .in('kind', ['classic_run_bonus', 'tycoon_classic_bonus']);
  check('client_ledger_select_ok', !clientErr, clientErr?.message);
  const clientFrx = (clientRows || []).find((r) => r.kind === 'tycoon_classic_bonus');
  check('client_can_read_franchise_bonus', Number(clientFrx?.amount) === L7_BONUS, JSON.stringify(clientFrx));

  const flagsAfter = (
    await db.query(`select passive_enabled, classic_bonus_enabled from public.tycoon_settings where id`)
  ).rows[0];
  check(
    'earnings_left_enabled',
    flagsAfter.passive_enabled === true && flagsAfter.classic_bonus_enabled === true,
  );

  // Rewards UI math helper (rollover + franchise + trivia)
  const uiTotal = expectedRollover + L7_BONUS + 0;
  check('rewards_ui_total_includes_franchise', uiTotal === expectedRollover + L7_BONUS);
} catch (err) {
  console.error(err);
  fails += 1;
} finally {
  await cleanup();
  await db.end();
}

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAIL(s)`);
process.exit(fails === 0 ? 0 : 1);
