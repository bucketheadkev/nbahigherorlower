/**
 * 1V1 release gates. Flip these to revive Find-a-Match, AI, or coin entries
 * without rewriting the underlying matchmaking / AI / escrow code.
 */

/** Public queue + ranked full-court matchmaking. */
export const H2H_PUBLIC_MATCHMAKING_ENABLED = false;

/** Local AI opponent fallback from the matchmaking screen / hub. */
export const H2H_AI_OPPONENTS_ENABLED = false;

/** Coin entry fees, escrow, and pot payouts on 1V1 results. */
export const H2H_COIN_WAGERS_ENABLED = false;

/**
 * 1V1 Quick Match — 50-coin AI entry, simultaneous draft, 100-coin win payout.
 * Independent of H2H_AI_OPPONENTS_ENABLED (legacy free practice) and public matchmaking.
 */
export const H2H_QUICK_MATCH_ENABLED = true;
