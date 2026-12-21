'use client';

import { memo, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { EraOfferPlayer } from '@/lib/tradeup/billionDollar';
import { playerFitsSlot } from '@/lib/tradeup/alternatePositions';
import { hapticMedium, hapticTap } from '@/lib/tradeup/haptics';
import {
  contrastOnPrimary,
  isNearBlackHex,
  teamAlternateBackFill,
  teamPrimaryCardFill,
} from '@/lib/tradeup/teamColors';
import type { Position, TeamInfo } from '@/lib/tradeup/types';
import type { TicketRerollKind } from '../BallionTicketMachine';

const TAP_SLOP_PX = 18;

interface Props {
  team: TeamInfo;
  /** Changes when a reroll lands, so the list refreshes for the new board. */
  boardKey: string;
  offers: EraOfferPlayer[];
  openPositions: Position[];
  /**
   * Player Swap armed: also light rows that can replace a filled seat
   * (primary or alternate), even when no open jersey fits.
   */
  swapFilledPositions?: Position[];
  selectedId: string | null;
  canRerollTeam: boolean;
  canRerollEra: boolean;
  rerollsOff?: boolean;
  teamRerollLabel?: ReactNode;
  eraRerollLabel?: ReactNode;
  showValues?: boolean;
  interactionLocked?: boolean;
  hint: string;
  /** Rendered under Team/Era rerolls. */
  belowRerolls?: ReactNode;
  /** Pinned under the player list (Classic perks). */
  footer?: ReactNode;
  onSelect: (player: EraOfferPlayer) => void;
  onReroll: (kind: TicketRerollKind) => void;
}

function RerollIcon() {
  return (
    <svg className="ap-reroll__icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M19.2 12a7.2 7.2 0 0 1-12.6 4.8M4.8 12a7.2 7.2 0 0 1 12.6-4.8" />
      <path d="M17.6 3.4v4h-4M6.4 20.6v-4h4" />
    </svg>
  );
}

/**
 * Classic / 1v1 player selection (inside the draft sheet).
 * Card face = team primary only. Sheet behind the cards = team alternate.
 */
export const ArenaPicker = memo(function ArenaPicker({
  team,
  offers,
  openPositions,
  swapFilledPositions,
  selectedId,
  canRerollTeam,
  canRerollEra,
  rerollsOff = false,
  teamRerollLabel,
  eraRerollLabel,
  showValues = false,
  interactionLocked = false,
  hint,
  belowRerolls,
  footer,
  onSelect,
  onReroll,
}: Props) {
  const fill = teamPrimaryCardFill(team.id);
  const back = teamAlternateBackFill(team.id);
  const stripe = isNearBlackHex(back) ? '#ffffff' : back;
  const ink = contrastOnPrimary(fill);
  const muted = ink === '#ffffff' ? 'rgba(255, 255, 255, 0.78)' : 'rgba(10, 16, 28, 0.68)';
  const backInk = contrastOnPrimary(back);
  const sheetStyle = {
    ['--ap-back' as string]: back,
    ['--ap-back-ink' as string]: backInk,
    ['--ap-primary' as string]: fill,
    ['--ap-accent' as string]: stripe,
  } as CSSProperties;
  const rowStyle = {
    background: fill,
    borderColor: fill,
    ['--ap-ink' as string]: ink,
    ['--ap-muted' as string]: muted,
    ['--ap-primary' as string]: fill,
    ['--ap-accent' as string]: stripe,
  } as CSSProperties;
  const rootRef = useRef<HTMLElement | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number; playerId: string } | null>(null);
  const dragged = useRef(false);

  // The sheet paints behind the picker, so the alternate has to live on that parent.
  useLayoutEffect(() => {
    const sheet = rootRef.current?.closest('.draft-sheet');
    if (!(sheet instanceof HTMLElement)) return;
    sheet.style.setProperty('--ap-back', back);
    sheet.style.setProperty('--ap-back-ink', backInk);
    sheet.style.setProperty('--ap-primary', fill);
    return () => {
      sheet.style.removeProperty('--ap-back');
      sheet.style.removeProperty('--ap-back-ink');
      sheet.style.removeProperty('--ap-primary');
    };
  }, [back, backInk, fill]);

  const reroll = (kind: TicketRerollKind, can: boolean) => {
    const open = can && !interactionLocked;
    return (
      <button
        type="button"
        className={`ap-reroll ap-reroll--${kind}${can ? '' : ' is-used'}`}
        disabled={!open}
        onPointerDown={(e) => {
          if (e.button !== 0 || !open) return;
          e.preventDefault();
          hapticMedium();
          onReroll(kind);
        }}
        onClick={(e) => e.preventDefault()}
      >
        <RerollIcon />
        <span className="ap-reroll__copy">
          <strong>{kind === 'team' ? 'REROLL TEAM' : 'REROLL ERA'}</strong>
          <em>
            {can
              ? kind === 'team'
                ? teamRerollLabel ?? 'FREE'
                : eraRerollLabel ?? 'FREE'
              : rerollsOff
                ? 'OFF'
                : 'USED'}
          </em>
        </span>
      </button>
    );
  };

  return (
    <section ref={rootRef} className="ap" style={sheetStyle} aria-label="Player selection">
      <div className="ap__rerolls">
        {reroll('team', canRerollTeam)}
        {reroll('era', canRerollEra)}
      </div>

      {belowRerolls ? <div className="ap__below-rerolls">{belowRerolls}</div> : null}

      {/* Visually on the arena scoreboard; stays here for screen readers. */}
      <p className="ap__hint">{hint}</p>

      <ul className="ap__list" aria-label="Available players">
        {offers.length === 0 ? <li className="ap__empty">No players on this board.</li> : null}
        {offers.map((player) => {
          const selected = selectedId === player.id;
          const canOpen = openPositions.some((pos) => playerFitsSlot(player, pos));
          const canSwap = (swapFilledPositions ?? []).some((pos) => playerFitsSlot(player, pos));
          const ineligible = !(canOpen || canSwap);
          return (
            <li key={player.id} className="ap__seat">
              <button
                type="button"
                className={`ap-row${selected ? ' is-selected' : ''}${ineligible ? ' is-disabled' : ''}`}
                style={rowStyle}
                data-draft-player-id={player.id}
                disabled={ineligible}
                aria-pressed={selected}
                onPointerDown={(e) => {
                  dragged.current = false;
                  if (ineligible || e.button !== 0) return;
                  pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, playerId: player.id };
                }}
                onPointerMove={(e) => {
                  const start = pointer.current;
                  if (!start || start.id !== e.pointerId) return;
                  // Vertical list: only Y travel counts as scroll (ignore X jitter).
                  if (Math.abs(e.clientY - start.y) > TAP_SLOP_PX) {
                    pointer.current = null;
                    dragged.current = true;
                  }
                }}
                onPointerCancel={() => {
                  pointer.current = null;
                  dragged.current = true;
                }}
                onPointerUp={(e) => {
                  const start = pointer.current;
                  if (!start || start.id !== e.pointerId) return;
                  pointer.current = null;
                  // A scroll that ends on a row is not a pick.
                  if (dragged.current) {
                    dragged.current = false;
                    return;
                  }
                  if (ineligible || interactionLocked) return;
                  hapticTap();
                  onSelect(player);
                }}
                onClick={(e) => {
                  // Selection already handled on pointerup (avoids click lag).
                  e.preventDefault();
                }}
              >
                <span className="ap-row__pos" style={{ color: ink }}>
                  {player.primaryPosition}
                </span>
                <span className="ap-row__meta">
                  <strong>{player.name}</strong>
                  <em className={showValues ? 'is-value' : undefined}>
                    {showValues ? (
                      <>${Math.round(player.dollarValue).toLocaleString('en-US')}</>
                    ) : (
                      <>
                        {Number.isFinite(player.eraStats?.ppg)
                          ? `${player.eraStats.ppg.toFixed(1)} PTS`
                          : '— PTS'}
                        {' · '}
                        {Number.isFinite(player.eraStats?.rpg)
                          ? `${player.eraStats.rpg.toFixed(1)} REB`
                          : '— REB'}
                        {' · '}
                        {Number.isFinite(player.eraStats?.apg)
                          ? `${player.eraStats.apg.toFixed(1)} AST`
                          : '— AST'}
                      </>
                    )}
                  </em>
                </span>
                <span className={`ap-row__check${selected ? ' is-on' : ''}`} aria-hidden>
                  {selected ? (
                    <svg viewBox="0 0 24 24">
                      <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
                    </svg>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {footer ? <div className="ap__footer">{footer}</div> : null}
    </section>
  );
});
