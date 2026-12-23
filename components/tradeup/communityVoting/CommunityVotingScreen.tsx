'use client';

import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useGameReducedMotion } from '@/hooks/useGameReducedMotion';
import { useSound } from '@/hooks/useSound';
import {
  getVotingCardsForEra,
  VOTING_TIER_ORDER,
  VOTING_TIER_RANGES,
  type VotingCard,
  type VotingTier,
} from '@/lib/tradeup/communityVoting/cards';
import {
  castVote,
  fetchVoteState,
  raisePercent,
  type VoteDirection,
  type VoteResult,
} from '@/lib/tradeup/communityVoting/api';
import {
  COMMUNITY_VOTE_ERA_ORDER,
  getCommunityVoteRotation,
} from '@/lib/tradeup/communityVoting/rotation';
import { playVoteLowerSound, playVoteRaiseSound } from '@/lib/tradeup/gameAudio';
import { hapticImpact, hapticSuccess, hapticWarning } from '@/lib/tradeup/haptics';
import { contrastOnPrimary, getTeamColors, votingCardTeamStyle } from '@/lib/tradeup/teamColors';
import { AccountAuthSheet } from '../AccountAuthSheet';

const PAGE = 60;

/** Abbreviated basketball eras for the week strip (Mon→Sun order). */
const ERA_ABBREV = ['60s', '70s', '80s', '90s', '00s', '10s', '20s'] as const;
/** Day labels aligned with COMMUNITY_VOTE_ERA_ORDER (Mon=1960s … Sun=2020s). */
const ERA_DAY_LABELS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

const TIER_LABEL: Record<VotingTier, string> = { GOAT: 'GOAT', S: 'S TIER', A: 'A TIER' };

const fmtM = (n: number) => `$${Math.round(n / 1_000_000)}M`;

function errorCopy(code: string): string {
  if (code === 'sign_in_required') return 'Sign in to vote. Results unlock after you vote.';
  if (code === 'rate_limited') return 'Easy — too many votes at once. Try again in a minute.';
  if (code === 'voting_closed') return 'Voting is paused right now.';
  if (code === 'membership_required') return 'Community Voting is for members.';
  if (code === 'invalid_player' || code === 'wrong_era') {
    return 'That card isn’t on today’s decade board.';
  }
  if (code === 'rpc_missing') return 'Community Voting isn’t live yet.';
  return 'Couldn’t reach the vote server. Try again.';
}

interface Props {
  onExit: () => void;
}

