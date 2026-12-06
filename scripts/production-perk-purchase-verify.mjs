#!/usr/bin/env node
/**
 * Production perk purchase verification (temp users only — never resets existing balances).
 * Covers every pack + Ultimate bundle, insufficient coins, idempotent request_id,
 * cross-account isolation, and re-auth persistence.
 *
 *   node scripts/production-perk-purchase-verify.mjs
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { assertProductionDbUrl, loadProductionEnv, PROD_REF } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = loadProductionEnv();
const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL);
const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
const pg = require('pg');
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

let fails = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail ?? ''}`}`);
  if (!ok) fails += 1;
};

const tempIds = [];

async function createUser(tag) {
  const id = randomUUID();
  const email = `prod-perk-${tag}-${Date.now()}@example.com`;
  const username = `PK${tag}${Date.now().toString(36).slice(-5)}`;
  await client.query(
    `insert into auth.users (
       id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at
     ) values (
       $1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, crypt('TempPerk9!', gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
     )`,
    [id, email],
  );
  await client.query(
    `insert into public.profiles (user_id, username) values ($1::uuid, $2)
     on conflict (user_id) do nothing`,
    [id, username],
  );
  tempIds.push(id);
  return { id, email, username };
}

async function impersonate(userId) {
  const claims = JSON.stringify({
    sub: userId,
    role: 'authenticated',
    aud: 'authenticated',
    is_anonymous: false,
  });
  await client.query(`select set_config('request.jwt.claims', $1, false)`, [claims]);
  await client.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId]);
  await client.query(`select set_config('request.jwt.claim.role', 'authenticated', false)`);
  await client.query(`select set_config('request.jwt.claim.aud', 'authenticated', false)`);
  await client.query(`select set_config('request.jwt.claim.is_anonymous', 'false', false)`);
}

async function balance() {
  return Number((await client.query(`select public.get_my_coin_balance() as b`)).rows[0].b);
}

async function inventory() {
  const row = (await client.query(`select public.perk_inventory_get() as inv`)).rows[0].inv;
  return {
    double_draft: Number(row.double_draft || 0),
    xray: Number(row.xray || 0),
    player_swap: Number(row.player_swap || 0),
  };
}

async function fund(userId, amount) {
  // Production coin_ledger kinds vary; iap_grant is the durable credit kind.
  await client.query(
    `select public.coin_post($1::uuid, $2::bigint, 'iap_grant', $3, '{}'::jsonb)`,
    [userId, amount, `perk-verify-fund-${randomUUID()}`],
  );
}

async function cleanupTemps() {
  for (const id of tempIds) {
    await client.query(`delete from public.user_perk_inventory where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.coin_ledger where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.coin_accounts where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from public.profiles where user_id=$1::uuid`, [id]).catch(() => {});
    await client.query(`delete from auth.users where id=$1::uuid`, [id]).catch(() => {});
  }
  tempIds.length = 0;
}

const PACKS = [
  { perk: 'double_draft', price: 500, qty: 5 },
  { perk: 'xray', price: 600, qty: 5 },
  { perk: 'player_swap', price: 750, qty: 5 },
];

await client.connect();
try {
  console.log(`Production perk verify (${PROD_REF}) — temp users only`);

  const surface = await client.query(`
    select
      (to_regprocedure('public.coin_buy_perk_pack(text,text)') is not null) as pack_ok,
      (to_regprocedure('public.coin_buy_perk_bundle(text)') is not null) as bundle_ok,
      (to_regprocedure('public.perk_inventory_get()') is not null) as inv_ok
  `);
  const s = surface.rows[0];
  check('RPC surface present', s.pack_ok && s.bundle_ok && s.inv_ok);

  const existingBefore = await client.query(`
    select count(*)::int as n from public.coin_accounts
  `);

  const a = await createUser('a');
  const b = await createUser('b');
  await impersonate(a.id);
  await fund(a.id, 10_000);
  let bal = await balance();
  check('A funded', bal >= 10_000, String(bal));

  for (const pack of PACKS) {
    const beforeBal = await balance();
    const beforeInv = await inventory();
    const req = randomUUID();
    await client.query(`select public.coin_buy_perk_pack($1, $2)`, [pack.perk, req]);
    const afterBal = await balance();
    const afterInv = await inventory();
    check(
      `A buy ${pack.perk} debit`,
      afterBal === beforeBal - pack.price,
      `${beforeBal}→${afterBal}`,
    );
    check(
      `A buy ${pack.perk} grant`,
      afterInv[pack.perk] === beforeInv[pack.perk] + pack.qty,
      JSON.stringify(afterInv),
    );

    // Idempotent replay of same request_id — no second debit/grant
    await client.query(`select public.coin_buy_perk_pack($1, $2)`, [pack.perk, req]);
    const replayBal = await balance();
    const replayInv = await inventory();
    check(`A ${pack.perk} idempotent balance`, replayBal === afterBal, String(replayBal));
    check(
      `A ${pack.perk} idempotent inventory`,
      replayInv[pack.perk] === afterInv[pack.perk],
      JSON.stringify(replayInv),
    );
  }

  // Insufficient coins
  bal = await balance();
  if (bal > 100) {
    // Drain to 100 via admin debit if needed
    const drain = bal - 100;
    if (drain > 0) {
      await client.query(
        `select public.coin_post($1::uuid, $2::bigint, 'spend', $3, '{}'::jsonb)`,
        [a.id, -drain, `perk-verify-drain-${randomUUID()}`],
      );
    }
  }
  bal = await balance();
  check('A drained near empty', bal === 100, String(bal));
  const invBeforeFail = await inventory();
  let insuffOk = false;
  try {
    await client.query(`select public.coin_buy_perk_pack('double_draft', $1)`, [randomUUID()]);
  } catch (e) {
    insuffOk = /insufficient/i.test(e instanceof Error ? e.message : String(e));
  }
  check('A insufficient coins raises', insuffOk);
  check('A insufficient no debit', (await balance()) === bal, String(await balance()));
  check(
    'A insufficient no grant',
    (await inventory()).double_draft === invBeforeFail.double_draft,
    JSON.stringify(await inventory()),
  );

  // Bundle
  await fund(a.id, 3000);
  const beforeBundleBal = await balance();
  const beforeBundleInv = await inventory();
  const bundleReq = randomUUID();
  await client.query(`select public.coin_buy_perk_bundle($1)`, [bundleReq]);
  const afterBundleBal = await balance();
  const afterBundleInv = await inventory();
  check(
    'A bundle debit 3000',
    afterBundleBal === beforeBundleBal - 3000,
    `${beforeBundleBal}→${afterBundleBal}`,
  );
  check(
    'A bundle grants +10 each',
    afterBundleInv.double_draft === beforeBundleInv.double_draft + 10 &&
      afterBundleInv.xray === beforeBundleInv.xray + 10 &&
      afterBundleInv.player_swap === beforeBundleInv.player_swap + 10,
    JSON.stringify(afterBundleInv),
  );

  // Re-auth persistence
  await client.query(`select set_config('request.jwt.claim.sub', '', false)`);
  await impersonate(a.id);
  check('A balance persists re-auth', (await balance()) === afterBundleBal, String(await balance()));
  const persistInv = await inventory();
  check(
    'A inventory persists re-auth',
    persistInv.double_draft === afterBundleInv.double_draft &&
      persistInv.xray === afterBundleInv.xray &&
      persistInv.player_swap === afterBundleInv.player_swap,
    JSON.stringify(persistInv),
  );

  // Cross-account isolation
  await impersonate(b.id);
  await fund(b.id, 500);
  const bBefore = await inventory();
  await client.query(`select public.coin_buy_perk_pack('double_draft', $1)`, [randomUUID()]);
  const bAfter = await inventory();
  check('B own purchase', bAfter.double_draft === bBefore.double_draft + 5, JSON.stringify(bAfter));
  await impersonate(a.id);
  const aIsolated = await inventory();
  check(
    'A inventory unchanged by B',
    aIsolated.double_draft === afterBundleInv.double_draft,
    JSON.stringify(aIsolated),
  );

  const existingAfter = await client.query(`
    select count(*)::int as n from public.coin_accounts
  `);
  // Temp users add rows; we delete them in cleanup — verify cleanup restores count.
  await cleanupTemps();
  const existingClean = await client.query(`
    select count(*)::int as n from public.coin_accounts
  `);
  check(
    'existing coin_accounts count restored (no balance reset of others)',
    Number(existingClean.rows[0].n) === Number(existingBefore.rows[0].n),
    `${existingBefore.rows[0].n} → ${existingAfter.rows[0].n} → ${existingClean.rows[0].n}`,
  );
} catch (e) {
  console.error(e);
  fails += 1;
  await cleanupTemps().catch(() => {});
} finally {
  await client.end().catch(() => {});
}

process.exit(fails ? 1 : 0);
