/**
 * Ensures Half-Court practice cannot activate against production.
 *   node scripts/check-halfcourt-practice-failclosed.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flag = fs.readFileSync(path.join(ROOT, 'lib/tradeup/halfcourt/featureFlag.ts'), 'utf8');
const ios = fs.readFileSync(path.join(ROOT, 'scripts/build-ios-staging.mjs'), 'utf8');
const practice = fs.readFileSync(path.join(ROOT, 'lib/tradeup/halfcourt/useHalfCourtPractice.ts'), 'utf8');

assert.match(flag, /NEXT_PUBLIC_HALFCOURT_SHOT/);
assert.match(flag, /NEXT_PUBLIC_HALFCOURT_PRACTICE/);
assert.match(flag, /wxifsgypdyrruxybcrcw/);
assert.match(flag, /rqogjyjfatnyuoorvyix/);
assert.match(flag, /isHalfCourtPracticeEnabled/);
assert.match(flag, /if \(url\.includes\(PRODUCTION_SUPABASE_REF\)\) return false/);
assert.match(flag, /if \(!url\.includes\(STAGING_SUPABASE_REF\)\) return false/);

assert.match(ios, /NEXT_PUBLIC_HALFCOURT_SHOT:\s*'1'/);
assert.match(ios, /NEXT_PUBLIC_HALFCOURT_PRACTICE:\s*'1'/);
assert.match(ios, /refusing non-staging/);

assert.match(practice, /prizeAwarded:\s*0/);
assert.doesNotMatch(practice, /bank_post/);
assert.doesNotMatch(practice, /resolveHalfCourtAttempt/);
assert.doesNotMatch(practice, /beginHalfCourtAttempt/);

console.log('PASS  halfcourt practice fail-closed + staging iOS flags');
