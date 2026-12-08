#!/usr/bin/env node
/**
 * Staging-backed dev server for QA on :3002 (own build dir; leaves :3000 alone).
 *   node scripts/dev-staging.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const env = { ...process.env, NEXT_DIST_DIR: '.next-staging' };
for (const line of fs.readFileSync(path.resolve('.env.staging.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
env.NEXT_PUBLIC_SUPABASE_URL = env.STAGING_SUPABASE_URL;
env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = env.STAGING_SUPABASE_ANON_KEY;
env.NEXT_PUBLIC_SUPABASE_ANON_KEY = env.STAGING_SUPABASE_ANON_KEY;
// Isolated staging QA only — does not touch .env.local / production :3000.
env.NEXT_PUBLIC_COMMUNITY_VOTING = '1';
env.NEXT_PUBLIC_AUDIT_CLASSIC_TRIVIA = '1';
const host = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;
if (!host.includes('wxifsgypdyrruxybcrcw')) {
  console.error('Refusing: STAGING_SUPABASE_URL is not the staging project');
  process.exit(2);
}
console.log('staging host', host);
console.log('community voting', env.NEXT_PUBLIC_COMMUNITY_VOTING);
console.log('audit classic trivia harness', env.NEXT_PUBLIC_AUDIT_CLASSIC_TRIVIA);

const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', '3002', '-H', '127.0.0.1'], {
  env,
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 0));
