'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { COACHES, POSITIONS, full, overall, posOf, rosterSlots, short, teamName } from '@/lib/franchise/format';
import { movePlayer, pickPlayer, simulateSeason, spinTeam, type Card, type Pos, type Run, type Slot } from '@/lib/franchise/store';
import { playFranchiseSpendSound, playJerseyTapSound, playPlayerSelectSound, playRerollSound, playUiBackSound, playUiConfirmSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { jerseySurname } from '../draft/CourtJersey';
import { Cap, CourtSeat, TeamBoard, useTeamDrum } from './FranchiseCourt';
import { CloseButton, Count, Go, Strength, TeamTile } from './parts';

gsap.registerPlugin(useGSAP);

/* ---------- Everyone who ever played for the team you spun ---------- */

function PlayerSheet({
  run,
  busy,
  onSign,
  onReroll,
  onClose,
}: {
  run: Run;
  busy: boolean;
  onSign: (card: Card, slot: Slot) => void;
  onReroll: () => void;
  onClose: () => void;
}) {
  const spin = run.spin!;
  const { primary } = getTeamColors(spin.team);
  const spotsOpen = useMemo(() => rosterSlots(run.config.slots), [run.config.slots]);
  const open = useMemo(() => spotsOpen.filter((s) => !run.roster[s]), [run.roster, spotsOpen]);
  const [pos, setPos] = useState<Pos | 'All'>('All');
  const [by, setBy] = useState<'price' | 'strength'>('price');
  const [picked, setPicked] = useState<Card | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);

  const room = (c: Card) => open.filter((s) => c.p.includes(posOf(s)));
  const why = (c: Card): string | null => {
    if (c.used) return 'Already on your team';
    if (!room(c).length) return `${c.p.join(' and ')} full`;
    if (c.c > run.cap) return `Over your ${short(run.cap)} limit`;
    return null;
  };
  /** Everyone he can sign first, then everyone he can't, each in the chosen order. */
  const list = useRef<HTMLUListElement>(null);
  const cards = spin.board
    .filter((c) => pos === 'All' || c.p.includes(pos))
    .map((c) => ({ c, no: why(c) }))
    .sort((a, b) => Number(a.no != null) - Number(b.no != null) || (by === 'strength' ? overall(b.c) - overall(a.c) : 0) || b.c.c - a.c.c);
  const can = cards.filter((x) => x.no == null).length;
  // The deal panel takes room from the list, so keep the chosen player in sight.
  useLayoutEffect(() => {
    if (picked) list.current?.querySelector('.is-on')?.scrollIntoView({ block: 'nearest' });
  }, [picked]);
  const tap = (fn: () => void) => {
    hapticLight();
    playWallTapSound();
    fn();
  };
  const spots = picked ? room(picked) : [];
  const after = picked ? run.left - picked.c : run.left;
  const others = open.length - 1;

  return (
    <div className="fp" role="dialog" aria-modal="true" aria-label={`${teamName(spin.team).full} players`}>
      <header className="fp-head" style={{ background: primary, color: contrastOnPrimary(primary) }}>
        <div>
          <h2>{teamName(spin.team).full}</h2>
          <p>
            You can spend up to <b>{short(run.cap)}</b>
          </p>
        </div>
        <CloseButton label="Back to your team" onClick={onClose} />
      </header>
      {spin.replaced ? <p className="fp-note">No one on the {teamName(spin.replaced).nick} fit your budget and open spots, so you got a free new team.</p> : null}
      <div className="fp-pos" role="tablist" aria-label="Position">
        {(['All', ...POSITIONS] as const).map((p) => (
          <button key={p} type="button" role="tab" aria-selected={pos === p} onClick={() => tap(() => setPos(p))}>
            {p}
            {p !== 'All' && !open.some((s) => posOf(s) === p) ? <i aria-label="full" /> : null}
          </button>
        ))}
      </div>
      <div className="fp-sort">
        <span>{can === 1 ? '1 player' : `${can} players`} you can sign</span>
        <button type="button" onClick={() => tap(() => setBy(by === 'price' ? 'strength' : 'price'))}>
          Sorted by <b>{by}</b>
        </button>
      </div>
      <ul ref={list} className="fp-list" key={`${pos}-${by}`}>
        {cards.map(({ c, no }, i) => {
          return (
            <li key={c.id} className={no != null && i === can ? 'is-first-out' : undefined}>
              {no != null && i === can ? <h3>Can’t sign right now</h3> : null}
              <button
                type="button"
                disabled={no != null}
                className={picked?.id === c.id ? 'is-on' : ''}
                onClick={() => {
                  hapticLight();
                  playPlayerSelectSound();
                  setPicked(c);
                  const fits = room(c);
                  setSlot(fits[0] ?? null);
                }}
              >
                <span className="fp-who">
                  <b>{c.n}</b>
                  <small>{no ?? `${c.p.join(' / ')}, ${c.e}`}</small>
                </span>
                <span className="fp-ovr" aria-label={`Overall ${overall(c)}`}>
                  <small>OVR</small>
                  {overall(c)}
                </span>
                <b className="fp-price">{short(c.c)}</b>
              </button>
            </li>
          );
        })}
        {cards.length ? null : <li className="fp-none">No {pos} players here</li>}
      </ul>

      {picked && slot ? (
        <div className="fp-deal" key={picked.id}>
          <div className="fp-deal__who">
            <b>{picked.n}</b>
            <em>{short(picked.c)}</em>
          </div>
          <Strength r={picked.r} />
          <div className={`fp-slots is-${spots.length}`} role="radiogroup" aria-label="Where he starts">
            {spots.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={slot === s} onClick={() => tap(() => setSlot(s))}>
                {`Start at ${s}`}
              </button>
            ))}
          </div>
          <p className="fp-after">
            <span>
              Leaves <b>{short(after)}</b>
            </span>
            <span>{others ? `${short(after / others)} a player for ${others} more` : 'Roster complete'}</span>
          </p>
          <Go quiet busy={busy} onClick={() => onSign(picked, slot)}>
            Sign for {short(picked.c)}
          </Go>
        </div>
      ) : (
        <footer className="fp-foot">
          <button type="button" className="fg-alt" disabled={busy || run.rerolls < 1} onClick={onReroll}>
            {run.rerolls > 0 ? `Reroll team (${run.rerolls} free)` : 'No rerolls left'}
          </button>
        </footer>
      )}
    </div>
  );
}

