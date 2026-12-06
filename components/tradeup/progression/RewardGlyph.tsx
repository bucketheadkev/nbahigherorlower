'use client';

import type { RewardDef } from '@/lib/tradeup/progression/config';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { ProfileEmblem } from './ProfileEmblem';
import { rewardParts, type RewardPart } from './rewardCopy';

export function PartGlyph({ part, size, large = false }: { part: RewardPart; size: number; large?: boolean }) {
  if (part.kind === 'icon') {
    return (
      <span className="pg-glyph pg-glyph--icon" style={{ width: size, height: size }}>
        <ProfileEmblem icon={part.icon} large={large} />
      </span>
    );
  }
  if (part.kind === 'bank') {
    return (
      <span className="pg-glyph pg-glyph--bank" style={{ width: size, height: size }} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/home-v2/money.png" alt="" draggable={false} />
      </span>
    );
  }
  return (
    <span className="pg-glyph pg-glyph--coins" style={{ width: size, height: size }} aria-hidden>
      <RunCoinIcon size={size} glint={large} />
    </span>
  );
}

/** The reward's lead visual: the icon when it unlocks one, otherwise its cash or coins. */
export function RewardGlyph({ def, size, large = false }: { def: RewardDef; size: number; large?: boolean }) {
  const lead = rewardParts(def)[0];
  if (!lead) return null;
  return <PartGlyph part={lead} size={size} large={large} />;
}
