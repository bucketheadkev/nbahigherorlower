/**
 * Opt-in iPhone / Capacitor audio diagnostic.
 *
 * Enabled only when NEXT_PUBLIC_AUDIO_DIAG=1 is set at build time
 * (see `npm run build:ios:audio-diag`). Default builds leave this false so the
 * panel is not mounted and diagnostic-only play options are ignored.
 */

export const AUDIO_DIAG_ENABLED = process.env.NEXT_PUBLIC_AUDIO_DIAG === '1';

/** Baked at build time by the audio-diag iOS script — identifies the palette commit under test. */
export const AUDIO_DIAG_BUILD_ID =
  process.env.NEXT_PUBLIC_AUDIO_DIAG_BUILD?.trim() ||
  (AUDIO_DIAG_ENABLED ? 'audio-diag' : 'off');
