/** Display-only coordination between flying coins and the balance they land in. */
export const COIN_FLIGHT_EVENT = 'oneb-coin-flight';

export type CoinFlightDetail =
  | { type: 'hold'; token: number }
  | { type: 'release'; token: number }
  | { type: 'start'; id: number; total: number; token?: number | null }
  | { type: 'progress'; id: number; landed: number }
  | { type: 'end'; id: number };

let sequence = 0;
export const nextCoinFlightId = () => ++sequence;

export function sendCoinFlight(el: Element | null | undefined, detail: CoinFlightDetail): void {
  el?.dispatchEvent(new CustomEvent<CoinFlightDetail>(COIN_FLIGHT_EVENT, { detail }));
}

/** Keeps the current balance on screen until the coins that carry the reward land in it. */
export function holdCoinBalance(el: Element | null | undefined): number | null {
  if (!el) return null;
  const token = nextCoinFlightId();
  sendCoinFlight(el, { type: 'hold', token });
  return token;
}

export function releaseCoinBalance(el: Element | null | undefined, token: number | null): void {
  if (token != null) sendCoinFlight(el, { type: 'release', token });
}
