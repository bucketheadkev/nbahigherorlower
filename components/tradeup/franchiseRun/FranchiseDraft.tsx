'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { COACHES, POSITIONS, full, overall, posOf, rosterSlots, short, slotName, surname, teamName } from '@/lib/franchise/format';
import { movePlayer, pickPlayer, simulateSeason, spinTeam, type Card, type Pos, type Run, type Slot } from '@/lib/franchise/store';
import { hapticHeavy, hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { playSelect, playSign, playTap } from './franchiseAudio';
import { Cap, CourtSeat, TeamBoard, useTeamDrum } from './FranchiseCourt';
import { CloseButton, Count, FitText, Go, MiniJersey, Strength } from './parts';

gsap.registerPlugin(useGSAP);

type SeatState = 'idle' | 'from' | 'target' | 'off';

/* ---------- The starting five, always on screen ---------- */

function FiveBar({
  slots,
  roster,
  preview,
  landed,
  state,
  onTap,
}: {
  slots: Slot[];
  roster: Run['roster'];
  /** The player being looked at, in the spot he would take. Not signed yet. */
  preview: { card: Card; slot: Slot } | null;
  landed: Slot | null;
  state: (slot: Slot) => SeatState;
  onTap: (slot: Slot) => void;
}) {
  return (
    <ol className="fd-five" aria-label="Starting five">
      {slots.map((slot) => {
        const signed = roster[slot];
        const card = signed ?? (preview?.slot === slot ? preview.card : undefined);
        const pending = !signed && card != null;
        return (
          <li key={slot}>
            <button
              type="button"
              className={`is-${state(slot)}${card ? '' : ' is-open'}${pending ? ' is-pending' : ''}${landed === slot && signed ? ' is-new' : ''}`}
              onClick={() => onTap(slot)}
              aria-label={`${slotName(slot)}: ${card ? `${card.n}, ${short(card.c)}${pending ? ', not signed yet' : ''}` : 'open'}`}
            >
              <MiniJersey pos={posOf(slot)} card={card} />
              <FitText text={card ? surname(card.n) : 'OPEN'} />
              <em>{card ? short(card.c) : ' '}</em>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- Everyone who ever played for the team you spun ---------- */

interface Choice {
  card: Card;
  slot: Slot;
}

function PlayerSheet({
  run,
  open,
  busy,
  pos,
  choice,
  onPos,
  onChoose,
  onSign,
  onReroll,
  onClose,
}: {
  run: Run;
  open: Slot[];
  busy: boolean;
  pos: Pos | 'All';
  choice: Choice | null;
  onPos: (pos: Pos | 'All') => void;
  onChoose: (choice: Choice) => void;
  onSign: (choice: Choice) => void;
  onReroll: () => void;
  onClose: () => void;
}) {
  const spin = run.spin!;
  const { primary } = getTeamColors(spin.team);
  const [by, setBy] = useState<'price' | 'strength'>('price');
  const [ratings, setRatings] = useState(false);
  const picked = choice?.card ?? null;

  /** Everyone he can sign first, then everyone he can't, each in the chosen order. */
  const list = useRef<HTMLUListElement>(null);
  const cards = useMemo(() => {
    const why = (c: Card): string | null => {
      if (c.used) return 'Already on your team';
      if (!open.some((s) => c.p.includes(posOf(s)))) return `${c.p.join(' and ')} full`;
      if (c.c > run.cap) return `Over your ${short(run.cap)} max`;
      return null;
    };
    return spin.board
      .filter((c) => pos === 'All' || c.p.includes(pos))
      .map((c) => ({ c, no: why(c) }))
      .sort((a, b) => Number(a.no != null) - Number(b.no != null) || (by === 'strength' ? overall(b.c) - overall(a.c) : 0) || b.c.c - a.c.c);
  }, [spin.board, open, run.cap, pos, by]);
  const can = cards.filter((x) => x.no == null).length;
  // The deal takes room from the list, so keep the chosen player in sight.
  useLayoutEffect(() => {
    if (picked) list.current?.querySelector('.is-on')?.scrollIntoView({ block: 'nearest' });
  }, [picked, ratings]);

  const tap = (fn: () => void) => {
    hapticLight();
    playTap();
    fn();
  };
  const spots = picked ? open.filter((s) => picked.p.includes(posOf(s))) : [];

  return (
    <div className="fp" role="dialog" aria-modal="true" aria-label={`${teamName(spin.team).full} players`}>
      <header className="fp-head" style={{ background: primary, color: contrastOnPrimary(primary) }}>
        <div>
          <h2>{teamName(spin.team).nick}</h2>
          <p>{can === 1 ? '1 player' : `${can} players`} you can sign</p>
        </div>
        <button type="button" className="fp-reroll" disabled={busy || run.rerolls < 1} onClick={onReroll}>
          {run.rerolls > 0 ? `Reroll (${run.rerolls})` : 'No rerolls'}
        </button>
        <CloseButton label="Back to your team" onClick={onClose} />
      </header>
      {spin.replaced ? <p className="fp-note">No {teamName(spin.replaced).nick} player fit your budget and open spots, so you got a free reroll.</p> : null}
      <div className="fp-pos" role="tablist" aria-label="Position">
        {(['All', ...POSITIONS] as const).map((p) => (
          <button key={p} type="button" role="tab" aria-selected={pos === p} disabled={p !== 'All' && !open.some((s) => posOf(s) === p)} onClick={() => tap(() => onPos(p))}>
            {p}
          </button>
        ))}
        <button type="button" className="fp-by" aria-label={`Sorted by ${by}. Change`} onClick={() => tap(() => setBy(by === 'price' ? 'strength' : 'price'))}>
          {by === 'price' ? 'Price' : 'OVR'}
          <svg viewBox="0 0 10 8" aria-hidden>
            <path d="M1 2l4 4 4-4" />
          </svg>
        </button>
      </div>
      <ul ref={list} className="fp-list" key={`${pos}-${by}`}>
        {cards.map(({ c, no }, i) => (
          <li key={c.id} className={no != null && i === can ? 'is-first-out' : undefined}>
            {no != null && i === can ? <h3>Can’t sign right now</h3> : null}
            <button
              type="button"
              disabled={no != null}
              className={picked?.id === c.id ? 'is-on' : ''}
              onClick={() => {
                if (picked?.id === c.id) return;
                hapticLight();
                playSelect();
                const fits = open.filter((s) => c.p.includes(posOf(s)));
                onChoose({ card: c, slot: fits.find((s) => posOf(s) === pos) ?? fits[0]! });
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
        ))}
        {cards.length ? null : <li className="fp-none">No {pos} players here</li>}
      </ul>

      <footer className={`fp-deal${choice ? ' is-set' : ''}`}>
        {choice && picked ? (
          <>
            <div className="fp-deal__who">
              <b>{picked.n}</b>
              <button type="button" aria-expanded={ratings} onClick={() => tap(() => setRatings(!ratings))}>
                Ratings
                <svg viewBox="0 0 10 8" aria-hidden>
                  <path d="M1 2l4 4 4-4" />
                </svg>
              </button>
            </div>
            {ratings ? <Strength r={picked.r} /> : null}
            {spots.length > 1 ? (
              <div className="fp-slots" role="radiogroup" aria-label="Where he starts">
                {spots.map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={choice.slot === s} aria-label={`Start at ${s}`} onClick={() => tap(() => onChoose({ card: picked, slot: s }))}>
                    {s}
                  </button>
                ))}
              </div>
            ) : null}
            <dl className="fp-after">
              <div>
                <dt>Budget after signing</dt>
                <dd>{short(run.left - picked.c)}</dd>
              </div>
            </dl>
          </>
        ) : null}
        <Go disabled={!choice} busy={busy && choice != null} onClick={() => choice && onSign(choice)}>
          {choice && picked ? `Sign at ${posOf(choice.slot)} for ${short(picked.c)}` : 'Choose a player'}
        </Go>
      </footer>
    </div>
  );
}

/* ---------- All five signed ---------- */

function Lineup({
  run,
  slots,
  hint,
  busy,
  state,
  onTap,
  onPlay,
}: {
  run: Run;
  slots: Slot[];
  hint: string;
  busy: boolean;
  state: (slot: Slot) => SeatState;
  onTap: (slot: Slot) => void;
  onPlay: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .from(q('.fc-top > *'), { y: 16, opacity: 0, duration: 0.4, stagger: 0.06 }, 0.1)
        .from(q('.fc-five > li'), { y: 26, opacity: 0, duration: 0.45, stagger: 0.07, clearProps: 'transform,opacity' }, 0.2)
        .from(q('.fg-foot'), { opacity: 0, duration: 0.4 }, 0.6);
    },
    { scope: root },
  );
  return (
    <div ref={root} className="fc">
      <div className="fc-top">
        <h2>{slots.length > 5 ? 'Your roster' : 'Your starting five'}</h2>
        <p aria-live="polite">{hint}</p>
      </div>
      <ol className="fc-five">
        {slots.map((slot) => {
          const c = run.roster[slot]!;
          return (
            <li key={slot}>
              <button type="button" className={`is-${state(slot)}`} onClick={() => onTap(slot)} aria-label={`${slotName(slot)}: ${c.n}, ${short(c.c)}`}>
                <MiniJersey pos={posOf(slot)} card={c} />
                <span className="fp-who">
                  <b>{c.n}</b>
                  <small>
                    {teamName(c.t).nick}, {c.e}
                  </small>
                </span>
                <span className="fp-ovr">
                  <small>OVR</small>
                  {overall(c)}
                </span>
                <b className="fp-price">{short(c.c)}</b>
              </button>
            </li>
          );
        })}
      </ol>
      <footer className="fg-foot">
        <Go busy={busy} onClick={onPlay}>
          Simulate season
        </Go>
      </footer>
    </div>
  );
}

/* ---------- The draft ---------- */

export function FranchiseDraft({ run, busy, onClose }: { run: Run; busy: boolean; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [sheet, setSheet] = useState(run.spin != null);
  const [pos, setPos] = useState<Pos | 'All'>('All');
  const [choice, setChoice] = useState<Choice | null>(null);
  const [moving, setMoving] = useState<Slot | null>(null);
  const [landed, setLanded] = useState<Slot | null>(null);
  const [spent, setSpent] = useState<{ id: number; card: Card } | null>(null);
  const [details, setDetails] = useState(false);
  const starting = useRef(false);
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

  const slots = rosterSlots(run.config.slots);
  const open = useMemo(() => rosterSlots(run.config.slots).filter((s) => !run.roster[s]), [run.config.slots, run.roster]);
  const spots = open.length;
  const mover = moving ? run.roster[moving] : null;
  const picking = sheet && run.spin != null && !turning;
  // A choice only means something on the team it was made from.
  const chosen = picking && choice && run.spin!.board.some((c) => c.id === choice.card.id) ? choice : null;

  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap.timeline({ defaults: { ease: 'power3.out' } }).from(q('.fd-head'), { y: -24, opacity: 0, duration: 0.4, clearProps: 'transform,opacity' }, 0).from(q('.fd-body'), { opacity: 0, duration: 0.5, clearProps: 'opacity' }, 0.08);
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
    setChoice(null);
    setPos('All');
    setDetails(false);
    reel.spin(() => spinTeam(reroll).then((next) => next?.run?.spin?.team ?? null));
  };
  const sign = async ({ card, slot }: Choice) => {
    if (!(await pickPlayer(card.id, slot)) || !alive.current) return;
    setSheet(false);
    setChoice(null);
    setPos('All');
    setLanded(slot);
    setSpent({ id: Date.now(), card });
    playSign();
    hapticHeavy();
  };
  const canMove = (to: Slot) => {
    if (!moving || !mover || to === moving || !mover.p.includes(posOf(to))) return false;
    const there = run.roster[to];
    return !there || there.p.includes(posOf(moving));
  };
  const seat = (slot: Slot): SeatState => {
    if (chosen) return run.roster[slot] ? 'idle' : slot === chosen.slot ? 'from' : chosen.card.p.includes(posOf(slot)) ? 'target' : 'off';
    return !moving ? 'idle' : moving === slot ? 'from' : canMove(slot) ? 'target' : 'off';
  };
  const tapSeat = (slot: Slot) => {
    if (busy || turning) return;
    hapticLight();
    playTap();
    if (picking) {
      // While a player is chosen the lit spots place him; otherwise an open spot narrows the list to it.
      if (run.roster[slot]) return;
      if (chosen) {
        if (chosen.card.p.includes(posOf(slot))) setChoice({ card: chosen.card, slot });
      } else setPos(posOf(slot));
      return;
    }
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
    playTap();
    fn();
  };
  const play = () => {
    if (starting.current || busy) return;
    starting.current = true;
    void simulateSeason().then((ok) => {
      if (!ok) starting.current = false;
    });
  };
  const fit = run.strength?.fit ?? 0;
  const nick = run.spin && !turning ? teamName(run.spin.team).nick : null;
  const moveHint = mover ? (slots.some(canMove) ? `Tap a lit spot to move ${surname(mover.n)}` : `No other spot fits ${surname(mover.n)}`) : null;

  return (
    <div ref={root} className={`fd${spots ? '' : ' is-full'}`}>
      <header className="fd-head">
        <div className="fd-row">
          <CloseButton onClick={onClose} />
          <div className="fg-budget">
            {/* Written outright: a rolling number would show amounts that were never the balance. */}
            <span>{full(run.left)}</span>
            <p className="fd-line" aria-live="polite">
              {spent ? (
                <em key={spent.id} className="fd-minus">
                  −{short(spent.card.c)} <small>{spent.card.n}</small>
                </em>
              ) : (
                <small>Remaining budget</small>
              )}
            </p>
          </div>
          <button
            type="button"
            className="fd-ovr"
            aria-expanded={details}
            aria-label="Team strength details"
            onClick={press(() => setDetails(!details))}
          >
            <Count value={run.strength ? overall({ r: run.strength.r } as Card) : 0} format={(n) => (run.strength ? String(Math.round(n)) : '–')} />
            <small>
              OVR
              <svg viewBox="0 0 10 8" aria-hidden>
                <path d="M1 2l4 4 4-4" />
              </svg>
            </small>
          </button>
        </div>
        {spots ? (
          <>
            <dl className="fd-sums">
              <div>
                <dt>Max signing</dt>
                <dd className="is-max">{short(run.cap)}</dd>
              </div>
              <div>
                <dt>{spots > 1 ? `Reserved for ${spots - 1} more` : 'Reserved'}</dt>
                <dd className="is-held">{short(run.left - run.cap)}</dd>
              </div>
            </dl>
            <FiveBar slots={slots} roster={run.roster} preview={chosen} landed={landed} state={seat} onTap={tapSeat} />
          </>
        ) : null}
        {details ? (
          <section className="fd-more" aria-label="Team strength">
            <Strength r={run.strength?.r ?? null} />
            {run.coach ? (
              <p>
                <b>{COACHES[run.coach].name} coach</b>
                <em>{spots < slots.length ? `${Math.round(fit)}% fit` : 'No players yet'}</em>
                <small>Fits: {COACHES[run.coach].fits}. A better fit means a bigger boost.</small>
              </p>
            ) : null}
          </section>
        ) : null}
      </header>

      <div className="fd-body">
        {spots ? (
          /* Classic's arena at Classic's own coordinates: this box only decides how large it is drawn. */
          <div className="fd-stage">
            <div className="billion-shell billion-shell--arena fd-arena">
              <span className="cj-arena" aria-hidden />
              <section className={`draft-hub-court draft-hub-court--arena${moving ? ' is-choosing' : ''}`} aria-label="Starters on the court">
                <div className="draft-hub-court__stage">
                  {POSITIONS.map((slot) => (
                    <CourtSeat key={slot} slot={slot} card={run.roster[slot]} landing={landed === slot} state={chosen ? 'idle' : seat(slot)} onTap={() => tapSeat(slot)} />
                  ))}
                </div>
              </section>
              <TeamBoard reel={reel} picks={slots.length - spots} hint={moveHint ?? (nick ? `Sign a ${nick} player` : null)} />
              <div className={`cj cj--v7 fd-keys${reel.phase === 'spinning' ? ' is-spinning' : ''}${reel.phase === 'landed' ? ' is-landed' : ''}`}>
                {mover ? (
                  <button type="button" className="fg-alt" onClick={press(() => setMoving(null))}>
                    Done
                  </button>
                ) : nick ? (
                  <Cap key="pick" long onPress={press(() => setSheet(true))}>
                    Pick player
                  </Cap>
                ) : (
                  <Cap key="spin" instant off={turning || busy} down={reel.pressed} onPress={() => spin(false)}>
                    Spin
                  </Cap>
                )}
              </div>
            </div>
          </div>
        ) : (
          <Lineup run={run} slots={slots} hint={moveHint ?? 'Tap a player to change his position'} busy={busy} state={seat} onTap={tapSeat} onPlay={play} />
        )}

        {picking ? (
          <PlayerSheet
            key={run.spin!.no}
            run={run}
            open={open}
            busy={busy}
            pos={pos}
            choice={chosen}
            onPos={setPos}
            onChoose={setChoice}
            onSign={(c) => void sign(c)}
            onReroll={() => spin(true)}
            onClose={press(() => {
              setChoice(null);
              setSheet(false);
            })}
          />
        ) : null}
      </div>
    </div>
  );
}
