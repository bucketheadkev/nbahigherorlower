'use client';

import { type CSSProperties, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { eraShortLabel, listValidSpinPairs, type DecadeEra } from '@/lib/tradeup/billionDollar';
import { uniqueTeams } from '@/lib/tradeup/rerollPair';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { DRUM_TRAVEL, FIRST_REEL_MS, SPIN_MS, SPIN_SETTLE_MS, settlePosition, spinPosition } from '@/lib/tradeup/spinCurve';
import { playH2HOppLandSound, playH2HOppSpinSound, playH2HRevealSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import type { TeamInfo } from '@/lib/tradeup/types';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import type { H2HOppSpin } from '@/lib/multiplayer/h2hTurnControl';
import { ArenaJersey } from '../../draft/ArenaJersey';

const SLOTS: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const REVEAL_MS = 2800;
/** Past the opponent's deadline by this much, the panel reads as reconnecting. */
const STALL_MS = 2500;

let teamCache: TeamInfo[] | null = null;
function allTeams(): TeamInfo[] {
  if (!teamCache) teamCache = uniqueTeams(listValidSpinPairs());
  return teamCache;
}

function teamById(id: string): TeamInfo | null {
  return allTeams().find((t) => t.id === id) ?? null;
}

const ERA_LABELS = ['1960s', '1970s', '1980s', '1990s', '2000s', '2010s', '2020s'];

function eraLabel(era: string): string {
  return ERA_LABELS.includes(era) ? eraShortLabel(era as DecadeEra) : era.toUpperCase();
}

interface ReelFace {
  label: string;
  fill?: string;
  ink?: string;
}

function teamFace(teamId: string, fallbackName = ''): ReelFace {
  const team = teamById(teamId);
  const colors = getTeamColors(teamId);
  return {
    label: (team?.name ?? fallbackName.split(/\s+/).pop() ?? teamId).toUpperCase(),
    fill: colors.primary,
    ink: contrastOnPrimary(colors.primary),
  };
}

/** `n` labels to fly past, never the same one twice running. */
function fillerFaces(kind: 'team' | 'era', n: number): ReelFace[] {
  if (kind === 'era') {
    const from = Math.floor(Math.random() * ERA_LABELS.length);
    return Array.from({ length: n }, (_, i) => ({ label: eraLabel(ERA_LABELS[(from + i) % ERA_LABELS.length]!) }));
  }
  const teams = [...allTeams()];
  for (let i = teams.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [teams[i], teams[j]] = [teams[j]!, teams[i]!];
  }
  return Array.from({ length: n }, (_, i) => teamFace(teams[i % teams.length]!.id));
}

/** One label above the start and one below the stop, so neither the pull back nor the settle shows a gap. */
const STRIP = DRUM_TRAVEL + 3;
const stripAt = (pos: number) => `translate3d(0, ${((-(1 + pos) / STRIP) * 100).toFixed(4)}%, 0)`;

/** The spin's own motion (lib/tradeup/spinCurve.ts), settle included, as one animation. */
function reelFrames(ms: number): Keyframe[] {
  const total = ms + SPIN_SETTLE_MS;
  const turn = Array.from({ length: 61 }, (_, i) => ({ transform: stripAt(spinPosition(i / 60)), offset: ((i / 60) * ms) / total }));
  const rest = Array.from({ length: 8 }, (_, i) => ({
    transform: stripAt(DRUM_TRAVEL + settlePosition((i + 1) / 8)),
    offset: Math.min(1, (ms + ((i + 1) / 8) * SPIN_SETTLE_MS) / total),
  }));
  return [...turn, ...rest];
}

/**
 * One small reel. A spin is a single strip that starts on what was showing and stops on the real result; the
 * label is only swapped for the plain one once it has come to rest, so nothing on it ever jumps.
 */
const MiniReel = memo(function MiniReel({
  kind,
  face,
  spinId,
  spinMs,
  startedAt,
  dropKey,
}: {
  kind: 'team' | 'era';
  face: ReelFace | null;
  /** Set while this reel is turning; `face` is then where it stops. */
  spinId: string | null;
  spinMs: number;
  startedAt: number;
  /** Changes when the board changed without a spin to show. */
  dropKey: number;
}) {
  const strip = useRef<HTMLSpanElement>(null);
  const blank = kind === 'team' ? 'TEAM' : 'ERA';
  const shown = useRef<ReelFace | null>(face);
  const cells = useMemo(() => {
    if (!spinId || !face) return null;
    const fill = fillerFaces(kind, DRUM_TRAVEL + 1);
    // Lead, the label that was up, the ones going by, the result, and one past it.
    return [fill[0]!, shown.current ?? { label: blank }, ...fill.slice(1, DRUM_TRAVEL), face, fill[DRUM_TRAVEL]!];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spinId]);
  useEffect(() => {
    if (!spinId) shown.current = face;
  }, [face, spinId]);

  useLayoutEffect(() => {
    if (!spinId || !strip.current) return undefined;
    const run = strip.current.animate(reelFrames(spinMs), { duration: spinMs + SPIN_SETTLE_MS, easing: 'linear', fill: 'both' });
    run.currentTime = Math.max(0, performance.now() - startedAt);
    return () => run.cancel();
  }, [spinId, spinMs, startedAt]);

  const cell = (item: ReelFace, i: number) => (
    <span
      key={i}
      className="h2h-live__cell"
      style={item.fill ? ({ background: item.fill, color: item.ink } as CSSProperties) : undefined}
    >
      {item.label}
    </span>
  );
  const set = face && !cells;
  return (
    <span
      className={`h2h-live__reel h2h-live__reel--${kind}${set ? ' is-set' : ''}${set && face.fill ? ' is-team' : ''}${cells ? ' is-spinning' : ''}`}
      style={set && face.fill ? ({ '--mr-fill': face.fill, '--mr-ink': face.ink } as CSSProperties) : undefined}
    >
      {cells ? (
        <span key={spinId} ref={strip} className="h2h-live__strip" style={{ transform: stripAt(0) }}>
          {cells.map(cell)}
        </span>
      ) : (
        <span key={dropKey} className={`h2h-live__cell is-hold${dropKey > 0 && face ? ' is-drop' : ''}`}>
          {face ? face.label : blank}
        </span>
      )}
    </span>
  );
});

interface H2HOpponentLiveProps {
  opponentName: string;
  opponentIsAI: boolean;
  picks: Array<{ position: H2HPosition; selection: H2HPickSelection }>;
  myTurn: boolean;
  /** Server-confirmed: the opponent holds the turn. */
  onClock: boolean;
  phase: 'spin' | 'pick' | null;
  /** Their reels, from the moment they really start. */
  opponentSpinStart?: H2HOppSpin | null;
  /** Their landed team / era while they hold the clock. */
  opponentSpin: { teamId: string; teamName: string; era: string } | null;
  /** Local-clock deadline (ms) of the current turn. */
  deadline: number | null;
  done: boolean;
  /** Opponent has finished their seats for this round. */
  ready?: boolean;
  reduceMotion: boolean;
}

interface Reveal {
  key: string;
  position: H2HPosition;
  selection: H2HPickSelection;
}

/**
 * Compact live strip under the jumbotron: the opponent's own Team / Era reels and their five,
 * filled in team colors with initials as they draft. Always on; lit while they hold the clock.
 */
export function H2HOpponentLive({
  opponentName,
  opponentIsAI,
  picks,
  myTurn,
  onClock,
  opponentSpinStart = null,
  opponentSpin,
  deadline,
  done,
  ready = false,
  reduceMotion,
}: H2HOpponentLiveProps) {
  const seen = useRef<Set<string>>(new Set(picks.map((p) => `${p.position}:${p.selection.playerId}`)));
  const queue = useRef<Reveal[]>([]);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [lastPick, setLastPick] = useState<H2HPickSelection | null>(null);
  /** Their last landed spin, kept on the reels after their turn ends until the pick reveal lands. */
  const [heldSpin, setHeldSpin] = useState<{ teamId: string; teamName: string; era: string } | null>(null);
  const [stalled, setStalled] = useState(false);
  /** The spin on the reels right now, and which of them have stopped. */
  const [run, setRun] = useState<H2HOppSpin | null>(null);
  const [teamStopped, setTeamStopped] = useState(false);
  const [drops, setDrops] = useState(0);

  // Rematch / fresh match: drop stale reveals and held reels if the board wiped.
  const pickSig = picks.map((p) => `${p.position}:${p.selection.playerId}`).join('|');
  useEffect(() => {
    if (picks.length > 0) return;
    seen.current = new Set();
    queue.current = [];
    setReveal(null);
    setLastPick(null);
    setHeldSpin(null);
    setRun(null);
  }, [picks.length, pickSig]);

  useEffect(() => {
    for (const p of picks) {
      const key = `${p.position}:${p.selection.playerId}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      queue.current.push({ key, position: p.position, selection: p.selection });
    }
    if (!reveal && queue.current.length) setReveal(queue.current.shift()!);
  }, [picks, reveal]);

  useEffect(() => {
    if (!reveal) return;
    setLastPick(reveal.selection);
    setHeldSpin(null);
    playH2HRevealSound();
    hapticLight();
    const t = window.setTimeout(() => setReveal(null), reduceMotion ? 1800 : REVEAL_MS);
    return () => window.clearTimeout(t);
  }, [reveal, reduceMotion]);

  // Simultaneous rounds: the opponent can be drafting while I am also on the clock.
  const theirClock = onClock && !done && !ready;
  const stallEligible = theirClock && !myTurn;
  useEffect(() => {
    if (!stallEligible || deadline == null) {
      setStalled(false);
      return;
    }
    const check = () => setStalled(Date.now() - deadline > STALL_MS);
    check();
    const id = window.setInterval(check, 1000);
    return () => window.clearInterval(id);
  }, [deadline, stallEligible]);

  // Their reels turn when theirs really do, for as long as theirs do, onto the board theirs stop on.
  const liveSpin = theirClock ? opponentSpin : null;
  const liveKey = liveSpin ? `${liveSpin.teamId}:${liveSpin.era}` : null;
  const liveKeyRef = useRef(liveKey);
  liveKeyRef.current = liveKey;
  /** The board on the reels, however it got there. */
  const boardKey = useRef(liveKey);
  // Turn over: landing on the same board next time is still a new one. Above the start below, which may share a commit.
  useEffect(() => {
    if (!liveKey) boardKey.current = null;
  }, [liveKey]);
  const startRef = useRef(opponentSpinStart);
  startRef.current = opponentSpinStart;
  const startId = opponentSpinStart?.id ?? null;
  useEffect(() => {
    const next = startRef.current;
    if (!next) return undefined;
    const key = `${next.teamId}:${next.era}`;
    // Arrived after the server already showed this board: it is over.
    if (liveKeyRef.current === key && boardKey.current === key) return undefined;
    const gone = performance.now() - next.at;
    // An old spin handed back at the start of a new round: the server's board says what is up now.
    if (gone >= SPIN_MS) return undefined;
    const pair = { teamId: next.teamId, teamName: next.teamName, era: next.era };
    boardKey.current = key;
    setTeamStopped(false);
    setDrops(0);
    setRun(next);
    const stopSound = playH2HOppSpinSound(gone);
    const teamAt = (next.eraReel ? FIRST_REEL_MS : SPIN_MS) + SPIN_SETTLE_MS - gone;
    const timers = [
      window.setTimeout(() => setTeamStopped(true), Math.max(0, teamAt)),
      window.setTimeout(() => {
        setHeldSpin(pair);
        setRun((r) => (r === next ? null : r));
      }, SPIN_MS + SPIN_SETTLE_MS - gone),
    ];
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      stopSound();
      setRun((r) => (r === next ? null : r));
    };
  }, [startId]);

  // The server's board. Normally it is the one the reels just stopped on; if no spin was seen, it drops in.
  useEffect(() => {
    if (!liveSpin || !liveKey) return;
    setHeldSpin(liveSpin);
    if (boardKey.current === liveKey) return;
    boardKey.current = liveKey;
    setRun(null);
    setDrops((n) => n + 1);
    playH2HOppLandSound();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey]);


  // Reels show only the opponent's own results: their spin, held until the pick reveal lands, then their latest
  // pick. While they think about the next one the reels are blank. Never the local player's board.
  const source =
    run ?? heldSpin ?? liveSpin ?? (!theirClock && lastPick ? { teamId: lastPick.teamId, teamName: lastPick.teamName, era: lastPick.era } : null);
  const teamFaceNow = useMemo(
    () => (source ? teamFace(source.teamId, source.teamName) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source?.teamId, source?.teamName],
  );
  const eraFaceNow = useMemo(() => (source ? { label: eraLabel(source.era) } : null), [source?.era]); // eslint-disable-line react-hooks/exhaustive-deps
  const moving = run && !reduceMotion ? run : null;
  const bySlot = new Map(picks.map((p) => [p.position, p.selection]));
  const status = done
    ? 'FINAL'
    : stalled
      ? 'RECONNECTING'
      : ready
        ? 'READY'
        : run
          ? 'SPINNING'
          : theirClock && (heldSpin || liveSpin)
            ? 'PICKING'
            : theirClock
              ? 'THINKING'
            : myTurn
              ? 'WATCHING'
              : 'UP NEXT';
  const revealColors = reveal ? getTeamColors(reveal.selection.teamId) : null;

  return (
    <section
      className={`h2h-live${theirClock ? ' is-live' : ' is-idle'}${ready && !done ? ' is-ready' : ''}${
        stalled ? ' is-stalled' : ''
      }${reveal ? ' is-revealing' : ''}${reduceMotion ? ' is-still' : ''}`}
      aria-label={`${opponentName}, opponent`}
    >
      <span className="h2h-live__glow" aria-hidden />
      <div className="h2h-live__left">
        <p className="h2h-live__who">
          <i className="h2h-live__dot" aria-hidden />
          <strong>{opponentName}</strong>
          <em role="status">{status}</em>
        </p>
        <div className="h2h-live__reels" aria-hidden>
          <MiniReel
            kind="team"
            face={teamFaceNow}
            spinId={moving?.team && !teamStopped ? moving.id : null}
            spinMs={moving?.eraReel ? FIRST_REEL_MS : SPIN_MS}
            startedAt={moving?.at ?? 0}
            dropKey={drops}
          />
          <MiniReel
            kind="era"
            face={eraFaceNow}
            spinId={moving?.eraReel ? moving.id : null}
            spinMs={SPIN_MS}
            startedAt={moving?.at ?? 0}
            dropKey={drops}
          />
        </div>
        {reveal && revealColors ? (
          <div
            key={reveal.key}
            className={`h2h-live__drafted${reveal.selection.name.length > 14 ? ' is-long' : ''}`}
            style={
              {
                '--dr-fill': revealColors.primary,
                '--dr-accent': revealColors.accent,
                '--dr-ink': contrastOnPrimary(revealColors.primary),
              } as CSSProperties
            }
            role="status"
            aria-live="polite"
          >
            <span className="h2h-live__drafted-pos">{reveal.position}</span>
            <span className="h2h-live__drafted-copy">
              <strong>{reveal.selection.name}</strong>
              <small>
                {(teamById(reveal.selection.teamId)?.name ?? reveal.selection.teamName).toUpperCase()} ·{' '}
                {eraLabel(reveal.selection.era)}
              </small>
            </span>
          </div>
        ) : null}
      </div>
      <ol className="h2h-live__five" aria-label={`${opponentName}'s five`}>
        {SLOTS.map((slot) => {
          const sel = bySlot.get(slot) ?? null;
          const colors = sel ? getTeamColors(sel.teamId) : null;
          const landing = reveal?.position === slot;
          return (
            <li
              key={slot}
              className={`h2h-live__seat${sel ? ' is-filled' : ''}${landing ? ' is-landing' : ''}`}
              aria-label={sel ? `${slot}: ${sel.name}` : `${slot}: open`}
            >
              <span className="h2h-live__shirt">
                <ArenaJersey
                  position={slot}
                  playerName={sel?.name ?? null}
                  colors={colors ? { primary: colors.primary, accent: colors.accent } : null}
                  landing={landing && !reduceMotion}
                />
              </span>
              <span className="h2h-live__pos">{slot}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
