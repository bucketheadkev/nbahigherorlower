'use client';

import { useProgression } from '@/hooks/useProgression';
import { formatCash } from '@/lib/tradeup/bank';
import {
  formatBankStepLabel,
  type RewardDef,
} from '@/lib/tradeup/progression/config';
import { PartGlyph, RewardGlyph } from './RewardGlyph';
import { partLabel, rewardParts, rewardTitle } from './rewardCopy';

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
    return away <= 0 ? 'Reached' : `Reach Level ${def.index} · ${away} level${away === 1 ? '' : 's'} to go`;
  }
  const left = Math.max(0, (def.threshold ?? 0) - bankPeak);
  return left > 0
    ? `Reach ${formatBankStepLabel(def)} peak Bank · ${formatCash(left)} to go`
    : 'Reached';
}

interface RewardInspectProps {
  def: RewardDef;
  state: RewardRowState;
  onClose: () => void;
  onClaim?: () => void;
}

/** Existing reward preview card: actual coins, Bank, and Wall of Fame only. */
export function RewardInspect({ def, state, onClose, onClaim }: RewardInspectProps) {
  const view = useProgression();
  const parts = rewardParts(def);
  if (parts.length === 0 && !(def.kind === 'bank' && def.step === 4)) return null;

  return (
    <div className="pp-inspect" role="dialog" aria-modal="true" aria-label="Reward details">
      <button type="button" className="pp-inspect__scrim" aria-label="Close details" onClick={onClose} />
      <div className={`pp-inspect__card is-${state}${def.major ? ' is-major' : ''}`}>
        <span className="pp-inspect__art">
          <RewardGlyph def={def} size={76} large />
        </span>
        <span className="pp-inspect__kicker">{rewardTitle(def)}</span>
        <ul className="pp-inspect__parts">
          {parts.map((part, i) => (
            <li key={i}>
              <PartGlyph part={part} size={18} />
              {partLabel(part)}
            </li>
          ))}
          {def.kind === 'bank' && def.step === 4 ? <li>Wall of Fame</li> : null}
        </ul>
        <span className="pp-inspect__state">{rewardProgressCopy(def, state, view.level, view.bankPeak)}</span>
        {state === 'ready' && onClaim ? (
          <button type="button" className="pp-inspect__claim ui-tap" onClick={onClaim}>
            Tap to claim
          </button>
        ) : (
          <button type="button" className="pp-inspect__close ui-tap" onClick={onClose}>
            Close
          </button>
        )}
      </div>
    </div>
  );
}