/* ---------- The draft ---------- */

export function FranchiseDraft({ run, busy, onClose }: { run: Run; busy: boolean; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [sheet, setSheet] = useState(run.spin != null);
  const [moving, setMoving] = useState<Slot | null>(null);
  const [landed, setLanded] = useState<Slot | null>(null);
  const [spent, setSpent] = useState<{ id: number; card: Card } | null>(null);
  const [details, setDetails] = useState(false);
  const [asking, setAsking] = useState(false);
  const reel = useTeamDrum(run.spin?.team ?? null, () => setSheet(true));
  const turning = reel.phase !== 'idle';
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The deduction has the label's own line for a moment, then gives it back.
  useEffect(() => {
    if (!spent) return;
    const id = window.setTimeout(() => setSpent(null), 2000);
    return () => window.clearTimeout(id);
  }, [spent]);

  const spotsAll = rosterSlots(run.config.slots);
  const filled = spotsAll.filter((s) => run.roster[s]);
  const spots = spotsAll.length - filled.length;
  const paid = filled.reduce((n, s) => n + run.roster[s]!.c, 0);
  const purse = run.left + paid;
  const mover = moving ? run.roster[moving] : null;

  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap.timeline({ defaults: { ease: 'power3.out' } }).from(q('.fd-head'), { y: -24, opacity: 0, duration: 0.4 }, 0).from(q('.fd-stage'), { opacity: 0, duration: 0.5 }, 0.08);
    },
    { scope: root },
  );
  useGSAP(
    () => {
      if (!spent || getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap.fromTo(q('.fg-budget > span'), { scale: 1.07 }, { scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)' });
      gsap.fromTo(q('.fd-minus'), { y: 9, opacity: 0 }, { y: 0, opacity: 1, duration: 0.24, ease: 'power3.out' });
    },
    { scope: root, dependencies: [spent?.id] },
  );

  const spin = (reroll: boolean) => {
    if (busy || turning) return;
    setSheet(false);
    setMoving(null);
    reel.spin(() => spinTeam(reroll).then((next) => next?.run?.spin?.team ?? null), reroll ? playRerollSound : undefined);
  };
  const sign = async (card: Card, slot: Slot) => {
    if (!(await pickPlayer(card.id, slot)) || !alive.current) return;
    setSheet(false);
    setLanded(slot);
    setSpent({ id: Date.now(), card });
    playFranchiseSpendSound();
    hapticHeavy();
  };
  const canMove = (to: Slot) => {
    if (!moving || !mover || to === moving || !mover.p.includes(posOf(to))) return false;
    const there = run.roster[to];
    return !there || there.p.includes(posOf(moving));
  };
  const tapSeat = (slot: Slot) => {
    if (busy || turning) return;
    hapticLight();
    playJerseyTapSound();
    if (moving) {
      if (canMove(slot)) {
        const from = moving;
        setMoving(null);
        void movePlayer(from, slot).then((ok) => {
          if (ok && alive.current) {
            setLanded(slot);
            hapticMedium();
          }
        });
      } else setMoving(slot !== moving && run.roster[slot] ? slot : null);
      return;
    }
    if (run.roster[slot]) setMoving(slot);
    else if (run.spin) setSheet(true);
  };
  const press = (fn: () => void) => () => {
    hapticMedium();
    playUiConfirmSound();
    fn();
  };
  const fit = run.strength?.fit ?? 0;
  const nick = run.spin && !turning ? teamName(run.spin.team).nick : null;
  const hint = mover ? (spotsAll.some(canMove) ? `Tap a lit spot to move ${jerseySurname(mover.n)}` : `No other spot fits ${jerseySurname(mover.n)}`) : nick ? `Sign a ${nick} player` : null;

  return (
    <div ref={root} className="fd">
      <header className="fd-head">
        <CloseButton onClick={onClose} />
        <div className="fg-budget">
          <Count value={run.left} format={full} />
          <p className="fd-line" aria-live="polite">
            {spent ? (
              <em key={spent.id} className="fd-minus">
                −{short(spent.card.c)} <small>{spent.card.n}</small>
              </em>
            ) : (
              <small>Roster budget left</small>
            )}
          </p>
        </div>
        {run.team ? <TeamTile team={run.team} className="fd-mine" /> : null}
        <i className="fd-bar" style={{ '--v': purse ? run.left / purse : 0 } as CSSProperties} aria-hidden />
        <dl className="fd-sums">
          <div>
            <dt>Spent</dt>
            <dd>{short(paid)}</dd>
          </div>
          <div>
            <dt>Spots left</dt>
            <dd>{spots}</dd>
          </div>
          <div>
            <dt>Per player</dt>
            <dd>{spots ? short(Math.floor(run.left / spots / 1e6) * 1e6) : '–'}</dd>
          </div>
        </dl>
        <button
          type="button"
          className="fd-power"
          aria-expanded={details}
          aria-label="Team strength details"
          onClick={() => {
            hapticLight();
            playWallTapSound();
            setDetails(!details);
          }}
        >
          <b className="fd-ovr" aria-label={`Team overall ${run.strength ? overall({ r: run.strength.r } as Card) : 'not set'}`}>
            <Count value={run.strength ? Math.round(run.strength.r.reduce((sum, n) => sum + n, 0) / 5) : 0} format={(n) => (run.strength ? String(Math.round(n)) : '–')} />
            <small>OVR</small>
          </b>
          <Strength r={run.strength?.r ?? null} />
        </button>
      </header>

      {/* Classic's arena at Classic's own coordinates: this box only decides how large it is drawn. */}
      <div className="fd-stage">
        <div className="billion-shell billion-shell--arena fd-arena">
          <span className="cj-arena" aria-hidden />
          <section className={`draft-hub-court draft-hub-court--arena${moving ? ' is-choosing' : ''}`} aria-label="Starters">
            <div className="draft-hub-court__stage">
              {POSITIONS.map((slot) => (
                <CourtSeat
                  key={slot}
                  slot={slot}
                  card={run.roster[slot]}
                  landing={landed === slot}
                  state={!moving ? 'idle' : moving === slot ? 'from' : canMove(slot) ? 'target' : 'off'}
                  onTap={() => tapSeat(slot)}
                />
              ))}
            </div>
          </section>
          <TeamBoard reel={reel} picks={filled.length} hint={hint} />
          <div className={`cj cj--v7 fd-keys${reel.phase === 'spinning' ? ' is-spinning' : ''}${reel.phase === 'landed' ? ' is-landed' : ''}`}>
            {mover ? (
              <button type="button" className="fg-alt" onClick={() => setMoving(null)}>
                Done
              </button>
            ) : nick ? (
              <Cap key="pick" long onPress={press(() => setSheet(true))}>
                Pick player
              </Cap>
            ) : spots === 0 ? (
              <Cap key="season" long off={busy} onPress={press(() => setAsking(true))}>
                Simulate season
              </Cap>
            ) : (
              <Cap key="spin" instant off={turning || busy} down={reel.pressed} onPress={() => spin(false)}>
                Spin
              </Cap>
            )}
          </div>
        </div>
      </div>

      {sheet && run.spin && !turning ? (
        <PlayerSheet
          key={run.spin.no}
          run={run}
          busy={busy}
          onSign={(c, s) => void sign(c, s)}
          onReroll={() => spin(true)}
          onClose={() => {
            playUiBackSound();
            setSheet(false);
          }}
        />
      ) : null}

      {details ? (
        <div className="fg-ask" role="dialog" aria-modal="true" aria-label="Team strength" onClick={() => setDetails(false)}>
          <div onClick={(e) => e.stopPropagation()}>
            <h2>Team strength</h2>
            <Strength r={run.strength?.r ?? null} long />
            {run.coach ? (
              <div className="fd-fit" style={{ '--v': fit / 100 } as CSSProperties}>
                <p>
                  <b>{COACHES[run.coach].name} coach</b>
                  <em>{filled.length ? `${Math.round(fit)}% fit` : 'No players yet'}</em>
                </p>
                <i aria-hidden />
                <small>Fits: {COACHES[run.coach].fits}. A better fit means a bigger boost.</small>
              </div>
            ) : null}
            <small className="fd-weigh">All five starters count equally.</small>
            <button type="button" className="fg-alt" onClick={() => setDetails(false)}>
              Close
            </button>
          </div>
        </div>
      ) : null}

      {asking ? (
        <div className="fg-ask" role="alertdialog" aria-modal="true" aria-label="Lock your roster?">
          <div>
            <h2>Lock your roster?</h2>
            <p>Once the season starts you can’t move or change players. You have {short(run.left)} left over.</p>
            <Go
              busy={busy}
              onClick={() => {
                void simulateSeason().then((ok) => {
                  if (!ok && alive.current) setAsking(false);
                });
              }}
            >
              Start the season
            </Go>
            <button
              type="button"
              className="fg-text"
              disabled={busy}
              onClick={() => {
                playUiBackSound();
                setAsking(false);
              }}
            >
              Keep editing
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
