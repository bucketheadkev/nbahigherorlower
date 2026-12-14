/**
 * Rewarded-ad second chance for Half-Court Shot.
 * Never simulates a completed ad — unavailable until a verified SDK + receipt path exists.
 */

export type HalfCourtRewardedAdResult = 'rewarded' | 'unavailable' | 'dismissed' | 'error';

export type HalfCourtAdProvider = {
  /** True when a native/web ad SDK capable of rewarded placement is present. */
  isAvailable(): boolean;
  /** Show a rewarded unit; only resolve 'rewarded' after a verified completion. */
  showRewarded(): Promise<HalfCourtRewardedAdResult>;
};

function hasAdSdk(): boolean {
  if (typeof window === 'undefined') return false;
  const plugins = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } })
    .Capacitor?.Plugins;
  if (!plugins) return false;
  return Boolean(plugins.OnebAds || plugins.AdMob || plugins.Ads);
}

const defaultProvider: HalfCourtAdProvider = {
  isAvailable: () => hasAdSdk(),
  async showRewarded() {
    if (!hasAdSdk()) return 'unavailable';
    // Bridge not implemented — refuse rather than grant free second chances.
    return 'unavailable';
  },
};

let provider: HalfCourtAdProvider = defaultProvider;

/** Tests / future SDK wiring can inject a real provider. */
export function setHalfCourtAdProvider(next: HalfCourtAdProvider | null): void {
  provider = next ?? defaultProvider;
}

export function isHalfCourtRewardedAdAvailable(): boolean {
  try {
    return provider.isAvailable();
  } catch {
    return false;
  }
}

export async function watchHalfCourtRewardedAd(): Promise<HalfCourtRewardedAdResult> {
  try {
    if (!provider.isAvailable()) return 'unavailable';
    return await provider.showRewarded();
  } catch {
    return 'error';
  }
}
