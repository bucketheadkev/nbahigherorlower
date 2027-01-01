/** Hub Shop opener — Half-Court / clipboard can request it without prop drilling. */
export const OPEN_SHOP_EVENT = 'oneb:open-shop';

export const SHOP_COINS_FOCUS_KEY = 'oneb_shop_focus';

export function requestOpenShop(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(SHOP_COINS_FOCUS_KEY, 'coins');
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(OPEN_SHOP_EVENT));
}
