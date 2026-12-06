/**
 * Rewarded-ad payment for paid Team/Era rerolls.
 * Ads are not wired yet — returns unavailable until an SDK is present.
 */

export type RewardedRerollAdResult = 'rewarded' | 'unavailable' | 'dismissed';

function hasAdSdk(): boolean {
  if (typeof window === 'undefined') return false;
  const plugins = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } })
    .Capacitor?.Plugins;
  if (!plugins) return false;
  return Boolean(plugins.OnebAds || plugins.AdMob || plugins.Ads);
}

/** Attempt a rewarded ad that pays for one paid reroll. */
export async function watchRewardedRerollAd(): Promise<RewardedRerollAdResult> {
  if (!hasAdSdk()) return 'unavailable';
  // SDK bridge not implemented yet — treat as unavailable so we never grant for free.
  return 'unavailable';
}
