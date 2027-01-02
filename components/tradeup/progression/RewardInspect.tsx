'use client';

import { useProgression } from '@/hooks/useProgression';
import { formatCash } from '@/lib/tradeup/bank';
import { displayedBankAvatarForStep, formatBankStepLabel, type RewardDef } from '@/lib/tradeup/progression/config';
import { partLabel, rewardParts, rewardTitle } from './rewardCopy';
import { CoinPile, RewardArt, rewardIdentity } from './stage/RewardArt';
import { StageCta } from './stage/StageCta';

const GIFT_COIN_ART: Record<number, string> = {
  1: '/images/shop/tier-600.webp',
  2: '/images/shop/tier-1200.webp',
  3: '/images/shop/tier-2600.webp',
};

export type RewardRowState = 'claimed' | 'ready' | 'next' | 'locked';

export function rewardProgressCopy(
  def: RewardDef,
  state: RewardRowState,
  level: number,
  bankPeak: number,
): string {
  if (state === 'claimed') return 'Claimed';
  if (state === 'ready') return 'Ready to claim';
  if (def.kind === 'level') {
    const away = def.index - level;
    return away <= 0 ? 'Reached' : `${away} level${away === 1 ? '' : 's'} to go`;
  }
  const left = Math.max(0, (def.threshold ?? 0) - bankPeak);
  return left > 0 ? `${formatCash(left)} to go` : 'Reached';
}

/** Progress to this reward, 0–1. */
function rewardFill(def: RewardDef, level: number, bankPeak: number): number {
  if (def.kind === 'level') return Math.min(1, level / Math.max(1, def.index));
  return Math.min(1, bankPeak / Math.max(1, def.threshold ?? 1));
}

interface RewardInspectProps {
  def: RewardDef;
  state: RewardRowState;
  onClose: () => void;
  onClaim?: () => void;
  className?: string;
}

/** One reward up close: its art, what it pays, and how far away it is. */
export function RewardInspect({ def, state, onClose, onClaim, className }: RewardInspectProps) {
  const view = useProgression();
  const giftAvatar =
    def.kind === 'bank'
      ? displayedBankAvatarForStep(def.step, view.unlockedIcons, state === 'claimed')
      : null;
  const parts = rewardParts(giftAvatar && def.icon !== giftAvatar.id ? { ...def, icon: giftAvatar.id } : def);
  const wall = def.kind === 'bank' && def.step === 4;
  const gift =
    def.kind === 'bank'
      ? displayedBankAvatarForStep(def.step, view.unlockedIcons, state === 'claimed')
      : null;
  if (parts.length === 0 && !wall) return null;
  const waiting = state === 'next' || state === 'locked';
  const collect = state === 'ready' && onClaim ? onClaim : null;
  const step = def.step ?? 1;

  return (
    <div
      className={`stg rwi${className ? ` ${className}` : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Reward details"
      onClick={collect ?? undefined}
    >
      <button
        type="button"
        className="rwi__scrim"
        aria-label={collect ? 'Claim reward' : 'Close details'}
        onClick={(e) => {
          e.stopPropagation();
          if (collect) collect();
          else onClose();
        }}
      />
      <div className={`rwi__card is-${rewardIdentity(def)} is-${state}${gift ? ` is-gift is-step${step}` : ''}`}>
        <span className="rwi__light" aria-hidden />
        {gift ? (
          <div className="rwi__gift">
            <span className="rwi__gift-mark">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={gift.large} alt="" draggable={false} />
            </span>
            <p className="rwi__gift-kicker">{formatBankStepLabel(def)} Bank gift</p>
            <p className="rwi__title">{gift.name}</p>
            <p className="rwi__gift-note">Profile picture</p>
            {def.coins > 0 ? (
              <span className="rwi__gift-pay">
                <CoinPile coins={def.coins} src={GIFT_COIN_ART[step]} />
                <b>{def.coins.toLocaleString('en-US')} coins</b>
              </span>
            ) : null}
          </div>
        ) : (
          <>
            <span className="rwi__art">
              <RewardArt def={def} compact />
            </span>
            <p className="rwi__title">{def.kind === 'level' ? rewardTitle(def) : `${formatBankStepLabel(def)} in the Bank`}</p>
            <p className="rwi__pays">
              {parts.map((part) => (
                <span key={part.kind} className={`is-${part.kind}`}>
                  {partLabel(part)}
                </span>
              ))}
              {wall ? <span className="is-coins">Wall of Fame</span> : null}
            </p>
          </>
        )}
        {waiting ? (
          <span className="rwi__track" aria-hidden>
            <span style={{ transform: `scaleX(${rewardFill(def, view.level, view.bankPeak).toFixed(3)})` }} />
          </span>
        ) : null}
        <p className="rwi__state">
          {state === 'claimed' ? (
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
              <path d="M2 6.3 4.8 9 10 3.2" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
          {rewardProgressCopy(def, state, view.level, view.bankPeak)}
        </p>
        {collect ? (
          <p className="rwi__tap">Tap anywhere to claim</p>
        ) : (
          <StageCta tone="modes" onClick={onClose}>
            Close
          </StageCta>
        )}
      </div>
    </div>
  );
}
