#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = String(process.argv[2] || 'staging').toLowerCase();

function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

let url = '';
let key = '';
if (target === 'production') {
  const env = loadEnvFile(path.join(ROOT, 'tmp/prod-public.env'));
  url = env.NEXT_PUBLIC_SUPABASE_URL;
  key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
} else {
  const env = loadEnvFile(path.join(ROOT, '.env.staging.local'));
  url = env.STAGING_SUPABASE_URL;
  key = env.STAGING_SUPABASE_ANON_KEY;
}

const A = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const B = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
await A.auth.signInAnonymously();
await B.auth.signInAnonymously();
const { data: c, error: ce } = await A.rpc('h2h_v2_create_room', {
  display_name: 'HostLobby',
  entry_fee: 0,
});
if (ce) throw ce;
const { error: je } = await B.rpc('join_room', {
  room_code: c.room_code,
  display_name: 'GuestLobby',
});
if (je) throw je;
const glA = await A.rpc('get_room_lobby', { room_id: c.room_id });
const glB = await B.rpc('get_room_lobby', { room_id: c.room_id });
const namesA = (glA.data?.players || []).map((p) => p.display_name);
const namesB = (glB.data?.players || []).map((p) => p.display_name);
console.log(target, {
  code: c.room_code,
  A: namesA,
  B: namesB,
  aErr: glA.error?.message || null,
  bErr: glB.error?.message || null,
});
if (namesA.length !== 2 || namesB.length !== 2) process.exit(1);
const r1 = await A.rpc('set_player_ready', { room_id: c.room_id, ready: true });
const r2 = await B.rpc('set_player_ready', { room_id: c.room_id, ready: true });
console.log('ready', { a: r1.data?.started, b: r2.data?.started });
await A.rpc('leave_room', { room_id: c.room_id });
console.log('PASS');
