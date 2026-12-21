#!/usr/bin/env node
/**
 * Staging emergency: restore coin_ledger_kind_check after a bad merge.
 *   node scripts/_repair-staging-coin-kinds.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const sql = `
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
  FROM pg_constraint c
  WHERE c.conname = 'coin_ledger_kind_check';

  SELECT array_agg(DISTINCT v ORDER BY v) INTO vals
  FROM (
    SELECT kind AS v FROM public.coin_ledger
    UNION
    SELECT m[1] FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_]+)''', 'g') AS m
    UNION
    SELECT unnest(regexp_split_to_array(
      trim(both '{}' from (regexp_match(coalesce(def, ''), '\{([a-z0-9_,]+)\}'))[1]),
      ','
    ))
    WHERE def IS NOT NULL AND def ~ '\{[a-z0-9_,]+\}'
    UNION
    SELECT unnest(ARRAY[
      'admin_adjustment',
      'iap_grant',
      'iap_refund',
      'iap_purchase',
      'welcome',
      'run_award',
      'spend',
      'trivia_run',
      'daily_login',
      'daily_challenge',
      'daily_trivia',
      'level_reward',
      'bank_milestone',
      'h2h_entry',
      'h2h_payout',
      'h2h_refund',
      'halfcourt_second_chance',
      'classic_bonus_retry',
      'h2h_quick_entry',
      'h2h_quick_payout',
      'h2h_quick_refund'
    ])
  ) s
  WHERE nullif(trim(v), '') IS NOT NULL;

  ALTER TABLE public.coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_kind_check;
  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_kind_check CHECK (kind = ANY (%L::text[])) NOT VALID',
    vals
  );
END $$;
`;

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query(sql);
  const r = await db.query(
    `select pg_get_constraintdef(oid) as def from pg_constraint where conname='coin_ledger_kind_check'`,
  );
  console.log('Restored:', r.rows[0]?.def);
} finally {
  await db.end();
}
