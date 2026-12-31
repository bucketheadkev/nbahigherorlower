'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useSound } from '@/hooks/useSound';
import { usePerkInventory } from '@/hooks/usePerkInventory';
import { useXpProfile } from '@/hooks/useXpProfile';
import { playPerkActivateSound, playPerksTraySound } from '@/lib/tradeup/gameAudio';
import { hapticMedium, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import type { PerkId } from '@/lib/tradeup/perks';
import { COINS_PERK_COST } from '@/lib/tradeup/xp';
import { RunCoinIcon } from '../xp/RunCoinIcon';

/** Every run perk, in dock order. One use each per run, separate from Team/Era rerolls. */
const RUN_PERKS: ReadonlyArray<{ id: PerkId; name: readonly [string, string]; line: string; art: string }> = [
  {
    id: 'double_draft',
    name: ['Double', 'Draft'],
    line: 'Draft two players from one roll.',
    art: '/images/perks/cut-double-draft.webp',
  },
  {
    id: 'xray',
    name: ['X-Ray', 'Vision'],
    line: 'See every player’s value, all run.',
    art: '/images/perks/cut-xray.webp',
  },
  {
    id: 'player_swap',
    name: ['Player', 'Swap'],
    line: 'Replace a player you drafted.',
    art: '/images/perks/cut-swap.webp',
  },
];

/** Tap to landing in the dock. ArenaPicker's X-Ray scan starts as the card lands. */
const FLIGHT_MS = 620;
const CLOSE_MS = 190;

type Phase = 'closed' | 'open' | 'closing' | 'using';

interface ClassicPerksBarProps {
  /** Perks already spent this run (persists after the effect ends). */
  used: Partial<Record<PerkId, boolean>>;
  /** Perks currently in effect on the board. */
  active: Partial<Record<PerkId, boolean>>;
  /** Why a perk can't be used right now, as short key text (e.g. "Draft first"). */
  blocked?: Partial<Record<PerkId, string | null>>;
  /** Picks still owed by a live Double Draft. */
  doublePicksLeft?: number;
  disabled?: boolean;
  onActivate: (id: PerkId) => void;
}

/**
 * Run perks (Classic and 1v1). The dock under the player list holds the three perks themselves:
 * lit when ready, green while on, dark once used. Tapping it deals them out as cards over the
 * whole screen; the chosen card flies back into its slot and switches on.
 */
export function ClassicPerksBar({
  used,
  active,
  blocked,
  doublePicksLeft = 0,
  disabled,
  onActivate,
}: ClassicPerksBarProps) {
  const { resume } = useSound();
  const inv = usePerkInventory();
  const { coins } = useXpProfile();
  const [phase, setPhase] = useState<Phase>('closed');
  const [picked, setPicked] = useState<PerkId | null>(null);
  /** The slot a card has just landed in. */
  const [landed, setLanded] = useState<PerkId | null>(null);
  const cards = useRef<Partial<Record<PerkId, HTMLButtonElement | null>>>({});
  const slots = useRef<Partial<Record<PerkId, HTMLSpanElement | null>>>({});
  const timers = useRef<number[]>([]);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);
  const clearTimers = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);
  useEffect(() => clearTimers, [clearTimers]);

  const open = phase === 'open';

  useEffect(() => {
    if (disabled) setPhase((p) => (p === 'open' ? 'closed' : p));
  }, [disabled]);

  const show = () => {
    if (disabled || phase === 'open') return;
    clearTimers();
    void resume();
    hapticMedium();
    playPerksTraySound(true);
    setPicked(null);
    setLanded(null);
    setPhase('open');
  };

  const close = useCallback(() => {
    if (phase !== 'open') return;
    hapticTap();
    playPerksTraySound(false);
    setPhase('closing');
    later(() => setPhase('closed'), CLOSE_MS);
  }, [later, phase]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, open]);

  const use = (id: PerkId) => {
    if (phase !== 'open') return;
    void resume();
    playPerkActivateSound();
    hapticMedium();
    onActivate(id);
    const card = cards.current[id];
    const slot = slots.current[id];
    if (!card || !slot || getPrefersReducedMotion()) {
      setPhase('closed');
      setLanded(id);
      hapticSuccess();
      return;
    }
    setPicked(id);
    setPhase('using');
    const a = card.getBoundingClientRect();
    const b = slot.getBoundingClientRect();
    const at = (x: number, y: number) =>
      `translate3d(${(x - a.left - a.width / 2).toFixed(1)}px, ${(y - a.top - a.height / 2).toFixed(1)}px, 0)`;
    // Forward to the middle of the screen, a beat, then down into its slot.
    card.animate(
      [
        { transform: 'none', easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
        {
          transform: `${at(window.innerWidth / 2, a.top + a.height / 2 - 14)} scale(1.24)`,
          offset: 0.52,
          easing: 'cubic-bezier(0.6, 0, 0.9, 0.55)',
        },
        { transform: `${at(b.left + b.width / 2, b.top + b.height / 2)} scale(${(b.width / a.width).toFixed(3)})` },
      ],
      { duration: FLIGHT_MS, fill: 'forwards' },
    );
    later(() => {
      setPhase('closed');
      setLanded(id);
      hapticSuccess();
    }, FLIGHT_MS);
  };

  const on = RUN_PERKS.filter((p) => active[p.id]);
  const left = RUN_PERKS.filter((p) => !used[p.id] && !active[p.id]).length;
  const ready = RUN_PERKS.filter((p) => !used[p.id] && !active[p.id] && !blocked?.[p.id]).length;
  const summary =
    on.length > 1
      ? `${on.length} perks on`
      : on[0]?.id === 'double_draft' && doublePicksLeft > 0
        ? doublePicksLeft > 1
          ? 'Pick 2 players'
          : 'Pick 1 more'
        : on[0]
          ? `${on[0].name.join(' ')} on`
          : ready > 0
            ? `${ready} ready`
            : left > 0
              ? `${left} left`
              : 'All used';

  return (
    <div className={`pkd${on.length ? ' has-on' : ''}${left === 0 && !on.length ? ' is-spent' : ''}`}>
      <button
        type="button"
        className={`pkd__bar${phase === 'open' ? ' is-down' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={show}
      >
        <span className="pkd__side" aria-hidden />
        <span className="pkd__cap">
          <span className="pkd__copy">
            <strong>Perks</strong>
            <em>{summary}</em>
          </span>
          <span className="pkd__slots" aria-hidden>
            {RUN_PERKS.map((perk, i) => {
              // A card in flight hasn't arrived yet: its slot stays empty until it does.
              const away = phase === 'using' && picked === perk.id;
              const state = away ? 'away' : active[perk.id] ? 'on' : used[perk.id] ? 'used' : blocked?.[perk.id] ? 'wait' : 'ready';
              return (
                <span
                  key={perk.id}
                  ref={(el) => {
                    slots.current[perk.id] = el;
                  }}
                  className={`pkd__slot is-${state}${landed === perk.id ? ' is-landed' : ''}`}
                  data-perk={perk.id}
                  style={{ '--i': i } as CSSProperties}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={perk.art} alt="" width={560} height={560} decoding="async" draggable={false} />
                </span>
              );
            })}
          </span>
        </span>
      </button>

      {phase !== 'closed' && typeof document !== 'undefined'
        ? createPortal(
            <div className={`pks is-${phase}`} role="dialog" aria-modal="true" aria-label="Perks">
              <div className="pks__dim" onClick={close} />
              <div className="pks__in">
                <div className="pks__head">
                  <h2>Perks</h2>
                  <p>One use each</p>
                </div>
                <div className="pks__cards">
                  {RUN_PERKS.map((perk, i) => {
                    const isOn = Boolean(active[perk.id]);
                    const isUsed = Boolean(used[perk.id]);
                    const stock = inv[perk.id] ?? 0;
                    const reason = blocked?.[perk.id] ?? null;
                    const short = stock <= 0 && coins < COINS_PERK_COST;
                    const chosen = picked === perk.id;
                    const locked = !chosen && (Boolean(disabled) || isUsed || isOn || Boolean(reason) || short);
                    return (
                      <button
                        key={perk.id}
                        ref={(el) => {
                          cards.current[perk.id] = el;
                        }}
                        type="button"
                        className={`pkc${chosen ? ' is-chosen' : ''}${isOn && !chosen ? ' is-on' : ''}${
                          locked && !isOn ? ' is-locked' : ''
                        }`}
                        data-perk={perk.id}
                        style={{ '--i': i } as CSSProperties}
                        disabled={locked}
                        onClick={() => use(perk.id)}
                      >
                        <span className="pkc__deal">
                          <span className="pkc__glow" aria-hidden />
                          <span className="pkc__side" aria-hidden />
                          <span className="pkc__face">
                            <span className="pkc__sheen" aria-hidden />
                            <span className="pkc__art" aria-hidden>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={perk.art} alt="" width={560} height={560} draggable={false} />
                            </span>
                            <strong className="pkc__name">
                              {perk.name[0]} <span>{perk.name[1]}</span>
                            </strong>
                            <span className="pkc__line">{perk.line}</span>
                            <span className="pkc__key">
                              <span>
                                {isOn && !chosen ? (
                                  'On'
                                ) : isUsed && !chosen ? (
                                  'Used'
                                ) : reason && !chosen ? (
                                  reason
                                ) : stock > 0 ? (
                                  'Use'
                                ) : (
                                  <>
                                    <RunCoinIcon size={19} glint={false} />
                                    {COINS_PERK_COST}
                                  </>
                                )}
                              </span>
                            </span>
                          </span>
                          {stock > 0 && !isUsed && !isOn ? <span className="pkc__own">×{stock}</span> : null}
                          <span className="pkc__flash" aria-hidden />
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button type="button" className="pks__close" aria-label="Close perks" onClick={close}>
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M7 7l10 10M17 7 7 17" />
                  </svg>
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
