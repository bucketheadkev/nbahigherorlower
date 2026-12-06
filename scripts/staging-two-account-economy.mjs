#!/usr/bin/env node
/**
 * Staging: two permanent accounts — bank cross-visibility, coin persistence,
 * achievement upsert cannot mint.
 *
 *   npm run staging:two-account
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = (env.STAGING_SUPABASE_URL || '').replace(/\/$/, '');
const anon = env.STAGING_SUPABASE_ANON_KEY || '';
const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const pgClient = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

async function makeUser(tag) {
  const email = `twoacct-${tag}-${Date.now()}@example.com`;
  const password = `TwoAcct_${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message || 'createUser');
  const userId = created.data.user.id;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (!signed.data.session) throw new Error(signed.error?.message || 'signIn');
  const username = `T${tag}${Date.now().toString(36).slice(-5)}`;
  const profile = await client.from('profiles').insert({ user_id: userId, username }).select('username').single();
  if (profile.error) throw new Error(profile.error.message);
  return { userId, client, username, email, password };
}

const users = [];
try {
  await pgClient.connect();
  const a = await makeUser('a');
  const b = await makeUser('b');
  users.push(a, b);

  const w = await a.client.rpc('coin_claim_welcome');
  check('A welcome', !w.error && Number(w.data) > 0, w.error?.message);
  const balA1 = Number((await a.client.rpc('get_my_coin_balance')).data);
  const pack = await a.client.rpc('coin_buy_perk_pack', { p_pack_id: 'double_draft' });
  const balA2 = Number((await a.client.rpc('get_my_coin_balance')).data);
  if (!pack.error) {
    check('A coin spend persisted', balA2 < balA1 && balA2 === Number(pack.data), `${balA1}→${balA2}`);
  } else {
    check('A coin balance stable when pack unavailable', balA2 === balA1, pack.error.message);
  }

  const re = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const resigned = await re.auth.signInWithPassword({ email: a.email, password: a.password });
  check('A re-login', !!resigned.data.session, resigned.error?.message);
  const balRelog = Number((await re.rpc('get_my_coin_balance')).data);
  check('A coins persist across re-login', balRelog === balA2, String(balRelog));

  const ledger = await pgClient.query(
    `select coalesce(sum(amount),0)::bigint as s from public.coin_ledger where user_id=$1`,
    [a.userId],
  );
  check(
    'A coin ledger matches get_my_coin_balance',
    Number(ledger.rows[0].s) === balA2,
    `${ledger.rows[0].s} vs ${balA2}`,
  );

  const bankA0 = Number((await a.client.rpc('get_my_bank_balance')).data);
  const bankB0 = Number((await b.client.rpc('get_my_bank_balance')).data);
  check('starting banks', bankA0 === 0 && bankB0 === 0, `A=${bankA0} B=${bankB0}`);

  let credited = false;
  try {
    // Must use a kind allowed by bank_ledger_kind_check (never invent test-only kinds).
    await pgClient.query(
      `select public.bank_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`,
      [a.userId, 125000, `twoacct-${randomUUID()}`],
    );
    credited = true;
    check('bank credit setup', true);
  } catch (e1) {
    try {
      await pgClient.query(
        `insert into public.bank_ledger (user_id, amount, kind, source_ref)
         values ($1, 125000, 'admin_adjustment', $2)`,
        [a.userId, `twoacct-${randomUUID()}`],
      );
      await pgClient.query(
        `insert into public.bank_accounts (user_id, balance)
         values ($1, 125000)
         on conflict (user_id) do update set balance = public.bank_accounts.balance + 125000`,
        [a.userId],
      );
      credited = true;
      check('bank credit setup', true);
    } catch (e2) {
      check(
        'bank credit setup',
        false,
        e2 instanceof Error ? e2.message : e1 instanceof Error ? e1.message : String(e2),
      );
    }
  }

  if (credited) {
    let seen = false;
    let lastTop = null;
    for (let i = 0; i < 12; i++) {
      const top = await b.client.rpc('get_bank_leaderboard_top', { p_limit: 50 });
      lastTop = top;
      if (!top.error && Array.isArray(top.data)) {
        const hit = top.data.find((row) => {
          const name = String(row.username || row.user_name || '').toLowerCase();
          const total = Number(row.bank_total ?? row.bankTotal ?? row.balance ?? 0);
          return name === a.username.toLowerCase() && total >= 125000;
        });
        if (hit) {
          seen = true;
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    check(
      'B sees A bank on leaderboard (cross-account)',
      seen,
      lastTop?.error?.message ?? JSON.stringify(lastTop?.data)?.slice(0, 240),
    );

    const bankA1 = Number((await a.client.rpc('get_my_bank_balance')).data);
    check('A bank balance persistent', bankA1 >= 125000, String(bankA1));
  }

  const before = Number((await a.client.rpc('get_my_bank_balance')).data);
  await pgClient.query(
    `insert into public.user_achievement_progress (user_id, completed_ids, billion_streak, h2h_wins, counted_h2h_rooms)
     values ($1, array['elite-company','hit-1b'], 0, 0, '{}')
     on conflict (user_id) do update set completed_ids = excluded.completed_ids`,
    [a.userId],
  );
  await pgClient.query(
    `insert into public.user_achievement_progress (user_id, completed_ids, billion_streak, h2h_wins, counted_h2h_rooms)
     values ($1, array['elite-company','hit-1b'], 0, 0, '{}')
     on conflict (user_id) do update set completed_ids = excluded.completed_ids`,
    [b.userId],
  );
  const afterA = Number((await a.client.rpc('get_my_bank_balance')).data);
  const afterB = Number((await b.client.rpc('get_my_bank_balance')).data);
  check('achievement upsert mints $0 (A)', afterA === before, `${before}→${afterA}`);
  check('achievement upsert mints $0 (B)', afterB === bankB0, `${bankB0}→${afterB}`);

  const reward = await pgClient.query(`select public.achievement_cash_reward('hit-1b')::bigint as v`);
  check('achievement_cash_reward is 0', Number(reward.rows[0].v) === 0);
} catch (e) {
  console.error('two-account crashed:', e instanceof Error ? e.message : e);
  fails += 1;
} finally {
  try {
    await pgClient.end();
  } catch {
    /* ignore */
  }
  for (const u of users) {
    const del = await admin.auth.admin.deleteUser(u.userId);
    check(`cleanup ${u.username}`, !del.error, del.error?.message);
  }
}

console.log(fails ? `\n${fails} FAIL` : '\nALL TWO-ACCOUNT CHECKS PASS');
process.exit(fails ? 1 : 0);
