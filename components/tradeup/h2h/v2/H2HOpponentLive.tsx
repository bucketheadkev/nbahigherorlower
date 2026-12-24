'use client';

import { type CSSProperties, memo, useEffect, useMemo, useRef, useState } from 'react';
import { eraShortLabel, listValidSpinPairs, type DecadeEra } from '@/lib/tradeup/billionDollar';
import { uniqueTeams } from '@/lib/tradeup/rerollPair';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { playH2HOppSpinSound, playH2HRevealSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import type { TeamInfo } from '@/lib/tradeup/types';
import type { H2HPosition } from '@/lib/multiplayer/h2hPenalty';
import type { H2HPickSelection } from '@/lib/multiplayer/h2hState';
import { ArenaJersey } from '../../draft/ArenaJersey';

const SLOTS: H2HPosition[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const REEL_ITEMS = 12;
const REEL_MS = 1150;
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

function fillerFaces(kind: 'team' | 'era', avoid = ''): ReelFace[] {
  if (kind === 'team') {
    return allTeams()
      .filter((t) => t.name.toUpperCase() !== avoid)
      .sort(() => Math.random() - 0.5)
      .slice(0, REEL_ITEMS - 1)
      .map((t) => teamFace(t.id));
  }
  return Array.from({ length: REEL_ITEMS - 1 }, (_, i) => ({
    label: eraShortLabel(ERA_LABELS[(i * 3) % ERA_LABELS.length] as DecadeEra),
  }));
}

/** One small reel: a looping spin, a short land on the real result, or a held value. */
const MiniReel = memo(function MiniReel({
  kind,
  face,
  spinKey,
  spinning,
  reduceMotion,
}: {
  kind: 'team' | 'era';
  face: ReelFace | null;
  spinKey: string | null;
  spinning: boolean;
  reduceMotion: boolean;
}) {
  const loop = useMemo(() => {
    if (!spinning || reduceMotion) return null;
    const filler = fillerFaces(kind);
    return [...filler, ...filler.slice(0, 4)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spinning, kind]);
  const strip = useMemo(() => {
    if (!face || !spinKey || reduceMotion || spinning) return null;
    return [...fillerFaces(kind, face.label), face];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spinKey, spinning]);

  const landed = face && face.fill && !spinning ? ({ '--mr-fill': face.fill, '--mr-ink': face.ink } as CSSProperties) : undefined;
  return (
    <span
      className={`h2h-live__reel h2h-live__reel--${kind}${face && !spinning ? ' is-set' : ''}${
        face?.fill && !spinning ? ' is-team' : ''
      }${spinning ? ' is-spinning' : ''}`}
      style={landed}
    >
      {loop ? (
        <span className="h2h-live__strip is-loop">
          {loop.map((item, i) => (
            <span
              key={i}
              className="h2h-live__cell"
              style={item.fill ? ({ background: item.fill, color: item.ink } as CSSProperties) : undefined}
            >
              {item.label}
            </span>
          ))}
        </span>
      ) : strip ? (
        <span key={spinKey!} className="h2h-live__strip" style={{ '--mr-steps': REEL_ITEMS - 1 } as CSSProperties}>
          {strip.map((item, i) => (
            <span
              key={i}
              className="h2h-live__cell"
              style={item.fill ? ({ background: item.fill, color: item.ink } as CSSProperties) : undefined}
            >
              {item.label}
            </span>
          ))}
        </span>
      ) : (
        <span className="h2h-live__cell is-hold">{face ? face.label : kind === 'team' ? 'TEAM' : 'ERA'}</span>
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
  /** Opponent's own phase. Their reels spin from this, not from my clock. */
  opponentPhase?: 'spin' | 'pick' | null;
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
  opponentPhase = null,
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
  const [teamSpin, setTeamSpin] = useState<string | null>(null);
  const [eraSpin, setEraSpin] = useState<string | null>(null);

  // Rematch / fresh match: drop stale reveals and held reels if the board wiped.
  const pickSig = picks.map((p) => `${p.position}:${p.selection.playerId}`).join('|');
  useEffect(() => {
    if (picks.length > 0) return;
    seen.current = new Set();
    queue.current = [];
    setReveal(null);
    setLastPick(null);
    setHeldSpin(null);
    setTeamSpin(null);
    setEraSpin(null);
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

  const theirSpinning = theirClock && opponentPhase === 'spin';

  // Clear stale Team / Era the moment they start a new spin — don't leave the last land up.
  useEffect(() => {
    if (theirSpinning) setHeldSpin(null);
  }, [theirSpinning]);

  // Reels show only the opponent's own results: their live spin, then that spin held until
  // the pick reveal lands, then their latest pick. Never the local player's board.
  const liveSpin = theirClock && !theirSpinning && opponentSpin ? opponentSpin : null;
  useEffect(() => {
    if (liveSpin) setHeldSpin(liveSpin);
  }, [liveSpin]);
  const shownSpin = liveSpin ?? heldSpin;
  // While they are spinning, hold blank TEAM / ERA faces — never the previous pick.
  const teamSource = theirSpinning
    ? null
    : shownSpin
      ? { teamId: shownSpin.teamId, name: shownSpin.teamName, era: shownSpin.era }
      : !theirClock && lastPick
        ? { teamId: lastPick.teamId, name: lastPick.teamName, era: lastPick.era }
        : null;
  const teamKey = liveSpin ? liveSpin.teamId : null;
  const eraKey = liveSpin ? liveSpin.era : null;
  const teamFaceNow = teamSource ? teamFace(teamSource.teamId, teamSource.name) : null;
  const eraFaceNow = teamSource ? { label: eraLabel(teamSource.era) } : null;

  // Spin only when the live value actually changes (first land or a reroll), not on remounts.
  const spunTeam = useRef<string | null>(teamKey);
  const spunEra = useRef<string | null>(eraKey);
  useEffect(() => {
    if (!teamKey || !eraKey) {
      // Turn over: the next turn's first land always spins, even onto the same values.
      spunTeam.current = null;
      spunEra.current = null;
      return;
    }
    const teamChanged = spunTeam.current !== teamKey;
    const eraChanged = spunEra.current !== eraKey;
    spunTeam.current = teamKey;
    spunEra.current = eraKey;
    if (!teamChanged && !eraChanged) return;
    const stamp = `${Date.now()}`;
    if (teamChanged) setTeamSpin(`${teamKey}:${stamp}`);
    if (eraChanged) setEraSpin(`${eraKey}:${stamp}`);
    playH2HOppSpinSound(reduceMotion ? 200 : REEL_MS);
  }, [eraKey, reduceMotion, teamKey]);

  const bySlot = new Map(picks.map((p) => [p.position, p.selection]));
  const status = done
    ? 'FINAL'
    : stalled
      ? 'RECONNECTING'
      : ready
        ? 'READY'
          : theirClock && opponentSpin && !theirSpinning
          ? 'PICKING'
          : theirClock && theirSpinning
            ? 'SPINNING'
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
          <MiniReel kind="team" face={teamFaceNow} spinKey={teamSpin} spinning={theirSpinning} reduceMotion={reduceMotion} />
          <MiniReel kind="era" face={eraFaceNow} spinKey={eraSpin} spinning={theirSpinning} reduceMotion={reduceMotion} />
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
