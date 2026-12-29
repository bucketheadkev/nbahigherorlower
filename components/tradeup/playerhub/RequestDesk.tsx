'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchFrontOffice,
  fetchPlayerRequests,
  proErrorText,
  type FrontOfficeStatus,
  type PublicRequest,
  type PublicRequests,
} from '@/lib/pro/api';
import { playUiConfirmSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { getTeam } from '@/lib/tradeup/teams';
import { REQUEST_STATUS } from '../pro/ProDashboard';
import { PRO_ART } from '../pro/art';
import { ProTag } from '../pro/RunSubmitSheet';
import { RequestForm } from './RequestForm';

type Filter = 'all' | FrontOfficeStatus | 'mine';
const PAGE = 40;

/** Everyone reads every request and its decision. Asking for a player is the part members get. */
export function RequestDesk({ active, accountId, member }: { active: boolean; accountId: string | null; member: boolean }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [counts, setCounts] = useState<PublicRequests['counts'] | null>(null);
  const [rows, setRows] = useState<PublicRequest[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const seq = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (before: string | null) => {
      const id = ++seq.current;
      if (filter === 'mine') {
        const res = await fetchFrontOffice();
        if (id !== seq.current) return;
        setMore(false);
        if (res.ok) {
          setRows(res.data.map((r) => ({ ...r, mine: true })));
          setError(null);
        } else setError(res.error);
        return;
      }
      const res = await fetchPlayerRequests(filter === 'all' ? null : filter, before);
      if (id !== seq.current) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setError(null);
      setCounts(res.data.counts);
      setMore(res.data.requests.length === PAGE);
      setRows((prev) => (before && prev ? [...prev, ...res.data.requests] : res.data.requests));
    },
    [filter],
  );

  useEffect(() => {
    if (active && !form) void load(null);
  }, [active, accountId, form, load]);

  if (form) {
    return (
      <RequestForm
        member={member}
        onBack={() => setForm(false)}
        onSent={(name) => {
          setSent(name);
          setFilter('mine');
          setRows(null);
          setForm(false);
        }}
      />
    );
  }

  const chips: [Filter, string][] = [
    ['all', 'All'],
    ['pending', counts?.pending ? `Pending ${counts.pending}` : 'Pending'],
    ['approved', counts?.approved ? `Approved ${counts.approved}` : 'Approved'],
    ['declined', counts?.declined ? `Declined ${counts.declined}` : 'Declined'],
    ...(accountId ? [['mine', 'Mine'] as [Filter, string]] : []),
  ];

  return (
    <>
      <div className="rq-filters" role="tablist" aria-label="Requests">
        {chips.map(([id, text]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            onClick={() => {
              if (filter === id) return;
              hapticLight();
              playWallTapSound();
              setRows(null);
              setSent(null);
              setFilter(id);
              scroll.current?.scrollTo({ top: 0 });
            }}
          >
            {text}
          </button>
        ))}
      </div>

      <div className="rq-scroll" ref={scroll}>
        {sent ? (
          <p className="rq-sent" role="status">
            {sent} was sent for review. The decision will show here.
          </p>
        ) : null}
        {error && !rows ? (
          <p className="ph-empty" role="status">
            {proErrorText(error)}
          </p>
        ) : rows == null ? (
          <ul className="rq-list is-loading" aria-label="Loading requests">
            {Array.from({ length: 5 }, (_, i) => (
              <li key={i} />
            ))}
          </ul>
        ) : rows.length === 0 ? (
          <div className="ph-empty">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PRO_ART.request} alt="" draggable={false} />
            <p>
              {filter === 'mine' ? 'Players you request will be here with their decisions.' : filter === 'all' ? 'No players requested yet.' : `No ${filter} requests.`}
            </p>
          </div>
        ) : (
          <ul className="rq-list">
            {rows.map((r) => {
              const [tone, text] = REQUEST_STATUS[r.status];
              return (
                <li key={r.id} className={r.mine && filter !== 'mine' ? 'is-mine' : ''}>
                  <span className="rq-list__pos">{r.position}</span>
                  <span className="rq-list__who">
                    <strong>{r.player_name}</strong>
                    <em>
                      {getTeam(r.team_id)?.fullName ?? r.team_id}, {r.era}
                    </em>
                  </span>
                  <span className="rq-list__end">
                    <b>${Math.round(r.suggested_value / 1e6).toLocaleString('en-US')}M</b>
                    <span className={`pm-tag is-${tone}`}>{text}</span>
                  </span>
                  {r.review_note ? <q>{r.review_note}</q> : null}
                </li>
              );
            })}
          </ul>
        )}
        {more && rows?.length ? (
          <button type="button" className="pm-text rq-more" onClick={() => void load(rows[rows.length - 1]!.created_at)}>
            Show more
          </button>
        ) : null}
      </div>

      <div className="rq-dock">
        <button
          type="button"
          className="pm-btn pm-btn--blue"
          onClick={() => {
            hapticTap();
            playUiConfirmSound();
            setSent(null);
            setForm(true);
          }}
        >
          Request a Player {member ? null : <ProTag />}
        </button>
      </div>
    </>
  );
}
