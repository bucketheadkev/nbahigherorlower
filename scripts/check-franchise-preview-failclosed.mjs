/**
 * Ensures Franchise preview fixtures cannot activate in release builds,
 * and staging iOS helper enables Franchise + Half-Court safely.
 *   node scripts/check-franchise-preview-failclosed.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'hooks/useTycoonFranchisePreview.ts'), 'utf8');
const flag = fs.readFileSync(path.join(ROOT, 'lib/tradeup/tycoon/featureFlag.ts'), 'utf8');

assert.match(src, /NODE_ENV === 'production'/);
assert.match(src, /NEXT_PUBLIC_VERCEL_ENV === 'production'/);
assert.match(src, /return null/);
assert.match(flag, /NEXT_PUBLIC_FRANCHISE_TYCOON_UI/);

// Staging iOS helper must fail closed on wrong project and enable both features.
const ios = fs.readFileSync(path.join(ROOT, 'scripts/build-ios-staging.mjs'), 'utf8');
assert.match(ios, /wxifsgypdyrruxybcrcw/);
assert.match(ios, /rqogjyjfatnyuoorvyix/);
assert.match(ios, /refusing non-staging/);
assert.match(ios, /NEXT_PUBLIC_FRANCHISE_TYCOON_UI/);
assert.match(ios, /NEXT_PUBLIC_HALFCOURT_SHOT/);
assert.match(ios, /NEXT_PUBLIC_HALFCOURT_PRACTICE/);

console.log('PASS  franchise preview fail-closed + staging iOS helper guards');
