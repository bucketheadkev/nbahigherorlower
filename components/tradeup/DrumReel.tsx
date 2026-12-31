'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { hapticSelection } from '@/lib/tradeup/haptics';
import {
  DRUM_FACES,
  DRUM_TRAVEL,
  SPIN_SETTLE_MS,
  settlePosition,
  spinPosition,
  spinSpeed,
  spinTicks,
} from '@/lib/tradeup/spinCurve';
import type { SpinStripItem } from './SpinReel';

/** The face that stops in the window. */
export const DRUM_LAND_SLOT = DRUM_TRAVEL % DRUM_FACES;

const STEP = 360 / DRUM_FACES;
/** The new labels go on once the drum is at full speed. */
const RELABEL_AT = 0.2;
/** A server answer can still change the landing face while it is this many faces away. */
const RETARGET_FACES = 4;
/** Clicks felt in the hand: the last few, where they can be told apart. */
const HAPTIC_TICKS = 6;

const turn = (faces: number) => `rotateX(${(-faces * STEP).toFixed(3)}deg)`;

/** Whether the landing face of a spin started `elapsedMs` ago is still out of sight. */
export function canRetargetDrum(elapsedMs: number, durationMs: number): boolean {
  return elapsedMs < durationMs && DRUM_TRAVEL - spinPosition(elapsedMs / durationMs) > RETARGET_FACES;
}

/** Lay `around` onto the drum so that `winner` stops in the window. */
export function drumFaces(winner: SpinStripItem, around: (offset: number) => SpinStripItem): SpinStripItem[] {
  return Array.from({ length: DRUM_FACES }, (_, slot) => {
    let offset = slot - DRUM_LAND_SLOT;
    if (offset > DRUM_FACES / 2) offset -= DRUM_FACES;
    return offset === 0 ? winner : around(offset);
  });
}

let motionCache: { drum: Keyframe[]; blur: Keyframe[] } | null = null;
/** Sampled once: the drum's turn and the streaks that come with speed. */
function spinMotion() {
  if (motionCache) return motionCache;
  const samples = 72;
  const drum: Keyframe[] = [];
  const blur: Keyframe[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const u = i / samples;
    drum.push({ transform: turn(spinPosition(u)) });
    blur.push({ opacity: Math.max(0, spinSpeed(u) - 0.25) / 0.75 });
  }
  motionCache = { drum, blur };
  return motionCache;
}

/** The pointer is kicked by every edge and falls back before the next one. */
function flapMotion(durationMs: number): Keyframe[] {
  const ticks = spinTicks();
  const frames: Keyframe[] = [{ transform: 'rotate(0deg)', offset: 0 }];
  ticks.forEach((at, i) => {
    const next = ticks[i + 1] ?? 1;
    const back = Math.min(at + 110 / durationMs, at + (next - at) * 0.82);
    frames.push({ transform: 'rotate(26deg)', offset: at });
    frames.push({ transform: 'rotate(0deg)', offset: back });
  });
  frames.push({ transform: 'rotate(0deg)', offset: 1 });
  return frames;
}

interface DrumReelProps {
  variant: 'team' | 'era';
  /** The labels around the drum for this spin; `DRUM_LAND_SLOT` is the winner. */
  faces: SpinStripItem[];
  /** What the drum shows before its first spin. */
  idleFaces: SpinStripItem[];
  /** Front label before the first spin (TEAM / ERA). */
  readyLabel: string;
  /** 0 until this drum has a spin to run. */
  spinId: number;
  durationMs: number;
  /** Stopped, or holding a value from before: the plate is up. */
  plate: SpinStripItem | null;
  reduceMotion?: boolean;
  /** Feel the last clicks (one drum at a time). */
  haptics?: boolean;
  onLocked?: () => void;
}

/**
 * One Team / Era reel: a real cylinder of labels turning in 3D behind the glass. A spin is a single
 * compositor animation. When it locks, the winning label comes forward as a plate that fills the window.
 */
