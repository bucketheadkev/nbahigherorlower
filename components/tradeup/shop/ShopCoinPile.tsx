'use client';

export type CoinPileTier = 50 | 600 | 1200 | 2600 | 6000 | 17000;

interface ShopCoinPileProps {
  coins: number;
  className?: string;
  featured?: boolean;
}

/** Map catalog amounts to visual abundance tiers (top art covers 17k+ / 30k packs). */
export function coinPileTier(coins: number): CoinPileTier {
  if (coins >= 17000) return 17000;
  if (coins >= 6000) return 6000;
  if (coins >= 2600) return 2600;
  if (coins >= 1200) return 1200;
  if (coins >= 600) return 600;
  return 50;
}

/** Rendered gold 1B coin hoards — bigger packs show bigger piles; art is always fully contained. */
export function ShopCoinPile({ coins, className, featured = false }: ShopCoinPileProps) {
  const tier = coinPileTier(coins);
  const src = `/images/shop/tier-${tier}.webp`;

  return (
    <span
      className={`shop-pile shop-pile--${tier}${featured ? ' is-featured' : ''}${className ? ` ${className}` : ''}`}
      data-tier={tier}
      style={{ ['--pile-src' as string]: `url('${src}')` }}
      aria-hidden
    >
      <span className="shop-pile__halo" />
      <span className="shop-pile__art">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="shop-pile__img" src={src} alt="" draggable={false} decoding="async" />
        <span className="shop-pile__shine" />
      </span>
      {tier >= 2600 ? <span className="shop-pile__spark shop-pile__spark--a" /> : null}
      {tier >= 6000 ? <span className="shop-pile__spark shop-pile__spark--b" /> : null}
      {tier >= 17000 ? <span className="shop-pile__spark shop-pile__spark--c" /> : null}
    </span>
  );
}
