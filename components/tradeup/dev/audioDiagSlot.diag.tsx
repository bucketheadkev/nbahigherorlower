'use client';

/**
 * Opt-in mount used only while `scripts/build-ios-audio-diag.mjs` runs.
 * Copied over `audioDiagSlot.tsx` for that build, then the stub is restored.
 */
import { AudioDiagPanel } from './AudioDiagPanel';

export function AudioDiagSlot() {
  return <AudioDiagPanel />;
}