export const DrumReel = memo(function DrumReel({
  variant,
  faces,
  idleFaces,
  readyLabel,
  spinId,
  durationMs,
  plate,
  reduceMotion = false,
  haptics = false,
  onLocked,
}: DrumReelProps) {
  const drumRef = useRef<HTMLDivElement | null>(null);
  const blurRef = useRef<HTMLSpanElement | null>(null);
  const flapRef = useRef<HTMLSpanElement | null>(null);
  const live = useRef({ onLocked, durationMs, haptics });
  live.current = { onLocked, durationMs, haptics };

  // The label in the window when a spin begins stays on the drum until it has turned away.
  const shownRef = useRef<SpinStripItem | null>(plate);
  useEffect(() => {
    if (plate) shownRef.current = plate;
  }, [plate]);
  const [relabeled, setRelabeled] = useState(0);
  const launchFaces = useMemo(
    () => {
      const front: SpinStripItem = shownRef.current ?? { label: readyLabel };
      return idleFaces.map((item, slot) => (slot === 0 ? front : item));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [idleFaces, readyLabel, spinId],
  );
  const labels = spinId > 0 && relabeled === spinId && faces.length ? faces : launchFaces;
  const frontIsReady = labels === launchFaces && !shownRef.current;

  useLayoutEffect(() => {
    const drum = drumRef.current;
    if (!drum || spinId <= 0) return;
    const { durationMs: ms, haptics: feel } = live.current;
    const stop = turn(DRUM_TRAVEL);
    drum.style.transform = stop;
    if (reduceMotion) {
      setRelabeled(spinId);
      live.current.onLocked?.();
      return;
    }

    const motion = spinMotion();
    const running = [
      drum.animate(motion.drum, { duration: ms, fill: 'forwards' }),
      blurRef.current?.animate(motion.blur, { duration: ms }),
      flapRef.current?.animate(flapMotion(ms), { duration: ms }),
    ];
    const timers = [
      window.setTimeout(() => setRelabeled(spinId), ms * RELABEL_AT),
      window.setTimeout(() => {
        const settle = Array.from({ length: 9 }, (_, i) => ({ transform: turn(DRUM_TRAVEL + settlePosition(i / 8)) }));
        running.push(drum.animate(settle, { duration: SPIN_SETTLE_MS }));
        live.current.onLocked?.();
      }, ms),
    ];
    if (feel) {
      for (const at of spinTicks().slice(-HAPTIC_TICKS)) {
        timers.push(window.setTimeout(() => void hapticSelection(), at * ms));
      }
    }
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      running.forEach((anim) => anim?.cancel());
    };
  }, [reduceMotion, spinId]);

  return (
    <div className={`barrel-reel barrel-reel--${variant} drum${plate ? ' has-plate' : ''}${spinId > 0 ? '' : ' is-idle'}`}>
      <div className="drum__axle" aria-hidden={Boolean(plate)}>
        <div ref={drumRef} className="drum__body">
          {labels.map((item, slot) => (
            <div
              key={slot}
              className={`drum__face${slot === 0 && frontIsReady ? ' is-ready' : ''}`}
              style={{ '--slot': slot, background: item.background, color: item.color } as CSSProperties}
              data-len={item.label.length}
              aria-hidden={slot !== 0 || !frontIsReady}
            >
              <span>{item.label}</span>
            </div>
          ))}
        </div>
      </div>
      <span ref={blurRef} className="drum__blur" aria-hidden />
      <span className="drum__shade" aria-hidden />
      {plate ? (
        <div
          className={`barrel-card barrel-card--${variant} drum__plate ${spinId > 0 ? 'is-winner' : 'is-hold'}`}
          style={{ background: plate.background, color: plate.color }}
          data-len={plate.label.length}
        >
          {plate.label}
        </div>
      ) : null}
      <span ref={flapRef} className="drum__flap" aria-hidden />
    </div>
  );
});
