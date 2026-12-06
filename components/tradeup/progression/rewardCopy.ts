import {
  formatBankStepLabel,
  formatMilestoneCash,
  profileIconDef,
  type RewardDef,
} from '@/lib/tradeup/progression/config';

export type RewardPart =
  | { kind: 'coins'; amount: number }
  | { kind: 'bank'; amount: number }
  | { kind: 'icon'; icon: NonNullable<RewardDef['icon']> };

/** Icon first (the collectible), then cash, then coins. */
export function rewardParts(def: RewardDef): RewardPart[] {
  const parts: RewardPart[] = [];
  if (def.icon) parts.push({ kind: 'icon', icon: def.icon });
  if (def.bank > 0) parts.push({ kind: 'bank', amount: def.bank });
  if (def.coins > 0) parts.push({ kind: 'coins', amount: def.coins });
  return parts;
}

export function rewardTitle(def: RewardDef): string {
  return def.kind === 'level' ? `Level ${def.index}` : `${formatBankStepLabel(def)} Bank`;
}

export function partLabel(part: RewardPart): string {
  if (part.kind === 'icon') return profileIconDef(part.icon).name;
  if (part.kind === 'bank') return `${formatMilestoneCash(part.amount)} Bank`;
  return `${part.amount.toLocaleString('en-US')} coins`;
}

export function rewardSummary(def: RewardDef): string {
  const text = rewardParts(def).map(partLabel).join(' + ');
  return def.kind === 'bank' && def.step === 4 ? `${text} + Wall of Fame` : text;
}

/** Short chip for tight spots: icon name, $5M or 100. */
export function rewardShort(def: RewardDef): string {
  if (def.icon) return profileIconDef(def.icon).name.replace(' Basketball', '');
  if (def.bank > 0) return formatMilestoneCash(def.bank);
  return def.coins.toLocaleString('en-US');
}
