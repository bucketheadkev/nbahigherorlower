/**
 * Staging-only probe: permanent user, inject completed sessions, trivia pay paths.
 * Creates disposable auth users via Admin API; cleans up. Refuses production.
 *
 *   node scripts/_audit-classic-trivia-rpc-staging.mjs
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
const envFile = path.join(root, '.env.staging.local');
const env = {};
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|["']$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = (env.STAGING_DATABASE_URL || '').trim();
if (!url.includes(STG) || url.includes(PROD) || !anon || !service || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(root, 'tmp/pg-client/package.json'));
const pg = require('pg');
const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();

const findings = [];
const note = (id, status, detail) => {
  findings.push({ id, status, detail });
  console.log(`${status}  ${id}  ${String(detail).slice(0, 300)}`);
};

/** pg numeric / bigint often arrive as strings — assert by numeric value. */
function asAmount(v) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function expectAmount(id, actual, expected, detail) {
  note(id, asAmount(actual) === expected ? 'PASS' : 'FAIL', detail ?? `${actual} vs ${expected}`);
}

async function createUser(tag) {
  const email = `audit.classic.triv.${tag}.${Date.now()}@example.com`;
  const password = `AuditTriv_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user?.id) {
    throw new Error(created.error?.message || 'create_user');
  }
  const uid = created.data.user.id;
  const uname = `a${Date.now().toString(36).slice(-7)}${tag.slice(0, 2)}`;
  await db.query(
    `insert into public.profiles (user_id, username) values ($1,$2)
     on conflict (user_id) do update set username = excluded.username`,
    [uid, uname],
  );
  return { uid, email, password };
}

async function injectSession(uid, verifiedValue) {
  const sessionId = randomUUID();
  const runId = randomUUID();
  await db.query(
    `insert into public.user_leaderboard_runs (id, user_id, verified_value, lineup, client_run_id, achieved_at)
     values ($1,$2,$3,'[]'::jsonb,$4,now())`,
    [runId, uid, verifiedValue, sessionId],
  );
  const cols = await db.query(
    `select column_name from information_schema.columns
     where table_schema='public' and table_name='classic_run_sessions'`,
  );
  const colSet = new Set(cols.rows.map((r) => r.column_name));
  const sessionCols = ['id', 'user_id'];
  const sessionVals = [sessionId, uid];
  const add = (c, v) => {
    if (colSet.has(c)) {
      sessionCols.push(c);
      sessionVals.push(v);
    }
  };
  add('status', 'completed');
  add('verified_value', verifiedValue);
  add('leaderboard_run_id', runId);
  add('completed_at', new Date().toISOString());
  if (colSet.has('created_at')) {
    sessionCols.push('created_at');
    sessionVals.push(new Date().toISOString());
  }
  const ph = sessionVals.map((_, i) => `$${i + 1}`).join(',');
  await db.query(
    `insert into public.classic_run_sessions (${sessionCols.join(',')}) values (${ph})`,
    sessionVals,
  );
  return { sessionId, runId };
}

async function signIn(email, password) {
  const userClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await userClient.auth.signInWithPassword({ email, password });
  if (signed.error) throw new Error(signed.error.message);
  return userClient;
}

async function answerCorrect(userClient, challengeId) {
  const ch = await db.query(`select correct_index from public.trivia_challenges where id=$1`, [challengeId]);
  const correctIndex = ch.rows[0]?.correct_index;
  if (correctIndex == null) throw new Error('no correct_index');
  return userClient.rpc('trivia_answer', {
    p_challenge_id: challengeId,
    p_choice_index: correctIndex,
  });
}

async function ledgerTrivia(uid) {
  const ledger = await db.query(
    `select amount, kind, source_ref from public.bank_ledger
     where user_id=$1 and kind='trivia_bonus' order by created_at asc`,
    [uid],
  );
  return ledger.rows;
}

const createdUids = [];

try {
  // --- Hard $25M on exact $1B ---
  {
    const user = await createUser('hard');
    createdUids.push(user.uid);
    note('SETUP_USER_HARD', 'PASS', `uid=${user.uid.slice(0, 8)}…`);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    const client = await signIn(user.email, user.password);
    const issue = await client.rpc('trivia_issue', { p_session_id: sessionId, p_difficulty: 'hard' });
    if (issue.error || !issue.data?.challenge_id) {
      note('TRIVIA_ISSUE_HARD', 'FAIL', issue.error?.message || JSON.stringify(issue.data));
    } else {
      note('TRIVIA_ISSUE_HARD', 'PASS', String(issue.data.challenge_id).slice(0, 8));
      const ans = await answerCorrect(client, issue.data.challenge_id);
      expectAmount('TRIVIA_ANSWER_HARD', ans.data?.paid, 25_000_000, JSON.stringify(ans.data));
      const bal = await client.rpc('get_my_bank_balance');
      expectAmount('GET_MY_BANK_BALANCE_HARD', bal.data, 25_000_000, JSON.stringify(bal));
      const rows = await ledgerTrivia(user.uid);
      expectAmount('LEDGER_TRIVIA_HARD', rows[0]?.amount, 25_000_000, JSON.stringify(rows));

      // Duplicate answer — one award only
      const dup = await answerCorrect(client, issue.data.challenge_id);
      const dupPaid = asAmount(dup.data?.paid);
      note(
        'TRIVIA_ANSWER_HARD_DUP',
        dupPaid === 0 || dup.error ? 'PASS' : 'FAIL',
        JSON.stringify(dup.data ?? dup.error),
      );
      const bal2 = await client.rpc('get_my_bank_balance');
      expectAmount('BALANCE_AFTER_DUP', bal2.data, 25_000_000, JSON.stringify(bal2));
    }
  }

  // --- Easy $1M ---
  {
    const user = await createUser('easy');
    createdUids.push(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    const client = await signIn(user.email, user.password);
    const issue = await client.rpc('trivia_issue', { p_session_id: sessionId, p_difficulty: 'easy' });
    if (issue.error || !issue.data?.challenge_id) {
      note('TRIVIA_ISSUE_EASY', 'FAIL', issue.error?.message || JSON.stringify(issue.data));
    } else {
      const ans = await answerCorrect(client, issue.data.challenge_id);
      expectAmount('TRIVIA_ANSWER_EASY', ans.data?.paid, 1_000_000, JSON.stringify(ans.data));
      const bal = await client.rpc('get_my_bank_balance');
      expectAmount('GET_MY_BANK_BALANCE_EASY', bal.data, 1_000_000, JSON.stringify(bal));
    }
  }

  // --- Medium $5M ---
  {
    const user = await createUser('med');
    createdUids.push(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    const client = await signIn(user.email, user.password);
    const issue = await client.rpc('trivia_issue', { p_session_id: sessionId, p_difficulty: 'medium' });
    if (issue.error || !issue.data?.challenge_id) {
      note('TRIVIA_ISSUE_MEDIUM', 'FAIL', issue.error?.message || JSON.stringify(issue.data));
    } else {
      const ans = await answerCorrect(client, issue.data.challenge_id);
      expectAmount('TRIVIA_ANSWER_MEDIUM', ans.data?.paid, 5_000_000, JSON.stringify(ans.data));
      const bal = await client.rpc('get_my_bank_balance');
      expectAmount('GET_MY_BANK_BALANCE_MEDIUM', bal.data, 5_000_000, JSON.stringify(bal));
    }
  }

  // --- Wrong answer → $0 ---
  {
    const user = await createUser('wrong');
    createdUids.push(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_000_000_000);
    const client = await signIn(user.email, user.password);
    const issue = await client.rpc('trivia_issue', { p_session_id: sessionId, p_difficulty: 'hard' });
    if (issue.error || !issue.data?.challenge_id) {
      note('TRIVIA_ISSUE_WRONG', 'FAIL', issue.error?.message || JSON.stringify(issue.data));
    } else {
      const ch = await db.query(`select correct_index from public.trivia_challenges where id=$1`, [
        issue.data.challenge_id,
      ]);
      const correct = ch.rows[0].correct_index;
      const wrong = (correct + 1) % 4;
      const ans = await client.rpc('trivia_answer', {
        p_challenge_id: issue.data.challenge_id,
        p_choice_index: wrong,
      });
      expectAmount('TRIVIA_ANSWER_WRONG', ans.data?.paid, 0, JSON.stringify(ans.data));
      const bal = await client.rpc('get_my_bank_balance');
      expectAmount('BALANCE_AFTER_WRONG', bal.data, 0, JSON.stringify(bal));
    }
  }

  // --- Above $1B session can still issue hard trivia (surplus accounting is separate RPC) ---
  {
    const user = await createUser('above');
    createdUids.push(user.uid);
    const { sessionId } = await injectSession(user.uid, 1_050_000_000);
    const client = await signIn(user.email, user.password);
    const issue = await client.rpc('trivia_issue', { p_session_id: sessionId, p_difficulty: 'hard' });
    if (issue.error || !issue.data?.challenge_id) {
      note('TRIVIA_ISSUE_ABOVE', 'FAIL', issue.error?.message || JSON.stringify(issue.data));
    } else {
      const ans = await answerCorrect(client, issue.data.challenge_id);
      expectAmount('TRIVIA_ANSWER_ABOVE_HARD', ans.data?.paid, 25_000_000, JSON.stringify(ans.data));
    }
  }

  // Client path after F-TRIVIA-01 fix (source contract — sheet must error, not local-pay)
  const sheet = fs.readFileSync(path.join(root, 'components/tradeup/trivia/ClassicTriviaSheet.tsx'), 'utf8');
  const gate = fs.readFileSync(path.join(root, 'lib/tradeup/trivia/triviaGate.ts'), 'utf8');
  note(
    'CLIENT_PATH_F_TRIVIA_01',
    sheet.includes("setPhase('error')") &&
      sheet.includes('Never present an unpaid local question') &&
      gate.includes("submit === 'pending'")
      ? 'PASS'
      : 'FAIL',
    'Permanent waits on submit; failed issue → error/retry; no unpaid local reward question',
  );
} catch (e) {
  note('UNEXPECTED', 'FAIL', String(e.message || e).slice(0, 240));
} finally {
  for (const uid of createdUids) {
    try {
      await admin.auth.admin.deleteUser(uid);
      note('CLEANUP_USER', 'PASS', uid.slice(0, 8));
    } catch (e) {
      note('CLEANUP_USER', 'FAIL', String(e.message || e).slice(0, 160));
    }
  }
  await db.end();
}

const failed = findings.filter((f) => f.status === 'FAIL');
console.log(JSON.stringify({ findings, failCount: failed.length }, null, 2));
process.exit(failed.length ? 1 : 0);
