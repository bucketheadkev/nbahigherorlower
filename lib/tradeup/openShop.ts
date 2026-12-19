/** Hub Shop opener — Half-Court / clipboard can request it without prop drilling. */
export const OPEN_SHOP_EVENT = 'oneb:open-shop';

export function requestOpenShop(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_SHOP_EVENT));
}
