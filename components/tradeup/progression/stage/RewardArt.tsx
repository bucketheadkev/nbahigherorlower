'use client';

import type { CSSProperties } from 'react';
import { displayedBankAvatarForStep, formatBankStepLabel, type RewardDef } from '@/lib/tradeup/progression/config';
import { useProgression } from '@/hooks/useProgression';
import { rewardParts } from '../rewardCopy';
import { LevelBadge, type BadgeTone } from './LevelBadge';

export type RewardTier = 1 | 2 | 3 | 4 | 5;
export type RewardIdentity = 'cash' | 'coins' | 'milestone';

export function rewardIdentity(def: RewardDef): RewardIdentity {
  if (def.kind === 'bank') return 'milestone';
  return def.bank > 0 ? 'cash' : 'coins';
}

/** How big the moment is. Presentation only; amounts come from the reward itself. */
export function rewardTier(def: RewardDef): RewardTier {
  if (def.kind === 'bank') return Math.min(5, Math.max(2, (def.step ?? 1) + 1)) as RewardTier;
  const base =
    def.bank > 0
      ? def.bank >= 20_000_000 ? 4 : def.bank >= 15_000_000 ? 3 : def.bank >= 10_000_000 ? 2 : 1
      : def.coins >= 400 ? 4 : def.coins >= 300 ? 3 : def.coins >= 150 ? 2 : 1;
  return Math.min(4, base + (def.major ? 1 : 0)) as RewardTier;
}

/** [along the bundle, toward the viewer, layer] on the pile's own grid. */
const PILES: Record<RewardTier, ReadonlyArray<readonly [number, number, number]>> = {
  1: [
    [0, 0, 0],
    [0, 1, 0],
    [0, 0.5, 1],
  ],
  2: [
    [0, -0.5, 0],
    [0, 0.5, 0],
    [0, 1.5, 0],
    [0, 0, 1],
    [0, 1, 1],
  ],
  3: [
    [1, 0, 0],
    [0, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 2, 0],
    [1, 0.5, 1],
    [0, 0.5, 1],
    [0, 1.5, 1],
  ],
  4: [
    [1, -0.5, 0],
    [0, -0.5, 0],
    [1, 0.5, 0],
    [0, 0.5, 0],
    [1, 1.5, 0],
    [0, 1.5, 0],
    [1, 0, 1],
    [0, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
    [0.5, 0.5, 2],
  ],
  5: [
    [1, -1, 0],
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 2, 0],
    [1, -0.5, 1],
    [0, -0.5, 1],
    [1, 0.5, 1],
    [0, 0.5, 1],
    [0, 1.5, 1],
    [0.5, 0, 2],
    [0.5, 1, 2],
  ],
};

/** Banded cash, built from the game's own bundle. Sized in bundle widths (`--bw`). */
export function CashPile({ tier, className = '' }: { tier: RewardTier; className?: string }) {
  const spots = PILES[tier].map(([a, b, l]) => ({ x: a * 0.56 + b * 0.38, y: -a * 0.33 + b * 0.27 - l * 0.38 }));
  const minX = Math.min(...spots.map((s) => s.x));
  const maxX = Math.max(...spots.map((s) => s.x));
  const minY = Math.min(...spots.map((s) => s.y));
  const maxY = Math.max(...spots.map((s) => s.y));
  return (
    <span
      className={`cash-pile ${className}`.trim()}
      style={{ '--pw': (maxX - minX + 1).toFixed(3), '--ph': (maxY - minY + 1).toFixed(3) } as CSSProperties}
      aria-hidden
    >
      {spots.map((s, i) => (
        <span
          key={i}
          className="cash-pile__b"
          style={{ '--x': (s.x - minX).toFixed(3), '--y': (s.y - minY).toFixed(3) } as CSSProperties}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/home-v2/money.png" alt="" draggable={false} />
        </span>
      ))}
    </span>
  );
}

/** Coin art grows with the amount: a stack, a tower, a spread, a haul, a mountain. */
function coinArt(coins: number): string {
  const tier = coins <= 100 ? 600 : coins <= 200 ? 1200 : coins <= 300 ? 2600 : coins <= 400 ? 6000 : 17000;
  return `/images/shop/tier-${tier}.webp`;
}

export function CoinPile({ coins, className = '', src }: { coins: number; className?: string; src?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className={`coin-pile ${className}`.trim()} src={src ?? coinArt(coins)} alt="" draggable={false} decoding="async" />
  );
}

/** Bank steps: the pile grows with the milestone, not the coin amount. */
const STEP_COIN_ART: Record<number, string> = {
  1: '/images/shop/tier-600.webp',
  2: '/images/shop/tier-1200.webp',
  3: '/images/shop/tier-2600.webp',
  4: '/images/shop/tier-6000.webp',
};

const STEP_TONE: Record<number, BadgeTone> = { 1: 'steel', 2: 'cobalt', 3: 'gold', 4: 'gold' };

/** The reward itself: cash for Bank money, coins for coins, a struck plate for Bank milestones. */
export function RewardArt({ def, compact = false }: { def: RewardDef; compact?: boolean }) {
  const kind = rewardIdentity(def);
  const tier = rewardTier(def);
  const view = useProgression();
  if (kind === 'milestone') {
    const step = def.step ?? 1;
    const claimed = view.claimed.has(def.key);
    const avatar = displayedBankAvatarForStep(step, view.unlockedIcons, claimed);
    return (
      <span className={`rwa rwa--milestone is-step${step}${compact ? ' is-compact' : ''}`}>
        <LevelBadge tone={STEP_TONE[step] ?? 'gold'} label="Bank" className="lvb--money">
          {formatBankStepLabel(def)}
        </LevelBadge>
        {avatar ? (
          <span className="rwa__avatar">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={avatar.large} alt="" draggable={false} />
          </span>
        ) : null}
        {def.coins > 0 ? <CoinPile coins={def.coins} src={STEP_COIN_ART[step]} className="rwa__coins" /> : null}
      </span>
    );
  }
  return (
    <span className={`rwa rwa--${kind}${compact ? ' is-compact' : ''}`}>
      {kind === 'cash' ? <CashPile tier={tier} /> : <CoinPile coins={def.coins} />}
    </span>
  );
}

/** Small version for the level-up reward line. */
export function RewardToken({ def }: { def: RewardDef }) {
  const lead = rewardParts(def)[0];
  return (
    <span className={`rwt is-${lead?.kind ?? 'coins'}`} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={
          lead?.kind === 'avatar'
            ? `/images/avatars/${lead.id}.webp`
            : lead?.kind === 'bank'
              ? '/images/home-v2/money.png'
              : '/images/coins/coin.webp'
        }
        alt=""
        draggable={false}
      />
    </span>
  );
}
