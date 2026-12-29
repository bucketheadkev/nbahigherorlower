'use client';

import { useState } from 'react';
import { applyAuthoritativeServerBankBalance } from '@/hooks/useBankBalance';
import { proErrorText, runDevAction, type DevAction, type ProState } from '@/lib/pro/api';
import { requestOpenBeatThePro } from '@/lib/pro/open';
import { applyProState } from '@/lib/pro/store';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { hapticTap } from '@/lib/tradeup/haptics';

const GROUPS: readonly [string, readonly [DevAction, string][]][] = [
  [
    'Subscription',
    [
      ['activate', 'Activate'],
      ['renew', 'Renew'],
      ['cancel', 'Cancel'],
      ['expire', 'Expire now'],
      ['reset_rewards', 'Reset rewards'],
    ],
  ],
  [
    'Beat the Pro',
    [
      ['btp_feature_mine', 'Feature my run'],
      ['btp_feature_rival', 'Feature a rival'],
      ['btp_win', 'Challenger wins'],
      ['btp_expire', 'End unbeaten'],
      ['btp_next', 'Draw now'],
      ['btp_clear', 'No competition'],
      ['btp_reset_attempts', 'Reset attempts'],
    ],
  ],
];

const EXTRA: Record<string, string> = {
  no_pending_submission: 'Submit a run first.',
  pool_unavailable: 'No beatable test lineup could be built. Try again.',
};

/**
 * Shown only when the server authorizes this developer account. The server checks that
 * authorization on every action, so hiding these buttons is not the protection.
 */
export function ProDevTools({ accountId }: { accountId: string; state: ProState }) {
  const [busy, setBusy] = useState<DevAction | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const act = async (action: DevAction, label: string) => {
    if (busy) return;
    hapticTap();
    setBusy(action);
    const res = await runDevAction(action);
    if (res.ok) {
      applyProState(accountId, res.data);
      // A simulated win or defense may have paid this account.
      const { data } = await getSupabaseBrowserClient()
        .from('bank_accounts')
        .select('balance')
        .eq('user_id', accountId)
        .maybeSingle();
      if (data) applyAuthoritativeServerBankBalance(Number(data.balance));
    }
    setBusy(null);
    setNote(res.ok ? `${label}: done.` : EXTRA[res.error] ?? proErrorText(res.error));
  };

  return (
    <details className="pm-dev">
      <summary>Developer controls</summary>
      {GROUPS.map(([title, actions]) => (
        <fieldset key={title} disabled={busy != null}>
          <legend>{title}</legend>
          {actions.map(([action, label]) => (
            <button key={action} type="button" data-dev={action} onClick={() => void act(action, label)}>
              {label}
            </button>
          ))}
        </fieldset>
      ))}
      <p role="status">{note ?? 'Developer testing only. Nothing here charges you.'}</p>
      <button type="button" className="pm-text" onClick={requestOpenBeatThePro}>
        Open Cash Cups
      </button>
    </details>
  );
}
