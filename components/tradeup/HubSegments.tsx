'use client';

import { playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';

/** The switch at the top of a hub tab: Leaderboard | Wall of Fame, Vote | Request | Values. */
export function HubSegments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { id: T; text: string }[];
  onChange: (next: T) => void;
}) {
  const index = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div className="hub-seg" role="tablist" aria-label={label} style={{ '--n': options.length, '--i': index } as React.CSSProperties}>
      <span className="hub-seg__on" aria-hidden />
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={o.id === value}
          data-seg={o.id}
          onClick={() => {
            if (o.id === value) return;
            hapticLight();
            playWallTapSound();
            onChange(o.id);
          }}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}
