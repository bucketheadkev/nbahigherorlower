'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { EraOfferPlayer } from '@/lib/tradeup/billionDollar';
import { playerFitsSlot } from '@/lib/tradeup/alternatePositions';
import { hapticMedium, hapticTap } from '@/lib/tradeup/haptics';
import {
  contrastOnPrimary,
  getTeamColors,
  teamPrimaryCardFill,
} from '@/lib/tradeup/teamColors';
import type { Position, TeamInfo } from '@/lib/tradeup/types';
import type { TicketRerollKind } from '../BallionTicketMachine';

const TAP_SLOP_PX = 18;
/** The reroll key goes down, then the reroll runs: long enough to see the travel, too short to wait for. */
const REROLL_PRESS_MS = 110;
/** The X-Ray scan over the list, from the tap (see .ap__scan). */
const SCAN_MS = 1700;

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
 * Card face = team primary. Small outline = team alternate, brighter when selected.
 * The sheet behind the cards uses the hub nav background for every team.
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
  const outline = getTeamColors(team.id).accent;
  const ink = contrastOnPrimary(fill);
  const muted = ink === '#ffffff' ? 'rgba(255, 255, 255, 0.78)' : 'rgba(10, 16, 28, 0.68)';
  const sheetStyle = {
    ['--ap-primary' as string]: fill,
    ['--ap-accent' as string]: outline,
  } as CSSProperties;
  const rowStyle = {
    background: fill,
    ['--ap-ink' as string]: ink,
    ['--ap-muted' as string]: muted,
    ['--ap-primary' as string]: fill,
    ['--ap-accent' as string]: outline,
  } as CSSProperties;
  const rootRef = useRef<HTMLElement | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number; playerId: string } | null>(null);
  const dragged = useRef(false);
  /** Pointer already chose this row, so the click that follows must not toggle it back off. */
  const handledTap = useRef<string | null>(null);
  const rerollFromPointer = useRef(false);
  const markHandledTap = (playerId: string) => {
    handledTap.current = playerId;
    // Click can arrive after the current turn. Keep the flag until that click
    // lands, or until the next tap starts.
    window.setTimeout(() => {
      if (handledTap.current === playerId) handledTap.current = null;
    }, 500);
  };
  const [pressed, setPressed] = useState<TicketRerollKind | null>(null);
  const pressTimers = useRef<number[]>([]);
  const onRerollRef = useRef(onReroll);
  onRerollRef.current = onReroll;
  useEffect(() => () => pressTimers.current.forEach((t) => window.clearTimeout(t)), []);

  // X-Ray switching on: a scan climbs the list and turns the stats into values as it passes.
  const [scanning, setScanning] = useState(false);
  const valuesShown = useRef(showValues);
  useLayoutEffect(() => {
    const was = valuesShown.current;
    valuesShown.current = showValues;
    if (!showValues || was) return;
    setScanning(true);
    const t = window.setTimeout(() => setScanning(false), SCAN_MS);
    return () => window.clearTimeout(t);
  }, [showValues]);

  // Keep team colors on the sheet so the card outline can use the alternate.
  useLayoutEffect(() => {
    const sheet = rootRef.current?.closest('.draft-sheet');
    if (!(sheet instanceof HTMLElement)) return;
    sheet.style.setProperty('--ap-primary', fill);
    sheet.style.setProperty('--ap-accent', outline);
    sheet.style.removeProperty('--ap-back');
    sheet.style.removeProperty('--ap-back-ink');
    return () => {
      sheet.style.removeProperty('--ap-primary');
      sheet.style.removeProperty('--ap-accent');
    };
  }, [fill, outline]);

  const reroll = (kind: TicketRerollKind, can: boolean) => {
    const open = can && !interactionLocked;
    const press = () => {
      if (!open || pressed) return;
      hapticMedium();
      setPressed(kind);
      pressTimers.current = [
        window.setTimeout(() => onRerollRef.current(kind), REROLL_PRESS_MS),
        window.setTimeout(() => setPressed(null), REROLL_PRESS_MS + 140),
      ];
    };
    return (
      <button
        type="button"
        className={`ap-reroll ap-reroll--${kind}${can ? '' : ' is-used'}${pressed === kind ? ' is-down' : ''}`}
        disabled={!open}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          rerollFromPointer.current = true;
          press();
        }}
        onClick={(e) => {
          e.preventDefault();
          // A real tap already ran on pointerdown. Click still has to work when the
          // pointer path is cancelled or never arrives.
          if (rerollFromPointer.current) {
            rerollFromPointer.current = false;
            return;
          }
          press();
        }}
      >
        <span className="ap-reroll__well" aria-hidden />
        <span className="ap-reroll__side" aria-hidden />
        <span className="ap-reroll__cap">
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

      {scanning ? <span className="ap__scan" aria-hidden /> : null}
      <ul className={`ap__list${scanning ? ' is-scanning' : ''}`} aria-label="Available players">
        {offers.length === 0 ? <li className="ap__empty">No players on this board.</li> : null}
        {offers.map((player, row) => {
          const selected = selectedId === player.id;
          const canOpen = openPositions.some((pos) => playerFitsSlot(player, pos));
          const canSwap = (swapFilledPositions ?? []).some((pos) => playerFitsSlot(player, pos));
          const ineligible = !(canOpen || canSwap);
          const stats = (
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
          );
          return (
            <li key={player.id} className="ap__seat">
              <button
                type="button"
                className={`ap-row${selected ? ' is-selected' : ''}${ineligible ? ' is-disabled' : ''}`}
                style={{ ...rowStyle, ['--r' as string]: row }}
                data-draft-player-id={player.id}
                disabled={ineligible}
                aria-pressed={selected}
                onPointerDown={(e) => {
                  dragged.current = false;
                  handledTap.current = null;
                  if (ineligible || e.button !== 0) return;
                  pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, playerId: player.id };
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Capture is optional. Click still selects if pointerup never lands.
                  }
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
                  const start = pointer.current;
                  pointer.current = null;
                  // A cancelled tap with almost no travel is still a pick. iOS often
                  // cancels the pointer and never sends the click.
                  if (start && start.playerId === player.id && !dragged.current) {
                    markHandledTap(player.id);
                    if (!ineligible && !interactionLocked) {
                      hapticTap();
                      onSelect(player);
                    }
                    return;
                  }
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
                  markHandledTap(player.id);
                  hapticTap();
                  onSelect(player);
                }}
                onClick={(e) => {
                  e.preventDefault();
                  if (handledTap.current === player.id) {
                    handledTap.current = null;
                    return;
                  }
                  if (dragged.current) {
                    dragged.current = false;
                    return;
                  }
                  if (ineligible || interactionLocked) return;
                  hapticTap();
                  onSelect(player);
                }}
              >
                <span className="ap-row__pos" style={{ color: ink }}>
                  {player.primaryPosition}
                </span>
                <span className="ap-row__meta">
                  <strong>{player.name}</strong>
                  {scanning ? (
                    <em className="ap-row__was" aria-hidden>
                      {stats}
                    </em>
                  ) : null}
                  <em className={showValues ? 'is-value' : undefined}>
                    {showValues ? (
                      <>${Math.round(player.dollarValue).toLocaleString('en-US')}</>
                    ) : (
                      stats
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
