'use client';

import type { SubmittableRun } from '@/lib/pro/api';
import { formatCash } from '@/lib/tradeup/bank';
import { NoAdsMark } from '../noads/NoAdsMark';
import { PRO_ART } from './art';
import { LineupTiles } from './LineupTiles';

const MAIN = [
  { art: PRO_ART.coins, kind: 'coins', big: '1,000', name: 'Welcome Coins', note: 'Once per account' },
  { art: PRO_ART.coin, kind: 'coin', big: '100', name: 'Daily Coins', note: 'Claim every day' },
  { art: PRO_ART.xp, kind: 'xp', big: '2×', name: 'XP', note: 'Every mode' },
  { art: PRO_ART.vote, kind: 'vote', big: '10×', name: 'Voting Power', note: 'Community Vote' },
] as const;

/** Everything membership includes. With a lineup in hand, that lineup leads. */
export function ProOffer({ run }: { run: SubmittableRun | null }) {
  return (
    <>
      {run ? (
        <section className="po-run pm-in" aria-label="Your lineup">
          <h2>
            Your lineup could earn you <b>$100M.</b>
          </h2>
          <LineupTiles seats={run.lineup} />
          <p>
            <strong>{formatCash(run.value)}</strong> One member lineup is drawn each day. Yours could be next.
          </p>
        </section>
      ) : null}

      <ul className="po-main" aria-label="What you get">
        {MAIN.map((b) => (
          <li key={b.name} className={`pm-in is-${b.kind}`}>
            <span className="po-main__art" aria-hidden>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={b.art} alt="" draggable={false} />
            </span>
            <strong>{b.big}</strong>
            <span className="po-main__name">{b.name}</span>
            <em>{b.note}</em>
          </li>
        ))}
      </ul>

      <ul className="po-more" aria-label="Also included">
        <li className="pm-in">
          <span aria-hidden className="is-noads">
            <NoAdsMark />
          </span>
          <em>No Forced Ads</em>
        </li>
        <li className="pm-in">
          <span aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PRO_ART.request} alt="" draggable={false} />
          </span>
          <em>Request Missing Players</em>
        </li>
        <li className="pm-in">
          <span aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PRO_ART.cupSmall} alt="" draggable={false} />
          </span>
          <em>
            Submit Your Best Run for a chance at <b>$100M</b>
          </em>
        </li>
      </ul>
    </>
  );
}
