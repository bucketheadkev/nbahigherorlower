'use client';

import { useState } from 'react';
import { enterCashCup, proErrorText, type CashCup } from '@/lib/pro/api';
import { formatCash } from '@/lib/tradeup/bank';
import { playAccountSuccessSound, playErrorSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { PRO_ART } from '../pro/art';
import { clock, useCountdown } from '../pro/useCountdown';
import { RunCoinIcon } from '../xp/RunCoinIcon';

const DAY = 86_400_000;
const long = (ms: number) => (ms >= DAY ? `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / 3_600_000)}h` : clock(ms));

/**
 * A scheduled cup, drawn entirely from what the server says about it. Entry is paid in coins and only
 * the server can take it; prizes are Bank Money and avatars.
 */
export function CashCupCard({
  cup,
  signedIn,
  onSignIn,
  onChanged,
}: {
  cup: CashCup;
  signedIn: boolean;
  onSignIn: () => void;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [label, until] =
    cup.phase === 'soon'
      ? ['Entry opens in', cup.entry_opens_at]
      : cup.phase === 'open'
        ? ['Starts in', cup.starts_at]
        : cup.phase === 'live'
          ? ['Ends in', cup.ends_at]
          : [cup.phase === 'settled' ? 'Finished' : 'Scoring', null];
  const left = useCountdown(until, () => window.setTimeout(() => void onChanged(), 1200));
  const top = cup.prizes[0];
  const full = cup.max_entries != null && cup.entries >= cup.max_entries;
  const canEnter = !cup.me && !full && (cup.phase === 'open' || cup.phase === 'live');

  const enter = async () => {
    if (busy) return;
    hapticTap();
    playUiConfirmSound();
    if (!signedIn) {
      onSignIn();
      return;
    }
    setBusy(true);
    const res = await enterCashCup(cup.id);
    if (res.ok) {
      hapticSuccess();
      playAccountSuccessSound();
    } else playErrorSound();
    setNote(res.ok ? null : proErrorText(res.error));
    await onChanged();
    setBusy(false);
  };

  return (
    <article className="cu-card cu-event" data-cup={cup.slug}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={cup.art ?? PRO_ART.cup} alt="" draggable={false} />
      <div>
        <h3>{cup.title}</h3>
        {top?.bank ? <strong className="cu-event__prize">{formatCash(top.bank)}</strong> : null}
        <p>
          {label} {until ? <time>{long(left)}</time> : null}
        </p>
        <p>
          {cup.entries.toLocaleString('en-US')}
          {cup.max_entries ? ` of ${cup.max_entries.toLocaleString('en-US')}` : ''} entered
          {cup.me ? (cup.me.placement ? `, you placed ${cup.me.placement}` : ', you’re in') : ''}
        </p>
        {note ? <p role="alert">{note}</p> : null}
      </div>
      {canEnter ? (
        <button type="button" className="pm-btn pm-btn--blue" onClick={() => void enter()} disabled={busy} aria-busy={busy}>
          {busy ? (
            <i className="pm-spin" />
          ) : cup.entry_fee_coins > 0 ? (
            <>
              Enter <RunCoinIcon size={20} glint={false} /> {cup.entry_fee_coins.toLocaleString('en-US')}
            </>
          ) : (
            'Enter Free'
          )}
        </button>
      ) : null}
    </article>
  );
}
