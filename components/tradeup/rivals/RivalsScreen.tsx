'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { cash, fetchRivalsRules, lastPaidPlace, ordinal, refreshRivals, rewardFor, topPrize, useRivals, type RivalsPlayer, type RivalsReward, type RivalsRules } from '@/lib/rivals/store';
import { playMenuOpenSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { DEFAULT_PROFILE_ICON } from '@/lib/tradeup/progression/config';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { HomeProfileMark } from '../home/HomeProfileMark';
import { PodiumCrown } from '../PodiumCrown';
import { clock, useCountdown } from '../pro/useCountdown';
import { HomeField } from '../progression/stage/HomeField';
import { RivalsSheet, type RivalsTab } from './RivalsSheet';

gsap.registerPlugin(useGSAP);

const PODIUM_ORDER = [2, 1, 3] as const;
const LAST_HOUR = 3_600_000;

/** A total that counts to its next value instead of jumping. */
const Money = memo(function Money({ value, className }: { value: number; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || shown.current === value) return;
    const v = { n: shown.current };
    const up = value > shown.current;
    if (getPrefersReducedMotion() || !up) {
      shown.current = value;
      node.textContent = cash(value);
      return;
    }
    const tween = gsap.to(v, {
      n: value,
      duration: 0.9,
      ease: 'power2.out',
      onUpdate: () => {
        shown.current = v.n;
        node.textContent = cash(v.n);
      },
      onComplete: () => {
        shown.current = value;
        node.textContent = cash(value);
      },
    });
    const flash = gsap.fromTo(node, { scale: 1.16 }, { scale: 1, duration: 0.7, ease: 'power3.out', clearProps: 'transform' });
    return () => {
      tween.kill();
      flash.kill();
    };
  }, [value]);
  // Text is written by hand after mount so a refresh cannot overwrite a running count.
  const first = useRef(cash(value));
  return (
    <span ref={el} className={className} suppressHydrationWarning>
      {first.current}
    </span>
  );
});

function Countdown({ until, from }: { until: string; from: string }) {
  const left = useCountdown(until);
  const [h, m, s] = clock(left).split(':');
  const whole = Math.max(1, Date.parse(until) - Date.parse(from));
  const last = left < LAST_HOUR;
  return (
    <section className={`rv-clock${last ? ' is-last' : ''}`} aria-label={`Time left today: ${Number(h)} hours ${Number(m)} minutes`}>
      <div className="rv-clock__row" aria-hidden>
        <p>
          {last ? 'Final hour' : 'Ends in'}
          <small>Resets 2 AM Pacific</small>
        </p>
        <div className="rv-clock__time">
          <span>
            <b>{h}</b>
            <i>hr</i>
          </span>
          <span>
            <b>{m}</b>
            <i>min</i>
          </span>
          <span>
            <b>{s}</b>
            <i>sec</i>
          </span>
        </div>
      </div>
      <span className="rv-clock__track" aria-hidden>
        <span style={{ transform: `scaleX(${Math.min(1, 1 - left / whole)})` }} />
      </span>
    </section>
  );
}

function prizeLabel(r: RivalsReward | null): string {
  if (!r) return '';
  return r.bank.length > 1 ? `Up to ${cash(topPrize(r))}` : cash(topPrize(r));
}

function Podium({ players, rewards, onPrize }: { players: RivalsPlayer[]; rewards: RivalsReward[]; onPrize: () => void }) {
  return (
    <section className="rv-podium" aria-label="Top three">
      <span className="rv-podium__beam" aria-hidden />
      {PODIUM_ORDER.map((place) => {
        const p = players[place - 1];
        return (
          <div key={place} className={`rv-stand is-p${place}${p?.me ? ' is-me' : ''}`} data-place={place}>
            {p ? (
              <div className="rv-stand__player" key={p.id} data-player={p.id}>
                {place === 1 ? (
                  <span className="rv-stand__crown">
                    <PodiumCrown />
                  </span>
                ) : null}
                <span className="rv-stand__mark">
                  <HomeProfileMark label={p.name} icon={DEFAULT_PROFILE_ICON} />
                </span>
                <span className="rv-stand__name">{p.me ? 'You' : p.name}</span>
                <Money value={p.earned} className={`rv-stand__money${p.earned ? '' : ' is-zero'}`} />
              </div>
            ) : (
              <div className="rv-stand__player is-empty">
                <span className="rv-stand__mark">?</span>
              </div>
            )}
            <button type="button" className="rv-stand__block" onClick={onPrize} aria-label={`${ordinal(place)} place prize: ${prizeLabel(rewardFor(rewards, place))}. See rewards`}>
              <span className="rv-stand__top" aria-hidden />
              <span className="rv-stand__face" aria-hidden>
                <b>{place}</b>
                <small>{prizeLabel(rewardFor(rewards, place))}</small>
              </span>
            </button>
          </div>
        );
      })}
    </section>
  );
}

