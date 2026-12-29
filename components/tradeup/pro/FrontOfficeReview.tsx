'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import {
  fetchFrontOfficeQueue,
  hideFrontOffice,
  proErrorText,
  reviewFrontOffice,
  type FrontOfficeRequest,
  type FrontOfficeStatus,
} from '@/lib/pro/api';
import { formatCash } from '@/lib/tradeup/bank';
import { getTeam } from '@/lib/tradeup/teams';
import { AccountAuthSheet } from '../AccountAuthSheet';

const TABS: readonly [FrontOfficeStatus, string][] = [
  ['pending', 'Pending'],
  ['approved', 'Approved'],
  ['declined', 'Declined'],
];

/**
 * Staff review of player requests. The server refuses anyone without the admin role, so
 * this page holds nothing on its own. A decision is a status and a note: players are only ever
 * added to the game by a data release.
 */
export function FrontOfficeReview() {
  const { state: account, setState: setAccount } = useAccountAuth();
  const signedIn = account.status === 'permanent';
  const [tab, setTab] = useState<FrontOfficeStatus>('pending');
  const [rows, setRows] = useState<FrontOfficeRequest[] | null>(null);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [auth, setAuth] = useState(false);

  const load = useCallback(async () => {
    const res = await fetchFrontOfficeQueue(tab);
    if (res.ok) {
      setRows(res.data.requests);
      setPending(res.data.pending);
      setError(null);
    } else {
      setRows(null);
      setError(proErrorText(res.error));
    }
  }, [tab]);

  // This page has no splash to lift the boot cover.
  useEffect(() => document.documentElement.classList.remove('oneb-booting'), []);

  useEffect(() => {
    if (!signedIn) return;
    setRows(null);
    void load();
  }, [load, signedIn]);

  return (
    <div className="pm foa">
      <div className="pm-scroll">
        <h1 className="fo-title">Player requests</h1>
        {account.status === 'loading' ? null : !signedIn ? (
          <>
            <p className="fo-lead">Sign in with an administrator account.</p>
            <button type="button" className="pm-btn pm-btn--blue" onClick={() => setAuth(true)}>
              Sign in
            </button>
          </>
        ) : error ? (
          <p className="fo-lead" role="alert">
            {error}
          </p>
        ) : (
          <>
            <p className="fo-lead">Approving a request records the decision. Players are added separately, in a data release.</p>
            <div className="foa-tabs" role="tablist" aria-label="Request status">
              {TABS.map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                  {label}
                  {id === 'pending' && pending ? ` ${pending}` : ''}
                </button>
              ))}
            </div>
            {rows == null ? (
              <p className="fo-empty">Loading</p>
            ) : rows.length === 0 ? (
              <p className="fo-empty">No {tab} requests.</p>
            ) : (
              <ul className="fo-list">
                {rows.map((r) => (
                  <Row key={r.id} r={r} onDone={load} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      <AccountAuthSheet open={auth} initialView="login" state={account} onStateChange={setAccount} onClose={() => setAuth(false)} />
    </div>
  );
}

function Row({ r, onDone }: { r: FrontOfficeRequest; onDone: () => Promise<void> }) {
  const [note, setNote] = useState(r.review_note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: 'approved' | 'declined') => {
    setBusy(true);
    const res = await reviewFrontOffice(r.id, decision, note);
    if (res.ok) await onDone();
    else setError(proErrorText(res.error));
    setBusy(false);
  };
  /** Off the public list, for names or notes that shouldn't be shown. The member still sees it. */
  const toggleHidden = async () => {
    setBusy(true);
    const res = await hideFrontOffice(r.id, !r.hidden);
    if (res.ok) await onDone();
    else setError(proErrorText(res.error));
    setBusy(false);
  };

  return (
    <li className="foa-row">
      <span className="fo-list__copy">
        <strong>{r.player_name}</strong>
        <em>
          {r.position}, {getTeam(r.team_id)?.fullName ?? r.team_id}, {r.era}, {formatCash(r.suggested_value)}
        </em>
        <em>
          {r.username ?? 'Deleted account'}, {new Date(r.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
        </em>
        {r.reasoning ? <q>{r.reasoning}</q> : null}
      </span>
      <label>
        <span>Note to the member</span>
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
      </label>
      <div className="foa-row__actions">
        {r.status !== 'declined' ? (
          <button type="button" className="pm-btn" disabled={busy} onClick={() => void decide('declined')}>
            Decline
          </button>
        ) : null}
        {r.status !== 'approved' ? (
          <button type="button" className="pm-btn pm-btn--blue" disabled={busy} onClick={() => void decide('approved')}>
            Approve
          </button>
        ) : null}
        <button type="button" className="pm-btn" disabled={busy} onClick={() => void toggleHidden()}>
          {r.hidden ? 'Show publicly' : 'Hide from public'}
        </button>
      </div>
      {error ? (
        <p className="fo-note is-bad" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}
