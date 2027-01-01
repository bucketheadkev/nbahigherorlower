'use client';

import { memo, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import gsap from 'gsap';
import { clearFranError, type Card, type Failure, type Pos, type Ratings } from '@/lib/franchise/store';
import { RATING_NAMES, RATING_SHORT } from '@/lib/franchise/format';
import { hapticMedium } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { ArenaJersey } from '../draft/ArenaJersey';
import { playTap } from './franchiseAudio';

/** A team's mark: one solid block of its color with its letters. */
export const TeamTile = memo(function TeamTile({ team, className = '' }: { team: string; className?: string }) {
  const { primary } = getTeamColors(team);
  return (
    <svg className={`fg-tile ${className}`} viewBox="0 0 64 48" aria-hidden>
      <rect width="64" height="48" rx="8" fill={primary} />
      <text x="32" y="33" textAnchor="middle" fill={contrastOnPrimary(primary)}>
        {team}
      </text>
    </svg>
  );
});

/** The court jersey at thumbnail size: team colors, with the position where a number would be. */
export const MiniJersey = memo(function MiniJersey({ pos, card }: { pos: Pos; card?: Card }) {
  const colors = card ? getTeamColors(card.t) : null;
  return (
    <span className="fg-jersey" style={{ color: colors ? contrastOnPrimary(colors.primary) : undefined }} aria-hidden>
      <ArenaJersey position={pos} playerName={card?.n ?? null} colors={colors} />
      <b>{pos}</b>
    </span>
  );
});

/** One line that shrinks until the whole word fits its column. */
export function FitText({ text }: { text: string }) {
  const el = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    const box = node?.parentElement;
    if (!node || !box) return;
    const fit = () => {
      node.style.fontSize = '';
      node.style.transform = '';
      const room = box.clientWidth;
      if (node.offsetWidth <= room) return;
      const size = parseFloat(getComputedStyle(node).fontSize);
      node.style.fontSize = `${Math.max(9, Math.floor((size * room * 10) / node.offsetWidth) / 10)}px`;
      // The longest few names are also narrowed, as they are on a real jersey.
      if (node.offsetWidth > room) node.style.transform = `scaleX(${room / node.offsetWidth})`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, [text]);
  return (
    <span className="fg-fit">
      <span ref={el}>{text}</span>
    </span>
  );
}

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
        if (!quiet) playTap();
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

/** Five ratings as short bars. */
export function Strength({ r }: { r: Ratings | null }) {
  return (
    <ul className="fg-str">
      {RATING_SHORT.map((k, i) => {
        const v = r?.[i] ?? 0;
        return (
          <li key={k} style={{ '--v': Math.max(0, Math.min(1, (v - 30) / 65)) } as CSSProperties} aria-label={`${RATING_NAMES[i]} ${v || 'not set'}`}>
            <span>{k}</span>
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
