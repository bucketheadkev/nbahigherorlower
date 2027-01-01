'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { afterWinning, bracket, mySeries, playoffSeeds, wins, type Tie } from '@/lib/franchise/bracket';
import { ROUNDS, short, teamName } from '@/lib/franchise/format';
import type { PlayInGame, Run, Series, Sim } from '@/lib/franchise/store';
import { ordinal } from '@/lib/rivals/store';
import { playH2HClashSound, playUiTapSound } from '@/lib/tradeup/gameAudio';
import { playFranchiseGameSound, playFranchiseSeriesLossSound, playFranchiseSeriesWinSound } from './franchiseAudio';
import { hapticHeavy, hapticLight, hapticMedium, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { CloseButton, Go, TeamTile } from './parts';

gsap.registerPlugin(useGSAP);

/* ---------- One game, counted up ---------- */

/** Both scores climb together and trade the lead on the way, then settle on the real final. */
function Scoreboard({ a, b, seconds, onEnd }: { a: number; b: number; seconds: number; onEnd: () => void }) {
  const left = useRef<HTMLElement>(null);
  const right = useRef<HTMLElement>(null);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    const write = (x: number, y: number) => {
      if (left.current) left.current.textContent = String(x);
      if (right.current) right.current.textContent = String(y);
    };
    if (seconds <= 0) {
      write(a, b);
      end.current();
      return;
    }
    const v = { p: 0 };
    let quarter = 0;
    const tween = gsap.to(v, {
      p: 1,
      duration: seconds,
      ease: 'power1.out',
      onUpdate: () => {
        const sway = Math.sin(v.p * 11) * 5 * (1 - v.p);
        write(Math.max(0, Math.round(a * v.p + sway)), Math.max(0, Math.round(b * v.p - sway)));
        const q = Math.floor(v.p * 4);
        if (q > quarter && q < 4) {
          quarter = q;
          hapticLight();
        }
      },
      onComplete: () => {
        write(a, b);
        end.current();
      },
    });
    return () => {
      tween.kill();
    };
  }, [a, b, seconds]);
  return (
    <p className="fy-score" aria-live="polite">
      <b ref={left}>0</b>
      <i>–</i>
      <b ref={right}>0</b>
    </p>
  );
}

const overtime = (ot: number) => (ot ? (ot > 1 ? `Final, ${ot} OT` : 'Final, overtime') : 'Final');

/* ---------- Play-in ---------- */

const PLAYIN = ['7 vs 8', '9 vs 10', 'For the last spot'] as const;

