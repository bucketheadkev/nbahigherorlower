import type { ReactNode } from 'react';
import type { SpinPair } from '@/lib/tradeup/billionDollar';

/**
 * Timed alternating-turn 1V1 (online v2 rooms and AI matches). Passed into the shared
 * draft engine; Classic Run never sets it.
 */
export interface H2HTurnControl {
  /** The local player may spin / pick right now. */
  myTurn: boolean;
  /** Unique per turn + phase so restore / reject state can reset cleanly. */
  turnKey?: string;
  /** Increments when the spin clock expires on the local player's turn. */
  autoSpinToken: number;
  /** Increments when the pick clock expires on the local player's turn. */
  autoPickToken: number;
  /**
   * Reels landed (first roll or a mid-turn reroll). Must resolve only after the server
   * acknowledges the spin so picks cannot race ahead of turn_spin.
   */
  onSpun: (pair: SpinPair) => void | Promise<void>;
  /**
   * Authoritative spin already on the server for my pick phase (reconnect / refresh).
   * Hydrate the booth from this; do not re-report it.
   */
  restoreSpin?: { teamId: string; teamName: string; era: string } | null;
  /** Mid-turn server rerolls already used this turn (cap is 4). */
  turnRerollsUsed?: number;
  /** Full court with the opponent's five on the far half (matchmade games). */
  fullCourt: boolean;
  /** Opponent jerseys rendered inside the court stage. */
  courtOverlay?: ReactNode;
  /** Turn banner + countdown, drawn above the court. */
  hud?: ReactNode;
  /** Local reels, rerolls or a seat slam are animating; the turn clock holds while true. */
  onLocalBusy?: (busy: boolean) => void;
  /**
   * Increments when a reported spin was rejected by the server. The draft must clear
   * its local Team/Era so the player can spin again instead of soft-locking.
   */
  spinRejectToken?: number;
}
