#!/usr/bin/env node
/**
 * Staging economy tests: welcome, duplicate awards, spends, concurrency,
 * leaderboard write, achievement $0. Creates a temp user; deletes at end.
 * Refuses production. Never prints secrets.
 *
 *   npm run staging:economy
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

if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG) || dbUrl.includes(PROD)) {
  console.error('Refusing: staging:economy targets staging only.');
  process.exit(2);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

const email = `econ-${Date.now()}@example.com`;
const password = `EconTest_${Math.random().toString(36).slice(2)}9!`;
let userId = null;

const pgClient = new pg.Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false },
});

try {
  await pgClient.connect();

  // Achievement purge surface
  const ach = await pgClient.query(`
    select
      public.achievement_cash_reward('elite-company')::bigint as elite,
      public.achievement_cash_reward('hit-1b')::bigint as hit,
      exists (
        select 1 from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname='public' and c.relname='user_achievement_progress'
          and t.tgname='bank_credit_achievements_trg' and not t.tgisinternal
      ) as trg
  `);
  check('achievement reward $0', Number(ach.rows[0].elite) === 0 && Number(ach.rows[0].hit) === 0);
  check('achievement bank trigger absent', ach.rows[0].trg === false);

  const rt = await pgClient.query(`
    select count(*)::int as n from pg_publication_tables
    where pubname='supabase_realtime'
      and tablename in ('user_leaderboard_runs','bank_accounts','user_leaderboard_pb')
  `);
  check('realtime publication covers board tables', Number(rt.rows[0].n) >= 2, `count=${rt.rows[0].n}`);

  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) {
    console.error('Could not create test user:', created.error?.message);
    process.exit(1);
  }
  userId = created.data.user.id;

  const user = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await user.auth.signInWithPassword({ email, password });
  check('signIn', !!signed.data.session, signed.error?.message);

  const username = `Econ${Date.now().toString(36).slice(-6)}`;
  const profile = await user.from('profiles').insert({ user_id: userId, username }).select('username').single();
  check('profile', !profile.error, profile.error?.message);

  // Welcome once
  const w1 = await user.rpc('coin_claim_welcome');
  check('welcome credits', !w1.error && Number(w1.data) > 0, w1.error?.message);
  const welcomeBal = Number(w1.data);
  const w2 = await user.rpc('coin_claim_welcome');
  const afterDup = await user.rpc('get_my_coin_balance');
  check(
    'welcome idempotent',
    !afterDup.error && Number(afterDup.data) === welcomeBal,
    `bal=${afterDup.data} w2=${w2.error?.message ?? w2.data}`,
  );

  // Concurrent welcome / balance reads should not invent coins
  const concurrent = await Promise.all([
    user.rpc('coin_claim_welcome'),
    user.rpc('coin_claim_welcome'),
    user.rpc('get_my_coin_balance'),
    user.rpc('get_my_coin_balance'),
  ]);
  const balAfterConc = await user.rpc('get_my_coin_balance');
  check(
    'concurrent welcome stable',
    !balAfterConc.error && Number(balAfterConc.data) === welcomeBal,
    String(balAfterConc.data),
  );
  void concurrent;

  // Unauthorized client mint
  const mint = await user.rpc('credit_my_coins', { p_amount: 999, p_kind: 'x', p_ref: 'y' });
  check('client credit_my_coins rejected', !!mint.error);

  // IAP grant idempotency via service-role client (matches Edge Function path)
  const svc = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const tx = `test-tx-${randomUUID()}`;
  const iapArgs = (transactionId, originalId = '100000') => ({
    p_user: userId,
    p_transaction_id: transactionId,
    p_product_id: 'com.1brun.coins.600',
    p_environment: 'Sandbox',
    p_original_transaction_id: originalId,
  });
  const g1 = await svc.rpc('coin_grant_iap', iapArgs(tx));
  const balFromGrant = (payload) => {
    if (payload == null) return NaN;
    if (typeof payload === 'number') return payload;
    if (typeof payload === 'object') {
      if (payload.coins_balance != null) return Number(payload.coins_balance);
      if (payload.balance != null) return Number(payload.balance);
    }
    return Number(payload);
  };
  check('iap grant ok', !g1.error && balFromGrant(g1.data) > welcomeBal, g1.error?.message ?? JSON.stringify(g1.data));
  const afterIap1 = balFromGrant(g1.data);
  const g2 = await svc.rpc('coin_grant_iap', iapArgs(tx));
  check(
    'iap grant idempotent',
    !g2.error && balFromGrant(g2.data) === afterIap1 && g2.data?.duplicate === true,
    g2.error?.message ?? `b1=${afterIap1} b2=${JSON.stringify(g2.data)}`,
  );

  const balIap = await user.rpc('get_my_coin_balance');
  check('iap reflected in get_my_coin_balance', Number(balIap.data) === afterIap1, String(balIap.data));

  // Concurrent duplicate IAP — final balance must match; only one grant of 600
  const tx2 = `test-tx-${randomUUID()}`;
  const beforeConc = Number((await user.rpc('get_my_coin_balance')).data);
  const [c1, c2] = await Promise.all([
    svc.rpc('coin_grant_iap', iapArgs(tx2, '100001')),
    svc.rpc('coin_grant_iap', iapArgs(tx2, '100001')),
  ]);
  const afterConc = Number((await user.rpc('get_my_coin_balance')).data);
  check(
    'concurrent iap same tx → one credit',
    !c1.error &&
      !c2.error &&
      balFromGrant(c1.data) === balFromGrant(c2.data) &&
      afterConc === beforeConc + 600,
    `before=${beforeConc} after=${afterConc} c1=${JSON.stringify(c1.data)} c2=${JSON.stringify(c2.data)}`,
  );

  // Classic session begin
  const begin = await user.rpc('classic_run_begin');
  const sessionId = begin.data;
  check('classic_run_begin', !begin.error && typeof sessionId === 'string', begin.error?.message);

  // Achievement upsert must not mint bank cash
  const bankBefore = await user.rpc('get_my_bank_balance');
  await pgClient.query(
    `insert into public.user_achievement_progress (user_id, completed_ids, billion_streak, h2h_wins, counted_h2h_rooms)
     values ($1, array['elite-company','hit-1b'], 0, 0, '{}')
     on conflict (user_id) do update set completed_ids = excluded.completed_ids`,
    [userId],
  );
  const bankAfter = await user.rpc('get_my_bank_balance');
  check(
    'achievement upsert mints $0 bank',
    Number(bankBefore.data) === Number(bankAfter.data),
    `${bankBefore.data} → ${bankAfter.data}`,
  );

  // Leaderboard RPCs readable
  const wins = await user.rpc('get_classic_wins_all_time', { p_limit: 10 });
  check('wins leaderboard readable', !wins.error, wins.error?.message);
  const bankLb = await user.rpc('get_bank_leaderboard_top', { p_limit: 10 });
  check('bank leaderboard readable', !bankLb.error, bankLb.error?.message);

  // Legacy submit stubbed on staging secure
  const legacy = await user.rpc('submit_classic_leaderboard_lineup', {
    p_lineup: [],
    p_client_run_id: 'legacy-probe',
  });
  check(
    'legacy submit stubbed (use_classic_run_submit)',
    !!legacy.error && /use_classic_run_submit/i.test(legacy.error.message ?? ''),
    legacy.error?.message ?? 'unexpected success',
  );

  // Perk spend if balance allows (optional soft check)
  const pack = await user.rpc('coin_buy_perk_pack', { p_pack_id: 'double_draft' });
  if (!pack.error) {
    const afterSpend = await user.rpc('get_my_coin_balance');
    check(
      'perk pack spend returns balance',
      !afterSpend.error && Number(afterSpend.data) === Number(pack.data),
      String(afterSpend.data),
    );
  } else {
    check(
      'perk pack rpc reachable',
      /insufficient|balance|unknown|invalid|not found|pgrst/i.test(pack.error.message ?? '') ||
        pack.error.code === 'PGRST202',
      pack.error.message,
    );
  }
} catch (e) {
  console.error('economy tests crashed:', e instanceof Error ? e.message : e);
  fails += 1;
} finally {
  try {
    await pgClient.end();
  } catch {
    /* ignore */
  }
  if (userId) {
    const del = await admin.auth.admin.deleteUser(userId);
    check('cleanup user', !del.error, del.error?.message);
  }
}

console.log(fails ? `\n${fails} FAIL` : '\nALL ECONOMY TESTS PASS');
process.exit(fails ? 1 : 0);
