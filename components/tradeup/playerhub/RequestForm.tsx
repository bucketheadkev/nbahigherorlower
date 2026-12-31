'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { proErrorText, submitFrontOffice } from '@/lib/pro/api';
import { requestOpenPro } from '@/lib/pro/open';
import { ERAS } from '@/lib/tradeup/billionDollar';
import { playAccountSuccessSound, playErrorSound, playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticSelection, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { TEAMS } from '@/lib/tradeup/teams';
import type { Position } from '@/lib/tradeup/types';
import { TeamFilter } from '../communityVoting/TeamFilter';
import { ProTag } from '../pro/RunSubmitSheet';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const EMPTY = { name: '', team: '', era: '', position: null as Position | null, millions: '', reasoning: '' };
const TEAM_LIST: Array<[string, string]> = [...TEAMS]
  .sort((a, b) => a.fullName.localeCompare(b.fullName))
  .map((team) => [team.id, team.fullName]);

/** Kept while the player looks at Pro, plays a run or changes tabs. */
let draft = EMPTY;

const missingField = (f: typeof EMPTY) =>
  f.name.trim().length < 2
    ? 'invalid_name'
    : !f.team
      ? 'invalid_team'
      : !f.era
        ? 'invalid_era'
        : !f.position
          ? 'invalid_position'
          : !Number(f.millions) || Number(f.millions) > 1000
            ? 'invalid_value'
            : null;

/** Anyone can fill this in. Sending it is for members, so that is where the offer comes up. */
export function RequestForm({
  member,
  onBack,
  onSent,
}: {
  member: boolean;
  onBack: () => void;
  onSent: (name: string) => void;
}) {
  const [form, setForm] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollTo({ top: 0 });
  }, []);

  const patch = (next: Partial<typeof EMPTY>) => {
    draft = { ...form, ...next };
    setForm(draft);
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const missing = missingField(form);
    if (missing) {
      playErrorSound();
      setError(missing);
      return;
    }
    hapticTap();
    playUiConfirmSound();
    if (!member) {
      requestOpenPro();
      return;
    }
    setBusy(true);
    const res = await submitFrontOffice({
      name: form.name,
      team: form.team,
      era: form.era,
      position: form.position!,
      value: Math.round(Number(form.millions) * 1_000_000),
      reasoning: form.reasoning,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.error === 'pro_required') requestOpenPro();
      playErrorSound();
      setError(res.error);
      return;
    }
    hapticSuccess();
    playAccountSuccessSound();
    draft = EMPTY;
    onSent(res.data.player_name);
  };

  return (
    <div className="rq-scroll is-form" ref={top}>
      <div className="rq-form__head">
        <button
          type="button"
          className="pm-icon"
          aria-label="All requests"
          onClick={() => {
            hapticLight();
            playUiBackSound();
            onBack();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <h2>Request a Player</h2>
      </div>

      <form className="fo-form" onSubmit={(e) => void submit(e)} noValidate>
        <label>
          <span>Player</span>
          <input
            value={form.name}
            onChange={(e) => patch({ name: e.target.value })}
            maxLength={60}
            autoComplete="off"
            autoCapitalize="words"
            spellCheck={false}
            placeholder="First and last name"
          />
        </label>
        <div className="fo-row">
          <div className="fo-team">
            <span>Team</span>
            <TeamFilter
              value={form.team}
              options={TEAM_LIST}
              emptyLabel="Choose"
              includeEmpty={false}
              onToggle={() => {
                hapticLight();
              }}
              onChange={(team) => patch({ team })}
            />
          </div>
          <label>
            <span>Era</span>
            <select value={form.era} onChange={(e) => patch({ era: e.target.value })} data-empty={!form.era || undefined}>
              <option value="">Choose</option>
              {ERAS.map((era) => (
                <option key={era} value={era}>
                  {era}
                </option>
              ))}
            </select>
          </label>
        </div>
        <fieldset>
          <legend>Position</legend>
          <div className="fo-pos">
            {POSITIONS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={form.position === p}
                onClick={() => {
                  hapticSelection();
                  patch({ position: p });
                }}
              >
                {p}
              </button>
            ))}
          </div>
        </fieldset>
        <label>
          <span>Suggested value</span>
          <span className="fo-money">
            <i>$</i>
            <input
              value={form.millions}
              onChange={(e) => patch({ millions: e.target.value.replace(/\D/g, '').slice(0, 4) })}
              inputMode="numeric"
              autoComplete="off"
              placeholder="120"
              aria-label="Suggested value in millions"
            />
            <i>million</i>
          </span>
        </label>
        <label>
          <span>
            Why <small>Optional</small>
          </span>
          <textarea
            value={form.reasoning}
            onChange={(e) => patch({ reasoning: e.target.value })}
            maxLength={500}
            rows={3}
            placeholder="Best season, awards, comparable players"
          />
        </label>
        <button type="submit" className="pm-btn pm-btn--blue" disabled={busy} aria-busy={busy}>
          {busy ? (
            <i className="pm-spin" />
          ) : (
            <>
              Send Request {member ? null : <ProTag />}
            </>
          )}
        </button>
        <p className={`fo-note${error ? ' is-bad' : ''}`} role={error ? 'alert' : undefined}>
          {error ? proErrorText(error) : member ? 'We review every request.' : 'Sending a request is part of 1B Run Pro.'}
        </p>
      </form>
    </div>
  );
}
