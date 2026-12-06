'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSound } from '@/hooks/useSound';
import { usePerkInventory } from '@/hooks/usePerkInventory';
import { useXpProfile } from '@/hooks/useXpProfile';
import { playPerkActivateSound, playPerksTraySound } from '@/lib/tradeup/gameAudio';
import { hapticMedium, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import {
  MAX_PERK_USES,
  PERK_DEFS,
  type PerkId,
} from '@/lib/tradeup/perks';
import { PerkIcon } from './PerkIcon';

/** All run perks — one use each per player per run, separate from Team/Era rerolls. */
const DRAFT_PERK_IDS: readonly PerkId[] = ['double_draft', 'xray', 'player_swap'];

/** Long enough to see the card turn green before the tray folds away. */
const CLOSE_AFTER_ACTIVATE_MS = 1050;

interface ClassicPerksBarProps {
  /** Perks already spent this run (persists after the effect ends). */
  used: Partial<Record<PerkId, boolean>>;
  /** Perks currently in effect on the board. */
  active: Partial<Record<PerkId, boolean>>;
  /** Soft-lock specific perks (e.g. Player Swap before a roll / roster). */
  unavailable?: Partial<Record<PerkId, boolean>>;
  disabled?: boolean;
  onActivate: (id: PerkId) => void;
}

function PerksMark() {
  return (
    <svg className="pkd__mark" viewBox="0 0 24 24" aria-hidden>
      <path d="M13.2 2.6 5.4 13.1h5.2l-1.3 8.3 8.3-11.1h-5.4l1-7.7Z" />
    </svg>
  );
}

/**
 * Classic perks: one PERKS button pinned under the player list. Tapping it raises a tray of
 * perk cards over the list; choosing one lights it green and folds the tray back down.
 */
export function ClassicPerksBar({
  used,
  active,
  unavailable,
  disabled,
  onActivate,
}: ClassicPerksBarProps) {
  const { resume } = useSound();
  const inv = usePerkInventory();
  const { coins } = useXpProfile();
  const [open, setOpen] = useState(false);
  const [justOn, setJustOn] = useState<PerkId | null>(null);
  const closeTimer = useRef<number | null>(null);
  const perks = PERK_DEFS.filter((p) => DRAFT_PERK_IDS.includes(p.id));
  const onPerks = perks.filter((p) => active[p.id]);
  const remaining = perks.filter((p) => !used[p.id]).length;

  const clearCloseTimer = () => {
    if (closeTimer.current != null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  useEffect(() => clearCloseTimer, []);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const toggle = useCallback(() => {
    if (disabled) return;
    void resume();
    hapticTap();
    clearCloseTimer();
    playPerksTraySound(!open);
    setOpen((v) => !v);
  }, [disabled, open, resume]);

  const close = useCallback(() => {
    clearCloseTimer();
    if (open) playPerksTraySound(false);
    setOpen(false);
  }, [open]);

  const summary = onPerks.length
    ? `${onPerks.map((p) => p.title).join(' · ')} on`
    : remaining > 0
      ? `${remaining} of ${perks.length} left · 1 use each`
      : 'All perks used this run';

  return (
    <div className={`pkd${open ? ' is-open' : ''}${onPerks.length ? ' has-on' : ''}`}>
      <div className="pkd__scrim" aria-hidden onPointerDown={close} />

      <div className="pkd__tray" role="dialog" aria-label="Available perks" inert={!open || undefined}>
        <span className="pkd__tray-sheen" aria-hidden />
        <div className="pkd__tray-head">
          <strong>Perks</strong>
          <em>
            {remaining} of {perks.length} left · {MAX_PERK_USES} each / run
          </em>
        </div>
        <div className="pkd__grid">
          {perks.map((perk, i) => {
            const isOn = Boolean(active[perk.id]);
            const isUsed = Boolean(used[perk.id]);
            const isUnavailable = Boolean(unavailable?.[perk.id]);
            const stock = inv[perk.id] ?? 0;
            const canAfford = stock > 0 || coins >= perk.cost;
            const locked = disabled || isUsed || isOn || !canAfford || isUnavailable;
            return (
              <button
                key={perk.id}
                type="button"
                className={`pkd__card pkd__card--${perk.id}${isOn ? ' is-on' : ''}${
                  justOn === perk.id ? ' is-fresh' : ''
                }${locked && !isOn ? ' is-locked' : ''}`}
                style={{ ['--i' as string]: i }}
                disabled={locked}
                onClick={() => {
                  void resume();
                  playPerkActivateSound();
                  hapticMedium();
                  window.setTimeout(hapticSuccess, 220);
                  onActivate(perk.id);
                  setJustOn(perk.id);
                  clearCloseTimer();
                  closeTimer.current = window.setTimeout(() => {
                    setOpen(false);
                    setJustOn(null);
                  }, CLOSE_AFTER_ACTIVATE_MS);
                }}
              >
                <span className="pkd__card-art" aria-hidden>
                  <PerkIcon id={perk.id} size={64} />
                </span>
                <span className="pkd__card-copy">
                  <strong>{perk.title}</strong>
                  <em>{perk.blurb}</em>
                </span>
                <span className="pkd__card-price">
                  {isOn ? (
                    'ACTIVE'
                  ) : isUsed ? (
                    'USED'
                  ) : isUnavailable ? (
                    perk.id === 'player_swap' ? 'AFTER ROLL' : 'LOCKED'
                  ) : stock > 0 ? (
                    `×${stock} owned`
                  ) : (
                    <>
                      <i aria-hidden />
                      {perk.cost}
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        className="pkd__toggle"
        aria-expanded={open}
        disabled={disabled && !open}
        onClick={toggle}
      >
        <span className="pkd__toggle-badge" aria-hidden>
          <PerksMark />
        </span>
        <span className="pkd__toggle-copy">
          <strong>{open ? 'Close perks' : 'Perks'}</strong>
          <em>{summary}</em>
        </span>
        <span className="pkd__toggle-chev" aria-hidden>
          <svg viewBox="0 0 24 24">
            <path d="M6 14.5l6-6 6 6" />
          </svg>
        </span>
      </button>
    </div>
  );
}
