/**
 * Read-only staging probe for $1B Trivia Run + Daily Engagement objects.
 * Refuses the production ref. Never prints credentials.
 *
 *   node scripts/staging-trivia-probe.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PROD_REF = 'rqogjyjfatnyuoorvyix';
const STAGING_REF = 'wxifsgypdyrruxybcrcw';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
await client.query('SET TRANSACTION READ ONLY').catch(() => {});

const q = async (sql) => (await client.query(sql)).rows;
const tables = await q(`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema='public' AND table_name IN
  ('trivia_questions','trivia_run_sessions','trivia_run_questions','trivia_run_seen',
   'daily_engagement','daily_trivia_challenges','daily_trivia_schedule','game_feature_config','xp_grant_ledger')
  ORDER BY 1`);
console.log('tables:', tables.map((r) => r.table_name).join(', ') || '(none)');
const fns = await q(`
  SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND (p.proname LIKE 'trivia_run%' OR p.proname LIKE 'daily_%' OR p.proname LIKE '_trivia%' OR p.proname LIKE '_daily%')
  ORDER BY 1`);
console.log('functions:', fns.map((r) => r.proname).join(', ') || '(none)');
const counts = await q(`SELECT difficulty, count(*)::int n FROM public.trivia_questions GROUP BY 1 ORDER BY 1`).catch(() => []);
console.log('trivia_questions:', JSON.stringify(counts));
if (tables.some((r) => r.table_name === 'trivia_run_questions')) {
  console.log(
    'trivia_run_questions:',
    JSON.stringify(
      await q(`SELECT difficulty, tier, count(*)::int n FROM public.trivia_run_questions GROUP BY 1,2 ORDER BY 1,2`),
    ),
  );
}
const kinds = await q(`
  SELECT pg_get_constraintdef(c.oid) def FROM pg_constraint c
  WHERE c.conrelid='public.coin_ledger'::regclass AND c.contype='c'`).catch(() => []);
console.log('coin_ledger checks:', kinds.map((r) => r.def).join(' | ').slice(0, 600));
await client.end();
