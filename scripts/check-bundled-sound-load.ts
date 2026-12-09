/**
 * Regression: Capacitor palette loads must accept status-0 bodies only when bytes
 * sniff as audio (the demonstrated iPhone failure was HTTP 0 → hard reject).
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isUsableBundledSoundBytes,
  shouldReadBundledSoundBody,
  sniffAudioContainer,
} from '../lib/tradeup/bundledSoundBytes';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`ok  ${name}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}

// --- status policy (demonstrated Capacitor quirk) ---
check('accept HTTP 200 ok', shouldReadBundledSoundBody(200, true));
check('accept Capacitor status 0', shouldReadBundledSoundBody(0, false));
check('reject HTTP 404', !shouldReadBundledSoundBody(404, false));
check('reject HTTP 500', !shouldReadBundledSoundBody(500, false));
check('reject HTTP 403', !shouldReadBundledSoundBody(403, false));

// --- real palette WAV (the failing asset on device) ---
const wavPath = path.join(root, 'public/sounds/palette/nav_tick.wav');
const wav = readFileSync(wavPath);
const wavBuf = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
check('nav_tick.wav sniffs as wav', sniffAudioContainer(wavBuf) === 'wav', String(sniffAudioContainer(wavBuf)));
check('nav_tick.wav usable', isUsableBundledSoundBytes(wavBuf));
check('nav_tick.wav has RIFF header', wav.toString('ascii', 0, 4) === 'RIFF' && wav.toString('ascii', 8, 12) === 'WAVE');

// --- wheel MP3 (working control) ---
const mp3Path = path.join(root, 'public/sounds/wheel-spin.mp3');
const mp3 = readFileSync(mp3Path);
const mp3Buf = mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength);
const mp3Kind = sniffAudioContainer(mp3Buf);
check('wheel-spin.mp3 sniffs as mp3', mp3Kind === 'mp3', String(mp3Kind));
check('wheel-spin.mp3 usable', isUsableBundledSoundBytes(mp3Buf));

// --- status-0 must NOT accept garbage / empty ---
check('empty body not usable', !isUsableBundledSoundBytes(new ArrayBuffer(0)));
check('short body not usable', !isUsableBundledSoundBytes(new Uint8Array([1, 2, 3, 4]).buffer));
const garbage = new Uint8Array(64);
garbage.fill(0xab);
check('garbage body not usable', !isUsableBundledSoundBytes(garbage.buffer));
check('garbage has no signature', sniffAudioContainer(garbage.buffer) == null);

// Simulate the old bug: status 0 alone is not enough — need usable bytes.
check(
  'status-0 policy + usable wav would proceed',
  shouldReadBundledSoundBody(0, false) && isUsableBundledSoundBytes(wavBuf),
);
check(
  'status-0 policy + garbage must still fail usability',
  shouldReadBundledSoundBody(0, false) && !isUsableBundledSoundBytes(garbage.buffer),
);

if (failed) {
  console.error(`check-bundled-sound-load: ${failed} failure(s)`);
  process.exit(1);
}
console.log('check-bundled-sound-load: ok');
