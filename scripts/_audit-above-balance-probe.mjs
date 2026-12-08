/**
 * Staging-only: does injecting an above-$1B session auto-credit surplus?
 * Refuses production. Cleans up user.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const PROD = 'rqogjyjfatnyuoorvyix';
const STG = 'wxifsgypdyrruxybcrcw';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = {};
for (const line of fs.readFileSync(path.join(root, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|["']$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(root, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

const email = `audit.bal.${Date.now()}@example.com`;
const password = `AuditBal_${Math.random().toString(36).slice(2)}9!`;
let uid = null;
try {
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  uid = created.data.user.id;
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2) on conflict (user_id) do nothing`,
    [uid, `b${Date.now().toString(36).slice(-8)}`],
  );
  const sessionId = randomUUID();
  const runId = randomUUID();
  await db.query(
    `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1,$2,1050000000,'[]'::jsonb,$3,now())`,
    [runId, uid, sessionId],
  );
  await db.query(
    `insert into public.classic_run_sessions (id, user_id, status, verified_value, leaderboard_run_id, completed_at)
     values ($1,$2,'completed',1050000000,$3,now())`,
    [sessionId, uid, runId],
  );
  const bal = await db.query(`select balance from public.bank_accounts where user_id=$1`, [uid]);
  const led = await db.query(
    `select amount, kind, source_ref from public.bank_ledger where user_id=$1 order by created_at`,
    [uid],
  );
  console.log(JSON.stringify({ after_inject_balance: bal.rows, ledger: led.rows }, null, 2));
} finally {
  if (uid) await admin.auth.admin.deleteUser(uid);
  await db.end();
}
