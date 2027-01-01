'use client';

import { memo, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import gsap from 'gsap';
import { clearFranError, type Failure, type Ratings } from '@/lib/franchise/store';
import { RATING_NAMES, RATING_SHORT } from '@/lib/franchise/format';
import { playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';

const SHIELD = 'M32 2 59 9V34C59 50 47 60 32 66 17 60 5 50 5 34V9Z';

/** A team's mark: its colors and its letters on a struck shield. */
export const Crest = memo(function Crest({ team, className = '' }: { team: string; className?: string }) {
  const { primary, accent } = getTeamColors(team);
  const edge = accent.toLowerCase() === primary.toLowerCase() ? '#ffffff' : accent;
  return (
    <svg className={`fg-crest ${className}`} viewBox="0 0 64 68" aria-hidden>
      <path d={SHIELD} fill={primary} stroke="#fff" strokeOpacity="0.92" strokeWidth="3" strokeLinejoin="round" />
      <path d="M32 2 59 9V34Q32 40 5 34V9Z" fill="#fff" fillOpacity="0.13" />
      <path d={SHIELD} fill="none" stroke={edge} strokeWidth="2.4" strokeLinejoin="round" transform="translate(4.2 4.3) scale(0.869)" />
      <text x="32" y="39.5" textAnchor="middle" fill={contrastOnPrimary(primary)}>
        {team}
      </text>
    </svg>
  );
});

/** A figure that runs to its next value. Text is written by hand, so a re-render never cuts a count short. */
export const Count = memo(function Count({
  value,
  format,
  className,
  seconds = 0.8,
  from,
}: {
  value: number;
  format: (n: number) => string;
  className?: string;
  seconds?: number;
  /** Where the very first count starts. Without it the first value simply shows. */
  from?: number;
}) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(from ?? value);
  const fmt = useRef(format);
  fmt.current = format;
  const first = useRef(format(from ?? value));
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || shown.current === value) return;
    if (getPrefersReducedMotion()) {
      shown.current = value;
      node.textContent = fmt.current(value);
      return;
    }
    const v = { n: shown.current };
    const tween = gsap.to(v, {
      n: value,
      duration: seconds,
      ease: 'power2.out',
      onUpdate: () => {
        shown.current = v.n;
        node.textContent = fmt.current(v.n);
      },
      onComplete: () => {
        shown.current = value;
        node.textContent = fmt.current(value);
      },
    });
    return () => {
      tween.kill();
    };
  }, [value, seconds]);
  return (
    <span ref={el} className={className} suppressHydrationWarning>
      {first.current}
    </span>
  );
});

/** The one orange button at the foot of a screen. */
export function Go({
  children,
  onClick,
  disabled = false,
  busy = false,
  quiet = false,
  className = '',
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** The action makes its own sound. */
  quiet?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`rv-btn fg-go ${className}`}
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={() => {
        hapticMedium();
        if (!quiet) playUiConfirmSound();
        onClick();
      }}
    >
      {busy ? <i className="fg-wait" aria-label="Working" /> : children}
    </button>
  );
}

const PROBLEMS: Record<Failure, string> = {
  network: 'No connection. Your franchise is saved, so try again.',
  rejected: 'That didn’t go through. Here’s where you left off.',
  insufficient_coins: 'You don’t have enough coins for a new franchise.',
  unavailable: 'Franchise isn’t available right now.',
};

export function Problem({ error }: { error: Failure | null }) {
  if (!error) return null;
  return (
    <button type="button" className="fg-problem" role="alert" onClick={clearFranError}>
      {PROBLEMS[error]}
    </button>
  );
}

/** Five ratings as short bars. `was` ghosts the value before a change. */
export function Strength({ r, long = false }: { r: Ratings | null; long?: boolean }) {
  return (
    <ul className={`fg-str${long ? ' is-long' : ''}`}>
      {RATING_SHORT.map((k, i) => {
        const v = r?.[i] ?? 0;
        return (
          <li key={k} style={{ '--v': Math.max(0, Math.min(1, (v - 30) / 65)) } as CSSProperties} aria-label={`${RATING_NAMES[i]} ${v || 'not set'}`}>
            <span>{long ? RATING_NAMES[i] : k}</span>
            <b>{v || '–'}</b>
            <i aria-hidden />
          </li>
        );
      })}
    </ul>
  );
}

export function CloseButton({ onClick, label = 'Save and leave' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="fg-x" onClick={onClick} aria-label={label}>
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d="M5.500 5.500 18.500 18.500M18.500 5.500 5.500 18.500" />
      </svg>
    </button>
  );
}
