#!/usr/bin/env node
/**
 * Fail-closed Capacitor iOS build pointed exclusively at staging, with:
 *   - Franchise Tycoon UI on
 *   - Daily Half-Court Shot on
 *   - Half-Court practice mode on (local unlimited shots; no Bank/coins/streak)
 *
 *   node scripts/build-ios-staging.mjs
 *
 * Reads `.env.staging.local` only (never mutates `.env.local`).
 * Refuses to run unless STAGING_* credentials target wxifsgypdyrruxybcrcw.
 * Ordinary `npm run build:ios` / production defaults are unchanged.
 *
 * After build: open Xcode (`npx cap open ios`), pick the iPhone, Cmd+R.
 * Staging earnings flags must be enabled separately for passive income testing
 * (see docs/FRANCHISE_TYCOON_UI_FOUNDATION.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STG = 'wxifsgypdyrruxybcrcw';
const PROD = 'rqogjyjfatnyuoorvyix';
const envFile = path.join(ROOT, '.env.staging.local');

function stop(msg) {
  console.error(`build-ios-staging: ${msg}`);
  process.exit(2);
}

if (!fs.existsSync(envFile)) {
  stop('missing .env.staging.local — refuse to guess credentials.');
}

const fileEnv = {};
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) fileEnv[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}

const stagingUrl = (fileEnv.STAGING_SUPABASE_URL || fileEnv.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const stagingKey =
  fileEnv.STAGING_SUPABASE_ANON_KEY ||
  fileEnv.STAGING_SUPABASE_PUBLISHABLE_KEY ||
  fileEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  '';

if (!stagingUrl || !stagingKey) {
  stop('STAGING_SUPABASE_URL / STAGING_SUPABASE_ANON_KEY missing in .env.staging.local');
}

let host = '';
try {
  host = new URL(stagingUrl).host;
} catch {
  stop('STAGING_SUPABASE_URL is not a valid URL');
}

if (!host.includes(STG) || host.includes(PROD) || stagingUrl.includes(PROD)) {
  stop(`refusing non-staging host (${host || stagingUrl})`);
}

console.log(`build-ios-staging → ${host}`);
console.log('Franchise UI forced ON for this build only (NEXT_PUBLIC_FRANCHISE_TYCOON_UI=1)');
console.log('Half-Court Shot ON (NEXT_PUBLIC_HALFCOURT_SHOT=1)');
console.log('Half-Court practice ON (NEXT_PUBLIC_HALFCOURT_PRACTICE=1) — staging host required at runtime');
console.log('Preview fixtures remain fail-closed (NODE_ENV=production).');

const env = {
  ...process.env,
  ...fileEnv,
  NEXT_PUBLIC_SUPABASE_URL: stagingUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: stagingKey,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: stagingKey,
  NEXT_PUBLIC_FRANCHISE_TYCOON_UI: '1',
  NEXT_PUBLIC_HALFCOURT_SHOT: '1',
  NEXT_PUBLIC_HALFCOURT_PRACTICE: '1',
  // Capacitor export uses a separate .next stash inside build-ios.mjs
};

const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build-ios.mjs')], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
  shell: false,
});

process.exit(result.status ?? 1);