export function PlayIn({ sim, onDone, onClose }: { sim: Sim; onDone: () => void; onClose: () => void }) {
  const conf = sim.teams[sim.me]!.conf;
  const games = sim.playin![conf];
  const mine = (g: PlayInGame) => g.h === sim.me || g.a === sim.me;
  const survived = games[0].w === sim.me || games[2].w === sim.me;
  // Plays in order until the player's place is settled; the rest are simply posted.
  const stop = games.reduce((last, g, i) => (mine(g) ? i : last), 0);
  const [skipped, setSkipped] = useState(getPrefersReducedMotion());
  const [at, setAt] = useState(skipped ? stop : 0);
  const [settled, setSettled] = useState(false);
  const over = at >= stop && settled;
  const finished = useRef(onDone);
  finished.current = onDone;
  useEffect(() => {
    if (!over) return;
    const id = window.setTimeout(() => finished.current(), 1800);
    return () => window.clearTimeout(id);
  }, [over]);
  const game = games[at]!;
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const ended = () => {
    setSettled(true);
    if (mine(game)) {
      hapticHeavy();
      playFranchiseGameSound(game.w === sim.me);
    }
    if (at < stop) {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(
        () => {
          setSettled(false);
          setAt(at + 1);
        },
        mine(game) ? 1500 : 900,
      );
    } else {
      window.setTimeout(() => (survived ? playFranchiseSeriesWinSound() : playFranchiseSeriesLossSound()), 520);
      if (survived) hapticSuccess();
    }
  };
  const shown = (i: number) => over || i < at || (i === at && settled);

  return (
    <div className="fy">
      <header className="fy-head">
        <CloseButton onClick={onClose} />
        <h2>Play-in</h2>
        <p>{conf}ern Conference</p>
      </header>
      <div className="fy-stage">
        <p className="fy-kick">{PLAYIN[at]}</p>
        <div className={`fy-duel${settled ? ' is-final' : ''}`}>
          <Side id={game.a} sim={sim} lost={settled && game.w !== game.a} note="Away" />
          <Scoreboard key={at} a={game.as} b={game.hs} seconds={skipped ? 0 : mine(game) ? 2.8 : 1.3} onEnd={ended} />
          <Side id={game.h} sim={sim} lost={settled && game.w !== game.h} note="Home" />
        </div>
        <p className="fy-sub">{settled ? overtime(game.ot) : mine(game) ? (at === 0 ? 'Winner takes the 7 seed' : at === 1 ? 'Lose and you’re out' : 'Winner takes the 8 seed') : ' '}</p>
      </div>
      <ol className="fy-games is-playin">
        {games.map((g, i) => (
          <li key={i} className={`${mine(g) && shown(i) ? (g.w === sim.me ? 'is-w' : 'is-l') : ''}${i === at && !over ? ' is-now' : ''}`}>
            <span>{PLAYIN[i]}</span>
            {shown(i) ? (
              <b>
                {teamName(g.w).nick} win {Math.max(g.hs, g.as)}–{Math.min(g.hs, g.as)}
              </b>
            ) : (
              <b className="is-wait">{i === 2 ? 'Loser of 7 vs 8 hosts' : `${teamName(g.a).nick} at ${teamName(g.h).nick}`}</b>
            )}
          </li>
        ))}
      </ol>
      <footer className="fg-foot">
        {over ? (
          <p className={`fy-verdict ${survived ? 'is-w' : 'is-l'}`}>{survived ? `You’re in as the ${games[0].w === sim.me ? 7 : 8} seed` : 'Your season is over'}</p>
        ) : (
          <button
            type="button"
            className="fg-alt"
            onClick={() => {
              playUiTapSound();
              window.clearTimeout(timer.current);
              setSkipped(true);
              setSettled(at === stop);
              setAt(stop);
            }}
          >
            Skip
          </button>
        )}
      </footer>
    </div>
  );
}

function Side({ id, sim, lost = false, note, children }: { id: string; sim: Sim; lost?: boolean; note?: string; children?: React.ReactNode }) {
  return (
    <div className={`fy-side${lost ? ' is-lost' : ''}${id === sim.me ? ' is-me' : ''}`}>
      <TeamTile team={id} />
      <b>{teamName(id).nick}</b>
      {note ? <small>{note}</small> : null}
      {children}
    </div>
  );
}

/* ---------- Bracket ---------- */

function TieBox({ tie, sim, seeds }: { tie: Tie; sim: Sim; seeds: Record<string, number> }) {
  const mine = tie.hi === sim.me || tie.lo === sim.me;
  return (
    <li className={`fk-tie${mine ? ' is-me' : ''}${tie.s ? ' is-done' : ''}`}>
      {[tie.hi, tie.lo].map((id, i) =>
        id ? (
          <p key={id} className={`${tie.s ? (tie.s.w === id ? 'is-w' : 'is-l') : ''}${id === sim.me ? ' is-mine' : ''}`}>
            <i>{seeds[id]}</i>
            <TeamTile team={id} />
            <b>{tie.s ? wins(tie.s, id) : ''}</b>
          </p>
        ) : (
          <p key={i} className="is-tbd">
            <span>Winner</span>
          </p>
        ),
      )}
    </li>
  );
}

