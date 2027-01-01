'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { ARENAS, COACHES, isBench, short, surname, teamName } from '@/lib/franchise/format';
import type { Run, Sim, StatLine } from '@/lib/franchise/store';
import { playFranchiseSeriesSound, playLevelUpSound, playNavTickSound, playResultsDefeatSound, playRewardTickSound, playUiBackSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { ordinal } from '@/lib/rivals/store';
import { CloseButton, Count, Crest, Go } from './parts';

gsap.registerPlugin(useGSAP);

const SEASON_MS = 15000;
const zone = (seed: number) => (seed <= 6 ? 'in' : seed <= 10 ? 'playin' : 'out');
export const qualified = (seed: number) => (seed <= 6 ? 'Made the playoffs' : seed <= 10 ? 'In the play-in' : 'Missed the playoffs');

/**
 * Fifteen teams from 0–0 to the final table. Every record comes from the server's day-by-day log; the
 * loop only chooses which day is showing. Rows move by transform and text is written by hand, so React
 * renders this screen twice: at the start and at the end.
 */
export function Standings({ run, sim, onDone, onClose }: { run: Run; sim: Sim; onDone: () => void; onClose: () => void }) {
  const me = sim.me;
  const mine = sim.teams[me]!;
  const reduce = getPrefersReducedMotion();
  const [done, setDone] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const games = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  const ticker = useRef<HTMLParagraphElement>(null);
  const skip = useRef(false);

  const teams = useMemo(() => {
    const ids = Object.keys(sim.teams).filter((id) => sim.teams[id]!.conf === mine.conf);
    return ids
      .map((id) => {
        const t = sim.teams[id]!;
        // Wins and losses after each day; day 0 is opening night.
        const w = [0], l = [0];
        for (const c of t.log ?? '') {
          w.push(w[w.length - 1]! + (c === 'W' ? 1 : 0));
          l.push(l[l.length - 1]! + (c === 'L' ? 1 : 0));
        }
        return { id, seed: t.seed, w, l };
      })
      .sort((a, b) => teamName(a.id).full.localeCompare(teamName(b.id).full));
  }, [sim, mine.conf]);

  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const rows = new Map(teams.map((t) => [t.id, box.querySelector<HTMLElement>(`[data-team="${t.id}"]`)!]));
    const score = new Map(teams.map((t) => [t.id, [...rows.get(t.id)!.querySelectorAll('b')] as HTMLElement[]]));
    let tops: number[] = [];
    let order: string[] = [];
    let slideUntil = 0;
    const measure = () => {
      tops = [...box.querySelectorAll<HTMLElement>('.fl-slot')].map((s) => s.offsetTop);
      const h = box.querySelector<HTMLElement>('.fl-slot')?.offsetHeight ?? 0;
      box.style.setProperty('--row', `${h}px`);
      order.forEach((id, i) => (rows.get(id)!.style.transform = `translate3d(0, ${tops[i]}px, 0)`));
    };
    const place = (next: string[]) => {
      // A new day can arrive before the last slide finishes. Snap that update so rows never cross.
      const slide = box.classList.contains('is-live') && performance.now() >= slideUntil;
      if (box.classList.contains('is-live')) box.classList.toggle('is-live', slide && !reduce);
      order = next;
      next.forEach((id, i) => {
        rows.get(id)!.style.transform = `translate3d(0, ${tops[i]}px, 0)`;
        rows.get(id)!.querySelector('em')!.textContent = String(i + 1);
      });
      if (slide) slideUntil = performance.now() + 180;
    };
    const at = (day: number) =>
      [...teams]
        .sort((a, b) => {
          const ag = a.w[day]! + a.l[day]!;
          const bg = b.w[day]! + b.l[day]!;
          return b.w[day]! / Math.max(1, bg) - a.w[day]! / Math.max(1, ag) || b.w[day]! - a.w[day]! || a.seed - b.seed;
        })
        .map((t) => t.id);
    const last = sim.days;
    let shownDay = -1;
    const show = (day: number) => {
      if (day === shownDay) return;
      shownDay = day;
      for (const t of teams) {
        const [w, l] = score.get(t.id)!;
        w!.textContent = String(t.w[day]);
        l!.textContent = String(t.l[day]);
      }
      const played = sim.games.filter((g) => g[0] <= day);
      const g = played[played.length - 1];
      if (games.current) games.current.textContent = String(played.length);
      const mineNow = teams.find((t) => t.id === me)!;
      const rank = at(day).indexOf(me) + 1;
      const seedEl = box.parentElement?.querySelector('.fl-mine');
      if (seedEl) seedEl.textContent = `${ordinal(rank)} · ${mineNow.w[day]}–${mineNow.l[day]}`;
      if (g && ticker.current) {
        const won = g[3] > g[4];
        ticker.current.className = `fl-tick ${won ? 'is-w' : 'is-l'}`;
        ticker.current.textContent = `${won ? 'W' : 'L'}  ${g[3]}–${g[4]}${g[5] ? ' OT' : ''} ${g[2] ? 'vs' : 'at'} ${teamName(g[1]).nick}`;
      }
    };
    measure();
    place(at(0));
    show(0);
    // The first placement is a cut; everything after it slides.
    void box.offsetHeight;
    box.classList.add('is-live');
    const observer = new ResizeObserver(measure);
    observer.observe(box);

    let raf = 0;
    let clock = reduce ? SEASON_MS : -700;
    let prev = 0;
    let sorted = 0;
    let beat = 0;
    const finish = () => {
      show(last);
      if (bar.current) bar.current.style.transform = 'scaleX(1)';
      const finalOrder = [...teams].sort((a, b) => a.seed - b.seed).map((t) => t.id);
      place(finalOrder);
      finalOrder.forEach((id, i) => rows.get(id)!.querySelector('em')!.replaceChildren(String(i + 1)));
      const seedEl = box.parentElement?.querySelector('.fl-mine');
      const mineFinal = teams.find((t) => t.id === me)!;
      if (seedEl) seedEl.textContent = `${ordinal(mine.seed)} · ${mineFinal.w[last]}–${mineFinal.l[last]}`;
      if (mine.seed <= 10) {
        playFranchiseSeriesSound();
        hapticSuccess();
      } else {
        playResultsDefeatSound();
        hapticHeavy();
      }
      box.classList.add('is-final');
      setDone(true);
    };
    const step = (now: number) => {
      // Capped, so coming back from another app carries on from the same day.
      clock += prev ? Math.min(60, now - prev) : 0;
      prev = now;
      if (skip.current || clock >= SEASON_MS) {
        finish();
        return;
      }
      const u = Math.max(0, clock / SEASON_MS);
      const day = Math.min(last, Math.floor(last * (1 - (1 - u) ** 1.9)));
      show(day);
      if (bar.current) bar.current.style.transform = `scaleX(${day / last})`;
      // Records and order move together, so a better record is never left sitting below a worse one.
      if (day !== sorted) {
        sorted = day;
        const was = order.indexOf(me);
        const next = at(day);
        place(next);
        next.forEach((id, i) => rows.get(id)!.querySelector('em')!.replaceChildren(String(i + 1)));
        if (order.indexOf(me) !== was) hapticLight();
      }
      const b = Math.floor(day / 11);
      if (b !== beat) {
        beat = b;
        if (b < 6) playNavTickSound();
        else playRewardTickSound(b);
      }
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [teams, sim, me, mine.seed, reduce]);

  return (
    <div className={`fl${done ? ' is-done' : ''}`}>
      <header className="fl-head">
        <CloseButton onClick={onClose} />
        <div>
          <h2>{mine.conf}ern Conference</h2>
          <p>
            Game <b ref={games}>0</b> of 82
          </p>
          <p className="fl-mine">–</p>
        </div>
        <i className="fl-bar" aria-hidden>
          <i ref={bar} />
        </i>
      </header>
      <div className="fl-cols" aria-hidden>
        <span>Seed</span>
        <span>Team</span>
        <span>W</span>
        <span>L</span>
      </div>
      <ol ref={list} className="fl-list" aria-label={`${mine.conf}ern Conference standings`}>
        <li className="fl-cut is-in" aria-hidden>Playoffs</li>
        {teams.slice(0, 6).map((_, i) => (
          <li key={`s${i}`} className="fl-slot is-in" aria-hidden />
        ))}
        <li className="fl-cut is-playin" aria-hidden>Play-in</li>
        {teams.slice(6, 10).map((_, i) => (
          <li key={`p${i}`} className="fl-slot is-playin" aria-hidden />
        ))}
        <li className="fl-cut is-out" aria-hidden>
          <span className="fl-out">Outside play-in</span>
          <span className="fl-done">Eliminated</span>
        </li>
        {teams.slice(10).map((_, i) => (
          <li key={`o${i}`} className="fl-slot is-out" aria-hidden />
        ))}
        {teams.map((t) => (
          <li key={t.id} data-team={t.id} className={`fl-row${t.id === me ? ' is-me' : ''}`}>
            <em>0</em>
            <Crest team={t.id} />
            <span>{teamName(t.id).full}</span>
            <b>0</b>
            <b>0</b>
          </li>
        ))}
      </ol>
      <footer className="fl-foot">
        {done ? (
          <>
            <p className={`fl-verdict is-${zone(mine.seed)}`}>
              <b>
                {mine.w}–{mine.l}
              </b>
              <span>
                {ordinal(mine.seed)} in the {mine.conf}
                <small>{qualified(mine.seed)}</small>
              </span>
            </p>
            <Go onClick={onDone}>Season recap</Go>
          </>
        ) : (
          <>
            <p ref={ticker} className="fl-tick">
              Opening night
            </p>
            <button
              type="button"
              className="fg-alt"
              onClick={() => {
                playUiBackSound();
                skip.current = true;
              }}
            >
              Skip to the end
            </button>
          </>
        )}
      </footer>
    </div>
  );
}

/* ---------- Numbers ---------- */

const LEADERS: [keyof StatLine & ('pts' | 'reb' | 'ast' | 'stl' | 'blk' | 'tpm'), string][] = [
  ['pts', 'PPG'],
  ['reb', 'RPG'],
  ['ast', 'APG'],
  ['stl', 'SPG'],
  ['blk', 'BPG'],
  ['tpm', '3PM'],
];

function leaderName(name: string): string {
  return name.length > 16 ? `${name.split(' ')[0]![0]}. ${name.split(' ').slice(1).join(' ')}` : name;
}

export function Leaders({ stats }: { stats: StatLine[] }) {
  return (
    <dl className="fr-lead">
      {LEADERS.map(([k, label]) => {
        const top = stats.reduce((a, b) => (b[k] > a[k] ? b : a));
        return (
          <div key={k}>
            <dt>{label}</dt>
            <dd>
              <b>{top[k].toFixed(1)}</b>
              <span title={top.name}>{leaderName(top.name)}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function More({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="fr-more">
      <summary
        onClick={() => {
          hapticLight();
          playWallTapSound();
        }}
      >
        {title}
        <svg viewBox="0 0 8 12" aria-hidden>
          <path d="M2 1.750 6.250 6 2 10.250" />
        </svg>
      </summary>
      {children}
    </details>
  );
}

export function RosterStats({ stats }: { stats: StatLine[] }) {
  return (
    <table className="fr-table">
      <thead>
        <tr>
          <th scope="col">Player</th>
          {['MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', '3PM'].map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {stats.map((s) => (
          <tr key={s.slot} className={isBench(s.slot) ? 'is-bench' : ''}>
            <th scope="row">
              {surname(s.name)}
              <small>{isBench(s.slot) ? `${s.slot.slice(1)} bench` : s.slot}</small>
            </th>
            {[s.min, s.pts, s.reb, s.ast, s.stl, s.blk, s.tpm].map((v, i) => (
              <td key={i}>{v.toFixed(1)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TeamStats({ sim }: { sim: Sim }) {
  const t = sim.teams[sim.me]!;
  const rows: [string, string][] = [
    ['Points per game', t.ppg.toFixed(1)],
    ['Points allowed', t.opp.toFixed(1)],
    ['Offense rank', ordinal(t.off)],
    ['Defense rank', ordinal(t.def)],
    ['Home', `${t.hw}–${41 - t.hw}`],
    ['Away', `${t.aw}–${41 - t.aw}`],
    ['Longest win streak', String(t.streak)],
  ];
  return (
    <dl className="fr-facts">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What the 82 games added up to, and the door to what comes next. */
export function SeasonRecap({ run, sim, busy, onNext, onClose }: { run: Run; sim: Sim; busy: boolean; onNext: () => void; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const t = sim.teams[sim.me]!;
  useEffect(() => {
    if (t.seed <= 6) playLevelUpSound(t.seed === 1);
  }, [t.seed]);
  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .from(q('.fr-hero .fg-crest'), { scale: 0.5, opacity: 0, duration: 0.55, ease: 'back.out(1.6)' }, 0)
        .from(q('.fr-hero > :not(.fg-crest)'), { y: 18, opacity: 0, duration: 0.4, stagger: 0.07 }, 0.14)
        .from(q('.fr-body > *'), { y: 24, opacity: 0, duration: 0.42, stagger: 0.07 }, 0.34);
    },
    { scope: root },
  );
  return (
    <div ref={root} className="fr">
      <CloseButton onClick={onClose} />
      <div className="fr-scroll">
        <section className="fr-hero" style={{ '--tone': t.seed <= 6 ? 'var(--rv-green)' : t.seed <= 10 ? 'var(--rv-gold)' : 'var(--rv-red)' } as CSSProperties}>
          <Crest team={sim.me} />
          <h2>{teamName(sim.me).full}</h2>
          <p className="fr-record">
            <Count value={t.w} from={0} seconds={1} format={(n) => String(Math.round(n))} />–<Count value={t.l} from={0} seconds={1} format={(n) => String(Math.round(n))} />
          </p>
          <p className="fr-seed">
            <b>{qualified(t.seed)}</b>
            <span>
              {ordinal(t.seed)} in the {t.conf}
            </span>
          </p>
          <p className="fr-who">
            {run.coach ? `${COACHES[run.coach].name} coach` : ''}, {run.arena ? ARENAS[run.arena].name : ''}
          </p>
        </section>
        <div className="fr-body">
          <h3>Team leaders</h3>
          <Leaders stats={sim.stats} />
          <h3>Team stats</h3>
          <TeamStats sim={sim} />
          <dl className="fr-facts">
            <div>
              <dt>Team overall</dt>
              <dd>{run.strength ? Math.round(run.strength.r.reduce((sum, n) => sum + n, 0) / 5) : '–'}</dd>
            </div>
            <div>
              <dt>Budget left</dt>
              <dd>{short(run.left)}</dd>
            </div>
          </dl>
          <More title={sim.stats.length > 5 ? 'All ten players' : 'All five players'}>
            <RosterStats stats={sim.stats} />
          </More>
        </div>
      </div>
      <footer className="fg-foot">
        <Go busy={busy} onClick={onNext}>
          {t.seed <= 6 ? 'Begin playoffs' : t.seed <= 10 ? 'Begin play-in' : 'View season results'}
        </Go>
      </footer>
    </div>
  );
}
