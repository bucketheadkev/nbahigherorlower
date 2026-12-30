#!/usr/bin/env node
/**
 * A Vercel preview that talks to the staging database, for testing on a phone.
 *   node scripts/deploy-preview-staging.mjs
 *
 * The previews Vercel builds from a push have no database at all: the project only defines its
 * Supabase variables for Production. This passes staging's public address and public key to one
 * deployment without changing any project setting. It never deploys to production and prints no values.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const STAGING = 'wxifsgypdyrruxybcrcw';
const env = {};
for (const line of fs.readFileSync(path.resolve('.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*(STAGING_SUPABASE_URL|STAGING_SUPABASE_ANON_KEY)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const url = env.STAGING_SUPABASE_URL ?? '';
const key = env.STAGING_SUPABASE_ANON_KEY ?? '';
if (!url || new URL(url).host !== `${STAGING}.supabase.co`) {
  console.error('Refusing: STAGING_SUPABASE_URL is not the staging project');
  process.exit(2);
}
/** Only a public key may be built into a page. */
const role = key.startsWith('eyJ') ? JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role : key.startsWith('sb_publishable_') ? 'anon' : null;
if (role !== 'anon') {
  console.error('Refusing: STAGING_SUPABASE_ANON_KEY is not a public key');
  process.exit(2);
}

const vars = {
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: key,
  NEXT_PUBLIC_COMMUNITY_VOTING: '1',
};
const args = ['vercel', 'deploy', '--yes', '--target=preview'];
for (const [k, v] of Object.entries(vars)) args.push('--build-env', `${k}=${v}`, '--env', `${k}=${v}`);
console.log('Deploying a preview on staging');
const res = spawnSync('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(res.status ?? 1);
