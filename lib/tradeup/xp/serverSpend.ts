import {
  beginCoinSpend,
  cancelCoinSpend,
  getActiveXpOwner,
  settleCoinSpend,
  type CoinSpend,
} from './storage';

export type ServerSpendOutcome = {
  /** charged: debited. free: completed or resumed without a new debit. failed: refused. unknown: no clear answer. */
  status: 'charged' | 'free' | 'failed' | 'unknown';
  balance?: number | null;
};

export function reserveServerCoinSpend(amount: number, ref: string): CoinSpend | null {
  return beginCoinSpend(amount, ref);
}

/** Reconcile an immediate deduction with the server that owns the charge. */
export function finishServerCoinSpend(
  spend: CoinSpend | null,
  outcome: ServerSpendOutcome,
  opts?: { absolute?: boolean },
): void {
  if (spend && spend.owner !== getActiveXpOwner()) {
    settleCoinSpend(spend);
    return;
  }
  const balance =
    typeof outcome.balance === 'number' && Number.isFinite(outcome.balance)
      ? Math.max(0, Math.floor(outcome.balance))
      : undefined;

  if (outcome.status === 'failed' || outcome.status === 'free') {
    cancelCoinSpend(spend);
  } else {
    settleCoinSpend(spend, balance);
  }

  if (balance !== undefined) {
    if (outcome.status === 'failed' || outcome.status === 'free') {
      settleCoinSpend(null, balance);
    }
    return;
  }

  void import('./cloudCoins')
    .then((m) => m.syncCloudCoinsIntoLocal(opts?.absolute ? { absolute: true } : undefined))
    .catch(() => {});
}

/** Errors returned by Postgres are definitive; transport errors may have happened after the charge. */
export function isTransportCoinError(error: string | undefined): boolean {
  if (!error) return true;
  return /fetch|network|timeout|timed out|abort|load failed|offline|gateway|unavailable|50[234]/i.test(error);
}