export function CommunityVotingScreen({ onExit }: Props) {
  const { state: account, setState: setAccount } = useAccountAuth();
  const signedIn = account.status === 'permanent';
  const reduceMotion = useGameReducedMotion();
  const { resume, playTap, playUiBack } = useSound();

  const [results, setResults] = useState<Map<string, VoteResult>>(() => new Map());
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [clockSkew, setClockSkew] = useState(0);
  const [tick, setTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [query, setQuery] = useState('');
  const [team, setTeam] = useState('');
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const [limit, setLimit] = useState(PAGE);

  const toastTimer = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);
  useEffect(() => () => {
    if (toastTimer.current != null) window.clearTimeout(toastTimer.current);
  }, []);

  const load = useCallback(async () => {
    const res = await fetchVoteState();
    if ('error' in res) {
      if (res.error !== 'sign_in_required') showToast(errorCopy(res.error));
      return;
    }
    const s = res.data;
    setResults(new Map(s.votes.map((v) => [v.player_id, v])));
    setFresh(new Set());
    setClockSkew(Date.parse(s.server_now) - Date.now());
    setTick((n) => n + 1);
  }, [showToast]);

  useEffect(() => {
    if (!signedIn) {
      setResults(new Map());
      return;
    }
    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [signedIn, load]);

  const rotation = useMemo(
    () => getCommunityVoteRotation(Date.now() + clockSkew),
    // tick forces recompute when the day rolls or state reloads
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clockSkew, tick],
  );
  const activeEra = rotation.era;
  const cards = useMemo(() => getVotingCardsForEra(activeEra), [activeEra]);

  const teams = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cards) map.set(c.teamId, c.teamName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [cards]);

  const filtered = useMemo(
    () =>
      cards.filter(
        (c) =>
          (!team || c.teamId === team) &&
          (!deferredQuery || c.search.includes(deferredQuery)),
      ),
    [cards, team, deferredQuery],
  );

  const tierCounts = useMemo(() => {
    const counts: Record<VotingTier, number> = { GOAT: 0, S: 0, A: 0 };
    for (const c of filtered) counts[c.tier] += 1;
    return counts;
  }, [filtered]);

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setLimit(PAGE);
    listRef.current?.scrollTo({ top: 0 });
  }, [team, deferredQuery, activeEra]);

  // Clear team filter when the decade board flips.
  useEffect(() => {
    setTeam('');
    setQuery('');
  }, [activeEra]);

  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    const root = listRef.current;
    if (!el || !root) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setLimit((n) => n + PAGE * 2);
      },
      { root, rootMargin: '900px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [limit, filtered.length]);

  const visible = filtered.slice(0, limit);

  const lockRef = useRef<{ pending: Set<string>; results: Map<string, VoteResult> }>({
    pending,
    results,
  });
  lockRef.current = { pending, results };

  const vote = useCallback(
    async (card: VotingCard, direction: VoteDirection) => {
      resume();
      if (!signedIn) {
        playTap();
        setAuthOpen(true);
        return;
      }
      const lock = lockRef.current;
      if (lock.pending.has(card.id) || lock.results.has(card.id)) return;
      lock.pending = new Set(lock.pending).add(card.id);
      if (direction === 'raise') playVoteRaiseSound();
      else playVoteLowerSound();
      void hapticImpact('medium');
      setPending((p) => new Set(p).add(card.id));

      const res = await castVote(card.id, direction);
      setPending((p) => {
        const next = new Set(p);
        next.delete(card.id);
        return next;
      });
      if ('error' in res) {
        hapticWarning();
        if (res.error === 'sign_in_required') setAuthOpen(true);
        else showToast(errorCopy(res.error));
        return;
      }
      const r = res.data;
      if (r.ok) hapticSuccess();
      else if (r.error === 'already_voted') showToast('You already voted on this card this week.');
      setResults((m) => new Map(m).set(card.id, r));
      setFresh((f) => new Set(f).add(card.id));
    },
    [signedIn, resume, playTap, showToast],
  );

  const onEraRolled = useCallback(() => {
    setTick((n) => n + 1);
    if (signedIn) void load();
  }, [signedIn, load]);

  const votedCount = useMemo(() => {
    let n = 0;
    for (const id of results.keys()) {
      if (cards.some((c) => c.id === id)) n += 1;
    }
    return n;
  }, [results, cards]);

  const sections: ReactNode[] = [];
  for (const tier of VOTING_TIER_ORDER) {
    const tierCards = visible.filter((c) => c.tier === tier);
    if (!tierCards.length) continue;
    const range = VOTING_TIER_RANGES[tier];
    sections.push(
      <section key={tier} className={`cv-section cv-tier--${tier.toLowerCase()}`}>
        <div className="cv-tierhead">
          <span className="cv-tierhead__badge">{TIER_LABEL[tier]}</span>
          <span className="cv-tierhead__range">
            {fmtM(range.min)}–{fmtM(range.max)}
          </span>
          <span className="cv-tierhead__count">{tierCounts[tier]}</span>
        </div>
        {tierCards.map((card) => (
          <VoteRow
            key={card.id}
            card={card}
            result={results.get(card.id)}
            pending={pending.has(card.id)}
            fresh={fresh.has(card.id)}
            reduceMotion={reduceMotion}
            onVote={vote}
          />
        ))}
      </section>,
    );
  }

  const resetFilters = () => {
    setQuery('');
    setTeam('');
  };

  return (
    <div className={`cv${reduceMotion ? ' is-reduced' : ''}`}>
      <div className="cv__plate" aria-hidden />

      <header className="cv-top">
        <button
          type="button"
          className="cv-top__back ui-tap"
          aria-label="Back"
          onClick={() => {
            playUiBack();
            onExit();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M14.8 5.2 8 12l6.8 6.8" />
          </svg>
        </button>
        <div className="cv-top__brand">
          <span className="cv-top__eyebrow">1B RUN</span>
          <strong className="cv-top__title">COMMUNITY VOTE</strong>
        </div>
        <ResetClock
          resetsAt={rotation.eraResetsAtMs}
          skew={clockSkew}
          label="NEXT"
          ariaLabel={`Next decade in`}
          onRolled={onEraRolled}
        />
      </header>

      <p className="cv-lede">
        Today’s board is the <span>{activeEra}</span>. One decade every 24 hours.
      </p>

      <div className="cv-era" aria-label={`Active decade ${activeEra}`}>
        <div className="cv-era__now">
          <em>NOW</em>
          <strong>{activeEra}</strong>
        </div>
        <ol className="cv-era__days">
          {COMMUNITY_VOTE_ERA_ORDER.map((era, i) => (
            <li
              key={era}
              className={
                era === activeEra ? 'is-live' : i < rotation.dayIndex ? 'is-done' : undefined
              }
            >
              <span>{ERA_DAY_LABELS[i]}</span>
              <b>{ERA_ABBREV[i]}</b>
            </li>
          ))}
        </ol>
        <p className="cv-era__next">
          Next <b>{rotation.nextEra}</b> · one decade per day UTC, then the week repeats
        </p>
      </div>

      <div className="cv-filters">
        <label className="cv-search">
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="10.5" cy="10.5" r="6.2" />
            <path d="m15.2 15.2 4.6 4.6" />
          </svg>
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={`Search ${activeEra} players or teams`}
            value={query}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
          />
          {query ? (
            <button type="button" className="cv-search__clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M7 7l10 10M17 7 7 17" />
              </svg>
            </button>
          ) : null}
        </label>
        <div className="cv-selects">
          <TeamFilter
            value={team}
            options={teams}
            onChange={(next) => {
              playTap();
              setTeam(next);
            }}
            onToggle={playTap}
          />
          <div className="cv-select cv-select--era is-locked" aria-label={`Decade locked to ${activeEra}`}>
            <span className="cv-select__label">{activeEra}</span>
          </div>
        </div>
        <div className="cv-summary" aria-live="polite">
          <span>
            <b>{filtered.length}</b> {filtered.length === 1 ? 'card' : 'cards'}
          </span>
          {signedIn ? (
            <span>
              <b>{votedCount}</b> voted today
            </span>
          ) : (
            <button type="button" className="cv-summary__signin" onClick={() => setAuthOpen(true)}>
              Sign in to vote
            </button>
          )}
        </div>
      </div>

      <div className="cv-list" ref={listRef}>
        {sections.length ? (
          sections
        ) : (
          <div className="cv-empty">
            <p>No cards match.</p>
            <button type="button" onClick={resetFilters}>
              Clear filters
            </button>
          </div>
        )}
        {limit < filtered.length ? <div ref={sentinelRef} className="cv-sentinel" aria-hidden /> : null}
        <p className="cv-foot">
          One vote per card each week. Votes are final. Decades rotate every 24 hours (UTC), 1960s
          through 2020s, then repeat.
        </p>
      </div>

      <div className={`cv-toast${toast ? ' is-on' : ''}`} role="status">
        {toast}
      </div>

      <AccountAuthSheet
        open={authOpen}
        initialView="signup"
        state={account}
        onStateChange={setAccount}
        onClose={() => setAuthOpen(false)}
      />
    </div>
  );
}

const VoteRow = memo(function VoteRow({
  card,
  result,
  pending,
  fresh,
  reduceMotion,
  onVote,
}: {
  card: VotingCard;
  result: VoteResult | undefined;
  pending: boolean;
  fresh: boolean;
  reduceMotion: boolean;
  onVote: (card: VotingCard, direction: VoteDirection) => void;
}) {
  const [pressed, setPressed] = useState<VoteDirection | null>(null);
  const flash = result && fresh ? result.direction : pending ? pressed : null;
  const teamStyle = useMemo(() => votingCardTeamStyle(card.teamId), [card.teamId]);

  return (
    <article
      className={`cv-row cv-tier--${card.tier.toLowerCase()}${flash ? ` is-flash-${flash}` : ''}`}
      style={teamStyle}
      aria-label={`${card.name}, ${card.teamName}, ${card.era}, ${fmtM(card.value)}`}
    >
      <div className="cv-row__line">
        <strong className="cv-row__name">{card.name}</strong>
        <span className="cv-row__value">{fmtM(card.value)}</span>
      </div>
      <div className="cv-row__line">
        <span className="cv-row__meta">
          <span>{card.teamShort}</span>
          <i>{card.era}</i>
          <i>{card.position}</i>
        </span>
        <div className="cv-row__action">
          {result ? (
            <ResultBar result={result} animate={fresh && !reduceMotion} />
          ) : (
            <div className="cv-btns">
              <button
                type="button"
                className={`cv-btn cv-btn--raise${pressed === 'raise' && pending ? ' is-pending' : ''}`}
                disabled={pending}
                onClick={() => {
                  setPressed('raise');
                  onVote(card, 'raise');
                }}
              >
                <ArrowIcon up />
                RAISE
              </button>
              <button
                type="button"
                className={`cv-btn cv-btn--lower${pressed === 'lower' && pending ? ' is-pending' : ''}`}
                disabled={pending}
                onClick={() => {
                  setPressed('lower');
                  onVote(card, 'lower');
                }}
              >
                <ArrowIcon />
                LOWER
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
});

function ResultBar({ result, animate }: { result: VoteResult; animate: boolean }) {
  const up = raisePercent(result);
  const down = result.total > 0 ? 100 - up : 0;
  const [shown, setShown] = useState(!animate);
  useEffect(() => {
    if (!animate) return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    return () => cancelAnimationFrame(id);
  }, [animate]);

  const upPct = useCountUp(up, animate);
  const downPct = useCountUp(down, animate);
  const lean =
    result.raise > result.lower ? 'Leans raise' : result.lower > result.raise ? 'Leans lower' : 'Split';

  return (
    <div className={`cv-result${animate ? ' is-fresh' : ''}`}>
      <div className="cv-result__nums">
        <span className="cv-result__up">
          <ArrowIcon up />
          {upPct}%
        </span>
        <span className="cv-result__mine" title="Your vote">
          You <ArrowIcon up={result.direction === 'raise'} />
        </span>
        <span className="cv-result__down">
          {downPct}%
          <ArrowIcon />
        </span>
      </div>
      <div className="cv-result__bar" aria-hidden>
        <span className="cv-result__fill cv-result__fill--up" style={{ flexGrow: shown ? up || 0.0001 : 50 }} />
        <span
          className="cv-result__fill cv-result__fill--down"
          style={{ flexGrow: shown ? down || 0.0001 : 50 }}
        />
      </div>
      <span className="cv-result__meta">
        {result.total.toLocaleString('en-US')} {result.total === 1 ? 'vote' : 'votes'} · {lean}
      </span>
    </div>
  );
}

function useCountUp(target: number, animate: boolean): number {
  const [value, setValue] = useState(animate ? 0 : target);
  useEffect(() => {
    if (!animate) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 650);
      setValue(Math.round(target * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, animate]);
  return value;
}

function ResetClock({
  resetsAt,
  skew,
  label = 'RESETS',
  ariaLabel = 'Resets in',
  onRolled,
}: {
  resetsAt: number;
  skew: number;
  label?: string;
  ariaLabel?: string;
  onRolled: () => void;
}) {
  const [now, setNow] = useState(() => Date.now() + skew);
  const rolled = useRef(false);
  useEffect(() => {
    rolled.current = false;
    const id = window.setInterval(() => setNow(Date.now() + skew), 1000);
    return () => window.clearInterval(id);
  }, [resetsAt, skew]);
  const left = Math.max(0, resetsAt - now);
  useEffect(() => {
    if (left === 0 && !rolled.current) {
      rolled.current = true;
      onRolled();
    }
  }, [left, onRolled]);

  const s = Math.floor(left / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = `${pad(h)}:${pad(m)}:${pad(sec)}`;

  return (
    <div className="cv-clock" aria-label={`${ariaLabel} ${text}`}>
      <span className="cv-clock__label">{label}</span>
      <span className="cv-clock__time">{text}</span>
    </div>
  );
}

function ArrowIcon({ up = false }: { up?: boolean }) {
  return (
    <svg className={`cv-arrow${up ? ' cv-arrow--up' : ''}`} viewBox="0 0 16 16" aria-hidden>
      <path d={up ? 'M8 3.2 13 9H9.6v3.8H6.4V9H3z' : 'M8 12.8 3 7h3.4V3.2h3.2V7H13z'} />
    </svg>
  );
}

function Caret() {
  return (
    <svg className="cv-select__caret" viewBox="0 0 12 8" aria-hidden>
      <path d="M1.5 1.75 6 6.25l4.5-4.5" />
    </svg>
  );
}

/** Game-styled team menu (matches leaderboard / bank filter chrome — not the iOS native select). */
function TeamFilter({
  value,
  options,
  onChange,
  onToggle,
}: {
  value: string;
  options: Array<[string, string]>;
  onChange: (next: string) => void;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const label = value ? options.find(([id]) => id === value)?.[1] ?? value : 'All teams';

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const items: Array<[string, string]> = [['', 'All teams'], ...options];

  return (
    <div
      className={`cv-select cv-select--menu${value ? ' is-set' : ''}${open ? ' is-open' : ''}`}
      ref={rootRef}
    >
      <button
        type="button"
        className="cv-select__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Team"
        onClick={() => {
          onToggle();
          setOpen((v) => !v);
        }}
      >
        <span className="cv-select__label">{label}</span>
        <Caret />
      </button>
      {open ? (
        <ul className="cv-select__menu" role="listbox" aria-label="Team">
          {items.map(([id, name]) => {
            const primary = id ? getTeamColors(id).primary : null;
            return (
              <li key={id || 'all'} role="option" aria-selected={value === id}>
                <button
                  type="button"
                  className={`cv-select__option${id ? ' has-team' : ''}${value === id ? ' is-selected' : ''}`}
                  style={
                    primary
                      ? ({
                          '--cv-team': primary,
                          '--cv-ink': contrastOnPrimary(primary),
                        } as CSSProperties)
                      : undefined
                  }
                  onClick={() => {
                    onChange(id);
                    setOpen(false);
                  }}
                >
                  {name}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
