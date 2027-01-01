import {
  exclusiveAvatar,
  formatBankStepLabel,
  formatMilestoneCash,
  type RewardDef,
} from '@/lib/tradeup/progression/config';

export type RewardPart =
  | { kind: 'coins'; amount: number }
  | { kind: 'bank'; amount: number }
  | { kind: 'avatar'; id: string; name: string };

/** The profile picture first, then cash, then coins. */
export function rewardParts(def: RewardDef): RewardPart[] {
  const parts: RewardPart[] = [];
  const avatar = exclusiveAvatar(def.icon);
  if (avatar) parts.push({ kind: 'avatar', id: avatar.id, name: `${avatar.name} profile picture` });
  if (def.bank > 0) parts.push({ kind: 'bank', amount: def.bank });
  if (def.coins > 0) parts.push({ kind: 'coins', amount: def.coins });
  return parts;
}

export function rewardTitle(def: RewardDef): string {
  return def.kind === 'level' ? `Level ${def.index}` : `${formatBankStepLabel(def)} Bank`;
}

export function partLabel(part: RewardPart): string {
  if (part.kind === 'avatar') return part.name;
  if (part.kind === 'bank') return `${formatMilestoneCash(part.amount)} Bank`;
  return `${part.amount.toLocaleString('en-US')} coins`;
}

export function rewardSummary(def: RewardDef): string {
  const text = rewardParts(def).map(partLabel).join(' + ');
  // $1B always communicates both the coin payout and Wall of Fame induction.
  if (def.kind === 'bank' && def.step === 4) {
    return text ? `${text} + Wall of Fame` : 'Wall of Fame';
  }
  return text;
}

/** Short chip for tight spots: $5M or 100. */
export function rewardShort(def: RewardDef): string {
  if (def.bank > 0) return formatMilestoneCash(def.bank);
  if (def.coins > 0) return def.coins.toLocaleString('en-US');
  return exclusiveAvatar(def.icon)?.name ?? '';
}
