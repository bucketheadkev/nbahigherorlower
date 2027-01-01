'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import {
  cash,
  claimRivals,
  fetchRivalsRules,
  lastPaidPlace,
  ordinal,
  refreshRivals,
  rewardFor,
  tierFor,
  useRivals,
  type RivalsClaimed,
  type RivalsPlayer,
  type RivalsRules,
  type RivalsWaiting,
} from '@/lib/rivals/store';
import { playMenuOpenSound, playRivalsOpenSound, playWallTapSound, playXpSettle, warmProgressionSounds } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { holdInterruptions, INTERRUPTIONS_CHANGED_EVENT, interruptionsHeld } from '@/lib/tradeup/interruptions';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { useProfileIcons } from '@/hooks/useProfileIcons';
import { useProgression } from '@/hooks/useProgression';
import type { ProfileIconId } from '@/lib/tradeup/progression/config';
import { AccountAuthSheet } from '../AccountAuthSheet';
import { HomeProfileMark } from '../home/HomeProfileMark';
import { clock, useCountdown } from '../pro/useCountdown';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { RivalsTopPrizes } from './RivalsTopPrizes';
import { RivalsClaim } from './RivalsClaim';
import { RivalsSheet, type RivalsTab } from './RivalsSheet';
import { RivalsTestTools } from './RivalsTestTools';

gsap.registerPlugin(useGSAP);

const LAST_HOUR = 3_600_000;
const MOVES_SHOW_MS = 9000;
/** A beat for the screen to arrive before the reward takes over. */
const CLAIM_DELAY_MS = 420;

/** A total that counts to its next value instead of jumping. */
const Money = memo(function Money({ value, className, pop = false }: { value: number; className?: string; pop?: boolean }) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || shown.current === value) return;
    const v = { n: shown.current };
    if (getPrefersReducedMotion() || value < shown.current) {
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
    const bump = !pop ? null : gsap.fromTo(node, { scale: 1.07 }, { scale: 1, duration: 0.7, ease: 'power3.out', clearProps: 'transform' });
    return () => {
      tween.kill();
      bump?.kill();
    };
  }, [value, pop]);
  // Text is written by hand after mount so a refresh cannot overwrite a running count.
  const first = useRef(cash(value));
  return (
    <span ref={el} className={className} suppressHydrationWarning>
      {first.current}
    </span>
  );
});

/** Minutes and seconds always; the clock is the one thing here that never stops moving. */
function Countdown({ until }: { until: string }) {
  const left = useCountdown(until);
  const text = clock(left);
  const [h, m] = text.split(':');
  return (
    <div className={`rv-time${left < LAST_HOUR ? ' is-last' : ''}`} role="timer" aria-label={`${Number(h)} hours ${Number(m)} minutes left`}>
      <small>{left < LAST_HOUR ? 'Final hour' : 'Ends in'}</small>
      <b aria-hidden>
        {text.split('').map((c, i) => (
          <i key={i} className={c === ':' ? 'is-colon' : undefined}>
            {c}
          </i>
        ))}
      </b>
    </div>
  );
}

function Shift({ by }: { by: number }) {
  if (!by) return null;
  return (
    <i className={`rv-shift ${by > 0 ? 'is-up' : 'is-down'}`} aria-label={by > 0 ? `up ${by}` : `down ${-by}`}>
      {Math.abs(by)}
    </i>
  );
}

function RowBody({ p, note, prize, move, icon }: { p: RivalsPlayer; note: string; prize: boolean; move: number; icon: ProfileIconId | null }) {
  return (
    <>
      <span className="rv-row__rank">
        <b>{p.rank}</b>
      </span>
      <span className="rv-row__mark">
        <HomeProfileMark label="" icon={icon} />
      </span>
      <span className="rv-row__name">
        <b>{p.name}</b>
        <Shift by={move} />
        {note ? <small>{note}</small> : null}
      </span>
      {prize ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="rv-row__case" src={`/images/rivals/case-${tierFor(p.rank)}-sm.webp`} alt="Wins a reward" draggable={false} />
      ) : (
        <span />
      )}
      <Money value={p.earned} className="rv-row__money" />
    </>
  );
}

