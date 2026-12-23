/**
 * The device's Reduce Motion setting, read directly. Gameplay overrides it app-wide
 * (see motionPreference.ts); the guide is reading material, so it follows the device.
 */
export function guideReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
