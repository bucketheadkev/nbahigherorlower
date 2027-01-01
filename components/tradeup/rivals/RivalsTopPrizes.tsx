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
  { id: 'avatar', value: 'Avatar', unit: 'Ultra-rare', art: null, live: () => false },
];

/** Stands in for the exclusive avatar until its art exists. */
function Mystery() {
  return (
    <svg className="rv-top3__who" viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id="rv-who-rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd9b8" />
          <stop offset="0.45" stopColor="#ff7a36" />
          <stop offset="1" stopColor="#7d2408" />
        </linearGradient>
        <radialGradient id="rv-who-back" cx="0.5" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#c04a18" />
          <stop offset="0.6" stopColor="#431407" />
          <stop offset="1" stopColor="#120503" />
        </radialGradient>
        <clipPath id="rv-who-clip">
          <circle cx="32" cy="32" r="27.500" />
        </clipPath>
      </defs>
      <circle cx="32" cy="32" r="30" fill="url(#rv-who-rim)" />
      <circle cx="32" cy="32" r="27.500" fill="url(#rv-who-back)" />
      <g clipPath="url(#rv-who-clip)" fill="#060a18" stroke="#ff9a5e" strokeWidth="1.100" strokeOpacity="0.75">
        <path d="M8 64c0-13 9.500-19.500 18-21v-4.500h12V43c8.500 1.500 18 8 18 21Z" />
        <path d="M32 12c7.600 0 12 5.400 12 13.200C44 33.500 38.800 41 32 41s-12-7.500-12-15.800C20 17.400 24.400 12 32 12Z" />
      </g>
      <text x="32" y="33" textAnchor="middle" className="rv-top3__q">?</text>
    </svg>
  );
}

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
              {p.art ? <img src={p.art} alt="" draggable={false} /> : <Mystery />}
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