const Row = memo(function Row({ p, prize, move }: { p: RivalsPlayer; prize: string; move: number }) {
  return (
    <li className={`rv-row${p.me ? ' is-me' : ''}${p.earned ? '' : ' is-zero'}`} data-player={p.id}>
      <span className="rv-row__rank">
        {p.rank}
        {move ? <i className={move > 0 ? 'is-up' : 'is-down'} aria-label={move > 0 ? `up ${move}` : `down ${-move}`} /> : null}
      </span>
      <span className="rv-row__mark">
        <HomeProfileMark label={p.name} icon={DEFAULT_PROFILE_ICON} />
      </span>
      <span className="rv-row__name">
        {p.name}
        {p.me ? <em>You</em> : null}
      </span>
      {prize ? <span className="rv-row__prize">{prize}</span> : null}
      <Money value={p.earned} className="rv-row__money" />
    </li>
  );
});

/** What the player needs next, in one line. */
function chase(me: RivalsPlayer, players: RivalsPlayer[], paid: number): string {
  if (me.earned === 0) return 'Earn Bank Money to get on the board';
  if (me.rank === 1) {
    const lead = me.earned - (players[1]?.earned ?? 0);
    return lead > 0 ? `Leading by ${cash(lead)}` : 'Leading on time';
  }
  const place = me.rank > paid ? paid : me.rank - 1;
  const gap = (players[place - 1]?.earned ?? 0) - me.earned;
  if (gap <= 0) return `Tied with ${ordinal(place)}`;
  return me.rank > paid ? `${cash(gap)} from a prize` : `${cash(gap)} behind ${ordinal(place)}`;
}

