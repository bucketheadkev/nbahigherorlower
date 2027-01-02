#!/usr/bin/env node
/**
 * Staging RPC tests for Quick Match coin ledger.
 *   node scripts/staging-h2h-quick-test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}

const url = env.STAGING_SUPABASE_URL || '';
const anon = env.STAGING_SUPABASE_ANON_KEY || env.STAGING_SUPABASE_PUBLISHABLE_KEY || '';
const dbUrl = env.STAGING_DATABASE_URL || '';
if (!url.includes(STG) || url.includes(PROD) || !dbUrl.includes(STG)) {
  console.error('Refusing: staging only');
  process.exit(2);
}

const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  const results = [];
  const pass = (name) => {
    results.push(`PASS ${name}`);
    console.log(`PASS ${name}`);
  };

  const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await db.connect();

  // Seed a throwaway auth user via admin SQL + anon sign-in isn't available;
  // use service role if present, else create via auth.users insert for test.
  const service = env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
  assert(service, 'Need STAGING_SUPABASE_SERVICE_ROLE_KEY');

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `quick-test-${Date.now()}@example.com`;
  const password = `T${Math.random().toString(36).slice(2)}9!`;
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  assert(!created.error, created.error?.message || 'createUser');
  const uid = created.data.user.id;

  try {
    // Fund 200 coins
    await db.query(`select public.coin_post($1::uuid, 200, 'admin_adjustment', $2, '{}'::jsonb)`, [
      uid,
      `quick-test-fund:${uid}`,
    ]);

    const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const signed = await client.auth.signInWithPassword({ email, password });
    assert(!signed.error, signed.error?.message || 'signIn');

    // Insufficient coins path: drain the live balance, including any welcome coins, then start should fail
    const live = await db.query(`select coalesce(balance,0)::bigint as b from public.coin_accounts where user_id=$1`, [uid]);
    const drain = Number(live.rows[0]?.b ?? 0);
    if (drain > 0) {
      await db.query(
        `select public.coin_post($1::uuid, $2::bigint, 'admin_adjustment', $3, '{}'::jsonb)`,
        [uid, -drain, `quick-test-drain:${uid}`],
      );
    }
    {
      const { error } = await client.rpc('h2h_quick_start', {
        ai_name: 'TestBot',
        ai_level: 5,
        ai_personality: 'balanced',
        stake: 100,
      });
      assert(error && /INSUFFICIENT_COINS/i.test(error.message), 'expected INSUFFICIENT_COINS');
      pass('insufficient coins blocks start');
    }

    // Refund fund for happy path
    await db.query(`select public.coin_post($1::uuid, 200, 'admin_adjustment', $2, '{}'::jsonb)`, [
      uid,
      `quick-test-refund:${uid}`,
    ]);

    const start = await client.rpc('h2h_quick_start', {
      ai_name: 'TestBot',
      ai_level: 5,
      ai_personality: 'aggressive',
      stake: 100,
    });
    assert(!start.error, start.error?.message || 'start');
    const matchId = start.data.match_id;
    assert(matchId, 'match_id');
    pass('start deducts 100');

    const bal1 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal1.rows[0].b) === 100, `balance after entry expected 100 got ${bal1.rows[0].b}`);

    // Resume returns same match, no second charge
    const resume = await client.rpc('h2h_quick_start', {
      ai_name: 'Other',
      ai_level: 1,
      ai_personality: 'balanced',
      stake: 100,
    });
    assert(!resume.error && resume.data.match_id === matchId && resume.data.resumed === true, 'resume');
    const bal2 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal2.rows[0].b) === 100, 'no double charge on resume');
    pass('resume active match without double charge');

    // Duplicate settle win
    const win = await client.rpc('h2h_quick_settle', {
      match_id: matchId,
      outcome: 'win',
      my_total: 400000000,
      ai_total: 100000000,
    });
    assert(!win.error && win.data.paid === 200, 'win payout');
    const bal3 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal3.rows[0].b) === 300, `after win expected 300 got ${bal3.rows[0].b}`);

    const win2 = await client.rpc('h2h_quick_settle', {
      match_id: matchId,
      outcome: 'win',
      my_total: 400000000,
      ai_total: 100000000,
    });
    assert(win2.data?.already === true, 'idempotent settle');
    const bal4 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal4.rows[0].b) === 300, 'no double payout');
    pass('win payout + idempotent settle');

    // Loss path
    const startL = await client.rpc('h2h_quick_start', {
      ai_name: 'LossBot',
      ai_level: 9,
      ai_personality: 'conservative',
      stake: 100,
    });
    const lossId = startL.data.match_id;
    const loss = await client.rpc('h2h_quick_settle', {
      match_id: lossId,
      outcome: 'loss',
      my_total: 1,
      ai_total: 9,
    });
    assert(!loss.error && (loss.data.paid === 0 || loss.data.paid == null), 'loss paid 0');
    const bal5 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal5.rows[0].b) === 200, `after loss expected 200 got ${bal5.rows[0].b}`);
    pass('loss keeps entry (net -100)');

    // Tie refund
    const startT = await client.rpc('h2h_quick_start', {
      ai_name: 'TieBot',
      ai_level: 3,
      ai_personality: 'positional',
      stake: 100,
    });
    const tieId = startT.data.match_id;
    const tie = await client.rpc('h2h_quick_settle', {
      match_id: tieId,
      outcome: 'tie',
      my_total: 5,
      ai_total: 5,
    });
    assert(!tie.error && tie.data.paid === 100, 'tie refund');
    const bal6 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal6.rows[0].b) === 200, `after tie expected 200 got ${bal6.rows[0].b}`);
    pass('tie refunds entry');

    // Abandon forfeit
    const startA = await client.rpc('h2h_quick_start', {
      ai_name: 'QuitBot',
      ai_level: 2,
      ai_personality: 'reroll_heavy',
      stake: 100,
    });
    const abdId = startA.data.match_id;
    const abd = await client.rpc('h2h_quick_abandon', { match_id: abdId });
    assert(!abd.error, abd.error?.message || 'abandon');
    const bal7 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal7.rows[0].b) === 100, `after abandon expected 100 got ${bal7.rows[0].b}`);
    pass('abandon forfeits entry');

    // Tech refund on a fresh active match
    const startR = await client.rpc('h2h_quick_start', {
      ai_name: 'TechBot',
      ai_level: 1,
      ai_personality: 'balanced',
      stake: 100,
    });
    const techId = startR.data.match_id;
    const tech = await client.rpc('h2h_quick_tech_refund', { match_id: techId });
    assert(!tech.error, tech.error?.message || 'tech');
    const bal8 = await db.query(`select public._h2h_v2_coin_balance($1::uuid) as b`, [uid]);
    assert(Number(bal8.rows[0].b) === 100, `after tech refund expected 100 got ${bal8.rows[0].b}`);
    pass('tech refund restores entry');

    const rec = await client.rpc('h2h_quick_record');
    assert(!rec.error, rec.error?.message || 'record');
    assert(Number(rec.data.wins) >= 1 && Number(rec.data.losses) >= 1, 'record counts');
    pass('record RPC');

    console.log('\nALL PASS');
  } finally {
    await admin.auth.admin.deleteUser(uid).catch(() => undefined);
    await db.end();
  }
}

main().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
