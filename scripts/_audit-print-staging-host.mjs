import fs from 'node:fs';
const t = fs.readFileSync('.env.staging.local', 'utf8');
const m = t.match(/^\s*STAGING_SUPABASE_URL\s*=\s*(.+)\s*$/m);
const url = (m?.[1] || '').trim().replace(/^['"]|['"]$/g, '');
console.log('staging_host', url ? new URL(url).host : 'missing');
console.log('has_anon', /^\s*STAGING_SUPABASE_ANON_KEY\s*=\s*\S+/m.test(t));
console.log('has_service', /^\s*STAGING_SUPABASE_SERVICE_ROLE_KEY\s*=\s*\S+/m.test(t));