export function RivalsScreen({ active }: { active: boolean }) {
  const { state: account, setState: setAccount } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.user.id : null;
  const guest = account.status === 'guest' || account.status === 'anonymous' || account.status === 'needs_username';
  const { state, error } = useRivals(accountId, active);
  const [rules, setRules] = useState<RivalsRules | null>(null);
  const [rulesFailed, setRulesFailed] = useState<'unavailable' | 'network' | null>(null);
  const [tab, setTab] = useState<RivalsTab | null>(null);
  const [signup, setSignup] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const podium = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const before = useRef<{ day: string; at: Map<number, number>; rank: Map<number, number> } | null>(null);
  const [moves, setMoves] = useState<Map<number, number>>(() => new Map());

  const loadRules = useCallback(() => {
    setRulesFailed(null);
    void fetchRivalsRules().then((res) => {
      if (res.ok) setRules(res.data);
      else setRulesFailed(res.error);
    });
  }, []);
  useEffect(() => {
    if (guest && active) loadRules();
  }, [guest, active, loadRules]);

  const view: RivalsRules | null = guest ? rules : state;
  const failed = guest ? rulesFailed : error;
  const players = useMemo(() => (guest ? [] : (state?.players ?? [])), [guest, state]);
  const me = players.find((p) => p.me) ?? null;
  const paid = view ? lastPaidPlace(view.rewards) : 10;
  const ready = Boolean(view);

  // First arrival: the stand rises, then the field files in.
  const { contextSafe } = useGSAP(
    () => {
      if (!ready || getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      const t = gsap.timeline({ defaults: { ease: 'power3.out' } });
      t.from(q('.rv-head > *, .rv-clock'), { y: -14, opacity: 0, duration: 0.4, stagger: 0.05 }, 0)
        .from(q('.rv-podium__beam'), { opacity: 0, duration: 0.8, ease: 'power1.inOut' }, 0.3);
      ([3, 2, 1] as const).forEach((place, i) => {
        const at = 0.12 + i * 0.13;
        t.fromTo(q(`.rv-stand.is-p${place} .rv-stand__block`), { yPercent: 100 }, { yPercent: 0, duration: 0.55, ease: 'power4.out' }, at)
          .from(q(`.rv-stand.is-p${place} .rv-stand__player`), { y: -46, opacity: 0, duration: 0.5, ease: 'back.out(1.5)' }, at + 0.22);
      });
      t.from(q('.rv-stand__crown'), { y: -26, rotation: -18, opacity: 0, duration: 0.5, ease: 'bounce.out' }, 0.88)
        .from(q('.rv-row:nth-child(-n+9), .rv-guest'), { y: 22, opacity: 0, duration: 0.4, stagger: 0.035, clearProps: 'transform,opacity' }, 0.5)
        .fromTo(q('.rv-me'), { yPercent: 130, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.5, ease: 'back.out(1.2)' }, 0.7);
    },
    { scope: root, dependencies: [ready] },
  );

  // Rank changes: every row slides from where it was to where it is.
  useLayoutEffect(() => {
    const host = list.current;
    if (!host || !state) return;
    const rows = Array.from(host.querySelectorAll<HTMLElement>('.rv-row'));
    const at = new Map(rows.map((r) => [Number(r.dataset.player), r.offsetTop]));
    const rank = new Map(state.players.map((p) => [p.id, p.rank]));
    const was = before.current;
    before.current = { day: state.day, at, rank };
    if (!was || was.day !== state.day) {
      setMoves(new Map());
      return;
    }
    const changed = new Map<number, number>();
    rank.forEach((r, id) => {
      const d = (was.rank.get(id) ?? r) - r;
      if (d) changed.set(id, d);
    });
    if (changed.size === 0) return;
    setMoves(changed);
    if (!active || getPrefersReducedMotion()) return;
    contextSafe(() => {
      rows.forEach((el) => {
        const id = Number(el.dataset.player);
        const from = was.at.get(id);
        const dy = from == null ? -40 : from - (at.get(id) ?? from);
        if (!dy) return;
        const climbing = (changed.get(id) ?? 0) > 0;
        gsap.fromTo(el, { y: dy, zIndex: climbing ? 2 : 1, opacity: from == null ? 0 : 1 }, { y: 0, opacity: 1, duration: 0.75, ease: 'power3.inOut', clearProps: 'transform,zIndex,opacity' });
      });
      PODIUM_ORDER.forEach((place) => {
        const el = root.current?.querySelector<HTMLElement>(`.rv-stand.is-p${place} .rv-stand__player`);
        if (el && was.rank.get(Number(el.dataset.player)) !== place) {
          gsap.fromTo(el, { y: 40, opacity: 0, scale: 0.8 }, { y: 0, opacity: 1, scale: 1, duration: 0.6, delay: 0.15, ease: 'back.out(1.6)', clearProps: 'transform,opacity' });
        }
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const open = (next: RivalsTab) => {
    hapticLight();
    playMenuOpenSound();
    setTab(next);
  };

  const findMe = () => {
    hapticLight();
    playWallTapSound();
    root.current?.querySelector('.rv-row.is-me, .rv-stand.is-me')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const myPrize = me && me.earned > 0 && view ? rewardFor(view.rewards, me.rank) : null;

  return (
    <div ref={root} className="tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub wb-screen rv">
      <HomeField anchor={podium} />

      <div className="rv-fixed">
        <header className="rv-head">
          <div>
            <h1>Rivals</h1>
            <p>Most Bank Money wins</p>
          </div>
          <button type="button" className="rv-head__rewards" onClick={() => open('rewards')} disabled={!view}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/home-v2/trophy-gold.png" alt="" draggable={false} />
            Rewards
          </button>
        </header>
        {view ? <Countdown until={view.ends_at} from={view.starts_at} /> : null}
      </div>

      <main className={`rv-scroll${me ? ' has-me' : ''}`}>
        {view ? (
          <>
            <div ref={podium}>
              <Podium players={players.slice(0, 3)} rewards={view.rewards} onPrize={() => open('rewards')} />
            </div>

            {guest ? (
              <section className="rv-guest">
                <h2>Get in today’s race</h2>
                <p>Create a free account and you’re entered automatically every day. The top {paid} win Bank Money.</p>
                <button type="button" className="rv-btn" onClick={() => setSignup(true)}>
                  Join for free
                </button>
              </section>
            ) : (
              <ol className="rv-list" ref={list} start={4} aria-label="Standings">
                {players.slice(3).map((p) => {
                  const r = rewardFor(view.rewards, p.rank);
                  return (
                    <Row key={p.id} p={p} prize={r ? prizeLabel(r) : ''} move={moves.get(p.id) ?? 0} />
                  );
                })}
                <li className="rv-line" style={{ order: paid }} aria-hidden>
                  <span>Top {paid} win prizes</span>
                </li>
              </ol>
            )}

            <button type="button" className="rv-how" onClick={() => open('rules')}>
              How Rivals works
            </button>
          </>
        ) : failed ? (
          <section className="rv-guest">
            <h2>{failed === 'unavailable' ? 'Rivals opens soon' : 'Couldn’t load the standings'}</h2>
            <p>{failed === 'unavailable' ? 'The daily race isn’t running yet. Check back soon.' : 'Check your connection. Your earnings are still being counted.'}</p>
            {failed === 'network' ? (
              <button type="button" className="rv-btn" onClick={() => (accountId ? void refreshRivals(accountId) : loadRules())}>
                Try again
              </button>
            ) : null}
          </section>
        ) : (
          <div className="rv-loading" role="status" aria-label="Loading standings">
            <span />
            <span />
            <span />
          </div>
        )}
      </main>

      {me && view ? (
        <button type="button" className={`rv-me${myPrize ? ' is-paid' : ''}`} onClick={findMe} aria-label={`You are ${ordinal(me.rank)} with ${cash(me.earned)}. ${chase(me, players, paid)}`}>
          <span className="rv-me__rank">
            <small>Your rank</small>
            <b key={me.rank}>{me.rank}</b>
          </span>
          <span className="rv-me__copy">
            <b>{chase(me, players, paid)}</b>
            <small>{myPrize ? `Prize right now: ${prizeLabel(myPrize).replace('Up', 'up')}` : `Top ${paid} win prizes`}</small>
          </span>
          <span className="rv-me__money">
            <small>Today</small>
            <Money value={me.earned} />
          </span>
        </button>
      ) : null}

      {tab && view ? (
        <RivalsSheet tab={tab} onTab={setTab} rules={view} me={me} results={guest ? [] : (state?.results ?? [])} onClose={() => setTab(null)} />
      ) : null}

      <AccountAuthSheet open={signup} initialView="signup" state={account} onStateChange={setAccount} onClose={() => setSignup(false)} />
    </div>
  );
}
