'use client';

import type { RivalsReward } from '@/lib/rivals/store';

const TOP = 3;
const COINS = '/images/coins/coin@2x.webp';

type TopPrize = {
  id: 'coins-1000' | 'coins-500' | 'bank' | 'avatar';
  value: string;
  unit: string;
  art: string | null;
  /** True once the server can really roll it. Until then the card says so. */
  live: (rewards: RivalsReward[]) => boolean;
};

const coins = (amount: number) => (rewards: RivalsReward[]) => rewards.some((r) => r.from <= TOP && r.coins?.amount === amount && r.coins.bps > 0);

const PRIZES: TopPrize[] = [
  { id: 'coins-1000', value: '1,000', unit: 'Coins', art: '/images/shop/tier-600.webp', live: coins(1000) },
  { id: 'coins-500', value: '500', unit: 'Coins', art: COINS, live: coins(500) },
  {
    id: 'bank',
    value: '$100M',
    unit: 'Bank Money',
    art: '/images/home-v2/money.png',
    live: (rewards) => rewards.some((r) => r.from <= TOP && r.bank.some((b) => b.bps > 0 && b.max >= 100_000_000)),
  },
  {
    id: 'avatar',
    value: 'Avatar',
    unit: 'Ultra-rare',
    art: '/images/avatars/red-diamond.webp',
    live: (rewards) => rewards.some((r) => r.from <= TOP && (r.avatar?.bps ?? 0) > 0),
  },
];

/** What a top three finish could win. `large` is the version inside the Rewards sheet. */
export function RivalsTopPrizes({ rewards, large = false }: { rewards: RivalsReward[]; large?: boolean }) {
  return (
    <span className={`rv-top3__cards${large ? ' is-large' : ''}`}>
      {PRIZES.map((p) => {
        const live = p.live(rewards);
        return (
          <span key={p.id} className={`rv-top3__card is-${p.id}${live ? '' : ' is-soon'}`}>
            <span className="rv-top3__art">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {p.id === 'avatar' ? (
                <span className="rv-top3__diamond">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.art ?? ''} alt="" draggable={false} />
                </span>
              ) : p.art ? (
                <img src={p.art} alt="" draggable={false} />
              ) : null}
            </span>
            <b>{p.value}</b>
            <small>{p.unit}</small>
            {live ? null : <em>Soon</em>}
          </span>
        );
      })}
    </span>
  );
}

export const hasUpcomingPrize = (rewards: RivalsReward[]) => PRIZES.some((p) => !p.live(rewards));