const Row = memo(function Row({ p, note, prize, move, last, icon }: { p: RivalsPlayer; note: string; prize: boolean; move: number; last: boolean; icon: ProfileIconId | null }) {
  return (
    <li className={`rv-row${p.rank <= 3 ? ` is-${tierFor(p.rank)}` : ''}${p.me ? ' is-me' : ''}${p.earned ? '' : ' is-zero'}${last ? ' is-cut' : ''}`} data-player={p.id}>
      <RowBody p={p} note={note} prize={prize} move={move} icon={icon} />
    </li>
  );
});

/** What the player needs next, in a few words. */
function chase(me: RivalsPlayer, players: RivalsPlayer[], paid: number): string {
  if (me.earned === 0) return 'Play to climb';
  if (me.rank === 1) {
    const lead = me.earned - (players[1]?.earned ?? 0);
    return lead > 0 ? `Leading by ${cash(lead)}` : 'Leading on time';
  }
  const place = me.rank > paid ? paid : me.rank - 1;
  const gap = (players[place - 1]?.earned ?? 0) - me.earned;
  return gap > 0 ? `${cash(gap)} behind ${ordinal(place)}` : `Tied with ${ordinal(place)}`;
}

/** A made-up claim for the testing controls. Nothing is sent and no balance changes. */
function sampleClaim(rank: number, bonus: boolean, rules: RivalsRules): RivalsClaimed {
  const r = rewardFor(rules.rewards, rank)!;
  const range = r.bank[Math.random() < 0.7 ? 0 : r.bank.length - 1]!;
  const bank = Math.round((range.min + Math.random() * (range.max - range.min)) / range.step) * range.step;
  const coins = bonus ? (r.coins?.amount ?? 0) : 0;
  return { day: '2001-01-01', rank, bank, xp: r.xp, coins, bank_balance: 48_250_000 + bank, coin_balance: 640 + coins, xp_total: 5200 + r.xp };
}

type Opened = { key: string; race: RivalsWaiting; claim: () => Promise<RivalsClaimed | null>; preview: boolean };

