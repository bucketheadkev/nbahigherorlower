'use client';

import { useProgression } from '@/hooks/useProgression';
import { formatCash } from '@/lib/tradeup/bank';
import { formatBankStepLabel, type RewardDef } from '@/lib/tradeup/progression/config';
import { partLabel, rewardParts, rewardTitle } from './rewardCopy';
import { RewardArt, rewardIdentity } from './stage/RewardArt';
import { StageCta } from './stage/StageCta';

export type RewardRowState = 'claimed' | 'ready' | 'next' | 'locked';

export function rewardProgressCopy(
  def: RewardDef,
  state: RewardRowState,
  level: number,
  bankPeak: number,
): string {
  if (state === 'claimed') return 'Collected';
  if (state === 'ready') return 'Ready to collect';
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
}

/** One reward up close: its art, what it pays, and how far away it is. */
export function RewardInspect({ def, state, onClose, onClaim }: RewardInspectProps) {
  const view = useProgression();
  const parts = rewardParts(def);
  const wall = def.kind === 'bank' && def.step === 4;
  if (parts.length === 0 && !wall) return null;
  const waiting = state === 'next' || state === 'locked';
  const collect = state === 'ready' && onClaim ? onClaim : null;

  return (
    <div
      className="stg rwi"
      role="dialog"
      aria-modal="true"
      aria-label="Reward details"
      onClick={collect ?? undefined}
    >
      <button
        type="button"
        className="rwi__scrim"
        aria-label={collect ? 'Collect' : 'Close details'}
        onClick={(e) => {
          e.stopPropagation();
          if (collect) collect();
          else onClose();
        }}
      />
      <div className={`rwi__card is-${rewardIdentity(def)} is-${state}`}>
        <span className="rwi__light" aria-hidden />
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
          <StageCta
            tone="play"
            onClick={(e) => {
              e.stopPropagation();
              collect();
            }}
          >
            Collect
          </StageCta>
        ) : (
          <StageCta tone="modes" onClick={onClose}>
            Close
          </StageCta>
        )}
      </div>
    </div>
  );
}
