import type { ReactNode } from 'react';
import type { SpinPair } from '@/lib/tradeup/billionDollar';

/**
 * Simultaneous-round 1V1 (online v2 rooms and AI mirrors). Passed into the shared
 * draft engine; Classic Run never sets it.
 */
/** The opponent's reels starting to turn, and where they will stop. Shown only; the server still owns the result. */
export interface H2HOppSpin {
  /** Unique per spin. */
  id: string;
  teamId: string;
  teamName: string;
  era: string;
  /** Which reels turn: both on a spin, one on a reroll. */
  team: boolean;
  eraReel: boolean;
  /** `performance.now()` when it started. */
  at: number;
}

export interface H2HTurnControl {
  /**
   * Local player may spin / pick / use perks right now
   * (still owes seats this round — not waiting on opponent).
   */
  myTurn: boolean;
  /** Unique per round + phase so restore / reject state can reset cleanly. */
  turnKey?: string;
  /** Increments when the spin clock expires while drafting. */
  autoSpinToken: number;
  /** Increments when the pick clock expires while drafting. */
  autoPickToken: number;
  /**
   * Reels landed (first roll or a mid-round reroll). Must resolve only after the server
   * acknowledges the spin so picks cannot race ahead of my_spin.
   */
  onSpun: (pair: SpinPair) => void | Promise<void>;
  /** Reels just started turning, and where they will stop. Lets the opponent's strip turn with them. */
  onSpinStart?: (pair: SpinPair, reels: { team: boolean; era: boolean }) => void;
  /**
   * Authoritative spin already on the server for my pick phase (reconnect / refresh).
   * Hydrate the booth from this; do not re-report it.
   */
  restoreSpin?: { teamId: string; teamName: string; era: string } | null;
  /** Mid-round server rerolls already used this round (cap is 4). */
  turnRerollsUsed?: number;
  /** Server quota this round (1 normal, 2 Double Draft). */
  roundQuota?: number;
  /** Seats already locked toward this round's quota. */
  roundLocks?: number;
  /** Full court with the opponent's five on the far half (matchmade games). */
  fullCourt: boolean;
  /** Opponent jerseys rendered inside the court stage. */
  courtOverlay?: ReactNode;
  /** Round banner + countdown + opponent status, drawn above the court. */
  hud?: ReactNode;
  /** Local reels, rerolls or a seat slam are animating; the round clock holds while true. */
  onLocalBusy?: (busy: boolean) => void;
  /**
   * Increments when a reported spin was rejected by the server. The draft must clear
   * its local Team/Era so the player can spin again instead of soft-locking.
   */
  spinRejectToken?: number;
  /**
   * Activate server Double Draft quota for this round (after the local perk charge succeeds).
   * No-op / undefined outside online simultaneous rooms.
   */
  onActivateDoubleDraft?: () => void | Promise<void>;
}