export function RivalsScreen({ active }: { active: boolean }) {
  const { state: account, setState: setAccount } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.user.id : null;
  const guest = account.status === 'guest' || account.status === 'anonymous' || account.status === 'needs_username';
  const { state, error } = useRivals(accountId, active);
  const progression = useProgression();
  const [rules, setRules] = useState<RivalsRules | null>(null);
  const [rulesFailed, setRulesFailed] = useState<'unavailable' | 'network' | null>(null);
  const [tab, setTab] = useState<RivalsTab | null>(null);
  const [signup, setSignup] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const fx = useRef<FxHandle>(null);
  const before = useRef<{ day: string; at: Map<number, number>; rank: Map<number, number> } | null>(null);
  const [moves, setMoves] = useState<Map<number, number>>(() => new Map());
  /** Where the player's own row is while it is out of view. */
  const [pinned, setPinned] = useState<'above' | 'below' | null>(null);
  /** Testing only: earnings added on this screen to show ranks changing. */
  const [boost, setBoost] = useState<Map<number, number> | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [later, setLater] = useState(false);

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
  const day = guest ? '' : (state?.day ?? '');
  const rivalNames = useMemo(() => (state?.players ?? []).map((p) => p.name), [state]);
  const iconOf = useProfileIcons(rivalNames);
  const players = useMemo(() => {
    const real = guest ? [] : (state?.players ?? []);
    if (!boost) return real;
    return real
      .map((p) => ({ ...p, earned: p.earned + (boost.get(p.id) ?? 0) }))
      .sort((a, b) => b.earned - a.earned || a.rank - b.rank)
      .map((p, i) => ({ ...p, rank: i + 1 }));
  }, [guest, state, boost]);
  const me = players.find((p) => p.me) ?? null;
  const paid = view ? lastPaidPlace(view.rewards) : 10;
  const ready = Boolean(view);
  const waiting = useMemo(() => (guest ? [] : (state?.waiting ?? [])), [guest, state]);
  const testing = !guest && accountId != null && state?.test_tools === true && process.env.NEXT_PUBLIC_VERCEL_ENV !== 'production';

  /* ---------- Rewards ---------- */

  useEffect(() => {
    if (!active) {
      setLater(false);
      return;
    }
    warmProgressionSounds();
  }, [active]);

  const next = waiting[0] ?? null;
  const openReal = useCallback((race: RivalsWaiting) => {
    setTab(null);
    setOpened({ key: race.day, race, claim: () => claimRivals(race.day), preview: false });
  }, []);
  useEffect(() => {
    if (!active || !next || later || opened || signup) return;
    let id = 0;
    const schedule = () => {
      window.clearTimeout(id);
      id = window.setTimeout(() => {
        if (!interruptionsHeld()) openReal(next);
      }, CLAIM_DELAY_MS);
    };
    schedule();
    window.addEventListener(INTERRUPTIONS_CHANGED_EVENT, schedule);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener(INTERRUPTIONS_CHANGED_EVENT, schedule);
    };
  }, [active, next, later, opened, signup, openReal]);

  // Level-ups and summaries wait until every case is open.
  const claiming = opened != null;
  useEffect(() => (claiming ? holdInterruptions() : undefined), [claiming]);

  const preview = (rank: number, bonus: boolean) => {
    if (!view) return;
    const sample = sampleClaim(rank, bonus, view);
    setOpened({
      key: `preview-${Date.now()}`,
      race: { day: sample.day, rank, group_size: view.group_size, earned: Math.max(1, 34 - 3 * rank) * 1_000_000 },
      claim: async () => sample,
      preview: true,
    });
  };

  /* ---------- Motion ---------- */

  const { contextSafe } = useGSAP(
    () => {
      if (!ready || !active || getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      // The two sides' lights drift against each other.
      gsap.fromTo(q('.rv-light--blue'), { rotation: -5 }, { rotation: 6, duration: 7, ease: 'sine.inOut', yoyo: true, repeat: -1 });
      gsap.fromTo(q('.rv-light--orange'), { rotation: 5 }, { rotation: -6, duration: 8.5, ease: 'sine.inOut', yoyo: true, repeat: -1 });
      const t = gsap.timeline({ defaults: { ease: 'power3.out' } });
      t.fromTo(q('.rv-emblem'), { scale: 1.7, rotation: -8, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.42, ease: 'power3.in' }, 0)
        .add(() => {
          const at = fx.current?.point(root.current?.querySelector('.rv-emblem'), 0.5, 0.5);
          if (at) fx.current?.burst({ at, count: 30, colors: ['#6fb0ff', '#ffffff', '#ff9a58'], speed: [160, 520], gravity: 420, life: [0.35, 0.7] });
          playRivalsOpenSound();
          hapticMedium();
        }, 0.42)
        .fromTo(q('.rv-emblem'), { scale: 0.93 }, { scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.45)', immediateRender: false }, 0.42)
        .fromTo(q('.rv-title'), { y: 18, scale: 0.9, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.42, ease: 'back.out(1.7)' }, 0.36)
        .fromTo(q('.rv-corner'), { opacity: 0, y: -10 }, { opacity: 1, y: 0, duration: 0.3 }, 0.45)
        .fromTo(q('.rv-panel'), { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, 0.44)
        .fromTo(q('.rv-bar'), { opacity: 0 }, { opacity: 1, duration: 0.35 }, 0.56)
        .fromTo(q('.rv-row:nth-child(-n+11), .rv-guest'), { y: 26, opacity: 0 }, { y: 0, opacity: 1, duration: 0.42, stagger: 0.034, clearProps: 'transform,opacity' }, 0.5);
    },
    { scope: root, dependencies: [ready, active], revertOnUpdate: true },
  );

  // Overtakes: every row in sight slides from where it was to where it is.
  useLayoutEffect(() => {
    const host = list.current;
    if (!host || players.length === 0) return;
    const rows = Array.from(host.querySelectorAll<HTMLElement>('.rv-row'));
    const at = new Map(rows.map((r) => [Number(r.dataset.player), r.offsetTop]));
    const rank = new Map(players.map((p) => [p.id, p.rank]));
    const was = before.current;
    before.current = { day, at, rank };
    if (!was || was.day !== day) {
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
    if (!active) return;
    const mine = players.find((p) => p.me);
    const climbed = mine ? (changed.get(mine.id) ?? 0) : 0;
    if (climbed > 0) {
      playXpSettle();
      hapticMedium();
    } else if (climbed < 0) hapticLight();
    if (getPrefersReducedMotion()) return;
    const port = scroll.current?.getBoundingClientRect();
    // Everything is measured before the first row moves; measuring in between would lay out 40 times.
    const listTop = host.getBoundingClientRect().top;
    if (!port) return;
    const moving = rows.flatMap((el) => {
      const id = Number(el.dataset.player);
      const now = at.get(id) ?? 0;
      const dy = (was.at.get(id) ?? now) - now;
      const top = listTop + now;
      const seen = Math.min(top, top + dy) < port.bottom && Math.max(top, top + dy) > port.top - 60;
      return dy && seen ? [{ el, dy, up: (changed.get(id) ?? 0) > 0 }] : [];
    });
    // GSAP reads an element's styles the first time it moves it; reading them all now keeps that to one pass.
    moving.forEach(({ el }) => gsap.getProperty(el, 'y'));
    contextSafe(() => {
      moving.forEach(({ el, dy, up }) => {
        el.style.zIndex = up ? '3' : '1';
        gsap.killTweensOf(el);
        gsap.fromTo(
          el,
          { y: dy },
          {
            y: 0,
            duration: 0.85,
            ease: 'power3.inOut',
            onComplete: () => {
              gsap.set(el, { clearProps: 'transform' });
              el.style.zIndex = '';
            },
          },
        );
        // The climber lifts off the board as it passes.
        if (up) gsap.fromTo(el, { scale: 1 }, { scale: 1.025, duration: 0.42, ease: 'sine.inOut', yoyo: true, repeat: 1 });
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [players]);

  // The arrows are news, not decoration.
  useEffect(() => {
    if (moves.size === 0) return;
    const id = window.setTimeout(() => setMoves(new Map()), MOVES_SHOW_MS);
    return () => window.clearTimeout(id);
  }, [moves]);

  /* ---------- The player's row stays in view ---------- */

  const myRank = me?.rank ?? 0;
  useEffect(() => {
    const host = scroll.current;
    if (!host || !active || !myRank) {
      setPinned(null);
      return;
    }
    let frame = 0;
    const check = () => {
      frame = 0;
      const row = host.querySelector<HTMLElement>('.rv-row.is-me');
      const panel = host.querySelector<HTMLElement>('.rv-panel');
      if (!row || !panel) return;
      const lid = panel.getBoundingClientRect();
      root.current?.classList.toggle('is-stuck', host.scrollTop > 4 && lid.top - host.getBoundingClientRect().top <= parseFloat(getComputedStyle(panel).top) + 1);
      const mine = row.offsetTop + (list.current?.offsetTop ?? 0) - host.scrollTop;
      const top = lid.bottom - host.getBoundingClientRect().top;
      const bottom = host.clientHeight - parseFloat(getComputedStyle(host).paddingBottom) + 26;
      setPinned(mine < top - 14 ? 'above' : mine + row.offsetHeight > bottom ? 'below' : null);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    host.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(frame);
      host.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [active, myRank, ready]);

  const open = (to: RivalsTab) => {
    hapticLight();
    playMenuOpenSound();
    setTab(to);
  };

  const findMe = () => {
    hapticLight();
    playWallTapSound();
    root.current?.querySelector('.rv-row.is-me')?.scrollIntoView({ block: 'center', behavior: getPrefersReducedMotion() ? 'auto' : 'smooth' });
  };

  const shuffle = () => {
    setBoost((was) => {
      const to = new Map(was ?? []);
      for (const p of players) if (p.me || Math.random() < 0.3) to.set(p.id, (to.get(p.id) ?? 0) + Math.ceil(Math.random() * (p.me ? 9 : 6)) * 1_000_000);
      return to;
    });
  };

  const note = me ? chase(me, players, paid) : '';
  const myMove = me ? (moves.get(me.id) ?? 0) : 0;

  return (
    <div ref={root} className="tradeup-shell tradeup-shell--home tradeup-shell--hub oneb-hub rv">
      <div className="rv-bg" aria-hidden>
        <span className="rv-light rv-light--blue" />
        <span className="rv-light rv-light--orange" />
      </div>

      <main className={`rv-scroll${me ? ' has-me' : ''}`} ref={scroll}>
        <header className="rv-hero">
          <button type="button" className="rv-corner rv-corner--rules" onClick={() => open('rules')} disabled={!view} aria-label="How Rivals works">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M9.2 9.1a2.9 2.9 0 1 1 4.3 2.5c-1 .6-1.500 1.100-1.500 2.200M12 17.300v.1" />
            </svg>
          </button>
          <div className="rv-emblem" aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/rivals/emblem.webp" alt="" draggable={false} />
            <span className="rv-emblem__glint">
              <i />
            </span>
          </div>
          <h1 className="rv-title">Rivals</h1>
          <button type="button" className="rv-corner rv-corner--rewards" onClick={() => open('rewards')} disabled={!view}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/rivals/case-gold-sm.webp" alt="" draggable={false} />
            Rewards
          </button>
        </header>

        {view ? (
          <>
            <section className={`rv-panel${me ? '' : ' is-guest'}`} aria-label="Your race today">
              {me ? (
                <div className="rv-stat">
                  <small>Your rank</small>
                  <b>
                    <span key={me.rank}>{me.rank}</span>
                    <Shift by={myMove} />
                  </b>
                </div>
              ) : null}
              <Countdown until={view.ends_at} />
              {me ? (
                <div className="rv-stat is-money" style={{ ['--chars' as string]: Math.max(6, cash(me.earned).length) }}>
                  <small>Today</small>
                  <Money value={me.earned} pop />
                </div>
              ) : null}
            </section>

            {next && !opened ? (
              <button type="button" className="rv-btn rv-waiting" onClick={() => openReal(next)}>
                Claim your reward
              </button>
            ) : null}

            <button type="button" className="rv-bar" onClick={() => open('rewards')}>
              <span className="rv-bar__say">
                <b>Top 3</b>
                <span>Chance to win</span>
                <small>Top {paid} get rewards</small>
              </span>
              <RivalsTopPrizes rewards={view.rewards} />
            </button>

            {guest ? (
              <section className="rv-guest">
                <h2>Get in today’s race</h2>
                <p>Create a free account and you’re entered automatically every day.</p>
                <button type="button" className="rv-btn" onClick={() => setSignup(true)}>
                  Join for free
                </button>
              </section>
            ) : (
              <ol className="rv-list" ref={list} aria-label="Standings">
                {players.map((p) => (
                  <Row key={p.id} p={p} note={p.me ? note : ''} prize={p.rank <= paid} move={moves.get(p.id) ?? 0} last={p.rank === paid} icon={p.me ? progression.icon : iconOf(p.name)} />
                ))}
              </ol>
            )}
            {testing ? <RivalsTestTools accountId={accountId} onPreview={preview} onShuffle={shuffle} /> : null}
          </>
        ) : failed ? (
          <section className="rv-guest is-alone">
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
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        )}
      </main>

      {me && view ? (
        <button
          type="button"
          className={`rv-row is-me rv-pin${pinned ? ` is-${pinned}` : ''}`}
          onClick={findMe}
          tabIndex={pinned ? undefined : -1}
          aria-hidden={!pinned}
          aria-label={`You are ${ordinal(me.rank)} with ${cash(me.earned)}. Show my place`}
        >
          <RowBody p={me} note={note} prize={me.rank <= paid} move={myMove} icon={progression.icon} />
        </button>
      ) : null}
      <FxCanvas ref={fx} className="rv-fx" />

      {tab && view ? <RivalsSheet tab={tab} onTab={setTab} rules={view} me={me} results={guest ? [] : (state?.results ?? [])} onClose={() => setTab(null)} /> : null}

      {opened
        ? createPortal(
            <RivalsClaim
              key={opened.key}
              race={opened.race}
              more={waiting.filter((w) => w.day !== opened.race.day).length}
              claim={opened.claim}
              preview={opened.preview}
              onNext={() => setOpened(null)}
              onLater={() => {
                if (!opened.preview) setLater(true);
                setOpened(null);
              }}
            />,
            document.body,
          )
        : null}

      <AccountAuthSheet open={signup} initialView="signup" state={account} onStateChange={setAccount} onClose={() => setSignup(false)} />
    </div>
  );
}
