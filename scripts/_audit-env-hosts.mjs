import { readFileSync } from 'node:fs';

function get(t, key) {
  const m = t.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
}

function hostOf(url) {
  if (!url) return '(missing)';
  try {
    return new URL(url).host;
  } catch {
    return '(invalid)';
  }
}

{
  const t = readFileSync('.env.local', 'utf8');
  console.log('local_dev_host', hostOf(get(t, 'NEXT_PUBLIC_SUPABASE_URL')));
  console.log('community_vote_enabled', /^NEXT_PUBLIC_COMMUNITY_VOTING=1$/m.test(t));
}

{
  const t = readFileSync('.env.staging.local', 'utf8');
  console.log('staging_host', hostOf(get(t, 'STAGING_SUPABASE_URL')));
  console.log('staging_has_anon', Boolean(get(t, 'STAGING_SUPABASE_ANON_KEY')));
  console.log('staging_has_service', Boolean(get(t, 'STAGING_SUPABASE_SERVICE_ROLE_KEY')));
  console.log('staging_has_db', Boolean(get(t, 'STAGING_DATABASE_URL')));
}
