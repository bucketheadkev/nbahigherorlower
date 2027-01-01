'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { POSITIONS, short, slotName, teamName } from '@/lib/franchise/format';
import type { Card, Slot } from '@/lib/franchise/store';
import { WHEEL_SPIN_DURATION_MS, playReelFinalLockSound, playSpinPressSound, startWheelSpinSound, stopWheelSpinSound } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { TEAMS } from '@/lib/tradeup/teams';
import { ArenaJersey } from '../draft/ArenaJersey';
import { canRetargetDrum, drumFaces, DrumReel } from '../DrumReel';
import type { SpinStripItem } from '../SpinReel';

/** How long the landed team holds on the board before its players open. */
const HOLD_MS = 700;

const face = (id: string): SpinStripItem => {
  const { primary } = getTeamColors(id);
  return { label: teamName(id).nick.toUpperCase(), background: primary, color: contrastOnPrimary(primary) };
};

/** The winner in the landing slot and different teams all the way round, as Classic lays its drum. */
function teamDrum(winner: string): SpinStripItem[] {
  const others = TEAMS.map((t) => t.id).filter((id) => id !== winner);
  for (let i = others.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [others[i], others[j]] = [others[j]!, others[i]!];
  }
  return drumFaces(face(winner), (offset) => face(others[(offset + others.length) % others.length]!));
}
const anyTeam = (not?: string | null) => {
  const pool = TEAMS.filter((t) => t.id !== not);
  return pool[Math.floor(Math.random() * pool.length)]!.id;
};

/**
 * Classic's team drum for a server-decided spin. It starts turning in the tap; the server's team goes onto
 * the landing face while that face is still out of sight. If the answer is late the drum goes round again.
 */
export function useTeamDrum(held: string | null, onLand: () => void) {
  const [drum, setDrum] = useState(() => ({ key: 0, id: 0, faces: [] as SpinStripItem[], idle: teamDrum(anyTeam()) }));
  const [phase, setPhase] = useState<'idle' | 'spinning' | 'landed'>('idle');
  const [pressed, setPressed] = useState(false);
  const live = useRef({ held, onLand, busy: false, alive: true, at: 0, goal: '', answer: undefined as string | null | undefined });
  live.current.held = held;
  live.current.onLand = onLand;
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const now = live.current;
    now.alive = true;
    return () => {
      now.alive = false;
      timers.current.forEach((id) => window.clearTimeout(id));
      stopWheelSpinSound();
    };
  }, []);

  /** A fresh drum reading TEAM again. */
  const reset = useCallback(() => setDrum((d) => ({ ...d, key: d.key + 1, id: 0, faces: [] })), []);
  useEffect(() => {
    if (!held && !live.current.busy) reset();
  }, [held, reset]);

  const turn = useCallback((team: string) => {
    live.current.goal = team;
    live.current.at = performance.now();
    setDrum((d) => ({ ...d, id: d.id + 1, faces: teamDrum(team) }));
    startWheelSpinSound(WHEEL_SPIN_DURATION_MS);
  }, []);

  const stop = useCallback(() => {
    stopWheelSpinSound();
    live.current.busy = false;
    setPhase('idle');
    if (!live.current.held) reset();
  }, [reset]);

  const spin = useCallback(
    (ask: () => Promise<string | null>, press: () => void = playSpinPressSound) => {
      const now = live.current;
      if (now.busy) return;
      now.busy = true;
      now.answer = undefined;
      const still = getPrefersReducedMotion();
      setPressed(true);
      timers.current.push(window.setTimeout(() => setPressed(false), 250));
      setPhase('spinning');
      hapticMedium();
      press();
      if (!still) turn(anyTeam(now.held));
      void ask().then((team) => {
        if (!now.alive) return;
        now.answer = team;
        if (still) {
          if (team) turn(team);
          else stop();
        } else if (team && team !== now.goal && canRetargetDrum(performance.now() - now.at, WHEEL_SPIN_DURATION_MS)) {
          now.goal = team;
          setDrum((d) => ({ ...d, faces: teamDrum(team) }));
        }
      });
    },
    [stop, turn],
  );

  const locked = useCallback(() => {
    const now = live.current;
    if (now.answer === null) return stop();
    if (now.answer !== now.goal) return turn(now.answer ?? anyTeam(now.goal));
    playReelFinalLockSound();
    hapticHeavy();
    setPhase('landed');
    timers.current.push(
      window.setTimeout(() => {
        now.busy = false;
        setPhase('idle');
        now.onLand();
      }, HOLD_MS),
    );
  }, [stop, turn]);

  return { drum, phase, pressed, spin, locked, plate: held && phase !== 'spinning' ? face(held) : null };
}

/* ---------- The scoreboard ---------- */

