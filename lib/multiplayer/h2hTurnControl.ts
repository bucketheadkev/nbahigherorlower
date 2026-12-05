import type { ReactNode } from 'react';
import type { SpinPair } from '@/lib/tradeup/billionDollar';

/**
 * Timed alternating-turn 1V1 (online v2 rooms and AI matches). Passed into the shared
 * draft engine; Classic Run never sets it.
 */
export interface H2HTurnControl {
  /** The local player may spin / pick right now. */
  myTurn: boolean;
  /** Increments when the spin clock expires on the local player's turn. */
  autoSpinToken: number;
  /** Increments when the pick clock expires on the local player's turn. */
  autoPickToken: number;
  /** Reels landed (first roll or a mid-turn reroll). */
  onSpun: (pair: SpinPair) => void;
  /** Full court with the opponent's five on the far half (matchmade games). */
  fullCourt: boolean;
  /** Opponent jerseys rendered inside the court stage. */
  courtOverlay?: ReactNode;
  /** Turn banner + countdown, drawn above the court. */
  hud?: ReactNode;
  /** Local reels, rerolls or a seat slam are animating; the turn clock holds while true. */
  onLocalBusy?: (busy: boolean) => void;
}
