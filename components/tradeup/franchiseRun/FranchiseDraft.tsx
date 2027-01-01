'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { COACHES, POSITIONS, full, isBench, overall, posOf, rosterSlots, short, slotName, teamName } from '@/lib/franchise/format';
import { movePlayer, pickPlayer, simulateSeason, spinTeam, type Card, type Pos, type Run, type Slot } from '@/lib/franchise/store';
import {
  playFranchiseSpendSound,
  playReelFinalLockSound,
  playJerseyTapSound,
  playPlayerSelectSound,
  playRerollSound,
  playSpinPressSound,
  playUiBackSound,
  playWallTapSound,
  startWheelSpinSound,
  stopWheelSpinSound,
} from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticMedium, hapticWheelStart, hapticWheelStop } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { TEAMS } from '@/lib/tradeup/teams';
import { BarrelReel } from '../BarrelReel';
import { CourtJersey } from '../draft/CourtJersey';
import { buildSpinStrip } from '../SpinReel';
import { CloseButton, Count, Crest, Go, Strength } from './parts';

gsap.registerPlugin(useGSAP);

const SPIN_MS = 1900;
const TEAM_IDS = TEAMS.map((t) => t.id);
const tile = (id: string) => {
  const { primary } = getTeamColors(id);
  return { label: id, background: primary, color: contrastOnPrimary(primary) };
};

/* ---------- One shirt, its price under it ---------- */

