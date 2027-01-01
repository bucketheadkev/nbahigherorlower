'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { hubH2HModes, type H2HGameMode } from '@/lib/multiplayer/gameModes';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';

gsap.registerPlugin(useGSAP);

/** Art and rule per mode. A new mode only needs an entry here. */
const MODE_COPY: Partial<Record<H2HGameMode, { art: string; rule: string }>> = {
  classic: { art: '/images/h2h/mode-classic.jpg', rule: 'Draft five jerseys. Higher team value wins.' },
  trivia: { art: '/images/h2h/mode-trivia.jpg', rule: 'Same 10 questions. More right answers wins.' },
};

export function modeRule(id: H2HGameMode): string {
  return MODE_COPY[id]?.rule ?? '';
}

interface H2HModePickerProps {
  selected: H2HGameMode;
  onSelect: (id: H2HGameMode) => void;
  /** Native only: the Bounty rules hub. */
  onBounty?: () => void;
  onClose: () => void;
}

/** What to play with a friend: one tap picks it and closes. */
export function H2HModePicker({ selected, onSelect, onBounty, onClose }: H2HModePickerProps) {
  const root = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  const { contextSafe } = useGSAP(
    () => {
      root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
      if (getPrefersReducedMotion()) return;
      gsap.from('.vx-pick__dim', { opacity: 0, duration: 0.2, ease: 'power1.out' });
      gsap.from('.vx-pick__sheet', { yPercent: 100, duration: 0.36, ease: 'power3.out' });
    },
    { scope: root },
  );

  const close = contextSafe((then: () => void) => {
    if (closing.current) return;
    closing.current = true;
    if (getPrefersReducedMotion()) {
      then();
      return;
    }
    gsap
      .timeline({ onComplete: then })
      .to('.vx-pick__sheet', { yPercent: 100, duration: 0.22, ease: 'power2.in', overwrite: true }, 0)
      .to('.vx-pick__dim', { opacity: 0, duration: 0.22, ease: 'none', overwrite: true }, 0);
  });

  const dismiss = () => {
    hapticLight();
    playUiBackSound();
    close(onClose);
  };
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return createPortal(
    <div ref={root} className="vx-pick" role="dialog" aria-modal="true" aria-label="Modes">
      <div className="vx-pick__dim" onClick={dismiss} />
      <div className="vx-pick__sheet">
        <header>
          <h2>Modes</h2>
          <button type="button" onClick={dismiss} aria-label="Close">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <div role="radiogroup" aria-label="Modes">
          {hubH2HModes().map((mode) => (
            <button
              key={mode.id}
              type="button"
              role="radio"
              aria-checked={mode.id === selected}
              className="vx-pick__row"
              onClick={() => {
                if (closing.current) return;
                hapticMedium();
                playUiConfirmSound();
                onSelect(mode.id);
                close(onClose);
              }}
            >
              {MODE_COPY[mode.id] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={MODE_COPY[mode.id]!.art} alt="" draggable={false} />
              ) : null}
              <span>
                <strong>{mode.title}</strong>
                <small>{modeRule(mode.id) || mode.tagline}</small>
              </span>
              <i aria-hidden>
                <svg viewBox="0 0 16 16">
                  <path d="M3.5 8.4l3 3 6-6.6" />
                </svg>
              </i>
            </button>
          ))}
        </div>
        {onBounty ? (
          <button
            type="button"
            className="vx-pick__more"
            onClick={() => {
              hapticLight();
              playUiConfirmSound();
              close(onBounty);
            }}
          >
            Bounty
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="m9 5 7 7-7 7" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
