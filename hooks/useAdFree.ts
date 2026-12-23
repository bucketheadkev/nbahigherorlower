'use client';

import { useEffect, useState } from 'react';
import { USER_DATA_CLEARED_EVENT } from '@/lib/account/clearLocalUserData';
import { ENTITLEMENTS_CHANGED_EVENT, hasAdFreeAccess, syncEntitlements } from '@/lib/purchases';

/**
 * Whether forced ads are off for this player. Null until the device has been read, so nothing
 * promotional flashes for someone who already owns it. A signed-in account is also checked
 * against the server, which is how a purchase reaches a new phone.
 */
export function useAdFree(accountId: string | null): boolean | null {
  const [adFree, setAdFree] = useState<boolean | null>(null);

  useEffect(() => {
    const read = () => setAdFree(hasAdFreeAccess());
    // A Pro period can lapse while the app is in the background.
    const onVisible = () => {
      if (document.visibilityState === 'visible') read();
    };
    read();
    window.addEventListener(ENTITLEMENTS_CHANGED_EVENT, read);
    window.addEventListener(USER_DATA_CLEARED_EVENT, read);
    window.addEventListener('storage', read);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(ENTITLEMENTS_CHANGED_EVENT, read);
      window.removeEventListener(USER_DATA_CLEARED_EVENT, read);
      window.removeEventListener('storage', read);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (accountId) void syncEntitlements();
  }, [accountId]);

  return adFree;
}