/** Both conferences on a fixed bracket, one side at a time, with the Finals always in view. */
export function Bracket({ sim, watched, title, cta, auto = false, busy = false, onNext, onClose }: { sim: Sim; watched: number; title: string; cta: string | null; auto?: boolean; busy?: boolean; onNext: () => void; onClose: () => void }) {
  const next = useRef(onNext);
  next.current = onNext;
  const sent = useRef(false);
  useEffect(() => {
    if (!auto || busy) return;
    const id = window.setTimeout(() => {
      if (sent.current) return;
      sent.current = true;
      next.current();
    }, 2000);
    return () => window.clearTimeout(id);
  }, [auto, busy]);
  const [conf, setConf] = useState<'East' | 'West'>(sim.teams[sim.me]!.conf);
  const root = useRef<HTMLDivElement>(null);
  const rounds = useMemo(() => bracket(sim, watched), [sim, watched]);
  const seeds = useMemo(() => playoffSeeds(sim), [sim]);
  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap.from(q('.fk-tie'), { y: 16, opacity: 0, duration: 0.4, stagger: 0.035, ease: 'power3.out', clearProps: 'transform,opacity' });
      // The team that just advanced lands in its next series.
      gsap.fromTo(q(`.fk-col:nth-child(${watched + 1}) .is-mine, .fk-final .is-mine`), { x: -26, opacity: 0 }, { x: 0, opacity: 1, duration: 0.55, delay: 0.45, ease: 'back.out(1.5)', clearProps: 'transform,opacity' });
    },
    { scope: root, dependencies: [conf] },
  );
  const final = rounds[3]![0]!;
  return (
    <div ref={root} className="fy fk">
      <header className="fy-head">
        <CloseButton onClick={onClose} />
        <h2>Playoffs</h2>
        <p>{title}</p>
      </header>
      <div className="rvs-tabs fk-tabs" role="tablist" style={{ '--i': conf === 'East' ? 0 : 1 } as CSSProperties}>
        <span aria-hidden />
        {(['East', 'West'] as const).map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={c === conf}
            onClick={() => {
              if (c === conf) return;
              hapticLight();
              playUiTapSound();
              setConf(c);
            }}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="fk-tree" key={conf}>
        {[0, 1, 2].map((n) => (
          <ol key={n} className="fk-col" aria-label={ROUNDS[n]}>
            {rounds[n]!.map((t, i) => (t.c === conf ? <TieBox key={i} tie={t} sim={sim} seeds={seeds} /> : null))}
          </ol>
        ))}
      </div>
      <section className="fk-final">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/fran/trophy-sm.webp" alt="" draggable={false} />
        <h3>The Finals</h3>
        <ol>
          <TieBox tie={final} sim={sim} seeds={seeds} />
        </ol>
      </section>
      <footer className="fg-foot">
        {cta ? (
          <Go
            busy={busy}
            onClick={() => {
              if (sent.current) return;
              sent.current = true;
              onNext();
            }}
          >
            {cta}
          </Go>
        ) : null}
      </footer>
    </div>
  );
}

/* ---------- Before a series ---------- */

