import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';

/**
 * Same motion rule as the rest of the game. 1B Run keeps theatrical motion on
 * even when the device asks for reduced motion, unless the player opts out
 * with ?motion=reduce. The How to Play jerseys and the Bank Money count-up
 * follow that rule so those sequences still play.
 */
export function guideReducedMotion(): boolean {
  return getPrefersReducedMotion();
}
