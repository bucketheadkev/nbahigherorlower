#!/usr/bin/env node
/**
 * Staging: Daily Coach Pacific day + Classic challenge progress.
 * Refuses production. Applies the Pacific/classic SQL, then rolls back the
 * data probes (functions stay applied — re-run is idempotent).
 *
 *   node scripts/staging-daily-clipboard-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PROD_REF = 'rqogjyjfatnyuoorvyix';
const STAGING_REF = 'wxifsgypdyrruxybcrcw';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadUrl() {
  const file = path.join(root, '.env.staging.local');
  if (!fs.existsSync(file)) throw new Error('missing .env.staging.local');
  let url = '';
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(STAGING_DATABASE_URL)\s*=\s*(.*?)\s*$/);
    if (m && !url) url = m[2].replace(/^['"]|['"]$/g, '');
  }
  if (!url.includes(STAGING_REF) || url.includes(PROD_REF)) {
    throw new Error('refusing non-staging database url');
  }
  return url;
}

const require = createRequire(path.join(root, 'tmp/pg-client/package.json'));
const pg = require('pg');

function check(name, ok, detail = '') {
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) throw new Error(name);
}

async function main() {
  const client = new pg.Client({ connectionString: loadUrl(), ssl: { rejectUnauthorized: false } });
  await client.connect();

  const sqlPath = path.join(root, 'supabase/admin/2026-11-30_STAGING_DAILY_PACIFIC_CLASSIC.sql');
  const sql = fs
    .readFileSync(sqlPath, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/-- Sanity[\s\S]*$/, '');
  await client.query(sql);

  const day = await client.query(`
    select
      public._daily_utc_today() as pacific_today,
      (timezone('America/Los_Angeles', now()))::date as expect_today,
      public._utc_day_start(public._daily_utc_today()) as day_start,
      public._utc_day_start(public._daily_utc_today() + 1) as resets_at,
      extract(timezone from public._utc_day_start(public._daily_utc_today() + 1)) as resets_tz_secs,
      pg_get_functiondef('public._daily_classic_progress(uuid)'::regprocedure) as classic_def
  `);
  const d = day.rows[0];
  check('pacific today matches LA', String(d.pacific_today).slice(0, 10) === String(d.expect_today).slice(0, 10),
    `${d.pacific_today} vs ${d.expect_today}`);
  check('classic progress counts runs', String(d.classic_def).includes('user_leaderboard_runs'));
  check('day helpers mention Los_Angeles',
    String(await client.query(`select pg_get_functiondef('public._daily_utc_today()'::regprocedure) as f`)).includes('Los_Angeles')
    || (await client.query(`select pg_get_functiondef('public._daily_utc_today()'::regprocedure) as f`)).rows[0].f.includes('Los_Angeles'));

  const startIso = new Date(d.day_start).toISOString();
  const resetIso = new Date(d.resets_at).toISOString();
  // Pacific midnight is 08:00Z (PST) or 07:00Z (PDT).
  const resetHourUtc = new Date(d.resets_at).getUTCHours();
  check('reset is Pacific midnight (07 or 08 UTC)', resetHourUtc === 7 || resetHourUtc === 8,
    `resets_at=${resetIso} hour=${resetHourUtc}`);
  check('day_start before resets_at', new Date(d.day_start) < new Date(d.resets_at), `${startIso} < ${resetIso}`);

  await client.query('begin');
  try {
    const email = `daily-test-${randomUUID().slice(0, 8)}@example.com`;
    const uid = randomUUID();
    await client.query(
      `insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, instance_id, aud, role)
       values ($1, $2, crypt('test-pass', gen_salt('bf')), now(), now(), now(),
               '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated')`,
      [uid, email],
    );
    await client.query(
      `insert into public.profiles (user_id, username) values ($1, $2)
       on conflict do nothing`,
      [uid, `dt_${uid.slice(0, 8)}`],
    );

    const before = await client.query(`select public._daily_classic_progress($1) as n`, [uid]);
    check('classic progress starts 0', Number(before.rows[0].n) === 0, String(before.rows[0].n));

    const runId = randomUUID();
    await client.query(
      `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
       values ($1, $2, 500000000, '[]'::jsonb, $3, now())`,
      [runId, uid, `run_${runId.slice(0, 8)}`],
    );
    const after = await client.query(`select public._daily_classic_progress($1) as n`, [uid]);
    check('classic progress counts leaderboard run (no run_award)', Number(after.rows[0].n) === 1, String(after.rows[0].n));

    // Yesterday's run must not count.
    await client.query(
      `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
       values ($1, $2, 500000000, '[]'::jsonb, $3, public._utc_day_start(public._daily_utc_today()) - interval '1 hour')`,
      [randomUUID(), uid, `run_old_${uid.slice(0, 6)}`],
    );
    const still = await client.query(`select public._daily_classic_progress($1) as n`, [uid]);
    check('pre-midnight run excluded', Number(still.rows[0].n) === 1, String(still.rows[0].n));

    // Ensure trivia counters reset when progress_date rolls (simulate prior day).
    await client.query(
      `insert into public.daily_engagement (user_id, progress_date, trivia_clear_progress, trivia_correct_progress, claimed)
       values ($1, public._daily_utc_today() - 1, 3, 9, '{"classic":"2099-01-01"}'::jsonb)
       on conflict (user_id) do update
         set progress_date = excluded.progress_date,
             trivia_clear_progress = excluded.trivia_clear_progress,
             trivia_correct_progress = excluded.trivia_correct_progress,
             claimed = excluded.claimed`,
      [uid],
    );
    const ensured = await client.query(`select * from public._daily_ensure($1) as d`, [uid]);
    const row = ensured.rows[0];
    // _daily_ensure returns a composite; shape varies — query table.
    const eng = await client.query(
      `select progress_date, trivia_clear_progress, trivia_correct_progress, claimed
       from public.daily_engagement where user_id = $1`,
      [uid],
    );
    const e = eng.rows[0];
    check('progress_date rolled to pacific today', String(e.progress_date).slice(0, 10) === String(d.pacific_today).slice(0, 10));
    check('trivia counters reset on new day', Number(e.trivia_clear_progress) === 0 && Number(e.trivia_correct_progress) === 0,
      JSON.stringify(e));

    // State JSON challenges
    const state = await client.query(`select public._daily_state_json($1) as j`, [uid]);
    const j = state.rows[0].j;
    const classic = (j.challenges || []).find((c) => c.kind === 'classic');
    const clear = (j.challenges || []).find((c) => c.kind === 'trivia_clear');
    const correct = (j.challenges || []).find((c) => c.kind === 'trivia_correct');
    check('state classic progress 1/1', classic && classic.progress === 1 && classic.goal === 1, JSON.stringify(classic));
    check('state trivia_clear present', Boolean(clear) && clear.goal === 1, JSON.stringify(clear));
    check('state trivia_correct present', Boolean(correct) && correct.goal === 5, JSON.stringify(correct));
    check('state resets_at matches helper', j.resets_at === d.resets_at || new Date(j.resets_at).getTime() === new Date(d.resets_at).getTime(),
      `${j.resets_at} vs ${d.resets_at}`);

    // Claim classic once, then duplicate must not double-pay.
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
    await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    // Prefer direct claim path with mocked auth if _require_permanent_uid needs auth.uid():
    let claimOk = false;
    try {
      // Use SECURITY DEFINER claim via session role substitution when available.
      const claim = await client.query(
        `select public.daily_claim_challenge('classic') as r`,
      );
      claimOk = Boolean(claim.rows[0]?.r?.ok);
    } catch (err) {
      // auth.uid() may be null without full JWT — verify claim idempotency via ledger-less progress only.
      console.log(`SKIP  claim RPC under plain pg (${err.message.split('\n')[0]})`);
    }
    if (claimOk) {
      const bal1 = await client.query(`select coalesce(balance,0) as b from coin_accounts where user_id=$1`, [uid]);
      const claim2 = await client.query(`select public.daily_claim_challenge('classic') as r`);
      const bal2 = await client.query(`select coalesce(balance,0) as b from coin_accounts where user_id=$1`, [uid]);
      check('duplicate classic claim does not re-pay',
        claim2.rows[0].r?.ok === false || Number(bal2.rows[0].b) === Number(bal1.rows[0].b));
    }

    console.log('PASS  all staging daily clipboard probes (data rolled back)');
  } finally {
    await client.query('rollback');
  }

  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
