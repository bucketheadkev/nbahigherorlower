'use client';

import type { ReactNode } from 'react';
import type { SubmittableRun } from '@/lib/pro/api';
import { formatCash } from '@/lib/tradeup/bank';
import { NoAdsMark } from '../noads/NoAdsMark';
import { PRO_ART } from './art';
import { LineupTiles } from './LineupTiles';

function Benefit({ art, title, children }: { art: string | null; title: string; children?: ReactNode }) {
  return (
    <li>
      <span className="po-list__icon" aria-hidden>
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={art} alt="" draggable={false} />
        ) : (
          <NoAdsMark />
        )}
      </span>
      <span className="po-list__text">
        <strong>{title}</strong>
        {children}
      </span>
    </li>
  );
}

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

      <section className="po-welcome pm-in" aria-label="Welcome bonus">
        <div>
          <strong>1,000</strong>
          <span>Welcome Coins</span>
          <em>Once per account</em>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={PRO_ART.welcome} alt="" width={566} height={520} draggable={false} />
      </section>

      <ul className="po-list pm-in" aria-label="What you get">
        <Benefit art={null} title="No Forced Ads" />
        <Benefit art={PRO_ART.coin} title="100 Daily Coins" />
        <Benefit art={PRO_ART.vote} title="10× Voting Power" />
        <Benefit art={PRO_ART.request} title="Request Missing Players" />
        <Benefit art={PRO_ART.xp} title="2× XP in Every Mode" />
        <Benefit art="/images/home-v2/bounty.webp" title="Get Your Lineup Featured in Bounty">
          <b>Win $100M if your run stays unbeaten.</b>
          <em>First player to beat it wins $50M, Pro or not.</em>
        </Benefit>
      </ul>
    </>
  );
}
