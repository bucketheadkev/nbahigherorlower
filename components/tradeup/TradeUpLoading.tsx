'use client';

/**
 * Chunk bridge while Classic / 1v1 / Trivia load.
 * Full-bleed navy only — no splash logo, spinner, or “Loading game…” chrome.
 */
export function TradeUpLoading() {
  return (
    <div className="tradeup-shell tradeup-shell--loading tradeup-shell--play-bridge" role="status" aria-label="Loading">
      <div className="play-bridge" aria-hidden>
        <div className="play-bridge__field" />
        <div className="play-bridge__glow" />
      </div>
    </div>
  );
}