export function Matchup({ run, sim, round, busy, onPlay, onClose }: { run: Run; sim: Sim; round: number; busy: boolean; onPlay: () => void; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const tie = bracket(sim, round)[round]!.find((t) => t.hi === sim.me || t.lo === sim.me)!;
  const foe = (tie.hi === sim.me ? tie.lo : tie.hi)!;
  const seeds = playoffSeeds(sim);
  const a = sim.teams[sim.me]!;
  const b = sim.teams[foe]!;
  const prize = afterWinning(round, run.config);
  useGSAP(
    () => {
      playH2HClashSound();
      hapticMedium();
      if (getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .from(q('.fy-side:first-child'), { x: -120, opacity: 0, duration: 0.5 }, 0)
        .from(q('.fy-side:last-child'), { x: 120, opacity: 0, duration: 0.5 }, 0)
        .from(q('.fm-vs'), { scale: 2.2, opacity: 0, duration: 0.35, ease: 'power3.in' }, 0.25)
        .from(q('.fm-rows > div'), { y: 14, opacity: 0, duration: 0.35, stagger: 0.05 }, 0.5)
        .from(q('.fm-rows i'), { scaleX: 0, duration: 0.5, stagger: 0.03 }, 0.55)
        .from(q('.fm-stake'), { y: 14, opacity: 0, duration: 0.4 }, 0.85);
    },
    { scope: root },
  );
  const avg = (r: readonly number[]) => r.reduce((x, y) => x + y, 0) / r.length;
  const rows: [string, number, number, string, string, boolean?][] = [
    ['Team strength', avg(a.rate), avg(b.rate), String(Math.round(avg(a.rate))), String(Math.round(avg(b.rate)))],
    ['Points', a.ppg, b.ppg, a.ppg.toFixed(1), b.ppg.toFixed(1)],
    ['Points allowed', a.opp, b.opp, a.opp.toFixed(1), b.opp.toFixed(1), true],
    ['Offense rank', a.off, b.off, ordinal(a.off), ordinal(b.off), true],
    ['Defense rank', a.def, b.def, ordinal(a.def), ordinal(b.def), true],
  ];
  return (
    <div ref={root} className={`fy fm${round === 3 ? ' is-finals' : ''}`}>
      <header className="fy-head">
        <CloseButton onClick={onClose} />
        <h2>{ROUNDS[round]}</h2>
        <p>Best of seven</p>
      </header>
      <div className="fy-duel is-big">
        <Side id={sim.me} sim={sim} note={`${ordinal(seeds[sim.me] ?? a.seed)} seed`}>
          <em>
            {a.w}–{a.l}
          </em>
        </Side>
        <span className="fm-vs" aria-hidden>
          VS
        </span>
        <Side id={foe} sim={sim} note={`${ordinal(seeds[foe] ?? b.seed)} seed`}>
          <em>
            {b.w}–{b.l}
          </em>
        </Side>
      </div>
      <div className="fm-rows">
        {rows.map(([label, x, y, tx, ty, low]) => {
          const mine = low ? x <= y : x >= y;
          const even = tx === ty;
          return (
            <div key={label}>
              <b className={mine && !even ? 'is-best' : ''}>{tx}</b>
              <span>{label}</span>
              <b className={!mine && !even ? 'is-best' : ''}>{ty}</b>
            </div>
          );
        })}
      </div>
      <p className="fm-stake">
        <b>{round === 3 ? 'Win and you’re World Champions' : `Win and you’re in the ${round === 2 ? 'Finals' : ROUNDS[round + 1]}`}</b>
        <span>
          {round === 3 ? '' : 'Guarantees '}
          {prize.bank ? `${short(prize.bank)} Bank Money and ` : ''}
          {prize.coins} coins
        </span>
      </p>
      <footer className="fg-foot">
        <Go busy={busy} onClick={onPlay}>
          Simulate series
        </Go>
      </footer>
    </div>
  );
}

/* ---------- The series ---------- */

export function SeriesView({ sim, round, onDone, onClose }: { sim: Sim; round: number; onDone: () => void; onClose: () => void }) {
  const s: Series = mySeries(sim, round)!;
  const foe = s.hi === sim.me ? s.lo : s.hi;
  const meHi = s.hi === sim.me;
  const last = s.g.length - 1;
  const [skipped, setSkipped] = useState(getPrefersReducedMotion());
  const [at, setAt] = useState(skipped ? last : 0);
  const [settled, setSettled] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const games = s.g.map(([h, l, ot, hiHome]) => ({ me: meHi ? h : l, foe: meHi ? l : h, ot, home: Boolean(hiHome) === meHi }));
  const won = (i: number) => games[i]!.me > games[i]!.foe;
  const counted = settled ? at + 1 : at;
  const mine = games.slice(0, counted).filter((g) => g.me > g.foe).length;
  const theirs = counted - mine;
  const over = at === last && settled;
  const before = games.slice(0, at).filter((g) => g.me > g.foe).length;
  const decider = at === 6;
  const canWin = before === 3;
  const canLose = at - before === 3;
  const seconds = skipped ? 0 : decider ? 4.2 : canWin || canLose ? 2.6 : 1.5;
  const game = games[at]!;
  const victory = s.w === sim.me;
  const finished = useRef(onDone);
  finished.current = onDone;
  const sent = useRef(false);

  const ended = () => {
    setSettled(true);
    if (won(at)) hapticHeavy();
    else hapticLight();
    playFranchiseGameSound(won(at));
    if (at < last) {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(
        () => {
          setSettled(false);
          setAt(at + 1);
        },
        850,
      );
    } else {
      // The title is celebrated on its own screen, out of a held breath.
      window.setTimeout(() => {
        if (!victory) playFranchiseSeriesLossSound();
        else if (round < 3) playFranchiseSeriesWinSound();
      }, 520);
      if (victory) hapticSuccess();
    }
  };
  useEffect(() => {
    if (!over) return;
    const id = window.setTimeout(() => {
      if (sent.current) return;
      sent.current = true;
      finished.current();
    }, 2200);
    return () => window.clearTimeout(id);
  }, [over]);
  const call = decider ? 'Game 7. Winner takes it' : canWin && canLose ? 'Both teams one win away' : canWin ? (round === 3 ? 'One win from the title' : 'One win from moving on') : canLose ? 'Lose and you’re out' : ' ';

  return (
    <div ref={root} className={`fy fv${decider ? ' is-seven' : ''}${over ? (victory ? ' is-won' : ' is-lost') : ''}`}>
      <header className="fy-head">
        <CloseButton onClick={onClose} />
        <h2>{ROUNDS[round]}</h2>
        <p>{over ? 'Series over' : `Game ${at + 1}, ${game.home ? 'at home' : 'on the road'}`}</p>
      </header>
      <div className="fy-stage">
        <p className={`fy-kick${over ? (victory ? ' is-won' : ' is-lost') : decider || canWin || canLose ? ' is-hot' : ''}`}>{over ? (victory ? `You won the series ${mine}–${theirs}` : `You lost the series ${mine}–${theirs}`) : call}</p>
        <div className={`fy-duel${settled ? ' is-final' : ''}`}>
          <Side id={sim.me} sim={sim} lost={over && !victory}>
            <Lights n={mine} />
          </Side>
          <Scoreboard key={at} a={game.me} b={game.foe} seconds={seconds} onEnd={ended} />
          <Side id={foe} sim={sim} lost={over && victory}>
            <Lights n={theirs} />
          </Side>
        </div>
        <p className="fy-sub">{settled ? overtime(game.ot) : ' '}</p>
      </div>
      <ol className="fy-games">
        {Array.from({ length: 7 }, (_, i) => {
          const g = games[i];
          const shown = i < counted;
          return (
            <li key={i} className={shown ? (won(i) ? 'is-w' : 'is-l') : i === at ? 'is-now' : over ? 'is-off' : ''}>
              <span>Game {i + 1}</span>
              {shown && g ? (
                <b>
                  {won(i) ? 'W' : 'L'} {g.me}–{g.foe}
                  {g.ot ? ' OT' : ''}
                </b>
              ) : (
                <b className="is-wait">{over ? 'Not needed' : ''}</b>
              )}
            </li>
          );
        })}
      </ol>
      <footer className="fg-foot">
        {over ? null : (
          <button
            type="button"
            className="fg-alt"
            onClick={() => {
              playUiTapSound();
              window.clearTimeout(timer.current);
              setSkipped(true);
              setSettled(at === last);
              setAt(last);
            }}
          >
            Skip to the result
          </button>
        )}
      </footer>
    </div>
  );
}

function Lights({ n }: { n: number }) {
  return (
    <span className="fv-lights" role="img" aria-label={`${n} wins`}>
      {[0, 1, 2, 3].map((i) => (
        <i key={i} className={i < n ? 'is-lit' : ''} />
      ))}
    </span>
  );
}