function Seat({ slot, card, state, landing, onTap }: { slot: Slot; card?: Card; state: 'idle' | 'from' | 'target' | 'off'; landing: boolean; onTap: () => void }) {
  const colors = card ? getTeamColors(card.t) : null;
  return (
    <button
      type="button"
      className={`fd-seat is-${slot.toLowerCase()} is-${state}${card ? ' is-filled' : ''}`}
      style={
        colors
          ? ({
              '--slot-primary': colors.primary,
              '--slot-accent': colors.accent,
              '--slot-ink': contrastOnPrimary(colors.primary),
            } as CSSProperties)
          : undefined
      }
      onClick={onTap}
      aria-label={card ? `${slotName(slot)}: ${card.n}, ${short(card.c)}` : `${slotName(slot)}: open`}
    >
      <span className="fd-shirt">
        <CourtJersey position={posOf(slot)} playerName={card?.n ?? null} flipped={Boolean(card) && !isBench(slot)} landing={landing} />
      </span>
      <em>{posOf(slot)}</em>
      {card ? (
        <>
          <small>{card.n}</small>
          <b>{short(card.c)}</b>
        </>
      ) : null}
    </button>
  );
}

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
  const cards = useMemo(() => {
    const list = spin.board.filter((c) => pos === 'All' || c.p.includes(pos));
    return list.sort((a, b) => (by === 'price' ? b.c - a.c : overall(b) - overall(a) || b.c - a.c));
  }, [spin.board, pos, by]);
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
      <header className="fp-head">
        <Crest team={spin.team} />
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
        <span>{cards.length} players</span>
        <button type="button" onClick={() => tap(() => setBy(by === 'price' ? 'strength' : 'price'))}>
          Sorted by <b>{by}</b>
        </button>
      </div>
      <ul className="fp-list" key={`${pos}-${by}`}>
        {cards.map((c) => {
          const no = why(c);
          return (
            <li key={c.id}>
              <button
                type="button"
                disabled={no != null}
                className={picked?.id === c.id ? 'is-on' : ''}
                onClick={() => {
                  hapticLight();
                  playPlayerSelectSound();
                  setPicked(c);
                  const fits = room(c);
                  setSlot(fits.find((s) => !isBench(s)) ?? fits[0] ?? null);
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
                <b className="fp-price">
                  <small>Value</small>
                  {short(c.c)}
                </b>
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
                {isBench(s) ? `Bench ${posOf(s)}` : `Start at ${s}`}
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
  const [roll, setRoll] = useState<{ id: number; strip: ReturnType<typeof tile>[] } | null>(null);
  /** From the tap until the reel has its team, so the answer never shows early. */
  const [waiting, setWaiting] = useState(false);
  const [sheet, setSheet] = useState(run.spin != null);
  const [moving, setMoving] = useState<Slot | null>(null);
  const [landed, setLanded] = useState<Slot | null>(null);
  const [spent, setSpent] = useState<{ id: number; sum: number } | null>(null);
  const [details, setDetails] = useState(false);
  const [asking, setAsking] = useState(false);
  const reduce = getPrefersReducedMotion();
  const alive = useRef(true);
  const settle = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(settle.current);
      stopWheelSpinSound();
    };
  }, []);

  const spotsAll = rosterSlots(run.config.slots);
  const filled = spotsAll.filter((s) => run.roster[s]);
  const spots = spotsAll.length - filled.length;
  const bench = spotsAll.filter(isBench);
  const paid = filled.reduce((n, s) => n + run.roster[s]!.c, 0);
  const purse = run.left + paid;
  const mover = moving ? run.roster[moving] : null;

  useGSAP(
    () => {
      if (reduce) return;
      const q = gsap.utils.selector(root);
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .from(q('.fd-head'), { y: -24, opacity: 0, duration: 0.4 }, 0)
        .from(q('.fd-court'), { scale: 0.95, opacity: 0, duration: 0.5 }, 0.08)
        .from(q('.fd-foot'), { y: 26, opacity: 0, duration: 0.45 }, 0.16);
    },
    { scope: root },
  );
  useGSAP(
    () => {
      if (!spent || reduce) return;
      const q = gsap.utils.selector(root);
      gsap.fromTo(q('.fd-minus'), { y: 0, opacity: 1, scale: 1.15 }, { y: 30, opacity: 0, scale: 1, duration: 1.1, ease: 'power2.in' });
      gsap.fromTo(q('.fg-budget'), { scale: 1.06 }, { scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)' });
    },
    { scope: root, dependencies: [spent?.id] },
  );

  const spin = async (reroll: boolean) => {
    if (busy || roll || waiting) return;
    setWaiting(true);
    setSheet(false);
    setMoving(null);
    hapticWheelStart();
    if (reroll) playRerollSound();
    else playSpinPressSound();
    const next = await spinTeam(reroll);
    if (!alive.current) return;
    setWaiting(false);
    if (!next?.run?.spin) return;
    startWheelSpinSound(SPIN_MS);
    setRoll({ id: Date.now(), strip: buildSpinStrip(TEAM_IDS, next.run.spin.team, 24).map(tile) });
  };
  const locked = () => {
    playReelFinalLockSound();
    hapticWheelStop();
    settle.current = window.setTimeout(() => {
      setRoll(null);
      setSheet(true);
    }, 620);
  };
  const sign = async (card: Card, slot: Slot) => {
    if (!(await pickPlayer(card.id, slot)) || !alive.current) return;
    setSheet(false);
    setLanded(slot);
    setSpent({ id: Date.now(), sum: card.c });
    playFranchiseSpendSound();
    hapticHeavy();
  };
  const canMove = (to: Slot) => {
    if (!moving || !mover || to === moving || !mover.p.includes(posOf(to))) return false;
    const there = run.roster[to];
    return !there || there.p.includes(posOf(moving));
  };
  const tapSeat = (slot: Slot) => {
    if (busy || roll || waiting) return;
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
  const seat = (slot: Slot) => (
    <Seat
      key={slot}
      slot={slot}
      card={run.roster[slot]}
      landing={landed === slot}
      state={!moving ? 'idle' : moving === slot ? 'from' : canMove(slot) ? 'target' : 'off'}
      onTap={() => tapSeat(slot)}
    />
  );
  const fit = run.strength?.fit ?? 0;

  return (
    <div ref={root} className="fd">
      <header className="fd-head">
        <CloseButton onClick={onClose} />
        <div className="fg-budget" aria-live="polite">
          <small>Roster budget left</small>
          <Count value={run.left} format={full} />
          {spent ? (
            <em key={spent.id} className="fd-minus" aria-hidden>
              −{short(spent.sum)}
            </em>
          ) : null}
        </div>
        {run.team ? <Crest team={run.team} className="fd-mine" /> : null}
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
            <dd>{spots ? short(run.left / spots) : '–'}</dd>
          </div>
        </dl>
      </header>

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
        <Strength r={run.strength?.r ?? null} />
        <b className="fd-ovr" aria-label={`Team overall ${run.strength ? overall({ r: run.strength.r } as Card) : 'not set'}`}>
          <small>OVR</small>
          <Count value={run.strength ? Math.round(run.strength.r.reduce((sum, n) => sum + n, 0) / 5) : 0} format={(n) => (run.strength ? String(Math.round(n)) : '–')} />
        </b>
      </button>

      <section className="fd-court" aria-label="Starters">
        {/* The Classic arena plate, cropped to the half court the draft already uses. */}
        <span className="fd-floor" aria-hidden />
        {POSITIONS.map(seat)}
      </section>
      {bench.length ? (
        <section className="fd-bench" aria-label="Bench">
          <h3>Bench</h3>
          {bench.map(seat)}
        </section>
      ) : null}

      <footer className="fd-foot">
        {mover && moving ? (
          <div className="fd-move">
            <p>
              <b>{mover.n}</b>
              <small>
                {mover.p.join(' / ')}, {short(mover.c)}. {spotsAll.some(canMove) ? 'Tap a lit spot to move him' : 'No other spot fits him'}
              </small>
            </p>
            <button type="button" className="fg-alt" onClick={() => setMoving(null)}>
              Done
            </button>
          </div>
        ) : spots === 0 ? (
          <Go busy={busy} onClick={() => setAsking(true)}>
            Simulate season
          </Go>
        ) : roll || waiting ? (
          <div className="fd-reel">
            <BarrelReel strip={roll?.strip ?? []} spinId={roll?.id ?? 0} readyLabel="TEAM" itemHeight={62} durationMs={SPIN_MS} reduceMotion={reduce} variant="team" flat onLocked={locked} />
          </div>
        ) : run.spin ? (
          <Go onClick={() => setSheet(true)}>Pick a {teamName(run.spin.team).nick} player</Go>
        ) : (
          <Go quiet busy={busy} onClick={() => void spin(false)}>
            Spin a team
          </Go>
        )}
      </footer>

      {sheet && run.spin && !roll && !waiting ? (
        <PlayerSheet
          key={run.spin.no}
          run={run}
          busy={busy}
          onSign={(c, s) => void sign(c, s)}
          onReroll={() => void spin(true)}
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
            <small className="fd-weigh">{bench.length ? 'Starters carry more of the team than the bench.' : 'All five starters count equally.'}</small>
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
