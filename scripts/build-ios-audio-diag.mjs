/**
 * Capacitor iOS export with the opt-in audio diagnostic panel enabled.
 *
 * Usage (Mac):
 *   npm run build:ios:audio-diag
 *   npx cap open ios
 *
 * Swaps `audioDiagSlot.diag.tsx` over the stub for this build only, sets
 * NEXT_PUBLIC_AUDIO_DIAG=1, runs the normal Capacitor export + cap sync, then
 * restores the stub so default builds stay clean.
 */

import { copyFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const slot = path.join(root, 'components/tradeup/dev/audioDiagSlot.tsx');
const diag = path.join(root, 'components/tradeup/dev/audioDiagSlot.diag.tsx');
const stubBackup = path.join(root, 'components/tradeup/dev/audioDiagSlot.stub.bak.tsx');

if (!existsSync(diag)) {
  console.error('[build:ios:audio-diag] missing audioDiagSlot.diag.tsx');
  process.exit(1);
}

const stubSource = readFileSync(slot, 'utf8');
writeFileSync(stubBackup, stubSource);
copyFileSync(diag, slot);

const env = {
  ...process.env,
  NEXT_PUBLIC_AUDIO_DIAG: '1',
  NEXT_PUBLIC_AUDIO_DIAG_BUILD: process.env.NEXT_PUBLIC_AUDIO_DIAG_BUILD || 'palette-236e8fd',
};

console.log('[build:ios:audio-diag] NEXT_PUBLIC_AUDIO_DIAG=1');
console.log(`[build:ios:audio-diag] NEXT_PUBLIC_AUDIO_DIAG_BUILD=${env.NEXT_PUBLIC_AUDIO_DIAG_BUILD}`);
console.log('[build:ios:audio-diag] Mounted AudioDiagPanel via audioDiagSlot swap (temporary).');
console.log('[build:ios:audio-diag] Do not ship this flag / slot swap in App Store builds.');

let status = 1;
try {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/build-ios.mjs')], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  status = result.status ?? 1;
} finally {
  writeFileSync(slot, stubSource);
  try {
    if (existsSync(stubBackup)) unlinkSync(stubBackup);
  } catch {
    console.warn('[build:ios:audio-diag] restored stub; could not remove backup file');
  }
  console.log('[build:ios:audio-diag] Restored audioDiagSlot.tsx stub.');
}

process.exit(status);