export function TeamBoard({ reel, picks, hint }: { reel: ReturnType<typeof useTeamDrum>; picks: number; hint: string | null }) {
  const { drum, phase, plate } = reel;
  const state = `${!plate && phase === 'idle' ? ' is-pristine' : ''}${phase === 'spinning' ? ' is-spinning' : ''}${phase === 'landed' ? ' is-landed' : ''}`;
  return (
    <div className={`cj cj--v7${state}`}>
      <div className="cjs" aria-hidden>
        <span className="cjs__glow" />
        <span className="cjs__cable cjs__cable--l" />
        <span className="cjs__cable cjs__cable--r" />
        <span className="cjs__crown" />
        <span className="cjs__side cjs__side--l" />
        <span className="cjs__side cjs__side--r" />
        <span className="cjs__frame" />
        <span className="cjs__screen" />
        <span className="cjs__bulbs cjs__bulbs--top" />
        <span className="cjs__bulbs cjs__bulbs--bottom" />
        <span className="cjs__led" />
        <span className="cjs__sweep cjs__sweep--team" />
      </div>
      <span className="cj__logo" aria-hidden>
        1B RUN
      </span>
      {hint ? (
        <p className="cj__headline cj__headline--ribbon cj__headline--hint" aria-live="polite">
          <span key={hint}>{hint}</span>
        </p>
      ) : (
        <p className="cj__headline cj__headline--ribbon fd-picks" aria-label={`${picks} of 5 starters signed`}>
          <span aria-hidden>Picks {picks}/5</span>
          <span className="cjs__pips" aria-hidden>
            {POSITIONS.map((p, i) => (
              <i key={p} className={i < picks ? 'is-on' : undefined} />
            ))}
          </span>
        </p>
      )}
      <div
        className={`cj__panel cj__panel--team${plate ? ' is-team' : ''}${phase === 'spinning' ? ' is-live' : ''}${phase === 'landed' ? ' is-locked' : ''}`}
        style={plate ? ({ '--team-accent': plate.background, '--team-ink': plate.color } as CSSProperties) : undefined}
      >
        <DrumReel
          key={drum.key}
          variant="team"
          faces={drum.faces}
          idleFaces={drum.idle}
          readyLabel="TEAM"
          spinId={drum.id}
          durationMs={WHEEL_SPIN_DURATION_MS}
          plate={plate}
          reduceMotion={getPrefersReducedMotion()}
          haptics
          onLocked={reel.locked}
        />
      </div>
    </div>
  );
}

/** Classic's SPIN cap. `instant` fires on the way down, so the drum and its sound start in the touch. */
export function Cap({ children, onPress, instant = false, off = false, down = false, long = false }: { children: ReactNode; onPress: () => void; instant?: boolean; off?: boolean; down?: boolean; long?: boolean }) {
  const fromPointer = useRef(false);
  return (
    <button
      type="button"
      className={`cj__spin${off ? ' is-off' : ''}${down ? ' is-down' : ''}${long ? ' is-long' : ''}`}
      disabled={off}
      onPointerDown={(e) => {
        if (!instant || e.button !== 0) return;
        e.preventDefault();
        fromPointer.current = true;
        onPress();
      }}
      onPointerCancel={() => {
        fromPointer.current = false;
      }}
      onClick={() => {
        if (fromPointer.current) fromPointer.current = false;
        else onPress();
      }}
    >
      <span className="cj__spin-burst" aria-hidden />
      <span className="cj__spin-well" aria-hidden />
      <span className="cj__spin-side" aria-hidden />
      <span className="cj__spin-cap">
        <span className="cj__spin-body" aria-hidden />
        <span className="cj__spin-label">{children}</span>
      </span>
    </button>
  );
}

/* ---------- The five ---------- */

export function CourtSeat({ slot, card, state, landing, onTap }: { slot: Slot; card?: Card; state: 'idle' | 'from' | 'target' | 'off'; landing: boolean; onTap: () => void }) {
  return (
    <div className={`draft-hub-court__seat draft-hub-court__seat--${slot.toLowerCase()} is-${state}`}>
      <button
        type="button"
        className={`draft-hub-court__slot ${card ? 'is-filled' : 'is-empty'}${state === 'target' ? ' is-target' : ''}${state === 'from' ? ' is-moving' : ''}`}
        onClick={onTap}
        aria-label={card ? `${slotName(slot)}: ${card.n}, ${short(card.c)}` : `${slotName(slot)}: open`}
      >
        <ArenaJersey position={slot} playerName={card?.n ?? null} colors={card ? getTeamColors(card.t) : null} flipped={Boolean(card)} landing={landing} />
      </button>
      <span className={`draft-hub-court__seat-pos${card ? '' : ' is-empty'}`} aria-hidden>
        {slot}
      </span>
      {card ? (
        <b className="fd-tag" aria-hidden>
          {short(card.c)}
        </b>
      ) : null}
    </div>
  );
}
